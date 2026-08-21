import { PoolClient } from "pg";

import pool from "../../config/db";

import {
  MachineMappingResult,
} from "./types";

/**
 * Resolve a machine user using the normal
 * PostgreSQL connection pool.
 *
 * Used by existing non-transactional callers
 * and mock/business-logic tests.
 */
export const resolveMachineEmployee = async (
  machineUserId: string,
  deviceSerial: string,
  workDate: string
): Promise<MachineMappingResult> => {
  const result = await pool.query(
    `
    SELECT
      m.employee_id,
      e.employee_code,
      e.full_name
    FROM employee_attendance_machine_mappings m
    JOIN employees e
      ON m.employee_id = e.id
    WHERE m.machine_user_id = $1
      AND m.device_serial = $2
      AND m.effective_from <= $3
      AND (
        m.effective_to IS NULL
        OR m.effective_to >= $3
      )
    ORDER BY
      m.effective_from DESC,
      m.id DESC
    `,
    [
      machineUserId,
      deviceSerial,
      workDate,
    ]
  );

  if (result.rows.length === 0) {
    return {
      status: "UNKNOWN_MACHINE_USER",

      mapping: null,

      message:
        "Machine user is not mapped to an employee for this date.",
    };
  }

  if (result.rows.length > 1) {
    return {
      status:
        "AMBIGUOUS_MACHINE_MAPPING",

      mapping: null,

      message:
        "Multiple active employee mappings found for this machine user and date.",
    };
  }

  const row = result.rows[0];

  return {
    status: "MAPPED",

    mapping: {
      employeeId: Number(row.employee_id),

      employeeCode:
        String(row.employee_code),

      employeeName:
        String(row.full_name),
    },

    message:
      "Machine user mapped successfully.",
  };
};

/**
 * Resolve a machine user using an existing
 * PostgreSQL transaction client.
 *
 * IMPORTANT:
 * The caller owns BEGIN / COMMIT / ROLLBACK.
 *
 * This function MUST use the supplied client
 * so the mapping lookup participates in the
 * caller's transaction.
 */
export const resolveMachineEmployeeWithClient =
  async (
    client: PoolClient,
    machineUserId: string,
    deviceSerial: string,
    workDate: string
  ): Promise<MachineMappingResult> => {
    const result = await client.query(
      `
      SELECT
        m.employee_id,
        e.employee_code,
        e.full_name
      FROM employee_attendance_machine_mappings m
      JOIN employees e
        ON m.employee_id = e.id
      WHERE m.machine_user_id = $1
        AND m.device_serial = $2
        AND m.effective_from <= $3
        AND (
          m.effective_to IS NULL
          OR m.effective_to >= $3
        )
      ORDER BY
        m.effective_from DESC,
        m.id DESC
      `,
      [
        machineUserId,
        deviceSerial,
        workDate,
      ]
    );

    if (result.rows.length === 0) {
      return {
        status:
          "UNKNOWN_MACHINE_USER",

        mapping: null,

        message:
          "Machine user is not mapped to an employee for this date.",
      };
    }

    if (result.rows.length > 1) {
      return {
        status:
          "AMBIGUOUS_MACHINE_MAPPING",

        mapping: null,

        message:
          "Multiple active employee mappings found for this machine user and date.",
      };
    }

    const row = result.rows[0];

    return {
      status: "MAPPED",

      mapping: {
        employeeId:
          Number(row.employee_id),

        employeeCode:
          String(row.employee_code),

        employeeName:
          String(row.full_name),
      },

      message:
        "Machine user mapped successfully.",
    };
  };