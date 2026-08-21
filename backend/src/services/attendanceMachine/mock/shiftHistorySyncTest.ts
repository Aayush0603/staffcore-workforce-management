import {
  processTransactions,
} from "./attendanceProcessor";

import {
  syncAttendanceToDatabase,
} from "../attendanceSync.service";

import {
  MachineTransaction,
} from "../types";

async function runShiftHistorySyncTest(): Promise<void> {
  console.log("========================================");
  console.log("SHIFT HISTORY → DATABASE SYNC TEST");
  console.log("========================================");

  const transactions: MachineTransaction[] = [
    {
      machineUserId: "SHIFT-HISTORY-6",
      transactionTime:
        "2026-08-05T07:00:00+05:30",
      verificationType: "FINGERPRINT",
      deviceSerial: "MOCK-X2008",
    },
    {
      machineUserId: "SHIFT-HISTORY-6",
      transactionTime:
        "2026-08-05T15:00:00+05:30",
      verificationType: "FINGERPRINT",
      deviceSerial: "MOCK-X2008",
    },
    {
      machineUserId: "SHIFT-HISTORY-6",
      transactionTime:
        "2026-08-12T22:00:00+05:30",
      verificationType: "FINGERPRINT",
      deviceSerial: "MOCK-X2008",
    },
    {
      machineUserId: "SHIFT-HISTORY-6",
      transactionTime:
        "2026-08-13T06:00:00+05:30",
      verificationType: "FINGERPRINT",
      deviceSerial: "MOCK-X2008",
    },
  ];

  try {
    console.log("");
    console.log("Processing transactions...");

    const processedRecords =
      await processTransactions(
        transactions
      );

    console.log(
      `Processed records: ${processedRecords.length}`
    );

    console.log("");
    console.log(
      "Synchronizing with PostgreSQL..."
    );

    const result =
      await syncAttendanceToDatabase(
        processedRecords
      );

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

    console.log("");
    console.log("SYNC DETAILS");
    console.table(
      result.details
    );

    if (
      result.processed !== 2
    ) {
      throw new Error(
        `Expected 2 processed attendance records, received ${result.processed}`
      );
    }

    if (
      result.errors !== 0
    ) {
      throw new Error(
        "Database synchronization reported errors."
      );
    }

    if (
      result.skipped !== 0
    ) {
      throw new Error(
        "Historical attendance should not be skipped."
      );
    }

    console.log("");
    console.log(
      "SHIFT HISTORY DATABASE SYNC TEST: PASSED"
    );
  } catch (error) {
    console.error("");
    console.error(
      "SHIFT HISTORY DATABASE SYNC TEST: FAILED"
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

runShiftHistorySyncTest();
