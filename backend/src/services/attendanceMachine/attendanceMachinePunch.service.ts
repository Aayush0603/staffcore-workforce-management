import { PoolClient } from "pg";

import {
  NormalizedPunch,
} from "./essl/reader/esslIncrementalReader";

export interface StoredMachinePunch {
  id: number;
  deviceId: number;
  sourceTable: string;
  deviceLogId: number;
  machineUserId: string;
  punchTime: Date;
  workCode: number | null;
  employeeId: number | null;
  createdAt: Date;
}

/**
 * Store one normalized machine punch.
 *
 * The unique machine identity is:
 *
 * device_id + source_table + device_log_id
 *
 * Therefore the same eSSL punch can safely be
 * encountered more than once without creating
 * duplicate raw punches.
 */
export async function storeMachinePunch(
  client: PoolClient,
  punch: NormalizedPunch,
  employeeId: number | null = null,
): Promise<StoredMachinePunch> {
  const result = await client.query(
    `
    INSERT INTO attendance_machine_punches
    (
      device_id,
      source_table,
      device_log_id,
      machine_user_id,
      punch_time,
      work_code,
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
      device_id,
      source_table,
      device_log_id
    )
    DO UPDATE SET
      employee_id = COALESCE(
        attendance_machine_punches.employee_id,
        EXCLUDED.employee_id
      )
    RETURNING
      id,
      device_id,
      source_table,
      device_log_id,
      machine_user_id,
      punch_time,
      work_code,
      employee_id,
      created_at
    `,
    [
      punch.deviceId,
      punch.sourceTable,
      punch.deviceLogId,
      punch.machineUserId,
      punch.punchTime,
      punch.workCode,
      employeeId,
    ],
  );

  const row = result.rows[0];

  return {
    id: Number(row.id),

    deviceId:
      Number(row.device_id),

    sourceTable:
      String(row.source_table),

    deviceLogId:
      Number(row.device_log_id),

    machineUserId:
      String(row.machine_user_id),

    punchTime:
      new Date(row.punch_time),

    workCode:
      row.work_code === null
        ? null
        : Number(row.work_code),

    employeeId:
      row.employee_id === null
        ? null
        : Number(row.employee_id),

    createdAt:
      new Date(row.created_at),
  };
}