import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import { Pool } from "pg";
import {
  createIntegrationTestPool,
  verifyIntegrationDatabasePreflight,
} from "./testDbConfig";
import {
  assignTestDailyDuty,
  cleanupTrackedFixtures,
  createEmptyTrackedFixtures,
  createTestDepartment,
  createTestEmployee,
  createTestShift,
  createTestUser,
  generateRunId,
  type TrackedFixtures,
} from "./fixtureTracker";
import {
  processClaimedJob,
  type ClaimedAttendanceJob,
} from "../../src/services/attendanceMachine/attendanceQueueWorker.service";
import { requeueQuarantinedAttendanceJobs } from "../../src/services/attendanceMachine/attendanceQueue.service";
import { syncAttendanceToDatabaseWithClient } from "../../src/services/attendanceMachine/attendanceSync.service";
import { assignDailyDuty } from "../../src/controllers/dailyDuty.controller";
import { bulkMarkAttendance } from "../../src/controllers/attendance.controller";

let activeIntegrationPool: Pool | null = null;

vi.mock("../../src/config/db", () => ({
  default: new Proxy(
    {},
    {
      get(_target, prop) {
        if (!activeIntegrationPool) {
          throw new Error(
            "FATAL: Attempted DB access before integration pool initialization.",
          );
        }
        return (activeIntegrationPool as any)[prop];
      },
    },
  ),
  __esModule: true,
}));

function makeMockRes() {
  const status = vi.fn().mockReturnThis();
  const json = vi.fn().mockReturnThis();
  return { status, json } as unknown as Response & {
    status: ReturnType<typeof vi.fn>;
    json: ReturnType<typeof vi.fn>;
  };
}

describe("Phase 1 Concurrency & Migration 009 Integration (Local PostgreSQL)", () => {
  let pool: Pool | undefined;
  let tracked: TrackedFixtures | undefined;
  let deptId: number;
  let shift1Id: number;
  let shift2Id: number;
  let empOverlapId: number;
  let empPayrollId: number;
  let adminUserId: number;

  beforeAll(async () => {
    pool = createIntegrationTestPool();
    const preflight = await verifyIntegrationDatabasePreflight(pool);
    expect(preflight.currentDatabase).toBe(
      process.env.MIGRATOR_DB_NAME || process.env.TEST_DB_NAME
    );
    activeIntegrationPool = pool;

    const runId = generateRunId();
    tracked = createEmptyTrackedFixtures(runId);

    deptId = await createTestDepartment(pool, tracked, `Dept_${runId}`);
    shift1Id = await createTestShift(pool, tracked, `Day_${runId}`, "09:00:00", "17:00:00", 8);
    shift2Id = await createTestShift(pool, tracked, `Evening_${runId}`, "14:00:00", "22:00:00", 8);
    empOverlapId = await createTestEmployee(pool, tracked, `OVL_${runId}`, "Overlap Emp", deptId);
    empPayrollId = await createTestEmployee(pool, tracked, `PAY_${runId}`, "Payroll Emp", deptId);

    const adminUser = await createTestUser(pool, tracked, `admin_${runId}`, "ADMIN", null);
    adminUserId = adminUser.id;
  });

  afterAll(async () => {
    try {
      if (pool && tracked) {
        await cleanupTrackedFixtures(pool, tracked);
      }
    } finally {
      activeIntegrationPool = null;
      if (pool) {
        await pool.end();
      }
    }
  });

  it("enforces Migration 009 shift and assignment constraints", async () => {
    const db = pool!;
    const currentTracked = tracked!;

    const expectRejectedInsert = async (
      sql: string,
      params: unknown[],
      expectedCode: string,
    ) => {
      const client = await db.connect();
      try {
        await client.query("BEGIN");
        try {
          await expect(client.query(sql, params)).rejects.toMatchObject({
            code: expectedCode,
          });
        } finally {
          await client.query("ROLLBACK").catch(() => undefined);
        }
      } finally {
        client.release();
      }
    };

    // 1. Duplicate normalized shift name rejected (23505)
    await expectRejectedInsert(
      `INSERT INTO shifts (shift_name, start_time, end_time, required_hours) VALUES ($1, '09:00', '17:00', 8)`,
      [`  day_${currentTracked.runId.toLowerCase()}  `],
      "23505",
    );

    // 2. Empty/whitespace shift_name rejected (23514)
    await expectRejectedInsert(
      `INSERT INTO shifts (shift_name, start_time, end_time, required_hours) VALUES ('   ', '09:00', '17:00', 8)`,
      [],
      "23514",
    );

    // 3. Invalid required_hours (NULL / <= 0) and negative/NULL grace_minutes rejected
    await expectRejectedInsert(
      `INSERT INTO shifts (shift_name, start_time, end_time, required_hours) VALUES ($1, '09:00', '17:00', NULL)`,
      [`NullReq_${currentTracked.runId}`],
      "23502",
    );

    await expectRejectedInsert(
      `INSERT INTO shifts (shift_name, start_time, end_time, required_hours) VALUES ($1, '09:00', '17:00', 0)`,
      [`ZeroReq_${currentTracked.runId}`],
      "23514",
    );

    await expectRejectedInsert(
      `INSERT INTO shifts (shift_name, start_time, end_time, grace_minutes, required_hours) VALUES ($1, '09:00', '17:00', -5, 8)`,
      [`NegGrace_${currentTracked.runId}`],
      "23514",
    );

    await expectRejectedInsert(
      `INSERT INTO shifts (shift_name, start_time, end_time, grace_minutes, required_hours) VALUES ($1, '09:00', '17:00', NULL, 8)`,
      [`NullGrace_${currentTracked.runId}`],
      "23502",
    );

    // 4. Inverted employee_shift_assignments dates rejected (23514)
    await expectRejectedInsert(
      `INSERT INTO employee_shift_assignments (employee_id, shift_id, effective_from, effective_to)
       VALUES ($1, $2, '2026-12-10', '2026-12-05')`,
      [empOverlapId, shift1Id],
      "23514",
    );
  });

  it("prevents concurrent overlapping shift assignments under READ COMMITTED", async () => {
    const db = pool!;
    const currentTracked = tracked!;

    const mechanismRes = await db.query<{ kind: string }>(
      `
      SELECT 'constraint' AS kind FROM pg_constraint WHERE conname = 'excl_emp_shift_assign_no_overlap'
      UNION ALL
      SELECT 'trigger' AS kind FROM pg_trigger WHERE tgname = 'trg_prevent_shift_assignment_overlap' AND NOT tgisinternal
      `,
    );
    expect(mechanismRes.rows.length).toBe(1);

    const c1 = await db.connect();
    const c2 = await db.connect();
    let c1Committed = false;

    try {
      await c1.query("BEGIN");
      const r1 = await c1.query<{ id: number }>(
        `INSERT INTO employee_shift_assignments (employee_id, shift_id, effective_from, effective_to)
         VALUES ($1, $2, '2026-12-01', '2026-12-20')
         RETURNING id`,
        [empOverlapId, shift1Id],
      );
      currentTracked.shiftAssignmentIds.push(r1.rows[0].id);

      await c2.query("BEGIN");
      const c2Promise = c2
        .query<{ id: number }>(
          `INSERT INTO employee_shift_assignments (employee_id, shift_id, effective_from, effective_to)
           VALUES ($1, $2, '2026-12-10', NULL)
           RETURNING id`,
          [empOverlapId, shift2Id],
        )
        .then(
          (res) => ({ ok: true as const, id: res.rows[0].id }),
          (err: any) => ({ ok: false as const, code: err?.code }),
        );

      // Give c2 time to reach the lock/index conflict before c1 commits
      await new Promise((r) => setTimeout(r, 100));
      await c1.query("COMMIT");
      c1Committed = true;

      const c2Result = await c2Promise;
      await c2.query("ROLLBACK");

      expect(c2Result.ok).toBe(false);
      if (!c2Result.ok) {
        expect(c2Result.code).toBe("23P01");
      }
    } finally {
      if (!c1Committed) {
        await c1.query("ROLLBACK").catch(() => { });
      }
      c1.release();
      c2.release();
    }
  });

  it("serializes competing payroll finalization and attendance worker Transaction 2, then blocks writes and requeue on FINALIZED payroll", async () => {
    const db = pool!;
    const currentTracked = tracked!;

    await assignTestDailyDuty(db, currentTracked, empPayrollId, shift1Id, "2026-12-10");

    // Seed GENERATED payroll for 2026-12
    const payrollRes = await db.query<{ id: number }>(
      `INSERT INTO payroll (employee_id, payroll_month, payroll_year, status, gross_salary, net_salary)
       VALUES ($1, 12, 2026, 'GENERATED', 30000, 30000)
       RETURNING id`,
      [empPayrollId],
    );
    currentTracked.payrollIds.push(payrollRes.rows[0].id);

    // Seed raw punches and claimed PROCESSING job for 2026-12-10
    const p1 = await db.query<{ id: number }>(
      `INSERT INTO attendance_machine_sqlserver_punches
         (employee_id, employee_code, device_serial, source_table, source_record_key, punch_time, direction)
       VALUES
         ($1, $2, 'INT_DEV_1', 'dbo.Atten', $3, '2026-12-10T09:00:00+05:30', 'in'),
         ($1, $2, 'INT_DEV_1', 'dbo.Atten', $4, '2026-12-10T17:00:00+05:30', 'out')
       RETURNING id`,
      [
        empPayrollId,
        `PAY_${currentTracked.runId}`,
        `PAY_${currentTracked.runId}|2026-12-10T03:30:00.000Z`,
        `PAY_${currentTracked.runId}|2026-12-10T11:30:00.000Z`,
      ],
    );
    for (const r of p1.rows) currentTracked.rawPunchIds!.push(r.id);

    const claimToken = "11111111-1111-4111-8111-111111111111";
    const jobRes = await db.query<{ id: number }>(
      `INSERT INTO attendance_processing_jobs
         (employee_id, work_date, status, version, retry_count, claim_token, claimed_at, lease_expires_at)
       VALUES ($1, '2026-12-10', 'PROCESSING', 1, 0, $2::uuid, NOW(), NOW() + INTERVAL '5 minutes')
       RETURNING id`,
      [empPayrollId, claimToken],
    );
    const jobId = jobRes.rows[0].id;
    currentTracked.attendanceJobIds.push(jobId);

    const claimedJob: ClaimedAttendanceJob = {
      id: jobId,
      employeeId: empPayrollId,
      workDate: "2026-12-10",
      version: 1,
      retryCount: 0,
      claimToken,
      claimedAt: new Date(),
      leaseExpiresAt: new Date(Date.now() + 300_000),
    };

    // Connection 1 simulates finalizePayroll holding canonical advisory lock + payroll row lock
    const c1 = await db.connect();
    let workerSettledWhileLocked = false;
    try {
      await c1.query("BEGIN");
      await c1.query("SELECT pg_advisory_xact_lock($1, $2)", [empPayrollId, 202612]);
      await c1.query(
        `SELECT id FROM payroll WHERE employee_id = $1 AND payroll_year = 2026 AND payroll_month = 12 FOR UPDATE`,
        [empPayrollId],
      );

      const workerPromise = processClaimedJob(claimedJob, db).then((res) => {
        workerSettledWhileLocked = true;
        return res;
      });

      await new Promise((r) => setTimeout(r, 150));
      expect(workerSettledWhileLocked).toBe(false);

      // Finalize payroll and commit -> worker unblocks and must quarantine without writing attendance
      await c1.query(
        `UPDATE payroll SET status = 'FINALIZED' WHERE employee_id = $1 AND payroll_year = 2026 AND payroll_month = 12`,
        [empPayrollId],
      );
      await c1.query("COMMIT");

      const workerResult = await workerPromise;
      expect(workerResult.outcome).toBe("QUARANTINED");
    } finally {
      c1.release();
    }

    const attCheck = await db.query(
      `SELECT id FROM attendance WHERE employee_id = $1 AND attendance_date = '2026-12-10'`,
      [empPayrollId],
    );
    expect(attCheck.rows).toHaveLength(0);

    // Requeue must skip FINALIZED payroll
    const requeueRes = await requeueQuarantinedAttendanceJobs(
      {
        startDate: "2026-12-01",
        endDate: "2026-12-15",
        employeeId: empPayrollId,
        adminUserId,
      },
      db,
    );
    expect(requeueRes.requeued).toBe(0);
    expect(requeueRes.skipped_finalized).toBe(1);

    // syncAttendanceToDatabaseWithClient with enforcePayrollLock rejects FINALIZED payroll
    const syncClient = await db.connect();
    try {
      await syncClient.query("BEGIN");
      const syncRes = await syncAttendanceToDatabaseWithClient(
        syncClient,
        [
          {
            employeeId: empPayrollId,
            employeeCode: `PAY_${currentTracked.runId}`,
            employeeName: "Payroll Emp",
            machineUserId: `PAY_${currentTracked.runId}`,
            workDate: "2026-12-10",
            checkIn: "2026-12-10T09:00:00+05:30",
            checkOut: "2026-12-10T17:00:00+05:30",
            totalHours: 8,
            overtimeHours: 0,
            requiredHours: 8,
            attendanceStatus: "PRESENT",
            processingStatus: "PROCESSED",
            message: "Test punch",
          },
        ],
        { enforcePayrollLock: true },
      );
      await syncClient.query("ROLLBACK");
      expect(syncRes.errors).toBe(1);
    } finally {
      syncClient.release();
    }

    // Daily duty & bulk attendance controller writes return 409 on FINALIZED payroll
    const dutyRes = makeMockRes();
    await assignDailyDuty(
      {
        body: { employee_id: empPayrollId, shift_id: shift2Id, duty_date: "2026-12-10" },
        user: { id: adminUserId, role: "ADMIN" },
        params: {},
        query: {},
      } as unknown as Request,
      dutyRes,
    );
    expect(dutyRes.status).toHaveBeenCalledWith(409);

    const bulkRes = makeMockRes();
    await bulkMarkAttendance(
      {
        body: {
          attendance_date: "2026-12-10",
          records: [{ employee_id: empPayrollId, status: "PRESENT" }],
        },
        user: { id: adminUserId, role: "ADMIN" },
      } as unknown as Request,
      bulkRes,
    );
    expect(bulkRes.status).toHaveBeenCalledWith(409);
  });
});
