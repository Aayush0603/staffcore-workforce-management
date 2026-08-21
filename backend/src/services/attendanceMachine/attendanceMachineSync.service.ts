import pool from "../../config/db";
import { PoolClient } from "pg";

import {
  readIncrementalPunches,
  SyncCursor,
  NormalizedPunch,
} from "./essl/reader/esslIncrementalReader";

import {
  getAttendanceMachineCursor,
} from "./attendanceMachineCursor.service";

import {
  storeMachinePunch,
} from "./attendanceMachinePunch.service";

interface AttendanceMachineSyncResult {
  deviceId: number;
  previousCursor: SyncCursor | null;

  punchesRead: number;
  punchesStored: number;

  newCursor: SyncCursor | null;

  status:
    | "NO_NEW_PUNCHES"
    | "SYNCED";

  message: string;
}

async function saveCursorWithinTransaction(
  client: PoolClient,
  deviceId: number,
  sourceTable: string,
  deviceLogId: number,
): Promise<SyncCursor> {
  const result = await client.query(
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
      device_log_id
    `,
    [
      deviceId,
      sourceTable,
      deviceLogId,
    ],
  );

  const row = result.rows[0];

  return {
    deviceId:
      Number(row.device_id),

    sourceTable:
      String(row.source_table),

    deviceLogId:
      Number(row.device_log_id),
  };
}

/**
 * Synchronize raw eSSL punches into PostgreSQL.
 *
 * This function intentionally does NOT create final
 * attendance records.
 *
 * Its responsibility is only:
 *
 *   eSSL MDB
 *       ↓
 *   raw machine punches
 *       ↓
 *   synchronization cursor
 *
 * Punch storage and cursor advancement happen inside
 * the same PostgreSQL transaction.
 */
export async function syncAttendanceMachine(
  deviceId: number,
): Promise<AttendanceMachineSyncResult> {
  if (
    !Number.isInteger(deviceId) ||
    deviceId <= 0
  ) {
    throw new Error(
      "Invalid attendance machine device ID.",
    );
  }

  /*
   * Read the current persisted cursor before
   * connecting to the transaction.
   */
  const persistedCursor =
    await getAttendanceMachineCursor(
      deviceId,
    );

  const readerCursor: SyncCursor | undefined =
    persistedCursor
      ? {
          deviceId:
            persistedCursor.deviceId,

          sourceTable:
            persistedCursor.sourceTable,

          deviceLogId:
            persistedCursor.deviceLogId,
        }
      : undefined;

  /*
   * Read new punches from the eSSL MDB.
   *
   * This does not modify PostgreSQL.
   */
  const punches =
    await readIncrementalPunches(
      readerCursor,
    );

  if (punches.length === 0) {
    return {
      deviceId,

      previousCursor:
        readerCursor ?? null,

      punchesRead: 0,

      punchesStored: 0,

      newCursor:
        readerCursor ?? null,

      status:
        "NO_NEW_PUNCHES",

      message:
        "No new eSSL punches found.",
    };
  }

  /*
   * Acquire a PostgreSQL connection for the
   * transaction.
   */
  const client =
    await pool.connect();

  try {
    await client.query(
      "BEGIN",
    );

    let punchesStored = 0;

    /*
     * Store every punch.
     *
     * The unique constraint makes this operation
     * idempotent.
     */
    for (
      const punch of punches
    ) {
      await storeMachinePunch(
        client,
        punch,
        null,
      );

      punchesStored++;
    }

    /*
     * The reader returns punches in chronological
     * order.
     *
     * The final punch is therefore the position
     * represented by the new cursor.
     */
    const lastPunch =
      punches[
        punches.length - 1
      ];

    const newCursor =
      await saveCursorWithinTransaction(
        client,
        deviceId,
        lastPunch.sourceTable,
        lastPunch.deviceLogId,
      );

    /*
     * Only now commit both:
     *
     *   raw punches
     *   +
     *   cursor
     */
    await client.query(
      "COMMIT",
    );

    return {
      deviceId,

      previousCursor:
        readerCursor ?? null,

      punchesRead:
        punches.length,

      punchesStored,

      newCursor,

      status:
        "SYNCED",

      message:
        "eSSL machine punches synchronized successfully.",
    };
  } catch (error) {
    /*
     * Any failure means neither the punches nor
     * the cursor should be committed.
     */
    await client.query(
      "ROLLBACK",
    );

    throw error;
  } finally {
    client.release();
  }
}