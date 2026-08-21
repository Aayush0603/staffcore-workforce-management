import pool from "../../config/db";

export interface AttendanceMachineCursor {
  deviceId: number;
  sourceTable: string;
  deviceLogId: number;
  updatedAt: Date;
}

/**
 * Get the last successfully processed eSSL cursor
 * for a specific attendance machine.
 *
 * Returns null when the machine has never been
 * synchronized.
 */
export async function getAttendanceMachineCursor(
  deviceId: number,
): Promise<AttendanceMachineCursor | null> {
  if (
    !Number.isInteger(deviceId) ||
    deviceId <= 0
  ) {
    throw new Error(
      "Invalid attendance machine device ID.",
    );
  }

  const result = await pool.query(
    `
    SELECT
      device_id,
      source_table,
      device_log_id,
      updated_at
    FROM attendance_machine_sync_cursors
    WHERE device_id = $1
    LIMIT 1
    `,
    [deviceId],
  );

  if (result.rows.length === 0) {
    return null;
  }

  const row = result.rows[0];

  return {
    deviceId: Number(row.device_id),

    sourceTable:
      String(row.source_table),

    deviceLogId:
      Number(row.device_log_id),

    updatedAt:
      new Date(row.updated_at),
  };
}

/**
 * Save the last successfully processed
 * eSSL punch for a machine.
 *
 * One cursor exists per device.
 */
export async function saveAttendanceMachineCursor(
  deviceId: number,
  sourceTable: string,
  deviceLogId: number,
): Promise<AttendanceMachineCursor> {
  if (
    !Number.isInteger(deviceId) ||
    deviceId <= 0
  ) {
    throw new Error(
      "Invalid attendance machine device ID.",
    );
  }

  if (!sourceTable.trim()) {
    throw new Error(
      "Cursor source table is required.",
    );
  }

  if (
    !Number.isInteger(deviceLogId) ||
    deviceLogId < 0
  ) {
    throw new Error(
      "Invalid attendance machine DeviceLogId.",
    );
  }

  const result = await pool.query(
    `
    INSERT INTO attendance_machine_sync_cursors
    (
      device_id,
      source_table,
      device_log_id,
      updated_at
    )
    VALUES
    (
      $1,
      $2,
      $3,
      CURRENT_TIMESTAMP
    )
    ON CONFLICT (device_id)
    DO UPDATE SET
      source_table = EXCLUDED.source_table,
      device_log_id = EXCLUDED.device_log_id,
      updated_at = CURRENT_TIMESTAMP

    RETURNING
      device_id,
      source_table,
      device_log_id,
      updated_at
    `,
    [
      deviceId,
      sourceTable,
      deviceLogId,
    ],
  );

  const row = result.rows[0];

  return {
    deviceId: Number(row.device_id),

    sourceTable:
      String(row.source_table),

    deviceLogId:
      Number(row.device_log_id),

    updatedAt:
      new Date(row.updated_at),
  };
}