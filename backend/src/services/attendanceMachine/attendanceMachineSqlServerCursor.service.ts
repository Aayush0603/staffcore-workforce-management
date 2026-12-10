import pool from "../../config/db";
import { PoolClient } from "pg";

export interface AttendanceMachineSqlServerCursor {
  deviceSerial: string;
  sourceTable: string;
  lastLogDateTime: Date;
  lastEmployeeCode: string;
  updatedAt: Date;
}

/**
 * Get the last successfully processed SQL Server
 * punch for a specific attendance machine.
 *
 * SQL Server cursor identity:
 *
 *   LogDateTime + EmployeeCode
 *
 * The physical machine is identified by its
 * eSSL serial number.
 */
export async function getAttendanceMachineSqlServerCursor(
  deviceSerial: string,
  client?: PoolClient,
): Promise<AttendanceMachineSqlServerCursor | null> {
  if (!deviceSerial.trim()) {
    throw new Error(
      "Attendance machine serial number is required.",
    );
  }

  const result = await (client ?? pool).query(
    `
    SELECT
      device_serial,
      source_table,
      last_log_date_time,
      last_employee_code,
      updated_at
    FROM attendance_machine_sqlserver_cursors
    WHERE device_serial = $1
    LIMIT 1
    `,
    [deviceSerial],
  );

  if (result.rows.length === 0) {
    return null;
  }

  const row = result.rows[0];

  const lastLogDateTime =
    new Date(row.last_log_date_time);

  if (
    Number.isNaN(
      lastLogDateTime.getTime(),
    )
  ) {
    throw new Error(
      "Stored SQL Server cursor contains an invalid last_log_date_time.",
    );
  }

  return {
    deviceSerial:
      String(row.device_serial),

    sourceTable:
      String(row.source_table),

    lastLogDateTime,

    lastEmployeeCode:
      String(row.last_employee_code),

    updatedAt:
      new Date(row.updated_at),
  };
}

/**
 * Save the last successfully processed SQL Server
 * punch for a specific attendance machine.
 *
 * One cursor exists per physical device.
 */
export async function saveAttendanceMachineSqlServerCursor(
  deviceSerial: string,
  sourceTable: string,
  lastLogDateTime: Date,
  lastEmployeeCode: string,
): Promise<AttendanceMachineSqlServerCursor> {
  if (!deviceSerial.trim()) {
    throw new Error(
      "Attendance machine serial number is required.",
    );
  }

  if (!sourceTable.trim()) {
    throw new Error(
      "SQL Server cursor source table is required.",
    );
  }

  if (
    !(lastLogDateTime instanceof Date) ||
    Number.isNaN(
      lastLogDateTime.getTime(),
    )
  ) {
    throw new Error(
      "Invalid SQL Server cursor lastLogDateTime.",
    );
  }

  if (!lastEmployeeCode.trim()) {
    throw new Error(
      "SQL Server cursor lastEmployeeCode is required.",
    );
  }

  const result = await pool.query(
    `
    INSERT INTO attendance_machine_sqlserver_cursors
    (
      device_serial,
      source_table,
      last_log_date_time,
      last_employee_code,
      updated_at
    )
    VALUES
    (
      $1,
      $2,
      $3,
      $4,
      CURRENT_TIMESTAMP
    )
    ON CONFLICT (device_serial)
    DO UPDATE SET
      source_table =
        EXCLUDED.source_table,

      last_log_date_time =
        EXCLUDED.last_log_date_time,

      last_employee_code =
        EXCLUDED.last_employee_code,

      updated_at =
        CURRENT_TIMESTAMP

    RETURNING
      device_serial,
      source_table,
      last_log_date_time,
      last_employee_code,
      updated_at
    `,
    [
      deviceSerial,
      sourceTable,
      lastLogDateTime,
      lastEmployeeCode,
    ],
  );

  const row = result.rows[0];

  return {
    deviceSerial:
      String(row.device_serial),

    sourceTable:
      String(row.source_table),

    lastLogDateTime:
      new Date(
        row.last_log_date_time,
      ),

    lastEmployeeCode:
      String(row.last_employee_code),

    updatedAt:
      new Date(row.updated_at),
  };
}