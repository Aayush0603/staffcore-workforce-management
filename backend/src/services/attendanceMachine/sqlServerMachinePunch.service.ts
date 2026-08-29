import { PoolClient } from "pg";

import {
  SqlServerPunch,
} from "./essl/reader/esslSqlServerReader";

export interface StoredSqlServerPunch {
  id: number;

  deviceSerial: string;

  sourceTable: string;

  employeeCode: string;

  punchTime: Date;

  direction: string | null;

  sourceRecordKey: string;

  employeeId: number | null;

  createdAt: Date;
}

/**
 * Store one raw SQL Server attendance punch.
 *
 * SQL Server source:
 *
 *   dbo.Atten
 *
 * Record identity:
 *
 *   EmployeeCode + LogDateTime
 *
 * The caller owns the PostgreSQL transaction.
 *
 * This function does NOT:
 *
 * - resolve employee mapping
 * - calculate attendance
 * - resolve shifts
 * - update attendance
 * - advance the SQL Server cursor
 * - BEGIN / COMMIT / ROLLBACK
 */
export async function storeSqlServerPunch(
  client: PoolClient,
  punch: SqlServerPunch,
  deviceSerial: string,
  sourceTable: string,
  employeeId: number | null = null,
): Promise<StoredSqlServerPunch> {
  if (!deviceSerial.trim()) {
    throw new Error(
      "Attendance machine device serial is required.",
    );
  }

  if (!sourceTable.trim()) {
    throw new Error(
      "SQL Server source table is required.",
    );
  }

  if (!punch.employeeCode.trim()) {
    throw new Error(
      "SQL Server punch EmployeeCode is required.",
    );
  }

  if (
    !(punch.punchTime instanceof Date) ||
    Number.isNaN(
      punch.punchTime.getTime(),
    )
  ) {
    throw new Error(
      "SQL Server punch contains an invalid punch time.",
    );
  }

  /*
   * SQL Server does not provide DeviceLogId.
   *
   * Therefore we use the deterministic source
   * identity:
   *
   *   EmployeeCode + LogDateTime
   *
   * Direction is deliberately NOT part of the
   * identity because the SQL Server cursor is
   * also based on:
   *
   *   LogDateTime + EmployeeCode
   */
  const sourceRecordKey =
    [
      punch.employeeCode,
      punch.punchTime.toISOString(),
    ].join("|");

  const result = await client.query(
    `
    INSERT INTO attendance_machine_sqlserver_punches
    (
      device_serial,
      source_table,
      employee_code,
      punch_time,
      direction,
      source_record_key,
      employee_id
    )
    VALUES
    (
      $1,
      $2,
      $3,
      $4,
      $5,
      $6,
      $7
    )
    ON CONFLICT
    (
      source_table,
      source_record_key
    )
    DO UPDATE SET
      employee_id =
        COALESCE(
          attendance_machine_sqlserver_punches.employee_id,
          EXCLUDED.employee_id
        )
    RETURNING
      id,
      device_serial,
      source_table,
      employee_code,
      punch_time,
      direction,
      source_record_key,
      employee_id,
      created_at
    `,
    [
      deviceSerial,
      sourceTable,
      punch.employeeCode,
      punch.punchTime,
      punch.direction,
      sourceRecordKey,
      employeeId,
    ],
  );

  const row =
    result.rows[0];

  return {
    id:
      Number(row.id),

    deviceSerial:
      String(row.device_serial),

    sourceTable:
      String(row.source_table),

    employeeCode:
      String(row.employee_code),

    punchTime:
      new Date(row.punch_time),

    direction:
      row.direction === null
        ? null
        : String(row.direction),

    sourceRecordKey:
      String(row.source_record_key),

    employeeId:
      row.employee_id === null
        ? null
        : Number(row.employee_id),

    createdAt:
      new Date(row.created_at),
  };
}