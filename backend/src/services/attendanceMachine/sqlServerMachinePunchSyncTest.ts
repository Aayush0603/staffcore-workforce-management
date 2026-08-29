import "dotenv/config";

import pool from "../../config/db";

import {
  syncSqlServerAttendanceMachine,
} from "./attendanceMachineSqlServerSync.service";

import {
  getAttendanceMachineSqlServerCursor,
} from "./attendanceMachineSqlServerCursor.service";

const TEST_DEVICE_SERIAL =
  "TEST-SQLSERVER-SYNC-DEVICE";

const TEST_SOURCE_TABLE =
  "dbo.Atten";

function buildConnectionString(): string {
  const server =
    process.env.ESSL_DB_SERVER?.trim();

  const database =
    process.env.ESSL_DB_NAME?.trim();

  if (!server) {
    throw new Error(
      "ESSL_DB_SERVER is required.",
    );
  }

  if (!database) {
    throw new Error(
      "ESSL_DB_NAME is required.",
    );
  }

  return (
    "Driver={ODBC Driver 18 for SQL Server};" +
    `Server=${server};` +
    `Database=${database};` +
    "Trusted_Connection=Yes;" +
    "TrustServerCertificate=Yes;"
  );
}

async function cleanup(): Promise<void> {
  await pool.query(
    `
    DELETE FROM attendance_machine_sqlserver_punches
    WHERE
      device_serial = $1
      AND source_table = $2
    `,
    [
      TEST_DEVICE_SERIAL,
      TEST_SOURCE_TABLE,
    ],
  );

  await pool.query(
    `
    DELETE FROM attendance_machine_sqlserver_cursors
    WHERE device_serial = $1
    `,
    [
      TEST_DEVICE_SERIAL,
    ],
  );
}

async function main(): Promise<void> {
  console.log("========================================");
  console.log(
    "SQL SERVER MACHINE SYNC TEST",
  );
  console.log("========================================");
  console.log("");

  const connectionString =
    buildConnectionString();

  console.log(
    `SQL Server: ${process.env.ESSL_DB_SERVER}`,
  );

  console.log(
    `Database: ${process.env.ESSL_DB_NAME}`,
  );

  console.log(
    `Test device: ${TEST_DEVICE_SERIAL}`,
  );

  console.log("");

  try {
    /*
     * Make absolutely sure no previous test
     * records exist.
     */
    await cleanup();

    /*
     * ==================================================
     * TEST 1
     * ==================================================
     *
     * Run synchronization using a completely
     * separate test device identity.
     *
     * This means the real SQL Server cursor,
     * if one exists for another device serial,
     * is untouched.
     */
    console.log(
      "TEST 1: SQL SERVER SYNCHRONIZATION",
    );
    console.log(
      "----------------------------------------",
    );

    const result =
      await syncSqlServerAttendanceMachine(
        connectionString,
        TEST_DEVICE_SERIAL,
        TEST_SOURCE_TABLE,
      );

    console.log("");
    console.log(
      "Synchronization result:",
    );

    console.dir(
      result,
      {
        depth: null,
      },
    );

    if (
      result.status !==
      "SYNCED"
    ) {
      throw new Error(
        `TEST 1 FAILED: Expected SYNCED, received ${result.status}.`,
      );
    }

    if (
      result.punchesRead <= 0
    ) {
      throw new Error(
        "TEST 1 FAILED: Expected at least one SQL Server punch.",
      );
    }

    /*
     * Verify raw punches were stored.
     */
    const punchResult =
      await pool.query(
        `
        SELECT
          id,
          device_serial,
          source_table,
          employee_code,
          punch_time,
          direction,
          source_record_key,
          employee_id
        FROM attendance_machine_sqlserver_punches
        WHERE
          device_serial = $1
          AND source_table = $2
        ORDER BY
          punch_time ASC,
          employee_code ASC
        `,
        [
          TEST_DEVICE_SERIAL,
          TEST_SOURCE_TABLE,
        ],
      );

    console.log("");
    console.log(
      "Stored SQL Server punches:",
    );

    console.table(
      punchResult.rows,
    );

    if (
      punchResult.rows.length !==
      result.punchesRead
    ) {
      throw new Error(
        `TEST 1 FAILED: Expected ${result.punchesRead} stored punches, found ${punchResult.rows.length}.`,
      );
    }

    /*
     * Verify cursor was saved.
     */
    const cursor =
      await getAttendanceMachineSqlServerCursor(
        TEST_DEVICE_SERIAL,
      );

    console.log("");
    console.log(
      "Saved SQL Server cursor:",
    );

    console.log(cursor);

    if (!cursor) {
      throw new Error(
        "TEST 1 FAILED: SQL Server cursor was not saved.",
      );
    }

    const lastStoredPunch =
      punchResult.rows[
        punchResult.rows.length - 1
      ];

    const expectedEmployeeCode =
      String(
        lastStoredPunch.employee_code,
      );

    const expectedPunchTime =
      new Date(
        lastStoredPunch.punch_time,
      );

    if (
      cursor.lastEmployeeCode !==
      expectedEmployeeCode
    ) {
      throw new Error(
        "TEST 1 FAILED: Cursor employee code does not match the last stored punch.",
      );
    }

    if (
      cursor.lastLogDateTime.getTime() !==
      expectedPunchTime.getTime()
    ) {
      throw new Error(
        "TEST 1 FAILED: Cursor timestamp does not match the last stored punch.",
      );
    }

    console.log("");
    console.log(
      "TEST 1 PASSED.",
    );

    /*
     * ==================================================
     * TEST 2
     * ==================================================
     *
     * Run synchronization again.
     *
     * Because the cursor now points at the last
     * record, there should be no new punches.
     */
    console.log("");
    console.log(
      "TEST 2: SECOND SYNCHRONIZATION",
    );
    console.log(
      "----------------------------------------",
    );

    const secondResult =
      await syncSqlServerAttendanceMachine(
        connectionString,
        TEST_DEVICE_SERIAL,
        TEST_SOURCE_TABLE,
      );

    console.log("");
    console.log(
      "Second synchronization result:",
    );

    console.dir(
      secondResult,
      {
        depth: null,
      },
    );

    if (
      secondResult.status !==
      "NO_NEW_PUNCHES"
    ) {
      throw new Error(
        `TEST 2 FAILED: Expected NO_NEW_PUNCHES, received ${secondResult.status}.`,
      );
    }

    if (
      secondResult.punchesRead !==
      0
    ) {
      throw new Error(
        "TEST 2 FAILED: Second synchronization returned new punches.",
      );
    }

    console.log("");
    console.log(
      "TEST 2 PASSED.",
    );

    /*
     * ==================================================
     * CLEANUP
     * ==================================================
     */
    console.log("");
    console.log(
      "CLEANING UP TEST DATA",
    );
    console.log(
      "----------------------------------------",
    );

    await cleanup();

    console.log(
      "Test data cleaned up.",
    );

    console.log("");
    console.log("========================================");
    console.log(
      "ALL SQL SERVER SYNC TESTS PASSED",
    );
    console.log("========================================");
  } catch (error: unknown) {
    console.error("");
    console.error(
      "SQL SERVER MACHINE SYNC TEST FAILED",
    );
    console.error("");

    console.dir(
      error,
      {
        depth: null,
      },
    );

    /*
     * Always clean up our test records.
     */
    try {
      await cleanup();
      console.log("");
      console.log(
        "Test data cleaned up after failure.",
      );
    } catch (cleanupError) {
      console.error(
        "Cleanup failed:",
      );

      console.error(
        cleanupError,
      );
    }

    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main();