import pool from "../../config/db";

import {
  PoolClient,
} from "pg";

import {
  processTransactionsWithClient,
} from "./attendanceMachineProcessor.service";

import {
  syncAttendanceToDatabaseWithClient,
} from "./attendanceSync.service";

import {
  MachineTransaction,
} from "./types";

async function cleanupAttendance(
  employeeIds: number[],
  dates: string[],
): Promise<void> {
  await pool.query(
    `
    DELETE FROM attendance
    WHERE employee_id = ANY($1::int[])
      AND attendance_date = ANY($2::date[])
    `,
    [
      employeeIds,
      dates,
    ],
  );
}

async function getAttendance(
  client: PoolClient,
  employeeId: number,
  workDate: string,
) {
  const result = await client.query(
    `
    SELECT
      id,
      employee_id,
      attendance_date,
      check_in,
      check_out,
      total_hours,
      overtime_hours,
      status
    FROM attendance
    WHERE employee_id = $1
      AND attendance_date = $2
    ORDER BY id
    `,
    [
      employeeId,
      workDate,
    ],
  );

  return result.rows;
}

async function runAttendanceDatabaseIntegrationTest(): Promise<void> {
  console.log("========================================");
  console.log(
    "ATTENDANCE DATABASE INTEGRATION TEST",
  );
  console.log("========================================");

  let client: PoolClient | null = null;

  const testEmployeeIds = [
    6,
    10,
  ];

  const testDates = [
    "2026-08-05",
    "2026-08-12",
    "2026-08-19",
    "2026-08-21",
  ];

  try {
    /*
     * Remove any previous test attendance
     * before starting.
     */
    await cleanupAttendance(
      testEmployeeIds,
      testDates,
    );

    /*
     * Get a PostgreSQL transaction client.
     */
    client =
      await pool.connect();

    await client.query(
      "BEGIN",
    );

    console.log("");
    console.log(
      "PostgreSQL transaction: STARTED",
    );

    /*
     * =====================================================
     * TEST 1
     * =====================================================
     *
     * Normal 8-hour attendance.
     */
    console.log("");
    console.log(
      "TEST 1: NORMAL ATTENDANCE",
    );
    console.log(
      "----------------------------------------",
    );

    const normalTransactions:
      MachineTransaction[] = [
        {
          machineUserId:
            "SHIFT-HISTORY-6",

          transactionTime:
            "2026-08-05T07:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },

        {
          machineUserId:
            "SHIFT-HISTORY-6",

          transactionTime:
            "2026-08-05T15:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },
      ];

    const normalProcessed =
      await processTransactionsWithClient(
        client,
        normalTransactions,
      );

    console.dir(
      normalProcessed,
      {
        depth: null,
      },
    );

    const normalSync =
      await syncAttendanceToDatabaseWithClient(
        client,
        normalProcessed,
      );

    console.log(
      "SYNC RESULT:",
      normalSync,
    );

    if (
      normalSync.inserted !== 1 ||
      normalSync.errors !== 0 ||
      normalSync.skipped !== 0
    ) {
      throw new Error(
        "TEST 1 FAILED: Normal attendance was not inserted correctly.",
      );
    }

    console.log(
      "TEST 1 PASSED.",
    );

    /*
     * =====================================================
     * TEST 2
     * =====================================================
     *
     * Four punches:
     *
     * 07:00 -> 12:00 = 5 hours
     * 13:00 -> 16:00 = 3 hours
     *
     * Processor should aggregate them into
     * ONE attendance record containing 8 hours.
     */
    console.log("");
    console.log(
      "TEST 2: FOUR-PUNCH AGGREGATION",
    );
    console.log(
      "----------------------------------------",
    );

    const fourPunchTransactions:
      MachineTransaction[] = [
        {
          machineUserId:
            "10",

          transactionTime:
            "2026-08-21T07:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },

        {
          machineUserId:
            "10",

          transactionTime:
            "2026-08-21T12:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },

        {
          machineUserId:
            "10",

          transactionTime:
            "2026-08-21T13:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },

        {
          machineUserId:
            "10",

          transactionTime:
            "2026-08-21T16:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },
      ];

    const fourPunchProcessed =
      await processTransactionsWithClient(
        client,
        fourPunchTransactions,
      );

    console.dir(
      fourPunchProcessed,
      {
        depth: null,
      },
    );

    if (
      fourPunchProcessed.length !== 1
    ) {
      throw new Error(
        `TEST 2 FAILED: Expected 1 processed record, received ${fourPunchProcessed.length}.`,
      );
    }

    const fourPunchRecord =
      fourPunchProcessed[0];

    if (
      fourPunchRecord.totalHours !== 8
    ) {
      throw new Error(
        `TEST 2 FAILED: Expected 8 total hours, received ${fourPunchRecord.totalHours}.`,
      );
    }

    if (
      fourPunchRecord.attendanceStatus !==
      "PRESENT"
    ) {
      throw new Error(
        `TEST 2 FAILED: Expected PRESENT, received ${fourPunchRecord.attendanceStatus}.`,
      );
    }

    const fourPunchSync =
      await syncAttendanceToDatabaseWithClient(
        client,
        fourPunchProcessed,
      );

    console.log(
      "SYNC RESULT:",
      fourPunchSync,
    );

    if (
      fourPunchSync.inserted !== 1 ||
      fourPunchSync.errors !== 0 ||
      fourPunchSync.skipped !== 0
    ) {
      throw new Error(
        "TEST 2 FAILED: Four-punch attendance was not inserted correctly.",
      );
    }

    console.log(
      "TEST 2 PASSED.",
    );

    /*
     * =====================================================
     * TEST 3
     * =====================================================
     *
     * Missing checkout must not create
     * an attendance record.
     */
    console.log("");
    console.log(
      "TEST 3: MISSING CHECKOUT",
    );
    console.log(
      "----------------------------------------",
    );

    const missingCheckoutTransactions:
      MachineTransaction[] = [
        {
          machineUserId:
            "10",

          transactionTime:
            "2026-08-19T07:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },
      ];

    const missingProcessed =
      await processTransactionsWithClient(
        client,
        missingCheckoutTransactions,
      );

    console.dir(
      missingProcessed,
      {
        depth: null,
      },
    );

    if (
      missingProcessed.length !== 1
    ) {
      throw new Error(
        "TEST 3 FAILED: Expected one missing-checkout result.",
      );
    }

    if (
      missingProcessed[0]
        .processingStatus !==
      "MISSING_CHECKOUT"
    ) {
      throw new Error(
        `TEST 3 FAILED: Expected MISSING_CHECKOUT, received ${missingProcessed[0].processingStatus}.`,
      );
    }

    const missingSync =
      await syncAttendanceToDatabaseWithClient(
        client,
        missingProcessed,
      );

    console.log(
      "SYNC RESULT:",
      missingSync,
    );

    if (
      missingSync.skipped !== 1 ||
      missingSync.errors !== 0
    ) {
      throw new Error(
        "TEST 3 FAILED: Missing checkout was not skipped correctly.",
      );
    }

    console.log(
      "TEST 3 PASSED.",
    );

    /*
     * =====================================================
     * TEST 4
     * =====================================================
     *
     * Existing attendance must be updated
     * rather than creating a duplicate row.
     *
     * The four-punch record already exists
     * for employee 10 / 2026-08-21.
     */
    console.log("");
    console.log(
      "TEST 4: EXISTING ATTENDANCE UPDATE",
    );
    console.log(
      "----------------------------------------",
    );

    const updateTransactions:
      MachineTransaction[] = [
        {
          machineUserId:
            "10",

          transactionTime:
            "2026-08-21T07:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },

        {
          machineUserId:
            "10",

          transactionTime:
            "2026-08-21T12:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },

        {
          machineUserId:
            "10",

          transactionTime:
            "2026-08-21T13:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },

        {
          machineUserId:
            "10",

          transactionTime:
            "2026-08-21T17:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },
      ];

    const updateProcessed =
      await processTransactionsWithClient(
        client,
        updateTransactions,
      );

    console.dir(
      updateProcessed,
      {
        depth: null,
      },
    );

    if (
      updateProcessed.length !== 1
    ) {
      throw new Error(
        "TEST 4 FAILED: Expected one update record.",
      );
    }

    if (
      updateProcessed[0]
        .totalHours !== 9
    ) {
      throw new Error(
        `TEST 4 FAILED: Expected 9 total hours, received ${updateProcessed[0].totalHours}.`,
      );
    }

    const updateSync =
      await syncAttendanceToDatabaseWithClient(
        client,
        updateProcessed,
      );

    console.log(
      "SYNC RESULT:",
      updateSync,
    );

    if (
      updateSync.updated !== 1 ||
      updateSync.errors !== 0
    ) {
      throw new Error(
        "TEST 4 FAILED: Existing attendance was not updated correctly.",
      );
    }

    const updatedRows =
      await getAttendance(
        client,
        10,
        "2026-08-21",
      );

    if (
      updatedRows.length !== 1
    ) {
      throw new Error(
        `TEST 4 FAILED: Expected exactly 1 attendance row, received ${updatedRows.length}.`,
      );
    }

    const updatedRow =
      updatedRows[0];

    if (
      Number(
        updatedRow.total_hours,
      ) !== 9
    ) {
      throw new Error(
        `TEST 4 FAILED: Database total_hours should be 9, received ${updatedRow.total_hours}.`,
      );
    }

    if (
      updatedRow.status !==
      "PRESENT"
    ) {
      throw new Error(
        `TEST 4 FAILED: Database status should be PRESENT, received ${updatedRow.status}.`,
      );
    }

    console.log(
      "TEST 4 PASSED.",
    );

    /*
     * =====================================================
     * TEST 5
     * =====================================================
     *
     * Verify that the current transaction
     * contains the expected attendance rows.
     */
    console.log("");
    console.log(
      "TEST 5: DATABASE STATE INSIDE TRANSACTION",
    );
    console.log(
      "----------------------------------------",
    );

    const normalRows =
      await getAttendance(
        client,
        6,
        "2026-08-05",
      );

    const fourPunchRows =
      await getAttendance(
        client,
        10,
        "2026-08-21",
      );

    const missingRows =
      await getAttendance(
        client,
        10,
        "2026-08-19",
      );

    if (
      normalRows.length !== 1
    ) {
      throw new Error(
        "TEST 5 FAILED: Normal attendance row missing.",
      );
    }

    if (
      fourPunchRows.length !== 1
    ) {
      throw new Error(
        "TEST 5 FAILED: Four-punch attendance should have exactly one row.",
      );
    }

    if (
      missingRows.length !== 0
    ) {
      throw new Error(
        "TEST 5 FAILED: Missing-checkout attendance should not exist.",
      );
    }

    console.log(
      "TEST 5 PASSED.",
    );

    /*
     * =====================================================
     * ROLLBACK TEST
     * =====================================================
     *
     * Roll back everything inserted/updated
     * by this integration test.
     */
    console.log("");
    console.log(
      "ROLLBACK TEST",
    );
    console.log(
      "----------------------------------------",
    );

    await client.query(
      "ROLLBACK",
    );

    console.log(
      "PostgreSQL transaction: ROLLED BACK",
    );

    client.release();
    client = null;

    /*
     * Verify that the attendance records
     * disappeared after rollback.
     */
    const normalAfterRollback =
  await pool.query(
    `
    SELECT
      id
    FROM attendance
    WHERE employee_id = $1
      AND attendance_date = $2
    `,
    [
      6,
      "2026-08-05",
    ],
  );

const fourPunchAfterRollback =
  await pool.query(
    `
    SELECT
      id
    FROM attendance
    WHERE employee_id = $1
      AND attendance_date = $2
    `,
    [
      10,
      "2026-08-21",
    ],
  );

    if (
  normalAfterRollback.rows.length !== 0
) {
  throw new Error(
    "ROLLBACK TEST FAILED: Normal attendance still exists.",
  );
}

if (
  fourPunchAfterRollback.rows.length !== 0
) {
  throw new Error(
    "ROLLBACK TEST FAILED: Four-punch attendance still exists.",
  );
}

    console.log(
      "ROLLBACK TEST PASSED.",
    );

    console.log("");
    console.log(
      "========================================",
    );
    console.log(
      "ATTENDANCE DATABASE INTEGRATION TEST: PASSED",
    );
    console.log(
      "========================================",
    );
  } catch (error) {
    console.error("");
    console.error(
      "========================================",
    );
    console.error(
      "ATTENDANCE DATABASE INTEGRATION TEST: FAILED",
    );
    console.error(
      "========================================",
    );

    if (client) {
      try {
        await client.query(
          "ROLLBACK",
        );

        console.error(
          "PostgreSQL transaction: ROLLED BACK",
        );
      } catch {
        console.error(
          "PostgreSQL rollback failed.",
        );
      }

      client.release();
    }

    /*
     * Clean up any records that may have
     * survived outside the transaction.
     */
    try {
      await cleanupAttendance(
        testEmployeeIds,
        testDates,
      );
    } catch (cleanupError) {
      console.error(
        "Cleanup failed:",
        cleanupError,
      );
    }

    if (error instanceof Error) {
      console.error(
        error.message,
      );
    } else {
      console.error(error);
    }

    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

runAttendanceDatabaseIntegrationTest();