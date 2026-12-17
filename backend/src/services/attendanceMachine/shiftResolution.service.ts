import { Pool, PoolClient } from "pg";

import pool from "../../config/db";

import { ShiftResolutionResult } from "./types";

type QueryExecutor = Pool | PoolClient;

/**
 * Resolve an employee's shift for a specific work date.
 *
 * Priority:
 * 1. Employee's explicitly assigned daily duty.
 * 2. Regular effective-dated shift assignment.
 *
 * The caller owns the transaction when a PoolClient
 * is supplied.
 */
const resolveEmployeeShiftForDate = async (
  executor: QueryExecutor,
  employeeId: number,
  workDate: string
): Promise<ShiftResolutionResult> => {
  // First, check for a daily-duty assignment.
  // A daily duty overrides the regular shift assignment.
  const dailyDutyResult = await executor.query(
    `
    SELECT
      edd.employee_id,
      edd.shift_id,
      s.shift_name,
      s.start_time,
      s.end_time,
      s.required_hours,
      s.overtime_allowed
    FROM employee_daily_duties edd
    JOIN shifts s
      ON edd.shift_id = s.id
    WHERE edd.employee_id = $1
      AND edd.duty_date = $2::date
    `,
    [employeeId, workDate]
  );

  if (dailyDutyResult.rows.length > 1) {
    return {
      status: "AMBIGUOUS_SHIFT_ASSIGNMENT",
      shift: null,
      message:
        "Multiple daily-duty assignments found for this employee and date.",
    };
  }

  if (dailyDutyResult.rows.length === 1) {
    const row = dailyDutyResult.rows[0];
    const reqHours = row.required_hours !== null && row.required_hours !== undefined
      ? Number(row.required_hours)
      : NaN;

    if (!Number.isFinite(reqHours) || reqHours <= 0) {
      return {
        status: "NO_SHIFT_ASSIGNMENT",
        shift: null,
        message: "Resolved shift has invalid required_hours.",
      };
    }

    return {
      status: "SHIFT_FOUND",
      shift: {
        employeeId: Number(row.employee_id),
        shiftId: Number(row.shift_id),
        shiftName: String(row.shift_name),
        startTime: String(row.start_time),
        endTime: String(row.end_time),
        requiredHours: reqHours,
        overtimeAllowed: row.overtime_allowed === true,
      },
      message: "Employee daily-duty shift resolved successfully.",
    };
  }

  // No daily duty exists for this date.
  // Fall back to the regular shift assignment.
  const regularShiftResult = await executor.query(
    `
    SELECT
      esa.employee_id,
      esa.shift_id,
      s.shift_name,
      s.start_time,
      s.end_time,
      s.required_hours,
      s.overtime_allowed
    FROM employee_shift_assignments esa
    JOIN shifts s
      ON esa.shift_id = s.id
    WHERE esa.employee_id = $1
      AND esa.effective_from <= $2::date
      AND (
        esa.effective_to IS NULL
        OR esa.effective_to >= $2::date
      )
    ORDER BY
      esa.effective_from DESC,
      esa.id DESC
    `,
    [employeeId, workDate]
  );

  if (regularShiftResult.rows.length === 0) {
    return {
      status: "NO_SHIFT_ASSIGNMENT",
      shift: null,
      message:
        "No daily duty or regular shift assignment found for this employee and date.",
    };
  }

  // Never guess between multiple active regular assignments.
  if (regularShiftResult.rows.length > 1) {
    return {
      status: "AMBIGUOUS_SHIFT_ASSIGNMENT",
      shift: null,
      message:
        "Multiple active shift assignments found for this employee and date.",
    };
  }

  const row = regularShiftResult.rows[0];
  const reqHours = row.required_hours !== null && row.required_hours !== undefined
    ? Number(row.required_hours)
    : NaN;

  if (!Number.isFinite(reqHours) || reqHours <= 0) {
    return {
      status: "NO_SHIFT_ASSIGNMENT",
      shift: null,
      message: "Resolved shift has invalid required_hours.",
    };
  }

  return {
    status: "SHIFT_FOUND",
    shift: {
      employeeId: Number(row.employee_id),
      shiftId: Number(row.shift_id),
      shiftName: String(row.shift_name),
      startTime: String(row.start_time),
      endTime: String(row.end_time),
      requiredHours: reqHours,
      overtimeAllowed: row.overtime_allowed === true,
    },
    message: "Employee regular shift resolved successfully.",
  };
};

/**
 * Resolve an employee's shift using an existing
 * PostgreSQL transaction client.
 *
 * The caller owns the transaction.
 */
export const resolveEmployeeShiftWithClient = async (
  client: PoolClient,
  employeeId: number,
  workDate: string
): Promise<ShiftResolutionResult> => {
  return resolveEmployeeShiftForDate(
    client,
    employeeId,
    workDate
  );
};

/**
 * Resolve an employee's shift using the normal
 * PostgreSQL pool.
 *
 * Existing non-transactional callers continue
 * to use this function.
 */
export const resolveEmployeeShift = async (
  employeeId: number,
  workDate: string
): Promise<ShiftResolutionResult> => {
  return resolveEmployeeShiftForDate(
    pool,
    employeeId,
    workDate
  );
};