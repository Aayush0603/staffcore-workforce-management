import { Pool, PoolClient } from "pg";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

// Ensure JWT_SECRET is available for test tokens without failing when .env is omitted
if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = "test_integration_jwt_secret_key_123456789";
}

import { JWT_SECRET } from "../../src/config/env";

export interface TrackedFixtures {
  runId: string;
  departmentIds: number[];
  shiftIds: number[];
  employeeIds: number[];
  userIds: number[];
  attendanceIds: number[];
  dailyDutyIds: number[];
  shiftAssignmentIds: number[];
  auditLogIds: number[];
  payrollIds: number[];
  salaryStructureIds: number[];
  payrollAdjustmentIds: number[];
  attendanceJobIds: number[];
  rawPunchIds?: number[];
  categoryIds: number[];
  categoryAssignmentIds: number[];
}

export function createEmptyTrackedFixtures(runId: string): TrackedFixtures {
  return {
    runId,
    departmentIds: [],
    shiftIds: [],
    employeeIds: [],
    userIds: [],
    attendanceIds: [],
    dailyDutyIds: [],
    shiftAssignmentIds: [],
    auditLogIds: [],
    payrollIds: [],
    salaryStructureIds: [],
    payrollAdjustmentIds: [],
    attendanceJobIds: [],
    rawPunchIds: [],
    categoryIds: [],
    categoryAssignmentIds: [],
  };
}

export function generateRunId(): string {
  return `IT_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
}

export async function createTestDepartment(
  poolOrClient: Pool | PoolClient,
  tracked: TrackedFixtures,
  name: string
): Promise<number> {
  const res = await poolOrClient.query<{ id: number }>(
    `INSERT INTO departments (name) VALUES ($1) RETURNING id`,
    [name]
  );
  const id = res.rows[0].id;
  tracked.departmentIds.push(id);
  return id;
}

export async function createTestShift(
  poolOrClient: Pool | PoolClient,
  tracked: TrackedFixtures,
  shiftName: string,
  startTime: string = "09:00:00",
  endTime: string = "17:00:00",
  requiredHours: number = 8.00
): Promise<number> {
  const res = await poolOrClient.query<{ id: number }>(
    `INSERT INTO shifts (shift_name, start_time, end_time, required_hours)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [shiftName, startTime, endTime, requiredHours]
  );
  const id = res.rows[0].id;
  tracked.shiftIds.push(id);
  return id;
}

export async function createTestEmployee(
  poolOrClient: Pool | PoolClient,
  tracked: TrackedFixtures,
  employeeCode: string,
  fullName: string,
  departmentId?: number,
  shiftId?: number
): Promise<number> {
  const res = await poolOrClient.query<{ id: number }>(
    `INSERT INTO employees (employee_code, full_name, department_id, shift_id, status)
     VALUES ($1, $2, $3, $4, 'ACTIVE')
     RETURNING id`,
    [employeeCode, fullName, departmentId ?? null, shiftId ?? null]
  );
  const id = res.rows[0].id;
  tracked.employeeIds.push(id);
  return id;
}

export async function createTestUser(
  poolOrClient: Pool | PoolClient,
  tracked: TrackedFixtures,
  username: string,
  role: "ADMIN" | "EMPLOYEE",
  employeeId?: number | null,
  plainPassword: string = "TestPass123!"
): Promise<{ id: number; username: string; role: string; employee_id: number | null; token_version: number }> {
  const hashedPassword = await bcrypt.hash(plainPassword, 8);
  const res = await poolOrClient.query<{
    id: number;
    username: string;
    role: string;
    employee_id: number | null;
    token_version: number;
  }>(
    `INSERT INTO users (username, password_hash, role, employee_id, is_active, token_version)
     VALUES ($1, $2, $3, $4, TRUE, 1)
     RETURNING id, username, role, employee_id, token_version`,
    [username, hashedPassword, role, employeeId ?? null]
  );
  const user = res.rows[0];
  tracked.userIds.push(user.id);
  return user;
}

export function generateTestAuthToken(user: {
  id: number;
  username: string;
  role: string;
  employee_id: number | null;
  token_version?: number;
}): string {
  return jwt.sign(
    {
      id: user.id,
      username: user.username,
      role: user.role,
      employee_id: user.employee_id,
      token_version: user.token_version ?? 1,
    },
    JWT_SECRET,
    { expiresIn: "1h" }
  );
}

export async function assignTestDailyDuty(
  poolOrClient: Pool | PoolClient,
  tracked: TrackedFixtures,
  employeeId: number,
  shiftId: number,
  dutyDate: string
): Promise<number> {
  const res = await poolOrClient.query<{ id: number }>(
    `INSERT INTO employee_daily_duties (employee_id, shift_id, duty_date)
     VALUES ($1, $2, $3)
     RETURNING id`,
    [employeeId, shiftId, dutyDate]
  );
  const id = res.rows[0].id;
  tracked.dailyDutyIds.push(id);
  return id;
}

export async function assignTestShift(
  poolOrClient: Pool | PoolClient,
  tracked: TrackedFixtures,
  employeeId: number,
  shiftId: number,
  effectiveFrom: string,
  effectiveTo?: string | null
): Promise<number> {
  const res = await poolOrClient.query<{ id: number }>(
    `INSERT INTO employee_shift_assignments (employee_id, shift_id, effective_from, effective_to)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [employeeId, shiftId, effectiveFrom, effectiveTo ?? null]
  );
  const id = res.rows[0].id;
  tracked.shiftAssignmentIds.push(id);
  return id;
}

export async function createTestEmployeeCategory(
  poolOrClient: Pool | PoolClient,
  tracked: TrackedFixtures,
  code: string,
  name: string,
  isOvertimeEligible = false
): Promise<number> {
  const res = await poolOrClient.query<{ id: number }>(
    `INSERT INTO employee_categories
       (code, name, is_overtime_eligible)
     VALUES ($1, $2, $3)
     RETURNING id`,
    [code, name, isOvertimeEligible]
  );

  const id = res.rows[0].id;
  tracked.categoryIds.push(id);
  return id;
}

export async function assignTestEmployeeCategory(
  poolOrClient: Pool | PoolClient,
  tracked: TrackedFixtures,
  employeeId: number,
  categoryId: number,
  effectiveFrom: string,
  assignedBy: number,
  effectiveTo?: string | null
): Promise<number> {
  const res = await poolOrClient.query<{ id: number }>(
    `INSERT INTO employee_category_assignments
       (employee_id, category_id, effective_from, effective_to, assigned_by)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
    [employeeId, categoryId, effectiveFrom, effectiveTo ?? null, assignedBy]
  );

  const id = res.rows[0].id;
  tracked.categoryAssignmentIds.push(id);
  return id;
}

export interface DirectAttendanceInput {
  employeeId: number;
  attendanceDate: string;
  status: string;
  checkIn?: string | null;
  checkOut?: string | null;
  totalHours?: number | null;
  overtimeHours?: number | null;
  fineMinutes?: number | null;
  remarks?: string | null;
  isManualOverride?: boolean;
  overrideUserId?: number | null;
  overrideAt?: Date | string | null;
  overrideReason?: string | null;
  machineStatus?: string | null;
  machineTotalHours?: number | null;
  machineOvertimeHours?: number | null;
  machineCheckIn?: string | null;
  machineCheckOut?: string | null;
  hasMachineConflict?: boolean;
  conflictDetails?: string | null;
}

export async function createTestAttendance(
  poolOrClient: Pool | PoolClient,
  tracked: TrackedFixtures,
  input: DirectAttendanceInput
): Promise<number> {
  const res = await poolOrClient.query<{ id: number }>(
    `INSERT INTO attendance (
      employee_id, attendance_date, status, check_in, check_out,
      total_hours, overtime_hours, fine_minutes, remarks,
      is_manual_override, override_user_id, override_at, override_reason,
      machine_status, machine_total_hours, machine_overtime_hours,
      machine_check_in, machine_check_out, has_machine_conflict, conflict_details
    ) VALUES (
      $1, $2, $3, $4, $5,
      $6, $7, $8, $9,
      $10, $11, $12, $13,
      $14, $15, $16,
      $17, $18, $19, $20
    ) RETURNING id`,
    [
      input.employeeId,
      input.attendanceDate,
      input.status,
      input.checkIn ?? null,
      input.checkOut ?? null,
      input.totalHours ?? null,
      input.overtimeHours ?? null,
      input.fineMinutes ?? 0,
      input.remarks ?? null,
      input.isManualOverride ?? false,
      input.overrideUserId ?? null,
      input.overrideAt ?? null,
      input.overrideReason ?? null,
      input.machineStatus ?? null,
      input.machineTotalHours ?? null,
      input.machineOvertimeHours ?? null,
      input.machineCheckIn ?? null,
      input.machineCheckOut ?? null,
      input.hasMachineConflict ?? false,
      input.conflictDetails ?? null,
    ]
  );
  const id = res.rows[0].id;
  tracked.attendanceIds.push(id);
  return id;
}

export interface CreateSalaryStructureInput {
  employeeId: number;
  basicSalary: number;
  hra?: number;
  allowance?: number;
  overtimeRate?: number;
  pf?: number;
  pt?: number;
  lic?: number;
  deduction?: number;
  effectiveFrom: string;
  effectiveTo?: string | null;
}

export async function createTestSalaryStructure(
  poolOrClient: Pool | PoolClient,
  tracked: TrackedFixtures,
  input: CreateSalaryStructureInput
): Promise<number> {
  const res = await poolOrClient.query<{ id: number }>(
    `INSERT INTO salary_structures (
      employee_id, basic_salary, hra, allowance, overtime_rate,
      pf, pt, lic, deduction, effective_from, effective_to
    ) VALUES (
      $1, $2, $3, $4, $5,
      $6, $7, $8, $9, $10, $11
    ) RETURNING id`,
    [
      input.employeeId,
      input.basicSalary,
      input.hra ?? 0,
      input.allowance ?? 0,
      input.overtimeRate ?? 100,
      input.pf ?? 0,
      input.pt ?? 0,
      input.lic ?? 0,
      input.deduction ?? 0,
      input.effectiveFrom,
      input.effectiveTo ?? null,
    ]
  );
  const id = res.rows[0].id;
  tracked.salaryStructureIds.push(id);
  return id;
}

export interface CreatePayrollAdjustmentInput {
  employeeId: number;
  payrollMonth: number;
  payrollYear: number;
  electricityBill?: number;
  advanceAmount?: number;
  bonus?: number;
  specialAllowance?: number;
  remarks?: string;
}

export async function createTestPayrollAdjustment(
  poolOrClient: Pool | PoolClient,
  tracked: TrackedFixtures,
  input: CreatePayrollAdjustmentInput
): Promise<number> {
  const res = await poolOrClient.query<{ id: number }>(
    `INSERT INTO payroll_adjustments (
      employee_id, payroll_month, payroll_year,
      electricity_bill, advance_amount, bonus, special_allowance, remarks
    ) VALUES (
      $1, $2, $3,
      $4, $5, $6, $7, $8
    ) RETURNING id`,
    [
      input.employeeId,
      input.payrollMonth,
      input.payrollYear,
      input.electricityBill ?? 0,
      input.advanceAmount ?? 0,
      input.bonus ?? 0,
      input.specialAllowance ?? 0,
      input.remarks ?? null,
    ]
  );
  const id = res.rows[0].id;
  tracked.payrollAdjustmentIds.push(id);
  return id;
}

export interface CreateAttendanceProcessingJobInput {
  employeeId: number;
  workDate: string;
  status: "PENDING" | "PROCESSING" | "COMPLETED" | "QUARANTINED" | "FAILED" | "RETRY";
  lastError?: string | null;
}

export async function createTestAttendanceProcessingJob(
  poolOrClient: Pool | PoolClient,
  tracked: TrackedFixtures,
  input: CreateAttendanceProcessingJobInput
): Promise<number> {
  const res = await poolOrClient.query<{ id: number }>(
    `INSERT INTO attendance_processing_jobs (
      employee_id, work_date, status, last_error
    ) VALUES (
      $1, $2, $3, $4
    ) RETURNING id`,
    [
      input.employeeId,
      input.workDate,
      input.status,
      input.lastError ?? null,
    ]
  );
  const id = res.rows[0].id;
  tracked.attendanceJobIds.push(id);
  return id;
}

export async function trackGeneratedPayroll(
  poolOrClient: Pool | PoolClient,
  tracked: TrackedFixtures,
  employeeId: number,
  payrollMonth: number,
  payrollYear: number
): Promise<number | null> {
  const res = await poolOrClient.query<{ id: number }>(
    `SELECT id
     FROM payroll
     WHERE employee_id = $1
       AND payroll_month = $2
       AND payroll_year = $3`,
    [employeeId, payrollMonth, payrollYear]
  );
  if (res.rows.length === 0) {
    return null;
  }
  const id = res.rows[0].id;
  if (!tracked.payrollIds.includes(id)) {
    tracked.payrollIds.push(id);
  }
  return id;
}

/**
 * Deterministic cleanup routine that targets ONLY fixtures created by the current test run.
 * Deletes in reverse foreign-key dependency order to prevent constraint violation errors.
 */
export async function cleanupTrackedFixtures(
  pool: Pool,
  tracked: TrackedFixtures
): Promise<{ deleted: Record<string, number> }> {
  const client = await pool.connect();
  const deletedCounts: Record<string, number> = {};

  try {
    await client.query("BEGIN");

    // 1. Audit logs referencing tracked attendance records, user-management records, tracked IDs, or authored by tracked users
    if (tracked.attendanceIds.length > 0 || tracked.userIds.length > 0 || tracked.auditLogIds.length > 0) {
      const res = await client.query(
        `DELETE FROM audit_logs
         WHERE (module = 'ATTENDANCE' AND record_id = ANY($1::int[]))
            OR (module = 'USER_MANAGEMENT' AND record_id = ANY($2::int[]))
            OR (user_id = ANY($2::int[]))
            OR (id = ANY($3::int[]))`,
        [tracked.attendanceIds, tracked.userIds, tracked.auditLogIds]
      );
      deletedCounts.auditLogs = res.rowCount ?? 0;
    }

    // 2. Payroll records
    if (tracked.payrollIds.length > 0) {
      const res = await client.query(
        `DELETE FROM payroll WHERE id = ANY($1::int[])`,
        [tracked.payrollIds]
      );
      deletedCounts.payrolls = res.rowCount ?? 0;
    }

    // 3. Payroll adjustments
    if (tracked.payrollAdjustmentIds.length > 0) {
      const res = await client.query(
        `DELETE FROM payroll_adjustments WHERE id = ANY($1::int[])`,
        [tracked.payrollAdjustmentIds]
      );
      deletedCounts.payrollAdjustments = res.rowCount ?? 0;
    }

    // 4. Salary structures
    if (tracked.salaryStructureIds.length > 0) {
      const res = await client.query(
        `DELETE FROM salary_structures WHERE id = ANY($1::int[])`,
        [tracked.salaryStructureIds]
      );
      deletedCounts.salaryStructures = res.rowCount ?? 0;
    }

    // 5. Attendance processing jobs & raw SQL Server punches
    if (tracked.attendanceJobIds.length > 0) {
      const res = await client.query(
        `DELETE FROM attendance_processing_jobs WHERE id = ANY($1::int[])`,
        [tracked.attendanceJobIds]
      );
      deletedCounts.attendanceJobs = res.rowCount ?? 0;
    }

    if (tracked.rawPunchIds && tracked.rawPunchIds.length > 0) {
      const res = await client.query(
        `DELETE FROM attendance_machine_sqlserver_punches WHERE id = ANY($1::int[])`,
        [tracked.rawPunchIds]
      );
      deletedCounts.rawPunches = res.rowCount ?? 0;
    }

    // 6. Attendance records
    if (tracked.attendanceIds.length > 0) {
      const res = await client.query(
        `DELETE FROM attendance WHERE id = ANY($1::int[])`,
        [tracked.attendanceIds]
      );
      deletedCounts.attendance = res.rowCount ?? 0;
    }

        // 6a. Employee category assignments
    if (tracked.categoryAssignmentIds.length > 0 || tracked.employeeIds.length > 0) {
      const res = await client.query(
        `DELETE FROM employee_category_assignments
         WHERE id = ANY($1::int[]) OR employee_id = ANY($2::int[])`,
        [tracked.categoryAssignmentIds, tracked.employeeIds]
      );
      deletedCounts.categoryAssignments = res.rowCount ?? 0;
    }

    // 6b. Test-created employee categories
    if (tracked.categoryIds.length > 0) {
      const res = await client.query(
        `DELETE FROM employee_categories WHERE id = ANY($1::int[])`,
        [tracked.categoryIds]
      );
      deletedCounts.categories = res.rowCount ?? 0;
    }

    // 7. Daily duties
    if (tracked.dailyDutyIds.length > 0 || tracked.employeeIds.length > 0) {
      const res = await client.query(
        `DELETE FROM employee_daily_duties
         WHERE id = ANY($1::int[]) OR employee_id = ANY($2::int[])`,
        [tracked.dailyDutyIds, tracked.employeeIds]
      );
      deletedCounts.dailyDuties = res.rowCount ?? 0;
    }

    // 8. Shift assignments
    if (tracked.shiftAssignmentIds.length > 0 || tracked.employeeIds.length > 0) {
      const res = await client.query(
        `DELETE FROM employee_shift_assignments
         WHERE id = ANY($1::int[]) OR employee_id = ANY($2::int[])`,
        [tracked.shiftAssignmentIds, tracked.employeeIds]
      );
      deletedCounts.shiftAssignments = res.rowCount ?? 0;
    }

    // 9. Break circular FK from users -> employees before deleting employees
    if (tracked.userIds.length > 0 || tracked.employeeIds.length > 0) {
      await client.query(
        `UPDATE users SET employee_id = NULL
         WHERE id = ANY($1::int[]) OR employee_id = ANY($2::int[])`,
        [tracked.userIds, tracked.employeeIds]
      );
    }

    // 10. Employees
    if (tracked.employeeIds.length > 0) {
      const res = await client.query(
        `DELETE FROM employees WHERE id = ANY($1::int[])`,
        [tracked.employeeIds]
      );
      deletedCounts.employees = res.rowCount ?? 0;
    }

    // 11. Users
    if (tracked.userIds.length > 0) {
      const res = await client.query(
        `DELETE FROM users WHERE id = ANY($1::int[])`,
        [tracked.userIds]
      );
      deletedCounts.users = res.rowCount ?? 0;
    }

    // 12. Shifts
    if (tracked.shiftIds.length > 0) {
      const res = await client.query(
        `DELETE FROM shifts WHERE id = ANY($1::int[])`,
        [tracked.shiftIds]
      );
      deletedCounts.shifts = res.rowCount ?? 0;
    }

    // 13. Departments
    if (tracked.departmentIds.length > 0) {
      const res = await client.query(
        `DELETE FROM departments WHERE id = ANY($1::int[])`,
        [tracked.departmentIds]
      );
      deletedCounts.departments = res.rowCount ?? 0;
    }

    await client.query("COMMIT");
    return { deleted: deletedCounts };
  } catch (error) {
    await client.query("ROLLBACK");
    console.error(`FATAL: Cleanup failed for run ${tracked.runId}:`, error);
    throw new Error(`Cleanup failed for run ${tracked.runId}: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    client.release();
  }
}
