import {
  processTransactions,
} from "./attendanceProcessor";

import {
  MachineTransaction,
} from "../types";

async function runThreePunchTest(): Promise<void> {
  console.log("========================================");
  console.log("THREE PUNCH TEST");
  console.log("========================================");

  const transactions: MachineTransaction[] = [
    {
      machineUserId: "10",
      transactionTime:
        "2026-08-20T07:00:00+05:30",
      verificationType: "FINGERPRINT",
      deviceSerial: "MOCK-X2008",
    },
    {
      machineUserId: "10",
      transactionTime:
        "2026-08-20T12:00:00+05:30",
      verificationType: "FINGERPRINT",
      deviceSerial: "MOCK-X2008",
    },
    {
      machineUserId: "10",
      transactionTime:
        "2026-08-20T13:00:00+05:30",
      verificationType: "FINGERPRINT",
      deviceSerial: "MOCK-X2008",
    },
  ];

  try {
    const results =
      await processTransactions(
        transactions
      );

    console.log("");
    console.log("RESULT");
    console.log("========================================");

    console.dir(
      results,
      {
        depth: null,
      }
    );

    if (results.length !== 2) {
      throw new Error(
        `Expected 2 results, received ${results.length}`
      );
    }

    const first = results[0];
    const second = results[1];

    if (
      first.checkIn !==
      "2026-08-20T07:00:00+05:30"
    ) {
      throw new Error(
        "First record has incorrect check-in."
      );
    }

    if (
      first.checkOut !==
      "2026-08-20T12:00:00+05:30"
    ) {
      throw new Error(
        "First record has incorrect checkout."
      );
    }

    if (
      first.totalHours !== 5
    ) {
      throw new Error(
        `Expected first record to have 5 hours, received ${first.totalHours}`
      );
    }

    if (
      second.checkIn !==
      "2026-08-20T13:00:00+05:30"
    ) {
      throw new Error(
        "Second record has incorrect check-in."
      );
    }

    if (
      second.checkOut !== null
    ) {
      throw new Error(
        "Second record should have no checkout."
      );
    }

    if (
      second.processingStatus !==
      "MISSING_CHECKOUT"
    ) {
      throw new Error(
        `Expected MISSING_CHECKOUT, received ${second.processingStatus}`
      );
    }

    console.log("");
    console.log(
      "THREE PUNCH TEST: PASSED"
    );
  } catch (error) {
    console.error("");
    console.error(
      "THREE PUNCH TEST: FAILED"
    );

    if (error instanceof Error) {
      console.error(error.message);
    } else {
      console.error(error);
    }

    process.exitCode = 1;
  }
}

runThreePunchTest();