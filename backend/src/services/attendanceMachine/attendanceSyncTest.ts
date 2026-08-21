import {
  processTransactions,
} from "./mock/attendanceProcessor";

import {
  mockTransactions,
} from "./mock/mockData";

import {
  syncAttendanceToDatabase,
} from "./attendanceSync.service";

async function runSyncTest(): Promise<void> {
  console.log("========================================");
  console.log("MOCK ATTENDANCE → POSTGRESQL SYNC TEST");
  console.log("========================================");

  try {
    /*
     * Step 1:
     * Process mock machine transactions.
     */
    console.log("");
    console.log("Processing mock transactions...");

    const processedRecords =
  await processTransactions(
    mockTransactions
  );

    console.log(
      `Processed records: ${processedRecords.length}`
    );

    /*
     * Step 2:
     * Synchronize processed attendance
     * with PostgreSQL.
     */
    console.log("");
    console.log(
      "Synchronizing attendance with PostgreSQL..."
    );

    const result =
      await syncAttendanceToDatabase(
        processedRecords
      );

    /*
     * Step 3:
     * Display synchronization summary.
     */
    console.log("");
    console.log("========================================");
    console.log("SYNC RESULT");
    console.log("========================================");

    console.log(
      `Processed : ${result.processed}`
    );

    console.log(
      `Inserted  : ${result.inserted}`
    );

    console.log(
      `Updated   : ${result.updated}`
    );

    console.log(
      `Skipped   : ${result.skipped}`
    );

    console.log(
      `Errors    : ${result.errors}`
    );

    /*
     * Step 4:
     * Display individual operations.
     */
    console.log("");
    console.log("SYNC DETAILS");
    console.table(
      result.details
    );

    /*
     * Fail loudly if any database
     * synchronization error occurred.
     */
    if (result.errors > 0) {
      throw new Error(
        "Attendance synchronization completed with database errors."
      );
    }

    console.log("");
    console.log(
      "Attendance synchronization test completed successfully."
    );
  } catch (error) {
    console.error("");
    console.error(
      "========================================"
    );

    console.error(
      "ATTENDANCE SYNC TEST FAILED"
    );

    console.error(
      "========================================"
    );

    if (error instanceof Error) {
      console.error(
        error.message
      );
    } else {
      console.error(error);
    }

    process.exitCode = 1;
  }
}

runSyncTest();