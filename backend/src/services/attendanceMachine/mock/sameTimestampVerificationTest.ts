import {
  processTransactions,
} from "./attendanceProcessor";

import {
  MachineTransaction,
} from "../types";

async function runSameTimestampVerificationTest(): Promise<void> {
  console.log("========================================");
  console.log("SAME TIMESTAMP / DIFFERENT VERIFICATION TEST");
  console.log("========================================");

  const transactions: MachineTransaction[] = [
    {
      machineUserId: "10",
      transactionTime:
        "2026-08-23T07:00:00+05:30",
      verificationType: "FINGERPRINT",
      deviceSerial: "MOCK-X2008",
    },
    {
      machineUserId: "10",
      transactionTime:
        "2026-08-23T07:00:00+05:30",
      verificationType: "FACE",
      deviceSerial: "MOCK-X2008",
    },
    {
      machineUserId: "10",
      transactionTime:
        "2026-08-23T15:00:00+05:30",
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

    /*
     * We deliberately expect the current processor
     * to treat FINGERPRINT and FACE as different
     * transactions because verificationType is part
     * of the duplicate key.
     *
     * Therefore:
     *
     * 07:00 FINGERPRINT → IN
     * 07:00 FACE        → OUT
     * 15:00 FINGERPRINT → IN
     *
     * Result:
     *   First period = 0 hours
     *   Second period = MISSING_CHECKOUT
     */
    if (results.length !== 2) {
      throw new Error(
        `Expected 2 results, received ${results.length}`
      );
    }

    const first = results[0];
    const second = results[1];

    if (
      first.checkIn !==
      "2026-08-23T07:00:00+05:30"
    ) {
      throw new Error(
        "First record has incorrect check-in."
      );
    }

    if (
      first.checkOut !==
      "2026-08-23T07:00:00+05:30"
    ) {
      throw new Error(
        "First record should pair the two same-time punches."
      );
    }

    if (
      first.totalHours !== 0
    ) {
      throw new Error(
        `Expected first record to have 0 hours, received ${first.totalHours}`
      );
    }

    if (
      second.checkIn !==
      "2026-08-23T15:00:00+05:30"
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
      "CURRENT BEHAVIOR CONFIRMED"
    );

    console.log(
      "Same timestamp with different verification types are treated as separate transactions."
    );

    console.log("");
    console.log(
      "SAME TIMESTAMP VERIFICATION TEST: PASSED"
    );

  } catch (error) {
    console.error("");
    console.error(
      "SAME TIMESTAMP VERIFICATION TEST: FAILED"
    );

    if (error instanceof Error) {
      console.error(error.message);
    } else {
      console.error(error);
    }

    process.exitCode = 1;
  }
}

runSameTimestampVerificationTest();