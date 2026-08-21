import pool from "../../config/db";

import {
  storeMachinePunch,
} from "./attendanceMachinePunch.service";

import {
  getAttendanceMachineCursor,
} from "./attendanceMachineCursor.service";

import {
  NormalizedPunch,
} from "./essl/reader/esslIncrementalReader";

async function saveCursorWithinTransaction(
  client: any,
  deviceId: number,
  sourceTable: string,
  deviceLogId: number,
) {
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

  return result.rows[0];
}

async function main() {
  const deviceId = 14;

  const testPunches: NormalizedPunch[] = [
    {
      sourceTable:
        "DeviceLogs_TEST_2026",

      deviceLogId:
        900001,

      deviceId,

      machineUserId:
        "TRANSACTION-TEST-1",

      punchTime:
        new Date(
          "2026-08-19T08:00:00",
        ),

      workCode: 0,
    },

    {
      sourceTable:
        "DeviceLogs_TEST_2026",

      deviceLogId:
        900002,

      deviceId,

      machineUserId:
        "TRANSACTION-TEST-1",

      punchTime:
        new Date(
          "2026-08-19T17:00:00",
        ),

      workCode: 0,
    },
  ];

  console.log("========================================");
  console.log(
    "ATTENDANCE MACHINE TRANSACTION TEST",
  );
  console.log("========================================");
  console.log("");

  /*
   * Make sure no previous test data exists.
   */
  await pool.query(
    `
    DELETE FROM attendance_machine_punches
    WHERE device_id = $1
      AND source_table = $2
      AND device_log_id IN ($3, $4)
    `,
    [
      deviceId,
      "DeviceLogs_TEST_2026",
      900001,
      900002,
    ],
  );

  /*
   * Save the current real cursor so we can restore
   * it after the test.
   */
  const originalCursor =
    await getAttendanceMachineCursor(
      deviceId,
    );

  console.log(
    "Original cursor:",
    originalCursor,
  );

  /*
   * =================================================
   * TEST 1
   * =================================================
   */
  console.log("");
  console.log(
    "TEST 1: COMMIT PUNCHES + CURSOR",
  );
  console.log(
    "----------------------------------------",
  );

  const client =
    await pool.connect();

  try {
    await client.query(
      "BEGIN",
    );

    for (
      const punch of testPunches
    ) {
      await storeMachinePunch(
        client,
        punch,
        null,
      );
    }

    await saveCursorWithinTransaction(
      client,
      deviceId,
      "DeviceLogs_TEST_2026",
      900002,
    );

    await client.query(
      "COMMIT",
    );

    console.log(
      "Transaction committed successfully.",
    );
  } catch (error) {
    await client.query(
      "ROLLBACK",
    );

    throw error;
  } finally {
    client.release();
  }

  const committedPunches =
    await pool.query(
      `
      SELECT
        device_log_id,
        machine_user_id
      FROM attendance_machine_punches
      WHERE device_id = $1
        AND source_table = $2
        AND device_log_id IN ($3, $4)
      ORDER BY device_log_id
      `,
      [
        deviceId,
        "DeviceLogs_TEST_2026",
        900001,
        900002,
      ],
    );

  console.log(
    "Committed punches:",
    committedPunches.rows,
  );

  const committedCursor =
    await getAttendanceMachineCursor(
      deviceId,
    );

  console.log(
    "Committed cursor:",
    committedCursor,
  );

  if (
    committedPunches.rows.length !== 2
  ) {
    throw new Error(
      "TEST 1 FAILED: Expected 2 committed punches.",
    );
  }

  if (
    !committedCursor ||
    committedCursor.sourceTable !==
      "DeviceLogs_TEST_2026" ||
    committedCursor.deviceLogId !==
      900002
  ) {
    throw new Error(
      "TEST 1 FAILED: Cursor was not committed correctly.",
    );
  }

  console.log(
    "TEST 1 PASSED.",
  );

  /*
   * =================================================
   * TEST 2
   * =================================================
   */
  console.log("");
  console.log(
    "TEST 2: ROLLBACK PUNCHES + CURSOR",
  );
  console.log(
    "----------------------------------------",
  );

  const rollbackPunch: NormalizedPunch = {
    sourceTable:
      "DeviceLogs_TEST_2026",

    deviceLogId:
      900003,

    deviceId,

    machineUserId:
      "TRANSACTION-ROLLBACK",

    punchTime:
      new Date(
        "2026-08-19T18:00:00",
      ),

    workCode: 0,
  };

  const rollbackClient =
    await pool.connect();

  try {
    await rollbackClient.query(
      "BEGIN",
    );

    await storeMachinePunch(
      rollbackClient,
      rollbackPunch,
      null,
    );

    await saveCursorWithinTransaction(
      rollbackClient,
      deviceId,
      "DeviceLogs_TEST_2026",
      900003,
    );

    /*
     * Deliberately fail the transaction.
     */
    throw new Error(
      "INTENTIONAL_TEST_FAILURE",
    );
  } catch (error) {
    console.log(
      "Expected failure:",
      error instanceof Error
        ? error.message
        : error,
    );

    await rollbackClient.query(
      "ROLLBACK",
    );

    console.log(
      "Transaction rolled back successfully.",
    );
  } finally {
    rollbackClient.release();
  }

  const rollbackPunchCheck =
    await pool.query(
      `
      SELECT COUNT(*) AS count
      FROM attendance_machine_punches
      WHERE device_id = $1
        AND source_table = $2
        AND device_log_id = $3
      `,
      [
        deviceId,
        "DeviceLogs_TEST_2026",
        900003,
      ],
    );

  const rollbackPunchCount =
    Number(
      rollbackPunchCheck.rows[0].count,
    );

  console.log(
    "Rollback punch rows:",
    rollbackPunchCount,
  );

  const rollbackCursor =
    await getAttendanceMachineCursor(
      deviceId,
    );

  console.log(
    "Cursor after rollback:",
    rollbackCursor,
  );

  if (
    rollbackPunchCount !== 0
  ) {
    throw new Error(
      "TEST 2 FAILED: Rolled-back punch still exists.",
    );
  }

  if (
    !rollbackCursor ||
    rollbackCursor.sourceTable !==
      "DeviceLogs_TEST_2026" ||
    rollbackCursor.deviceLogId !==
      900002
  ) {
    throw new Error(
      "TEST 2 FAILED: Cursor rollback did not work.",
    );
  }

  console.log(
    "TEST 2 PASSED.",
  );

  /*
   * =================================================
   * CLEANUP
   * =================================================
   */
  console.log("");
  console.log(
    "CLEANING UP TEST DATA",
  );
  console.log(
    "----------------------------------------",
  );

  await pool.query(
    `
    DELETE FROM attendance_machine_punches
    WHERE device_id = $1
      AND source_table = $2
      AND device_log_id IN ($3, $4, $5)
    `,
    [
      deviceId,
      "DeviceLogs_TEST_2026",
      900001,
      900002,
      900003,
    ],
  );

  /*
   * Restore the original cursor state.
   *
   * If there was no original cursor, remove the
   * test cursor row.
   */
  if (originalCursor) {
    await pool.query(
      `
      UPDATE attendance_machine_sync_cursors
      SET
        source_table = $2,
        device_log_id = $3,
        updated_at = CURRENT_TIMESTAMP
      WHERE device_id = $1
      `,
      [
        deviceId,
        originalCursor.sourceTable,
        originalCursor.deviceLogId,
      ],
    );
  } else {
    await pool.query(
      `
      DELETE FROM attendance_machine_sync_cursors
      WHERE device_id = $1
      `,
      [deviceId],
    );
  }

  console.log(
    "Test data cleaned up.",
  );

  console.log("");
  console.log(
    "========================================",
  );
  console.log(
    "ALL TRANSACTION TESTS PASSED",
  );
  console.log(
    "========================================",
  );
}

main()
  .catch((error) => {
    console.error("");
    console.error(
      "ATTENDANCE MACHINE TRANSACTION TEST: FAILED",
    );
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });