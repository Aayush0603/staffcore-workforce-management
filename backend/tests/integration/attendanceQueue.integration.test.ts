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
  createTestEmployee,
  type TrackedFixtures,
} from "./fixtureTracker";
import {
  ingestRawAgentPunches,
  ValidatedAgentPunch,
  IngestRawPunchesParams,
  IngestRawPunchesResult,
} from "../../src/services/attendanceMachine/agentRawIngestion.service";
import { AttendanceMappingConflictError } from "../../src/services/attendanceMachine/sqlServerMachinePunch.service";
import {
  getHospitalLocalWorkDate,
  getPreviousLocalWorkDate,
} from "../../src/services/attendanceMachine/attendanceQueue.service";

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

describe("Attendance Queue Transactional Integration Tests (Local PostgreSQL)", () => {
  let pool: Pool;
  let tracked: TrackedFixtures;
  let deptId: number;
  let emp1Id: number;
  let emp2Id: number;
  let suiteStartTime: Date;

  const trackedMappingIds = new Set<number>();
  const trackedRawPunchIds = new Set<number>();
  const trackedQueueJobIds = new Set<number>();

  const TEST_DEVICE_SERIAL = "UDR_TEST_SERIAL_901";
  const TEST_DEVICE_SERIAL_2 = "UDR_TEST_SERIAL_902";
  const SOURCE_TABLE = "dbo.Atten";

  async function insertTrackedMapping(
    queryable: { query: Function },
    employeeId: number,
    machineUserId: string,
    deviceSerial: string,
    effectiveFrom: string,
    effectiveTo: string | null = null
  ): Promise<number> {
    const res = await queryable.query(
      `INSERT INTO employee_attendance_machine_mappings
       (employee_id, machine_user_id, device_serial, effective_from, effective_to)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [employeeId, machineUserId, deviceSerial, effectiveFrom, effectiveTo]
    );
    const id = Number(res.rows[0].id);
    trackedMappingIds.add(id);
    return id;
  }

  async function ingestAndTrackRawPunches(
    params: IngestRawPunchesParams,
    clientOverride?: PoolClient
  ): Promise<IngestRawPunchesResult> {
    const res = await ingestRawAgentPunches(params, clientOverride);

    // 1. Capture exact queue job IDs only when newly inserted by this run
    if (res.enqueuedJobs && res.enqueuedJobs.length > 0) {
      for (const job of res.enqueuedJobs) {
        if (job.action === "INSERTED" && typeof job.id === "number") {
          trackedQueueJobIds.add(job.id);
        }
      }
    }

    // 2. Query and track exact raw staging punch IDs for these exact unique fixture keys
    // created during this test run (created_at >= suiteStartTime)
    if (params.punches && params.punches.length > 0) {
      const sourceTable = params.sourceTable?.trim() || "dbo.Atten";
      const keys = params.punches.map(
        (p) => `${p.employeeCode}|${p.punchTime.toISOString()}`
      );
      const queryable = clientOverride ?? pool;
      const punchRes = await queryable.query(
        `SELECT id FROM attendance_machine_sqlserver_punches
         WHERE source_table = $1 AND source_record_key = ANY($2::text[]) AND created_at >= $3`,
        [sourceTable, keys, suiteStartTime]
      );
      for (const row of punchRes.rows) {
        trackedRawPunchIds.add(Number(row.id));
      }
    }

    return res;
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
    console.log(`[QUEUE_INTEGRATION_TEST] Active runId: ${tracked.runId}`);
    deptId = await createTestDepartment(
      pool,
      tracked,
      `IT_Dept_${tracked.runId}`
    );
    emp1Id = await createTestEmployee(
      pool,
      tracked,
      `E1_${tracked.runId}`,
      `Employee 1 ${tracked.runId}`,
      deptId
    );
    emp2Id = await createTestEmployee(
      pool,
      tracked,
      `E2_${tracked.runId}`,
      `Employee 2 ${tracked.runId}`,
      deptId
    );
  });


afterAll(async () => {
  if (!pool) return;

  let client: PoolClient | null = null;

  try {
    client = await pool.connect();
    await client.query("BEGIN");

    const employeeIds = tracked?.employeeIds
      ? Array.from(new Set(tracked.employeeIds))
      : [];

    // 1. Delete queue jobs created by this run (exact IDs)
    const queueJobIds = Array.from(trackedQueueJobIds);

    if (queueJobIds.length > 0) {
      await client.query(
        `DELETE FROM public.attendance_processing_jobs
         WHERE id = ANY($1::int[])`,
        [queueJobIds]
      );
    }

    // 2. Delete raw staging punches created by this run (exact IDs)
    const rawPunchIds = Array.from(trackedRawPunchIds);

    if (rawPunchIds.length > 0) {
      await client.query(
        `DELETE FROM attendance_machine_sqlserver_punches
         WHERE id = ANY($1::int[])`,
        [rawPunchIds]
      );
    }

    // 3. Fallback cleanup scoped to this run's employees
    if (employeeIds.length > 0) {
      await client.query(
        `DELETE FROM public.attendance_processing_jobs
         WHERE employee_id = ANY($1::int[])`,
        [employeeIds]
      );

      await client.query(
        `DELETE FROM attendance_machine_sqlserver_punches
         WHERE employee_id = ANY($1::int[])`,
        [employeeIds]
      );

      await client.query(
        `DELETE FROM employee_attendance_machine_mappings
         WHERE employee_id = ANY($1::int[])`,
        [employeeIds]
      );
    }

    // 4. Delete machine mappings created by this run (exact IDs)
    const mappingIds = Array.from(trackedMappingIds);

    if (mappingIds.length > 0) {
      await client.query(
        `DELETE FROM employee_attendance_machine_mappings
         WHERE id = ANY($1::int[])`,
        [mappingIds]
      );
    }

    // 5. Delete employees created by this run
    if (employeeIds.length > 0) {
      await client.query(
        `DELETE FROM employees WHERE id = ANY($1::int[])`,
        [employeeIds]
      );
    }

    // 6. Delete departments created by this run
    const departmentIds = tracked?.departmentIds
      ? Array.from(new Set(tracked.departmentIds))
      : [];

    if (departmentIds.length > 0) {
      await client.query(
        `DELETE FROM departments WHERE id = ANY($1::int[])`,
        [departmentIds]
      );
    }

    await client.query("COMMIT");

    console.log(
      `[QUEUE_INTEGRATION_TEST] Teardown completed successfully for runId: ${tracked?.runId}`
    );
  } catch (e) {
    if (client) {
      try {
        await client.query("ROLLBACK");
      } catch (rbErr) {
        console.error("[QUEUE_INTEGRATION_TEST] Cleanup rollback error:", rbErr);
      }
    }

    console.error(
      `[QUEUE_INTEGRATION_TEST] Cleanup failed for runId: ${tracked?.runId}:`,
      e
    );

    throw e;
  } finally {
    if (client) {
      client.release();
    }

    activeIntegrationPool = null;

    try {
      await pool.end();
    } catch (poolEndErr) {
      console.error(
        "[QUEUE_INTEGRATION_TEST] Error ending pool:",
        poolEndErr
      );
    }
  }
});


  it("1. Explicit new-versus-duplicate detection (isInserted = true vs false)", async () => {
    const punchTime = new Date("2026-10-20T04:00:00.000Z"); // 09:30 IST
    const employeeCode = `CODE_NEW_${tracked.runId}`;

    // Map machine user to emp1Id
    await insertTrackedMapping(
      pool,
      emp1Id,
      employeeCode,
      TEST_DEVICE_SERIAL,
      "2026-10-01"
    );

    const punch: ValidatedAgentPunch = {
      employeeCode,
      punchTime,
      direction: "in",
    };

    // First ingestion: genuinely new punch
    const res1 = await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL,
      sourceTable: SOURCE_TABLE,
      punches: [punch],
    });
    expect(res1.stored).toBe(1);
    expect(res1.enqueuedJobs?.length).toBe(2); // T and T-1
    expect(res1.enqueuedJobs?.[0].action).toBe("INSERTED");
    expect(res1.enqueuedJobs?.[0].version).toBe(1);

    // Duplicate replay of the exact same punch
    const res2 = await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL,
      sourceTable: SOURCE_TABLE,
      punches: [punch],
    });
    expect(res2.stored).toBe(1);
    // Duplicate punch must leave queue rows unchanged
    expect(res2.enqueuedJobs?.every((j) => j.action === "UNCHANGED")).toBe(true);
    expect(res2.enqueuedJobs?.every((j) => j.version === 1)).toBe(true);
  });

  it("2. Concurrent same-key raw punch ingestion completes safely", async () => {
    const punchTime = new Date("2026-10-21T04:00:00.000Z");
    const employeeCode = `CODE_CONC_${tracked.runId}`;

    await insertTrackedMapping(
      pool,
      emp1Id,
      employeeCode,
      TEST_DEVICE_SERIAL,
      "2026-10-01"
    );

    const punch: ValidatedAgentPunch = {
      employeeCode,
      punchTime,
      direction: "in",
    };

    // Run two simultaneous ingestions for the identical punch
    const [p1, p2] = await Promise.all([
      ingestAndTrackRawPunches({
        deviceSerial: TEST_DEVICE_SERIAL,
        sourceTable: SOURCE_TABLE,
        punches: [punch],
      }),
      ingestAndTrackRawPunches({
        deviceSerial: TEST_DEVICE_SERIAL,
        sourceTable: SOURCE_TABLE,
        punches: [punch],
      }),
    ]);

    expect(p1.stored).toBe(1);
    expect(p2.stored).toBe(1);

    // One of them should have inserted or both handled it without error
    const jobRes = await pool.query(
      `SELECT version FROM public.attendance_processing_jobs
       WHERE employee_id = $1 AND work_date = '2026-10-21'`,
      [emp1Id]
    );
    expect(jobRes.rows.length).toBe(1);
    // Version is at most 2 (or 1 depending on interleaving) and row is valid
    expect(jobRes.rows[0].version).toBeGreaterThanOrEqual(1);
  });

  it("3. Identical batch replay leaves queue version unchanged", async () => {
    const punchTime1 = new Date("2026-10-22T03:30:00.000Z"); // 09:00 IST
    const punchTime2 = new Date("2026-10-22T11:30:00.000Z"); // 17:00 IST
    const employeeCode = `CODE_BATCH_${tracked.runId}`;

    await insertTrackedMapping(
      pool,
      emp1Id,
      employeeCode,
      TEST_DEVICE_SERIAL,
      "2026-10-01"
    );

    const punches: ValidatedAgentPunch[] = [
      { employeeCode, punchTime: punchTime1, direction: "in" },
      { employeeCode, punchTime: punchTime2, direction: "out" },
    ];

    // Initial ingestion
    await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL,
      sourceTable: SOURCE_TABLE,
      punches,
    });

    const v1Res = await pool.query(
      `SELECT version FROM public.attendance_processing_jobs
       WHERE employee_id = $1 AND work_date = '2026-10-22'`,
      [emp1Id]
    );
    const initialVersion = v1Res.rows[0].version;

    // Identical batch replay
    await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL,
      sourceTable: SOURCE_TABLE,
      punches,
    });

    const v2Res = await pool.query(
      `SELECT version FROM public.attendance_processing_jobs
       WHERE employee_id = $1 AND work_date = '2026-10-22'`,
      [emp1Id]
    );
    expect(v2Res.rows[0].version).toBe(initialVersion);
  });

  it("4. Duplicate replay preserves active PROCESSING claim and lease", async () => {
    const punchTime = new Date("2026-10-23T04:00:00.000Z");
    const employeeCode = `CODE_CLAIM_${tracked.runId}`;

    await insertTrackedMapping(
      pool,
      emp1Id,
      employeeCode,
      TEST_DEVICE_SERIAL,
      "2026-10-01"
    );

    const punch: ValidatedAgentPunch = {
      employeeCode,
      punchTime,
      direction: "in",
    };

    // Initial ingestion
    await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL,
      sourceTable: SOURCE_TABLE,
      punches: [punch],
    });

    // Simulate an active worker claim
    const claimToken = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";
    await pool.query(
      `UPDATE public.attendance_processing_jobs
       SET status = 'PROCESSING',
           claim_token = $1::uuid,
           claimed_at = CURRENT_TIMESTAMP,
           lease_expires_at = CURRENT_TIMESTAMP + INTERVAL '10 minutes'
       WHERE employee_id = $2 AND work_date = '2026-10-23'`,
      [claimToken, emp1Id]
    );

    // Duplicate replay
    await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL,
      sourceTable: SOURCE_TABLE,
      punches: [punch],
    });

    // Verify claim is untouched
    const checkRes = await pool.query(
      `SELECT status, claim_token, lease_expires_at, version
       FROM public.attendance_processing_jobs
       WHERE employee_id = $1 AND work_date = '2026-10-23'`,
      [emp1Id]
    );
    const row = checkRes.rows[0];
    expect(row.status).toBe("PROCESSING");
    expect(row.claim_token).toBe(claimToken);
    expect(row.lease_expires_at).not.toBeNull();
    expect(row.version).toBe(1);
  });

  it("5. New punch increments version once and preserves claim during PROCESSING", async () => {
    const punchTime1 = new Date("2026-10-24T03:00:00.000Z");
    const punchTime2 = new Date("2026-10-24T05:00:00.000Z");
    const employeeCode = `CODE_INCR_${tracked.runId}`;

    await insertTrackedMapping(
      pool,
      emp1Id,
      employeeCode,
      TEST_DEVICE_SERIAL,
      "2026-10-01"
    );

    // Punch 1 ingested
    await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL,
      sourceTable: SOURCE_TABLE,
      punches: [{ employeeCode, punchTime: punchTime1, direction: "in" }],
    });

    // Worker claims it
    const claimToken = "b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a22";
    await pool.query(
      `UPDATE public.attendance_processing_jobs
       SET status = 'PROCESSING',
           claim_token = $1::uuid,
           claimed_at = CURRENT_TIMESTAMP,
           lease_expires_at = CURRENT_TIMESTAMP + INTERVAL '10 minutes'
       WHERE employee_id = $2 AND work_date = '2026-10-24'`,
      [claimToken, emp1Id]
    );

    // Punch 2 (new punch) arrives while job is PROCESSING
    await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL,
      sourceTable: SOURCE_TABLE,
      punches: [{ employeeCode, punchTime: punchTime2, direction: "out" }],
    });

    // Version must bump to 2, status remains PROCESSING, claim token preserved
    const checkRes = await pool.query(
      `SELECT status, claim_token, version
       FROM public.attendance_processing_jobs
       WHERE employee_id = $1 AND work_date = '2026-10-24'`,
      [emp1Id]
    );
    expect(checkRes.rows[0].version).toBe(2);
    expect(checkRes.rows[0].status).toBe("PROCESSING");
    expect(checkRes.rows[0].claim_token).toBe(claimToken);
  });

  it("6. Mixed new and duplicate punches increment version exactly once per target", async () => {
    const punchTimeOld = new Date("2026-10-25T03:00:00.000Z");
    const punchTimeNew = new Date("2026-10-25T07:00:00.000Z");
    const employeeCode = `CODE_MIX_${tracked.runId}`;

    await insertTrackedMapping(
      pool,
      emp1Id,
      employeeCode,
      TEST_DEVICE_SERIAL,
      "2026-10-01"
    );

    // First punch stored
    await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL,
      sourceTable: SOURCE_TABLE,
      punches: [{ employeeCode, punchTime: punchTimeOld, direction: "in" }],
    });

    // Mixed batch: 1 duplicate (punchTimeOld) and 1 new (punchTimeNew)
    await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL,
      sourceTable: SOURCE_TABLE,
      punches: [
        { employeeCode, punchTime: punchTimeOld, direction: "in" },
        { employeeCode, punchTime: punchTimeNew, direction: "out" },
      ],
    });

    const checkRes = await pool.query(
      `SELECT version FROM public.attendance_processing_jobs
       WHERE employee_id = $1 AND work_date = '2026-10-25'`,
      [emp1Id]
    );
    // Version incremented exactly once from 1 to 2
    expect(checkRes.rows[0].version).toBe(2);
  });

  it("7. Duplicate-only replay can create a missing queue row at version 1", async () => {
    const punchTime = new Date("2026-10-26T04:00:00.000Z");
    const employeeCode = `CODE_MISS_${tracked.runId}`;

    await insertTrackedMapping(
      pool,
      emp1Id,
      employeeCode,
      TEST_DEVICE_SERIAL,
      "2026-10-01"
    );

    const punch: ValidatedAgentPunch = {
      employeeCode,
      punchTime,
      direction: "in",
    };

    // Initial ingestion
    await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL,
      sourceTable: SOURCE_TABLE,
      punches: [punch],
    });

    // Simulate accidental queue row deletion while raw staging row remains
    await pool.query(
      `DELETE FROM public.attendance_processing_jobs
       WHERE employee_id = $1 AND work_date = '2026-10-26'`,
      [emp1Id]
    );

    // Duplicate replay of the punch
    const res = await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL,
      sourceTable: SOURCE_TABLE,
      punches: [punch],
    });

    // Queue row safely recreated
    const checkRes = await pool.query(
      `SELECT status, version FROM public.attendance_processing_jobs
       WHERE employee_id = $1 AND work_date = '2026-10-26'`,
      [emp1Id]
    );
    expect(checkRes.rows.length).toBe(1);
    expect(checkRes.rows[0].status).toBe("PENDING");
    expect(checkRes.rows[0].version).toBe(1);
  });

  it("8. Mapping change between T and T-1 independently enqueues both employees", async () => {
    const punchTime = new Date("2026-10-27T04:00:00.000Z"); // T = 2026-10-27, T-1 = 2026-10-26
    const employeeCode = `CODE_TRANS_${tracked.runId}`;

    // On T-1 (2026-10-26), mapped to emp1Id
    // On T (2026-10-27), mapped to emp2Id
    await insertTrackedMapping(
      pool,
      emp1Id,
      employeeCode,
      TEST_DEVICE_SERIAL,
      "2026-10-01",
      "2026-10-26"
    );
    await insertTrackedMapping(
      pool,
      emp2Id,
      employeeCode,
      TEST_DEVICE_SERIAL,
      "2026-10-27",
      null
    );

    await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL,
      sourceTable: SOURCE_TABLE,
      punches: [{ employeeCode, punchTime, direction: "in" }],
    });

    // Check staging row employee_id: resolved for Date T -> emp2Id
    const stagingRes = await pool.query(
      `SELECT employee_id FROM attendance_machine_sqlserver_punches
       WHERE device_serial = $1 AND employee_code = $2`,
      [TEST_DEVICE_SERIAL, employeeCode]
    );
    expect(stagingRes.rows[0].employee_id).toBe(emp2Id);

    // Check queue jobs: emp1Id on 2026-10-26, emp2Id on 2026-10-27
    const q1 = await pool.query(
      `SELECT id FROM public.attendance_processing_jobs
       WHERE employee_id = $1 AND work_date = '2026-10-26'`,
      [emp1Id]
    );
    expect(q1.rows.length).toBe(1);

    const q2 = await pool.query(
      `SELECT id FROM public.attendance_processing_jobs
       WHERE employee_id = $1 AND work_date = '2026-10-27'`,
      [emp2Id]
    );
    expect(q2.rows.length).toBe(1);
  });

  it("9. Ambiguous mapping falls back safely to QUARANTINED unmapped queue job", async () => {
    const punchTime = new Date("2026-10-28T04:00:00.000Z");
    const employeeCode = `CODE_AMBIG_${tracked.runId}`;

    // Two active overlapping mappings for same code and device
    await insertTrackedMapping(
      pool,
      emp1Id,
      employeeCode,
      TEST_DEVICE_SERIAL,
      "2026-10-01"
    );
    await insertTrackedMapping(
      pool,
      emp2Id,
      employeeCode,
      TEST_DEVICE_SERIAL,
      "2026-10-15"
    );

    const res = await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL,
      sourceTable: SOURCE_TABLE,
      punches: [{ employeeCode, punchTime, direction: "in" }],
    });

    // Both T and T-1 are unmapped QUARANTINED
    expect(res.enqueuedJobs?.every((j) => j.status === "QUARANTINED")).toBe(true);
    expect(res.enqueuedJobs?.every((j) => j.employeeId === null)).toBe(true);

    const checkRes = await pool.query(
      `SELECT status, employee_id, device_serial, employee_code
       FROM public.attendance_processing_jobs
       WHERE device_serial = $1 AND employee_code = $2 AND work_date = '2026-10-28'`,
      [TEST_DEVICE_SERIAL, employeeCode]
    );
    expect(checkRes.rows[0].status).toBe("QUARANTINED");
    expect(checkRes.rows[0].employee_id).toBeNull();
  });

  it("10. Existing staging employee_id conflicts with newly resolved mapping and fails transaction safely", async () => {
    const punchTime = new Date("2026-10-29T04:00:00.000Z");
    const employeeCode = `CODE_CONF_${tracked.runId}`;

    // Initial mapping: emp1Id
    await insertTrackedMapping(
      pool,
      emp1Id,
      employeeCode,
      TEST_DEVICE_SERIAL,
      "2026-10-01"
    );

    // Initial punch stored with emp1Id
    await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL,
      sourceTable: SOURCE_TABLE,
      punches: [{ employeeCode, punchTime, direction: "in" }],
    });

    // Change mapping configuration on date T to emp2Id
    await pool.query(
      `UPDATE employee_attendance_machine_mappings
       SET employee_id = $1
       WHERE machine_user_id = $2 AND device_serial = $3`,
      [emp2Id, employeeCode, TEST_DEVICE_SERIAL]
    );

    // Replay of same punch now resolves to emp2Id, conflicting with stored emp1Id!
    await expect(
      ingestAndTrackRawPunches({
        deviceSerial: TEST_DEVICE_SERIAL,
        sourceTable: SOURCE_TABLE,
        punches: [{ employeeCode, punchTime, direction: "in" }],
      })
    ).rejects.toThrow(AttendanceMappingConflictError);

    // Verify transaction rollback: staging row was NOT overwritten with emp2Id!
    const stagingRes = await pool.query(
      `SELECT employee_id FROM attendance_machine_sqlserver_punches
       WHERE device_serial = $1 AND employee_code = $2`,
      [TEST_DEVICE_SERIAL, employeeCode]
    );
    expect(stagingRes.rows[0].employee_id).toBe(emp1Id);
  });

  it("11. Multiple devices syncing for one employee merge into a single mapped job", async () => {
    const punchTime = new Date("2026-10-30T04:00:00.000Z");
    const codeDev1 = `CODE_D1_${tracked.runId}`;
    const codeDev2 = `CODE_D2_${tracked.runId}`;

    // Both devices map to emp1Id
    await insertTrackedMapping(
      pool,
      emp1Id,
      codeDev1,
      TEST_DEVICE_SERIAL,
      "2026-10-01"
    );
    await insertTrackedMapping(
      pool,
      emp1Id,
      codeDev2,
      TEST_DEVICE_SERIAL_2,
      "2026-10-01"
    );

    // Sync from Device 1
    await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL,
      sourceTable: SOURCE_TABLE,
      punches: [{ employeeCode: codeDev1, punchTime, direction: "in" }],
    });

    // Sync from Device 2
    await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL_2,
      sourceTable: SOURCE_TABLE,
      punches: [{ employeeCode: codeDev2, punchTime, direction: "out" }],
    });

    // Exactly one mapped job for (emp1Id, '2026-10-30')
    const qRes = await pool.query(
      `SELECT id, version FROM public.attendance_processing_jobs
       WHERE employee_id = $1 AND work_date = '2026-10-30'`,
      [emp1Id]
    );
    expect(qRes.rows.length).toBe(1);
    expect(qRes.rows[0].version).toBe(2);
  });

  it("12. Overnight date enqueue: early morning punch (01:30 IST) enqueues T and T-1", async () => {
    // 2026-10-31 20:00:00 UTC = 2026-11-01 01:30:00 IST
    const punchTime = new Date("2026-10-31T20:00:00.000Z");
    const employeeCode = `CODE_NIGHT_${tracked.runId}`;

    await insertTrackedMapping(
      pool,
      emp1Id,
      employeeCode,
      TEST_DEVICE_SERIAL,
      "2026-10-01"
    );

    const res = await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL,
      sourceTable: SOURCE_TABLE,
      punches: [{ employeeCode, punchTime, direction: "in" }],
    });

    const dates = res.enqueuedJobs?.map((j) => j.workDate).sort();
    expect(dates).toEqual(["2026-10-31", "2026-11-01"]);
  });

  it("13. Atomic rollback on queue failure preserves database state", async () => {
    const punchTime = new Date("2026-11-02T04:00:00.000Z");
    const employeeCode = `CODE_RB_${tracked.runId}`;

    const client = await pool.connect();
    const originalQuery = client.query;
    let transactionActive = false;

    try {
      await client.query("BEGIN");
      transactionActive = true;

      // Replacement forwards all arguments, preserving both Promise and callback conventions
      (client as any).query = function (text: any, ...args: any[]) {
        if (typeof text === "string" && text.includes("attendance_processing_jobs")) {
          const simulatedError = new Error("Simulated queue constraint failure");
          const callback = typeof args[args.length - 1] === "function" ? args[args.length - 1] : null;
          if (callback) {
            return callback(simulatedError);
          }
          return Promise.reject(simulatedError);
        }
        return (originalQuery as any).apply(client, [text, ...args]);
      };

      await expect(
        ingestAndTrackRawPunches(
          {
            deviceSerial: TEST_DEVICE_SERIAL,
            sourceTable: SOURCE_TABLE,
            punches: [{ employeeCode, punchTime, direction: "in" }],
          },
          client
        )
      ).rejects.toThrow("Simulated queue constraint failure");

      await client.query("ROLLBACK");
      transactionActive = false;
    } finally {
      try {
        if (transactionActive) {
          await client.query("ROLLBACK");
          transactionActive = false;
        }
      } catch (rollbackErr) {
        console.error("Test 13 fallback rollback error:", rollbackErr);
      } finally {
        // Guaranteed restoration of original client.query before returning to the pool
        client.query = originalQuery;
        client.release();
      }
    }

    // Verify raw punch was NOT committed to database
    const checkRes = await pool.query(
      `SELECT id FROM attendance_machine_sqlserver_punches
       WHERE device_serial = $1 AND employee_code = $2`,
      [TEST_DEVICE_SERIAL, employeeCode]
    );
    expect(checkRes.rows.length).toBe(0);
  });

  it("14. Mapped terminal states (COMPLETED, FAILED, QUARANTINED) clear claim metadata and reset to PENDING upon new punch", async () => {
    const punchTimeInitial = new Date("2026-11-03T03:00:00.000Z");
    const punchTimeNew = new Date("2026-11-03T07:00:00.000Z");
    const employeeCode = `CODE_TERM_${tracked.runId}`;

    await insertTrackedMapping(
      pool,
      emp1Id,
      employeeCode,
      TEST_DEVICE_SERIAL,
      "2026-10-01"
    );

    // Ingest punch 1
    await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL,
      sourceTable: SOURCE_TABLE,
      punches: [{ employeeCode, punchTime: punchTimeInitial, direction: "in" }],
    });

    // Simulate COMPLETED with stale claim metadata left behind
    const staleClaimToken = "e0eebc99-9c0b-4ef8-bb6d-6bb9bd380a55";
    await pool.query(
      `UPDATE public.attendance_processing_jobs
       SET status = 'COMPLETED',
           claim_token = $1::uuid,
           claimed_at = CURRENT_TIMESTAMP - INTERVAL '1 hour',
           lease_expires_at = CURRENT_TIMESTAMP + INTERVAL '1 hour'
       WHERE employee_id = $2 AND work_date = '2026-11-03'`,
      [staleClaimToken, emp1Id]
    );

    // Ingest punch 2 (new punch for same target)
    await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL,
      sourceTable: SOURCE_TABLE,
      punches: [{ employeeCode, punchTime: punchTimeNew, direction: "out" }],
    });

    // Verify row transitioned to PENDING, version incremented, and ALL three claim fields were cleared to NULL
    const checkRes = await pool.query(
      `SELECT status, version, claim_token, claimed_at, lease_expires_at
       FROM public.attendance_processing_jobs
       WHERE employee_id = $1 AND work_date = '2026-11-03'`,
      [emp1Id]
    );
    const row = checkRes.rows[0];
    expect(row.status).toBe("PENDING");
    expect(row.version).toBe(2);
    expect(row.claim_token).toBeNull();
    expect(row.claimed_at).toBeNull();
    expect(row.lease_expires_at).toBeNull();
  });

  it("15. Mapped RETRY job preserves status, retry_count, and backoff lease_expires_at when new punch arrives", async () => {
    const punchTimeInitial = new Date("2026-11-04T03:00:00.000Z");
    const punchTimeNew = new Date("2026-11-04T08:00:00.000Z");
    const employeeCode = `CODE_RETRY_${tracked.runId}`;

    await insertTrackedMapping(
      pool,
      emp1Id,
      employeeCode,
      TEST_DEVICE_SERIAL,
      "2026-10-01"
    );

    // Ingest punch 1
    await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL,
      sourceTable: SOURCE_TABLE,
      punches: [{ employeeCode, punchTime: punchTimeInitial, direction: "in" }],
    });

    // Simulate worker failure setting RETRY with retry_count = 2 and future backoff lease_expires_at
    const futureBackoff = new Date(Date.now() + 15 * 60 * 1000);
    await pool.query(
      `UPDATE public.attendance_processing_jobs
       SET status = 'RETRY',
           retry_count = 2,
           claim_token = NULL,
           claimed_at = NULL,
           lease_expires_at = $1
       WHERE employee_id = $2 AND work_date = '2026-11-04'`,
      [futureBackoff, emp1Id]
    );

    // Ingest punch 2 (new punch)
    await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL,
      sourceTable: SOURCE_TABLE,
      punches: [{ employeeCode, punchTime: punchTimeNew, direction: "out" }],
    });

    // Verify RETRY status, retry_count, and backoff lease are preserved while version increments
    const checkRes = await pool.query(
      `SELECT status, version, retry_count, claim_token, lease_expires_at
       FROM public.attendance_processing_jobs
       WHERE employee_id = $1 AND work_date = '2026-11-04'`,
      [emp1Id]
    );
    const row = checkRes.rows[0];
    expect(row.status).toBe("RETRY");
    expect(row.version).toBe(2);
    expect(row.retry_count).toBe(2);
    expect(row.claim_token).toBeNull();
    expect(new Date(row.lease_expires_at).getTime()).toBeCloseTo(futureBackoff.getTime(), -3);
  });

  it("16. Unmapped QUARANTINED job clears claim fields to NULL when new punch arrives", async () => {
    const punchTimeInitial = new Date("2026-11-05T03:00:00.000Z");
    const punchTimeNew = new Date("2026-11-05T08:00:00.000Z");
    const employeeCode = `CODE_UNMAPPED_${tracked.runId}`;

    // Ingest punch 1 (unmapped)
    await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL,
      sourceTable: SOURCE_TABLE,
      punches: [{ employeeCode, punchTime: punchTimeInitial, direction: "in" }],
    });

    // Simulate stale claim data on unmapped job
    const staleClaimToken = "f0eebc99-9c0b-4ef8-bb6d-6bb9bd380a66";
    await pool.query(
      `UPDATE public.attendance_processing_jobs
       SET claim_token = $1::uuid,
           claimed_at = CURRENT_TIMESTAMP,
           lease_expires_at = CURRENT_TIMESTAMP + INTERVAL '10 minutes'
       WHERE device_serial = $2 AND employee_code = $3 AND work_date = '2026-11-05' AND employee_id IS NULL`,
      [staleClaimToken, TEST_DEVICE_SERIAL, employeeCode]
    );

    // Ingest punch 2 (new punch for unmapped employee)
    await ingestAndTrackRawPunches({
      deviceSerial: TEST_DEVICE_SERIAL,
      sourceTable: SOURCE_TABLE,
      punches: [{ employeeCode, punchTime: punchTimeNew, direction: "out" }],
    });

    // Verify remains QUARANTINED, version increments, and claim fields are explicitly reset to NULL
    const checkRes = await pool.query(
      `SELECT status, version, claim_token, claimed_at, lease_expires_at
       FROM public.attendance_processing_jobs
       WHERE device_serial = $1 AND employee_code = $2 AND work_date = '2026-11-05' AND employee_id IS NULL`,
      [TEST_DEVICE_SERIAL, employeeCode]
    );
    const row = checkRes.rows[0];
    expect(row.status).toBe("QUARANTINED");
    expect(row.version).toBe(2);
    expect(row.claim_token).toBeNull();
    expect(row.claimed_at).toBeNull();
    expect(row.lease_expires_at).toBeNull();
  });
});
