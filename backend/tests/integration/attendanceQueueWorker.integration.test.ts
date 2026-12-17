import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { Pool, PoolClient } from "pg";
import {
  createIntegrationTestPool,
  verifyIntegrationDatabasePreflight,
} from "./testDbConfig";
import {
  createEmptyTrackedFixtures,
  generateRunId,
  createTestDepartment,
  createTestShift,
  createTestEmployee,
  assignTestShift,
  type TrackedFixtures,
} from "./fixtureTracker";
import {
  claimAttendanceJobs,
  processClaimedJob,
  processNextBatch,
  fencedJobFailure,
  ClaimedAttendanceJob,
} from "../../src/services/attendanceMachine/attendanceQueueWorker.service";

let activeIntegrationPool: Pool | null = null;

// Proxy app database pool to active integration pool for test execution
vi.mock("../../src/config/db", () => ({
  default: new Proxy(
    {},
    {
      get(_target, prop) {
        if (!activeIntegrationPool) {
          throw new Error(
            "FATAL: Application attempted to query database before integration test pool was initialized."
          );
        }
        return (activeIntegrationPool as any)[prop];
      },
    }
  ),
  __esModule: true,
}));

describe("Attendance Queue Worker Integration Tests (Local PostgreSQL)", () => {
  let pool: Pool;
  let tracked: TrackedFixtures;
  let deptId: number;
  let shiftId: number;
  let emp1Id: number;
  let emp2Id: number;
  let suiteStartTime: Date;

  const trackedMappingIds = new Set<number>();
  const trackedRawPunchIds = new Set<number>();
  const trackedQueueJobIds = new Set<number>();
  const trackedAttendanceIds = new Set<number>();

  const TEST_DEVICE_SERIAL = "WORKER_INT_SERIAL_001";
  const SOURCE_TABLE = "dbo.Atten";

  async function trackCreatedAttendance(
    employeeId: number,
    workDate: string
  ): Promise<number | null> {
    const res = await pool.query(
      `SELECT id FROM attendance WHERE employee_id = $1 AND attendance_date = $2::date`,
      [employeeId, workDate]
    );
    if (res.rows.length > 0) {
      const id = Number(res.rows[0].id);
      trackedAttendanceIds.add(id);
      return id;
    }
    return null;
  }

  async function insertTrackedMapping(
    employeeId: number,
    machineUserId: string,
    deviceSerial: string,
    effectiveFrom: string
  ): Promise<number> {
    const res = await pool.query(
      `INSERT INTO employee_attendance_machine_mappings
       (employee_id, machine_user_id, device_serial, effective_from)
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [employeeId, machineUserId, deviceSerial, effectiveFrom]
    );
    const id = Number(res.rows[0].id);
    trackedMappingIds.add(id);
    return id;
  }

  async function insertTrackedPunch(
    employeeId: number,
    employeeCode: string,
    deviceSerial: string,
    utcNaiveTimestamp: string, // YYYY-MM-DD HH:mm:ss.sss in UTC
    direction: string = "in"
  ): Promise<number> {
    const sourceRecordKey = `${employeeCode}|${new Date(utcNaiveTimestamp + "Z").toISOString()}`;
    const res = await pool.query(
      `INSERT INTO attendance_machine_sqlserver_punches
       (device_serial, source_table, employee_code, punch_time, direction, source_record_key, employee_id)
       VALUES ($1, $2, $3, $4::timestamp, $5, $6, $7)
       RETURNING id`,
      [
        deviceSerial,
        SOURCE_TABLE,
        employeeCode,
        utcNaiveTimestamp,
        direction,
        sourceRecordKey,
        employeeId,
      ]
    );
    const id = Number(res.rows[0].id);
    trackedRawPunchIds.add(id);
    return id;
  }

  async function insertTrackedQueueJob(
    employeeId: number,
    workDate: string,
    status: string = "PENDING",
    retryCount: number = 0,
    claimToken: string | null = null,
    leaseExpiresAt: Date | null = null
  ): Promise<number> {
    const res = await pool.query(
      `INSERT INTO public.attendance_processing_jobs
       (employee_id, work_date, status, version, retry_count, claim_token, lease_expires_at)
       VALUES ($1, $2::date, $3, 1, $4, $5, $6)
       RETURNING id`,
      [employeeId, workDate, status, retryCount, claimToken, leaseExpiresAt]
    );
    const id = Number(res.rows[0].id);
    trackedQueueJobIds.add(id);
    return id;
  }

  beforeAll(async () => {
    suiteStartTime = new Date();

    // 1. Initialize dedicated integration test pool from explicit environment
    pool = createIntegrationTestPool();
    activeIntegrationPool = pool;

    // 2. Strict preflight verification: target MUST be hospital_migration_test
    const preflight = await verifyIntegrationDatabasePreflight(pool);
    expect(preflight.currentDatabase).toMatch(/_test$/);

    // 3. Set up tracked fixtures
    tracked = createEmptyTrackedFixtures(generateRunId());
    console.log(`[QUEUE_WORKER_INTEGRATION_TEST] Active runId: ${tracked.runId}`);

    deptId = await createTestDepartment(
      pool,
      tracked,
      `Dept_Worker_${tracked.runId}`
    );

    // Day Shift: 08:00 to 17:00 IST
    shiftId = await createTestShift(
      pool,
      tracked,
      `Day_Shift_${tracked.runId}`,
      "08:00:00",
      "17:00:00",
      8.0
    );

    emp1Id = await createTestEmployee(
      pool,
      tracked,
      `W1_${tracked.runId}`,
      `Worker Emp 1 ${tracked.runId}`,
      deptId,
      shiftId
    );

    emp2Id = await createTestEmployee(
      pool,
      tracked,
      `W2_${tracked.runId}`,
      `Worker Emp 2 ${tracked.runId}`,
      deptId,
      shiftId
    );

    await insertTrackedMapping(emp1Id, `CODE_W1_${tracked.runId}`, TEST_DEVICE_SERIAL, "2026-01-01");
    await insertTrackedMapping(emp2Id, `CODE_W2_${tracked.runId}`, TEST_DEVICE_SERIAL, "2026-01-01");

    await assignTestShift(pool, tracked, emp1Id, shiftId, "2026-01-01");
    await assignTestShift(pool, tracked, emp2Id, shiftId, "2026-01-01");
  });

  afterAll(async () => {
    if (!pool) return;
    let client: PoolClient | null = null;
    try {
      client = await pool.connect();
      await client.query("BEGIN");

      // 1. Discover attendance records created for this run's tracked employees to ensure exact primary-key deletion
      const employeeIds = tracked?.employeeIds ? Array.from(new Set(tracked.employeeIds)) : [];
      if (employeeIds.length > 0) {
        const attRes = await client.query(
          `SELECT id FROM attendance WHERE employee_id = ANY($1::int[])`,
          [employeeIds]
        );
        for (const row of attRes.rows) {
          trackedAttendanceIds.add(Number(row.id));
        }
      }

      // Delete attendance records created by this test run by exact tracked IDs
      const attendanceIds = Array.from(trackedAttendanceIds);
      if (attendanceIds.length > 0) {
        await client.query(
          `DELETE FROM attendance WHERE id = ANY($1::int[])`,
          [attendanceIds]
        );
      }

      // 2. Delete queue jobs created by this run by exact primary keys
      const queueJobIds = Array.from(trackedQueueJobIds);
      if (queueJobIds.length > 0) {
        await client.query(
          `DELETE FROM public.attendance_processing_jobs WHERE id = ANY($1::int[])`,
          [queueJobIds]
        );
      }

      // 2b. Narrowly scoped fallback: delete any queue jobs referencing employees created exclusively
      // by this test run (e.g. if an unexpected error or timeout prevented adding the job ID to trackedQueueJobIds)
      if (employeeIds.length > 0) {
        await client.query(
          `DELETE FROM public.attendance_processing_jobs WHERE employee_id = ANY($1::int[])`,
          [employeeIds]
        );
      }

      // 3. Delete raw staging punches created by this run by exact primary keys
      const rawPunchIds = Array.from(trackedRawPunchIds);
      if (rawPunchIds.length > 0) {
        await client.query(
          `DELETE FROM attendance_machine_sqlserver_punches WHERE id = ANY($1::int[])`,
          [rawPunchIds]
        );
      }

      // 3b. Narrowly scoped fallback: delete any raw staging punches referencing this run's tracked employees
      if (employeeIds.length > 0) {
        await client.query(
          `DELETE FROM attendance_machine_sqlserver_punches WHERE employee_id = ANY($1::int[])`,
          [employeeIds]
        );
      }

      // 3c. Narrowly scoped fallback: delete staging punches matching this run's exact device and machine employee codes
      await client.query(
        `DELETE FROM attendance_machine_sqlserver_punches
         WHERE device_serial = $1
           AND employee_code IN ($2, $3)`,
        [TEST_DEVICE_SERIAL, `CODE_W1_${tracked.runId}`, `CODE_W2_${tracked.runId}`]
      );

      // 4. Delete machine mappings created by this run by exact primary keys
      const mappingIds = Array.from(trackedMappingIds);
      if (mappingIds.length > 0) {
        await client.query(
          `DELETE FROM employee_attendance_machine_mappings WHERE id = ANY($1::int[])`,
          [mappingIds]
        );
      }

      // 4b. Narrowly scoped fallback: delete machine mappings for this run's tracked employees
      if (employeeIds.length > 0) {
        await client.query(
          `DELETE FROM employee_attendance_machine_mappings WHERE employee_id = ANY($1::int[])`,
          [employeeIds]
        );
      }

      // 4c. Delete shift assignments created by this run by exact primary keys
      const shiftAssignmentIds = tracked?.shiftAssignmentIds ? Array.from(new Set(tracked.shiftAssignmentIds)) : [];
      if (shiftAssignmentIds.length > 0) {
        await client.query(
          `DELETE FROM employee_shift_assignments WHERE id = ANY($1::int[])`,
          [shiftAssignmentIds]
        );
      }

      // 4d. Narrowly scoped fallback: delete shift assignments referencing this run's tracked employees
      if (employeeIds.length > 0) {
        await client.query(
          `DELETE FROM employee_shift_assignments WHERE employee_id = ANY($1::int[])`,
          [employeeIds]
        );
      }

      // 4e. Guard and cleanup by test shift IDs: verify all referencing assignments belong to this run's employees
      const shiftIds = tracked?.shiftIds ? Array.from(new Set(tracked.shiftIds)) : [];
      if (shiftIds.length > 0) {
        const unrelatedAssignments = await client.query(
          `SELECT id, employee_id FROM employee_shift_assignments
           WHERE shift_id = ANY($1::int[])
             AND (
               employee_id IS NULL
               OR $2::int[] IS NULL
               OR NOT (employee_id = ANY($2::int[]))
             )`,
          [shiftIds, employeeIds]
        );
        if (unrelatedAssignments.rows.length > 0) {
          const unrelatedEmpIds = unrelatedAssignments.rows.map((r: { employee_id: number | null }) => r.employee_id);
          throw new Error(
            `[TEARDOWN_SAFETY_ABORT] Refusing to delete shift assignments for shift(s) ${shiftIds.join(",")}: found ${unrelatedAssignments.rows.length} assignment(s) referencing unrelated or NULL employee IDs (${unrelatedEmpIds.join(",")})`
          );
        }
        await client.query(
          `DELETE FROM employee_shift_assignments WHERE shift_id = ANY($1::int[])`,
          [shiftIds]
        );
      }

      // 5. Delete employees
      if (employeeIds.length > 0) {
        await client.query(`DELETE FROM employees WHERE id = ANY($1::int[])`, [
          employeeIds,
        ]);
      }

      // 6. Delete shifts
      if (shiftIds.length > 0) {
        await client.query(`DELETE FROM shifts WHERE id = ANY($1::int[])`, [
          shiftIds,
        ]);
      }

      // 7. Delete departments
      const departmentIds = tracked?.departmentIds ? Array.from(new Set(tracked.departmentIds)) : [];
      if (departmentIds.length > 0) {
        await client.query(`DELETE FROM departments WHERE id = ANY($1::int[])`, [
          departmentIds,
        ]);
      }

      await client.query("COMMIT");
      console.log(`[QUEUE_WORKER_INTEGRATION_TEST] Teardown completed successfully for run ${tracked.runId}`);
    } catch (teardownErr) {
      if (client) {
        try {
          await client.query("ROLLBACK");
        } catch {
          // Suppress rollback error
        }
      }
      console.error("[QUEUE_WORKER_INTEGRATION_TEST] Teardown error:", teardownErr);
      throw teardownErr;
    } finally {
      if (client) client.release();
      await pool.end();
    }
  });

  // Test 1: End-to-end queue job processing against hospital_migration_test
  it("1. End-to-end queue job processing persists attendance and marks job COMPLETED", async () => {
    const workDate = "2026-10-15";

    // 08:00 IST = 02:30 UTC; 17:00 IST = 11:30 UTC
    await insertTrackedPunch(emp1Id, `CODE_W1_${tracked.runId}`, TEST_DEVICE_SERIAL, "2026-10-15 02:30:00.000", "in");
    await insertTrackedPunch(emp1Id, `CODE_W1_${tracked.runId}`, TEST_DEVICE_SERIAL, "2026-10-15 11:30:00.000", "out");

    const jobId = await insertTrackedQueueJob(emp1Id, workDate, "PENDING");

    // Process batch with worker
    const batchResult = await processNextBatch(pool, { batchSize: 5, leaseSeconds: 60 });

    expect(batchResult.claimedCount).toBeGreaterThanOrEqual(1);
    const jobResult = batchResult.results.find((r) => r.jobId === jobId);
    expect(jobResult).toBeDefined();
    expect(jobResult!.outcome).toBe("COMPLETED");

    // Verify job in database is COMPLETED with cleared claim fields
    const jobRow = (
      await pool.query(
        `SELECT status, claim_token, lease_expires_at, retry_count FROM public.attendance_processing_jobs WHERE id = $1`,
        [jobId]
      )
    ).rows[0];

    expect(jobRow.status).toBe("COMPLETED");
    expect(jobRow.claim_token).toBeNull();
    expect(jobRow.lease_expires_at).toBeNull();
    expect(jobRow.retry_count).toBe(0);

    // Verify attendance record was persisted and track its exact ID
    const attId = await trackCreatedAttendance(emp1Id, workDate);
    expect(attId).not.toBeNull();

    const attRow = (
      await pool.query(
        `SELECT id, status, total_hours, check_in, check_out FROM attendance WHERE id = $1`,
        [attId]
      )
    ).rows[0];

    expect(attRow).toBeDefined();
    expect(attRow.status).toBe("PRESENT");
    expect(Number(attRow.total_hours)).toBe(9.0);
  });

  // Test 2: Two concurrent workers claiming jobs using FOR UPDATE SKIP LOCKED
  it("2. Two concurrent workers claiming jobs with SKIP LOCKED do not double-process", async () => {
    const workDate = "2026-10-16";

    // Create 2 jobs
    const job1Id = await insertTrackedQueueJob(emp1Id, workDate, "PENDING");
    const job2Id = await insertTrackedQueueJob(emp2Id, workDate, "PENDING");

    // Worker 1 and Worker 2 claim concurrently on separate PoolClients
    const client1 = await pool.connect();
    const client2 = await pool.connect();

    try {
      await client1.query("BEGIN");
      await client2.query("BEGIN");

      // Concurrently run claimAttendanceJobs with limit 1
      const [claim1Promise, claim2Promise] = [
        claimAttendanceJobs(client1, 1, 60),
        claimAttendanceJobs(client2, 1, 60),
      ];

      const [claimed1, claimed2] = await Promise.all([claim1Promise, claim2Promise]);

      await client1.query("COMMIT");
      await client2.query("COMMIT");

      expect(claimed1).toHaveLength(1);
      expect(claimed2).toHaveLength(1);

      // Verify no overlap: Worker 1 and Worker 2 got different jobs
      expect(claimed1[0].id).not.toBe(claimed2[0].id);
      expect(claimed1[0].claimToken).not.toBe(claimed2[0].claimToken);

      const claimedIds = new Set([claimed1[0].id, claimed2[0].id]);
      expect(claimedIds.has(job1Id)).toBe(true);
      expect(claimedIds.has(job2Id)).toBe(true);
    } finally {
      client1.release();
      client2.release();
    }
  });

  // Test 3: Expired lease reclamation
  it("3. A job whose lease has expired is reclaimed and processed by another worker", async () => {
    const workDate = "2026-10-17";

    await insertTrackedPunch(emp1Id, `CODE_W1_${tracked.runId}`, TEST_DEVICE_SERIAL, "2026-10-17 02:30:00.000", "in");
    await insertTrackedPunch(emp1Id, `CODE_W1_${tracked.runId}`, TEST_DEVICE_SERIAL, "2026-10-17 11:30:00.000", "out");

   // Insert job in PROCESSING, then expire its lease using PostgreSQL's clock.
const expiredToken = "99999999-9999-9999-9999-999999999999";
const jobId = await insertTrackedQueueJob(
  emp1Id,
  workDate,
  "PROCESSING",
  0,
  expiredToken,
  null
);

await pool.query(
  `UPDATE public.attendance_processing_jobs
   SET lease_expires_at = NOW() - INTERVAL '10 minutes'
   WHERE id = $1`,
  [jobId]
);

    // Worker polls and reclaims expired job
    const batchResult = await processNextBatch(pool, { batchSize: 5, leaseSeconds: 60 });
    const jobResult = batchResult.results.find((r) => r.jobId === jobId);

    expect(jobResult).toBeDefined();
    expect(jobResult!.outcome).toBe("COMPLETED");

    // Verify job in DB was updated to COMPLETED with fresh execution
    const updatedJob = (
      await pool.query(
        `SELECT status, claim_token FROM public.attendance_processing_jobs WHERE id = $1`,
        [jobId]
      )
    ).rows[0];

    expect(updatedJob.status).toBe("COMPLETED");
    expect(updatedJob.claim_token).toBeNull();

    // Track persisted attendance record by exact ID
    const attId = await trackCreatedAttendance(emp1Id, workDate);
    expect(attId).not.toBeNull();
  });

  // Test 4: Real attendance-persistence failure integration test
  it("4. Atomic rollback and retry: When attendance persistence fails, attendance rolls back and queue transitions to RETRY", async () => {
    const workDate = "2026-10-18";

    // 1. Stage punches for work date
    await insertTrackedPunch(emp1Id, `CODE_W1_${tracked.runId}`, TEST_DEVICE_SERIAL, "2026-10-18 02:30:00.000", "in");
    await insertTrackedPunch(emp1Id, `CODE_W1_${tracked.runId}`, TEST_DEVICE_SERIAL, "2026-10-18 11:30:00.000", "out");

    const jobId = await insertTrackedQueueJob(emp1Id, workDate, "PENDING");

    // 2. Claim the job manually with worker claim query
    const client = await pool.connect();
    let claimedJob: ClaimedAttendanceJob;
    try {
      await client.query("BEGIN");
      const claimed = await claimAttendanceJobs(client, 1, 60);
      claimedJob = claimed.find((j) => j.id === jobId)!;
      await client.query("COMMIT");
    } finally {
      client.release();
    }

    expect(claimedJob).toBeDefined();
    expect(claimedJob.id).toBe(jobId);
    expect(claimedJob.retryCount).toBe(0);

    // 3. Isolated test client strategy for failure injection
    const dedicatedClient = await pool.connect();
    const originalQuery = dedicatedClient.query;
    const originalRelease = dedicatedClient.release.bind(dedicatedClient);

    // Prevent dedicatedClient from returning to the shared pool prematurely during worker execution
    dedicatedClient.release = function () {} as any;

    let connectCallCount = 0;

    try {
      // Wrapper preserving complete query method signature: query(config, values, callback)
      (dedicatedClient as any).query = function (this: any, ...args: any[]) {
        const sqlText =
          typeof args[0] === "string" ? args[0] : (args[0]?.text ?? "");
        const isAttendanceMutation =
          /\b(INSERT\s+INTO|UPDATE)\s+(public\.)?attendance\b/i.test(sqlText) &&
          !/attendance_processing_jobs|attendance_machine/i.test(sqlText);

        if (isAttendanceMutation) {
          const err = new Error(
            "Controlled test database failure during attendance persistence"
          );
          const cb = typeof args[args.length - 1] === "function" ? args[args.length - 1] : null;
          if (cb) {
            return cb(err);
          }
          return Promise.reject(err);
        }

        return (originalQuery as any).apply(this, args);
      };

      // Test pool shim: hands out dedicatedClient specifically on Tx 2 (call #4),
      // and normal pool connections on other phases (shift resolution, punches, processor, retry update).
      const testPool = {
        connect: async () => {
          connectCallCount++;
          if (connectCallCount === 4) {
            return dedicatedClient;
          }
          return pool.connect();
        },
      } as unknown as Pool;

      // 4. Process the claimed job using the isolated test pool shim
      const result = await processClaimedJob(claimedJob, testPool);

      // 5. Verify the worker handled the failure by scheduling RETRY with exponential backoff
      expect(result.outcome).toBe("RETRY");
      expect(result.retryCount).toBe(1);
      expect(result.backoffSeconds).toBe(30);
      expect(result.error).toContain("Controlled test database failure during attendance persistence");

      // 6. Verify atomic rollback: No attendance record was committed for this employee and date
      const attCountRes = await pool.query(
        `SELECT COUNT(*) FROM attendance WHERE employee_id = $1 AND attendance_date = $2::date`,
        [emp1Id, workDate]
      );
      expect(Number(attCountRes.rows[0].count)).toBe(0);

      // Track any attendance ID if unexpectedly created (safeguard)
      await trackCreatedAttendance(emp1Id, workDate);

      // 7. Verify queue job state in PostgreSQL database: NOT COMPLETED, status RETRY, claim cleared
      const dbJob = (
        await pool.query(
          `SELECT
   status,
   retry_count,
   claim_token,
   lease_expires_at,
   (lease_expires_at > NOW()) AS lease_is_future,
   last_error
 FROM public.attendance_processing_jobs
 WHERE id = $1`,
          [jobId]
        )
      ).rows[0];

      expect(dbJob.status).toBe("RETRY");
      expect(dbJob.status).not.toBe("COMPLETED");
      expect(Number(dbJob.retry_count)).toBe(1);
      expect(dbJob.claim_token).toBeNull();
      expect(dbJob.lease_expires_at).not.toBeNull();
      expect(dbJob.lease_is_future).toBe(true);
      expect(dbJob.last_error).toContain("Controlled test database failure during attendance persistence");
    } finally {
      // Restore original query method and release method in all cases before releasing to shared pool
      dedicatedClient.query = originalQuery;
      dedicatedClient.release = originalRelease;
      originalRelease();
    }
  });

  // Test 5: Atomic rollback when queue completion fails
  it("5. Atomic rollback: When queue completion check fails, attendance writes roll back", async () => {
    const workDate = "2026-10-19";

    const jobId = await insertTrackedQueueJob(emp1Id, workDate, "PENDING");

    const client = await pool.connect();
    let claimedJob: ClaimedAttendanceJob;
    try {
      await client.query("BEGIN");
      const claimed = await claimAttendanceJobs(client, 1, 60);
      claimedJob = claimed.find((j) => j.id === jobId)!;
      await client.query("COMMIT");
    } finally {
      client.release();
    }

    // In a separate session, simulate another worker or concurrent punch bumping version
    await pool.query(
      `UPDATE public.attendance_processing_jobs SET version = version + 1 WHERE id = $1`,
      [jobId]
    );

    // Now execute processClaimedJob: the commit fence should reject it because version changed
    const result = await processClaimedJob(claimedJob, pool);

    expect(result.outcome).toBe("SKIPPED_LOST_OWNERSHIP");

    // Verify no attendance was committed for 2026-10-19
    const attCount = (
      await pool.query(
        `SELECT COUNT(*) FROM attendance WHERE employee_id = $1 AND attendance_date = $2::date`,
        [emp1Id, workDate]
      )
    ).rows[0].count;

    expect(Number(attCount)).toBe(0);
  });
});
