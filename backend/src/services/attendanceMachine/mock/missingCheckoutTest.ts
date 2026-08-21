import {
  processTransactions,
} from "./attendanceProcessor";

import {
  MachineTransaction,
} from "../types";

async function runMissingCheckoutTest(): Promise<void> {
  console.log("========================================");
  console.log("MISSING CHECKOUT TEST");
  console.log("========================================");

  const transactions: MachineTransaction[] = [
    {
      machineUserId: "2",
      transactionTime:
        "2026-08-17T22:00:00+05:30",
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

    if (
      results.length !== 1
    ) {
      throw new Error(
        `Expected 1 result, received ${results.length}`
      );
    }

    const result =
      results[0];

    if (
      result.employeeId !== 2
    ) {
      throw new Error(
        "Employee mapping failed."
      );
    }

    if (
      result.processingStatus !==
      "MISSING_CHECKOUT"
    ) {
      throw new Error(
        `Expected MISSING_CHECKOUT, received ${result.processingStatus}`
      );
    }

    if (
      result.checkIn !==
      "2026-08-17T22:00:00+05:30"
    ) {
      throw new Error(
        "Check-in timestamp is incorrect."
      );
    }

    if (
      result.checkOut !== null
    ) {
      throw new Error(
        "Checkout should be null."
      );
    }

    if (
      result.requiredHours !== 8
    ) {
      throw new Error(
        `Expected required hours 8, received ${result.requiredHours}`
      );
    }

    if (
      result.totalHours !== 0
    ) {
      throw new Error(
        `Expected total hours 0, received ${result.totalHours}`
      );
    }

    if (
      result.overtimeHours !== 0
    ) {
      throw new Error(
        `Expected overtime 0, received ${result.overtimeHours}`
      );
    }

    if (
      result.attendanceStatus !==
      "UNMARKED"
    ) {
      throw new Error(
        `Expected UNMARKED, received ${result.attendanceStatus}`
      );
    }

    console.log("");
    console.log(
      "MISSING CHECKOUT TEST: PASSED"
    );
    console.log("");
  } catch (error) {
    console.error("");
    console.error(
      "MISSING CHECKOUT TEST: FAILED"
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

runMissingCheckoutTest();