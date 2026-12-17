import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import request from "supertest";
import { Pool } from "pg";
import {
  createIntegrationTestPool,
  verifyIntegrationDatabasePreflight,
} from "./testDbConfig";
import {
  createEmptyTrackedFixtures,
  generateRunId,
  createTestDepartment,
  createTestEmployee,
  createTestUser,
  generateTestAuthToken,
  createTestAttendance,
  createTestSalaryStructure,
  createTestAttendanceProcessingJob,
  trackGeneratedPayroll,
  cleanupTrackedFixtures,
  createTestShift,
  assignTestShift,
  createTestEmployeeCategory,
  assignTestEmployeeCategory,
  type TrackedFixtures,
} from "./fixtureTracker";

// Dynamic active integration pool reference for top-level Vitest mocking
let activeIntegrationPool: Pool | null = null;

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

import app from "../../src/app";

// Safety Guard: Require explicit opt-in environment variable.
const isPayrollIntegrationOptIn =
  process.env.RUN_LOCAL_PAYROLL_INTEGRATION_TESTS === "true";

function getCurrentIstDateParts(): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(new Date());

  return {
    year: Number(parts.find((p) => p.type === "year")?.value),
    month: Number(parts.find((p) => p.type === "month")?.value),
    day: Number(parts.find((p) => p.type === "day")?.value),
  };
}

function formatIsoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

async function setEmployeesStatus(
  pool: Pool,
  employeeIds: number[],
  status: "ACTIVE" | "INACTIVE"
): Promise<void> {
  if (employeeIds.length === 0) return;
  await pool.query(
    `UPDATE employees SET status = $1 WHERE id = ANY($2::int[])`,
    [status, employeeIds]
  );
}

async function setEmployeeDates(
  pool: Pool,
  employeeId: number,
  joiningDate: string | null,
  leavingDate: string | null
): Promise<void> {
  await pool.query(
    `UPDATE employees SET joining_date = $1, leaving_date = $2 WHERE id = $3`,
    [joiningDate, leavingDate, employeeId]
  );
}

describe.skipIf(!isPayrollIntegrationOptIn)(
  "Payroll PostgreSQL Integration Tests (Local PostgreSQL)",
  () => {
    let testPool: Pool | null = null;
    let preflightPassed = false;
    let tracked: TrackedFixtures;
    let RUN_ID: string;

    function getPool(): Pool {
      if (!testPool) {
        throw new Error("Integration test pool is not initialized.");
      }
      return testPool;
    }

    let deptId: number;
    let adminUser: {
      id: number;
      username: string;
      role: string;
      employee_id: number | null;
      token_version: number;
    };
    let adminToken: string;

    // Stage 1 employees (Historical month 2026-01)
    let empCleanId: number;
    let empAdjustId: number;
    let empMissingId: number;
    let empConflictId: number;
    let empQueueId: number;

    let empCleanToken: string;
    let empAdjustToken: string;

    let empCleanPayrollId: number;
    let empAdjustPayrollId: number;
    let empAdjustAdjustmentId: number;

    const HIST_MONTH = 1;
    const HIST_YEAR = 2026;

    beforeAll(async () => {
      const pool = createIntegrationTestPool();
      testPool = pool;
      activeIntegrationPool = pool;

      const preflight = await verifyIntegrationDatabasePreflight(pool);
      expect(preflight.currentDatabase.endsWith("_test")).toBe(true);
      preflightPassed = true;

      // Abort safely if dedicated test database already contains unrelated employees
      const existingEmployeesRes = await pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM employees`
      );
      if (Number(existingEmployeesRes.rows[0]?.count ?? 0) !== 0) {
        throw new Error(
          `ABORT: Dedicated integration test database must have 0 pre-existing employees, found ${existingEmployeesRes.rows[0]?.count}.`
        );
      }

      RUN_ID = generateRunId();
      tracked = createEmptyTrackedFixtures(RUN_ID);

      deptId = await createTestDepartment(pool, tracked, `${RUN_ID}_PAYROLL_DEPT`);

      adminUser = await createTestUser(
        pool,
        tracked,
        `${RUN_ID}_payroll_admin`,
        "ADMIN",
        null
      );
      adminToken = generateTestAuthToken(adminUser);

      // Stage 1 employees (ACTIVE for historical month 2026-01 generation)
      empCleanId = await createTestEmployee(
        pool,
        tracked,
        `${RUN_ID}_EMP_CLEAN`,
        "Payroll Clean Employee",
        deptId
      );
      await setEmployeeDates(pool, empCleanId, "2025-01-01", null);

      empAdjustId = await createTestEmployee(
        pool,
        tracked,
        `${RUN_ID}_EMP_ADJ`,
        "Payroll Adjustment Employee",
        deptId
      );
      await setEmployeeDates(pool, empAdjustId, "2025-01-01", null);

      empMissingId = await createTestEmployee(
        pool,
        tracked,
        `${RUN_ID}_EMP_MISS`,
        "Payroll Missing Checkout Employee",
        deptId
      );
      await setEmployeeDates(pool, empMissingId, "2025-01-01", null);

      empConflictId = await createTestEmployee(
        pool,
        tracked,
        `${RUN_ID}_EMP_CONF`,
        "Payroll Conflict Employee",
        deptId
      );
      await setEmployeeDates(pool, empConflictId, "2025-01-01", null);

      empQueueId = await createTestEmployee(
        pool,
        tracked,
        `${RUN_ID}_EMP_QUEUE`,
        "Payroll Queue Employee",
        deptId
      );
      await setEmployeeDates(pool, empQueueId, "2025-01-01", null);

      // Employee users for salary slip authorization tests
      const empCleanUser = await createTestUser(
        pool,
        tracked,
        `${RUN_ID}_emp_clean`,
        "EMPLOYEE",
        empCleanId
      );
      empCleanToken = generateTestAuthToken(empCleanUser);

      const empAdjustUser = await createTestUser(
        pool,
        tracked,
        `${RUN_ID}_emp_adj`,
        "EMPLOYEE",
        empAdjustId
      );
      empAdjustToken = generateTestAuthToken(empAdjustUser);

      // Salary structures for Stage 1 employees (effective before 2026-01-31)
      for (const empId of [empCleanId, empAdjustId, empMissingId, empConflictId, empQueueId]) {
        await createTestSalaryStructure(pool, tracked, {
          employeeId: empId,
          basicSalary: 31000,
          hra: 6200,
          allowance: 3100,
          pf: 0,
          pt: 0,
          lic: 0,
          deduction: 0,
          effectiveFrom: "2025-01-01",
        });
      }

      // Attendance for empCleanId: 1 PRESENT (8h OT), 1 HALF_DAY (30m fine), 1 PAID_LEAVE = 2.5 payable days
      await createTestAttendance(pool, tracked, {
        employeeId: empCleanId,
        attendanceDate: "2026-01-01",
        status: "PRESENT",
        overtimeHours: 8,
        fineMinutes: 0,
      });
      await createTestAttendance(pool, tracked, {
        employeeId: empCleanId,
        attendanceDate: "2026-01-02",
        status: "HALF_DAY",
        overtimeHours: 0,
        fineMinutes: 30,
      });
      await createTestAttendance(pool, tracked, {
        employeeId: empCleanId,
        attendanceDate: "2026-01-03",
        status: "PAID_LEAVE",
        overtimeHours: 0,
        fineMinutes: 0,
      });

      // Attendance for empAdjustId: 2 PRESENT days
      await createTestAttendance(pool, tracked, {
        employeeId: empAdjustId,
        attendanceDate: "2026-01-01",
        status: "PRESENT",
      });
      await createTestAttendance(pool, tracked, {
        employeeId: empAdjustId,
        attendanceDate: "2026-01-02",
        status: "PRESENT",
      });

      // Attendance for empMissingId: 1 PRESENT + 1 MISSING_CHECKOUT (0 payable credit at generation, blocks finalization)
      await createTestAttendance(pool, tracked, {
        employeeId: empMissingId,
        attendanceDate: "2026-01-01",
        status: "PRESENT",
      });
      await createTestAttendance(pool, tracked, {
        employeeId: empMissingId,
        attendanceDate: "2026-01-02",
        status: "MISSING_CHECKOUT",
      });

      // Attendance for empConflictId: 1 PRESENT with machine conflict
      await createTestAttendance(pool, tracked, {
        employeeId: empConflictId,
        attendanceDate: "2026-01-01",
        status: "PRESENT",
        hasMachineConflict: true,
        conflictDetails: "Integration test machine conflict",
      });

      // Attendance for empQueueId: 1 clean PRESENT + queue job
      await createTestAttendance(pool, tracked, {
        employeeId: empQueueId,
        attendanceDate: "2026-01-01",
        status: "PRESENT",
      });
      await createTestAttendanceProcessingJob(pool, tracked, {
        employeeId: empQueueId,
        workDate: "2026-01-01",
        status: "PENDING",
        lastError: null,
      });

            // Overtime eligibility fixtures for the clean payroll employee.
      const overtimeShiftId = await createTestShift(
        pool,
        tracked,
        `${RUN_ID}_OVERTIME_SHIFT`,
        "09:00:00",
        "17:00:00",
        8
      );

      await pool.query(
        `UPDATE shifts SET overtime_allowed = TRUE WHERE id = $1`,
        [overtimeShiftId]
      );

      await assignTestShift(
        pool,
        tracked,
        empCleanId,
        overtimeShiftId,
        "2025-01-01"
      );

      const overtimeCategoryId = await createTestEmployeeCategory(
        pool,
        tracked,
        `${RUN_ID}_OT_ELIGIBLE`,
        `${RUN_ID} Overtime Eligible`,
        true
      );

      await assignTestEmployeeCategory(
        pool,
        tracked,
        empCleanId,
        overtimeCategoryId,
        "2025-01-01",
        adminUser.id
      );
    });



    afterAll(async () => {
      try {
        if (preflightPassed && testPool && tracked) {
          await cleanupTrackedFixtures(testPool, tracked);
        }
      } finally {
        activeIntegrationPool = null;
        if (testPool) {
          await testPool.end();
        }
      }
    });

    describe("A. Payroll Generation (Historical Batch & Validations)", () => {
      it("A1. Generates payroll for historical completed month with single salary structure and MISSING_CHECKOUT as 0 payable", async () => {
        const pool = getPool();
        const res = await request(app)
          .post("/api/payroll/generate")
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ month: HIST_MONTH, year: HIST_YEAR });

        // Track immediately before assertions
        for (const empId of [empCleanId, empAdjustId, empMissingId, empConflictId, empQueueId]) {
          await trackGeneratedPayroll(pool, tracked, empId, HIST_MONTH, HIST_YEAR);
        }

        expect(res.status).toBe(201);
        expect(res.body.success).toBe(true);
        expect(res.body.generatedCount).toBe(5);

        const cleanRowRes = await pool.query(
          `SELECT * FROM payroll WHERE employee_id = $1 AND payroll_month = $2 AND payroll_year = $3`,
          [empCleanId, HIST_MONTH, HIST_YEAR]
        );
        expect(cleanRowRes.rows.length).toBe(1);
        const cleanRow = cleanRowRes.rows[0];
        empCleanPayrollId = cleanRow.id;

        expect(cleanRow.status).toBe("GENERATED");
        expect(Number(cleanRow.payable_days)).toBe(2.5);
        expect(Number(cleanRow.earned_basic)).toBe(2500);
        expect(Number(cleanRow.earned_hra)).toBe(500);
        expect(Number(cleanRow.earned_allowance)).toBe(250);
        expect(Number(cleanRow.system_overtime)).toBe(1000);
        expect(Number(cleanRow.system_fine)).toBe(0);
        expect(Number(cleanRow.total_earnings)).toBe(4250);
        expect(Number(cleanRow.total_deductions)).toBe(0);
        expect(Number(cleanRow.net_salary)).toBe(4250);

        // Verify MISSING_CHECKOUT employee generated with only 1 payable day (MISSING_CHECKOUT = 0)
        const missingRowRes = await pool.query(
          `SELECT * FROM payroll WHERE employee_id = $1 AND payroll_month = $2 AND payroll_year = $3`,
          [empMissingId, HIST_MONTH, HIST_YEAR]
        );
        expect(missingRowRes.rows.length).toBe(1);
        expect(Number(missingRowRes.rows[0].payable_days)).toBe(1);

                const adjustPayrollRes = await pool.query(
          `SELECT id FROM payroll
           WHERE employee_id = $1
             AND payroll_month = $2
             AND payroll_year = $3`,
          [empAdjustId, HIST_MONTH, HIST_YEAR]
        );

        expect(adjustPayrollRes.rows.length).toBe(1);
        empAdjustPayrollId = adjustPayrollRes.rows[0].id;
      });

      it("A2. Skips duplicate payroll generation without overwriting existing records", async () => {
        const res = await request(app)
          .post("/api/payroll/generate")
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ month: HIST_MONTH, year: HIST_YEAR });

        expect(res.status).toBe(400);
        expect(res.body.success).toBe(false);
        expect(res.body.skippedEmployees).toHaveLength(5);
      });

      it("A3. Rejects historical completed month when cutoff_date is supplied", async () => {
        const res = await request(app)
          .post("/api/payroll/generate")
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ month: HIST_MONTH, year: HIST_YEAR, cutoff_date: "2026-01-15" });

        expect(res.status).toBe(400);
        expect(res.body.success).toBe(false);
      });

      it("A4. Rejects current ongoing month without cutoff_date", async () => {
        const { year, month } = getCurrentIstDateParts();
        const res = await request(app)
          .post("/api/payroll/generate")
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ month, year });

        expect(res.status).toBe(400);
        expect(res.body.success).toBe(false);
      });

      it("A5. Rejects invalid cutoff_date and future cutoff_date / future month", async () => {
        const { year, month, day } = getCurrentIstDateParts();

        const invalidRes = await request(app)
          .post("/api/payroll/generate")
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ month, year, cutoff_date: "2026-99-99" });
        expect(invalidRes.status).toBe(400);

        const futureMonthRes = await request(app)
          .post("/api/payroll/generate")
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ month: 12, year: 2099 });
        expect(futureMonthRes.status).toBe(400);

        const daysInCurrentMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
        if (day < daysInCurrentMonth) {
          const futureCutoffRes = await request(app)
            .post("/api/payroll/generate")
            .set("Authorization", `Bearer ${adminToken}`)
            .send({ month, year, cutoff_date: formatIsoDate(year, month, day + 1) });
          expect(futureCutoffRes.status).toBe(400);
        }
      });
    });

    describe("B. Payroll Adjustments and Recalculation", () => {
      it("B1. Creates and updates payroll adjustment and recalculates while keeping attendance frozen", async () => {
        const pool = getPool();
        const createRes = await request(app)
          .post("/api/payroll-adjustments")
          .set("Authorization", `Bearer ${adminToken}`)
          .send({
            employee_id: empAdjustId,
            payroll_month: HIST_MONTH,
            payroll_year: HIST_YEAR,
            electricity_bill: 100,
            advance_amount: 300,
            bonus: 500,
            special_allowance: 200,
            remarks: "Initial integration adjustment",
          });

        expect(createRes.status).toBe(201);
        expect(createRes.body.success).toBe(true);
        empAdjustAdjustmentId = createRes.body.data.id;
        tracked.payrollAdjustmentIds.push(empAdjustAdjustmentId);

        const updateRes = await request(app)
          .put(`/api/payroll-adjustments/${empAdjustAdjustmentId}`)
          .set("Authorization", `Bearer ${adminToken}`)
          .send({
            electricity_bill: 100,
            advance_amount: 400,
            bonus: 800,
            special_allowance: 200,
            remarks: "Updated integration adjustment",
          });

        expect(updateRes.status).toBe(200);
        expect(updateRes.body.success).toBe(true);

        const beforeRecalc = (
          await pool.query(`SELECT * FROM payroll WHERE id = $1`, [empAdjustPayrollId])
        ).rows[0];

        const recalcRes = await request(app)
          .post("/api/payroll/recalculate")
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ employee_id: empAdjustId, month: HIST_MONTH, year: HIST_YEAR });

        expect(recalcRes.status).toBe(200);
        expect(recalcRes.body.success).toBe(true);

        const afterRecalc = (
          await pool.query(`SELECT * FROM payroll WHERE id = $1`, [empAdjustPayrollId])
        ).rows[0];

        // Frozen attendance & generation-time salary fields must remain unchanged
        expect(Number(afterRecalc.present_days)).toBe(Number(beforeRecalc.present_days));
        expect(Number(afterRecalc.half_days)).toBe(Number(beforeRecalc.half_days));
        expect(Number(afterRecalc.paid_leaves)).toBe(Number(beforeRecalc.paid_leaves));
        expect(Number(afterRecalc.payable_days)).toBe(Number(beforeRecalc.payable_days));
        expect(Number(afterRecalc.overtime_hours)).toBe(Number(beforeRecalc.overtime_hours));
        expect(Number(afterRecalc.fine_minutes)).toBe(Number(beforeRecalc.fine_minutes));
        expect(Number(afterRecalc.earned_basic)).toBe(Number(beforeRecalc.earned_basic));
        expect(Number(afterRecalc.earned_hra)).toBe(Number(beforeRecalc.earned_hra));
        expect(Number(afterRecalc.earned_allowance)).toBe(Number(beforeRecalc.earned_allowance));

        // Adjustment values reflected in payroll
        expect(Number(afterRecalc.bonus)).toBe(800);
        expect(Number(afterRecalc.advance_amount)).toBe(400);
        expect(Number(afterRecalc.net_salary)).toBe(
          Number(beforeRecalc.earned_basic) +
            Number(beforeRecalc.earned_hra) +
            Number(beforeRecalc.earned_allowance) +
            800 +
            200 -
            100 -
            400
        );
      });

      it("B2. Returns 404 when recalculating a missing payroll record", async () => {
        const res = await request(app)
          .post("/api/payroll/recalculate")
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ employee_id: empAdjustId, month: 12, year: 2020 });

        expect(res.status).toBe(404);
        expect(res.body.success).toBe(false);
      });
    });

    describe("C. Attendance Holds, Isolation, and Finalization", () => {
      it("C1. Blocks finalization on MISSING_CHECKOUT and machine conflict", async () => {
        const missingRes = await request(app)
          .post("/api/payroll/finalize")
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ employee_id: empMissingId, month: HIST_MONTH, year: HIST_YEAR });

        expect(missingRes.status).toBe(409);
        expect(missingRes.body.exceptions.missing_checkouts).toHaveLength(1);

        const conflictRes = await request(app)
          .post("/api/payroll/finalize")
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ employee_id: empConflictId, month: HIST_MONTH, year: HIST_YEAR });

        expect(conflictRes.status).toBe(409);
        expect(conflictRes.body.exceptions.machine_conflicts).toHaveLength(1);
      });

      it("C2. Blocks finalization for all blocking queue statuses and permits COMPLETED", async () => {
        const pool = getPool();
        for (const blockingStatus of ["PENDING", "PROCESSING", "RETRY", "FAILED", "QUARANTINED"]) {
          await pool.query(
            `UPDATE attendance_processing_jobs SET status = $1 WHERE employee_id = $2 AND work_date = '2026-01-01'`,
            [blockingStatus, empQueueId]
          );

          const blockedRes = await request(app)
            .post("/api/payroll/finalize")
            .set("Authorization", `Bearer ${adminToken}`)
            .send({ employee_id: empQueueId, month: HIST_MONTH, year: HIST_YEAR });

          expect(blockedRes.status).toBe(409);
          expect(blockedRes.body.exceptions.processing_queue_anomalies).toHaveLength(1);
        }

        await pool.query(
          `UPDATE attendance_processing_jobs SET status = 'COMPLETED' WHERE employee_id = $1 AND work_date = '2026-01-01'`,
          [empQueueId]
        );

        const okRes = await request(app)
          .post("/api/payroll/finalize")
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ employee_id: empQueueId, month: HIST_MONTH, year: HIST_YEAR });

        expect(okRes.status).toBe(200);
        expect(okRes.body.data.status).toBe("FINALIZED");
      });

      it("C3. Clean employee finalizes independently with audit fields, rejects EMPLOYEE role and duplicate finalization", async () => {
        // Note: SUPER_ADMIN finalization gap is documented in design report; only ADMIN is currently authorized.
        const forbiddenRes = await request(app)
          .post("/api/payroll/finalize")
          .set("Authorization", `Bearer ${empCleanToken}`)
          .send({ employee_id: empCleanId, month: HIST_MONTH, year: HIST_YEAR });
        expect(forbiddenRes.status).toBe(403);

        const finalizeRes = await request(app)
          .post("/api/payroll/finalize")
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ employee_id: empCleanId, month: HIST_MONTH, year: HIST_YEAR });

        expect(finalizeRes.status).toBe(200);
        expect(finalizeRes.body.data.status).toBe("FINALIZED");
        expect(finalizeRes.body.data.finalized_by).toBe(adminUser.id);
        expect(finalizeRes.body.data.finalized_at).toBeTruthy();

        const dupFinalizeRes = await request(app)
          .post("/api/payroll/finalize")
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ employee_id: empCleanId, month: HIST_MONTH, year: HIST_YEAR });
        expect(dupFinalizeRes.status).toBe(409);
      });

      it("C4. Protects FINALIZED payroll from subsequent adjustments and recalculation", async () => {
        const adjRes = await request(app)
          .post("/api/payroll-adjustments")
          .set("Authorization", `Bearer ${adminToken}`)
          .send({
            employee_id: empCleanId,
            payroll_month: HIST_MONTH,
            payroll_year: HIST_YEAR,
            bonus: 999,
          });
        expect(adjRes.status).toBe(409);

        const recalcRes = await request(app)
          .post("/api/payroll/recalculate")
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ employee_id: empCleanId, month: HIST_MONTH, year: HIST_YEAR });
        expect(recalcRes.status).toBe(409);
      });
    });

    describe("D. Salary Slip Access Authorization", () => {
      it("D1. Enforces ADMIN-only salary slip download and rejects EMPLOYEE role", async () => {
        // Employee downloading another employee's slip -> 403
        const otherSlipRes = await request(app)
          .get(`/api/salary-slip/download/${empCleanPayrollId}`)
          .set("Authorization", `Bearer ${empAdjustToken}`);
        expect(otherSlipRes.status).toBe(403);

        // Employee downloading own GENERATED slip -> 403
        const draftSlipRes = await request(app)
          .get(`/api/salary-slip/download/${empAdjustPayrollId}`)
          .set("Authorization", `Bearer ${empAdjustToken}`);
        expect(draftSlipRes.status).toBe(403);

        // Employee downloading own FINALIZED slip -> 403 (ADMIN-only policy)
        const ownFinalRes = await request(app)
          .get(`/api/salary-slip/download/${empCleanPayrollId}`)
          .set("Authorization", `Bearer ${empCleanToken}`);
        expect(ownFinalRes.status).toBe(403);

       // Admin downloading historical GENERATED slip -> 400 until finalized
const adminDraftHistRes = await request(app)
  .get(`/api/salary-slip/download/${empAdjustPayrollId}`)
  .set("Authorization", `Bearer ${adminToken}`);

expect(adminDraftHistRes.status).toBe(400);
expect(adminDraftHistRes.body.message).toContain("only be downloaded after payroll is finalized.");

        const adminFinalRes = await request(app)
          .get(`/api/salary-slip/download/${empCleanPayrollId}`)
          .set("Authorization", `Bearer ${adminToken}`);
        expect(adminFinalRes.status).toBe(200);
      });
    });

    describe("E. Staged Generation Isolation: Date Boundaries & Current-Month Cutoff", () => {
      it("E1. Enforces joining/leaving boundaries and excludes Stage 1 inactive employees", async () => {
        const pool = getPool();
        // Deactivate Stage 1 employees before Stage 2 generation
        await setEmployeesStatus(
          pool,
          [empCleanId, empAdjustId, empMissingId, empConflictId, empQueueId],
          "INACTIVE"
        );

        const empJoinedAfterId = await createTestEmployee(
          pool,
          tracked,
          `${RUN_ID}_EMP_JOIN_AFTER`,
          "Joined After Month",
          deptId
        );
        await setEmployeeDates(pool, empJoinedAfterId, "2026-03-05", null);

        const empLeftBeforeId = await createTestEmployee(
          pool,
          tracked,
          `${RUN_ID}_EMP_LEFT_BEFORE`,
          "Left Before Month",
          deptId
        );
        await setEmployeeDates(pool, empLeftBeforeId, "2025-01-01", "2026-01-20");

        const empMidLeaveId = await createTestEmployee(
          pool,
          tracked,
          `${RUN_ID}_EMP_MID_LEAVE`,
          "Mid Month Leaver",
          deptId
        );
        await setEmployeeDates(pool, empMidLeaveId, "2025-01-01", "2026-02-10");

        for (const empId of [empJoinedAfterId, empLeftBeforeId, empMidLeaveId]) {
          await createTestSalaryStructure(pool, tracked, {
            employeeId: empId,
            basicSalary: 28000,
            effectiveFrom: "2025-01-01",
          });
        }

        // Attendance inside and after leaving date for empMidLeaveId
        await createTestAttendance(pool, tracked, {
          employeeId: empMidLeaveId,
          attendanceDate: "2026-02-05",
          status: "PRESENT",
        });
        await createTestAttendance(pool, tracked, {
          employeeId: empMidLeaveId,
          attendanceDate: "2026-02-15",
          status: "PRESENT",
        });

        const res = await request(app)
          .post("/api/payroll/generate")
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ month: 2, year: 2026 });

        await trackGeneratedPayroll(pool, tracked, empMidLeaveId, 2, 2026);
        await setEmployeesStatus(
          pool,
          [empJoinedAfterId, empLeftBeforeId, empMidLeaveId],
          "INACTIVE"
        );

        expect(res.status).toBe(201);
        expect(res.body.generatedCount).toBe(1);

        const midRowRes = await pool.query(
          `SELECT payable_days FROM payroll WHERE employee_id = $1 AND payroll_month = 2 AND payroll_year = 2026`,
          [empMidLeaveId]
        );
        expect(Number(midRowRes.rows[0].payable_days)).toBe(1);
      });

      it("E2. Generates current-month payroll with dynamic IST cutoff_date and respects salary structure effective_from", async () => {
        const pool = getPool();
        const { year, month } = getCurrentIstDateParts();
        const cutoffStr = formatIsoDate(year, month, 1);
        const postCutoffStr = formatIsoDate(year, month, 2);

        const empCutoffId = await createTestEmployee(
          pool,
          tracked,
          `${RUN_ID}_EMP_CUTOFF`,
          "Current Month Cutoff Employee",
          deptId
        );
        await setEmployeeDates(pool, empCutoffId, "2025-01-01", null);

        // Two salary structures: day 1 (basic 30000) and day 2 (basic 60000, after cutoff)
        await createTestSalaryStructure(pool, tracked, {
          employeeId: empCutoffId,
          basicSalary: 30000,
          effectiveFrom: cutoffStr,
          effectiveTo: cutoffStr,
        });
        await createTestSalaryStructure(pool, tracked, {
          employeeId: empCutoffId,
          basicSalary: 60000,
          effectiveFrom: postCutoffStr,
        });

        await createTestAttendance(pool, tracked, {
          employeeId: empCutoffId,
          attendanceDate: cutoffStr,
          status: "PRESENT",
        });
        await createTestAttendance(pool, tracked, {
          employeeId: empCutoffId,
          attendanceDate: postCutoffStr,
          status: "PRESENT",
        });

        const res = await request(app)
          .post("/api/payroll/generate")
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ month, year, cutoff_date: cutoffStr });

        const cutoffPayrollId = await trackGeneratedPayroll(
          pool,
          tracked,
          empCutoffId,
          month,
          year
        );

        expect(res.status).toBe(201);
        expect(res.body.generatedCount).toBe(1);
        expect(cutoffPayrollId).not.toBeNull();

        const row = (
          await pool.query(`SELECT * FROM payroll WHERE id = $1`, [cutoffPayrollId])
        ).rows[0];

        expect(Number(row.payable_days)).toBe(1);
        expect(Number(row.basic)).toBe(30000);

        // Admin cannot download unfinalized current-month slip -> 400
        const adminCurrDraftRes = await request(app)
          .get(`/api/salary-slip/download/${cutoffPayrollId}`)
          .set("Authorization", `Bearer ${adminToken}`);
        expect(adminCurrDraftRes.status).toBe(400);
      });
    });
  }
);
