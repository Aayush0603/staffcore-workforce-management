import { PoolClient } from "pg";

import pool from "../../config/db";

import {
  ShiftResolutionResult,
} from "./types";

/**
 * Resolve an employee's shift using an existing
 * PostgreSQL transaction client.
 *
 * The caller owns the transaction.
 *
 * This function only performs the lookup.
 */
export const resolveEmployeeShiftWithClient =
  async (
    client: PoolClient,
    employeeId: number,
    workDate: string
  ): Promise<ShiftResolutionResult> => {
    const result = await client.query(
      `
      SELECT
        esa.employee_id,
        esa.shift_id,
        s.shift_name,
        s.start_time,
        s.end_time,
        s.required_hours
      FROM employee_shift_assignments esa
      JOIN shifts s
        ON esa.shift_id = s.id
      WHERE esa.employee_id = $1
        AND esa.effective_from <= $2
        AND (
          esa.effective_to IS NULL
          OR esa.effective_to >= $2
        )
      ORDER BY
        esa.effective_from DESC,
        esa.id DESC
      `,
      [
        employeeId,
        workDate,
      ]
    );

    /*
     * No valid shift assignment exists.
     */
    if (
      result.rows.length === 0
    ) {
      return {
        status:
          "NO_SHIFT_ASSIGNMENT",

        shift: null,

        message:
          "No shift assignment found for this employee and date.",
      };
    }

    /*
     * More than one valid assignment means
     * the employee's shift history is ambiguous.
     *
     * Never guess which shift should be used.
     */
    if (
      result.rows.length > 1
    ) {
      return {
        status:
          "AMBIGUOUS_SHIFT_ASSIGNMENT",

        shift: null,

        message:
          "Multiple active shift assignments found for this employee and date.",
      };
    }

    /*
     * Exactly one valid shift assignment.
     */
    const row =
      result.rows[0];

    return {
      status:
        "SHIFT_FOUND",

      shift: {
        employeeId:
          Number(row.employee_id),

        shiftId:
          Number(row.shift_id),

        shiftName:
          String(row.shift_name),

        startTime:
          String(row.start_time),

        endTime:
          String(row.end_time),

        requiredHours:
          Number(row.required_hours),
      },

      message:
        "Employee shift resolved successfully.",
    };
  };

/**
 * Resolve an employee's shift using the
 * normal PostgreSQL pool.
 *
 * Existing non-transactional callers
 * continue to use this function.
 */
export const resolveEmployeeShift =
  async (
    employeeId: number,
    workDate: string
  ): Promise<ShiftResolutionResult> => {
    const result = await pool.query(
      `
      SELECT
        esa.employee_id,
        esa.shift_id,
        s.shift_name,
        s.start_time,
        s.end_time,
        s.required_hours
      FROM employee_shift_assignments esa
      JOIN shifts s
        ON esa.shift_id = s.id
      WHERE esa.employee_id = $1
        AND esa.effective_from <= $2
        AND (
          esa.effective_to IS NULL
          OR esa.effective_to >= $2
        )
      ORDER BY
        esa.effective_from DESC,
        esa.id DESC
      `,
      [
        employeeId,
        workDate,
      ]
    );

    /*
     * No valid shift assignment exists.
     */
    if (
      result.rows.length === 0
    ) {
      return {
        status:
          "NO_SHIFT_ASSIGNMENT",

        shift: null,

        message:
          "No shift assignment found for this employee and date.",
      };
    }

    /*
     * More than one valid assignment means
     * the employee's shift history is ambiguous.
     *
     * Never guess which shift should be used.
     */
    if (
      result.rows.length > 1
    ) {
      return {
        status:
          "AMBIGUOUS_SHIFT_ASSIGNMENT",

        shift: null,

        message:
          "Multiple active shift assignments found for this employee and date.",
      };
    }

    /*
     * Exactly one valid shift assignment.
     */
    const row =
      result.rows[0];

    return {
      status:
        "SHIFT_FOUND",

      shift: {
        employeeId:
          Number(row.employee_id),

        shiftId:
          Number(row.shift_id),

        shiftName:
          String(row.shift_name),

        startTime:
          String(row.start_time),

        endTime:
          String(row.end_time),

        requiredHours:
          Number(row.required_hours),
      },

      message:
        "Employee shift resolved successfully.",
    };
  };