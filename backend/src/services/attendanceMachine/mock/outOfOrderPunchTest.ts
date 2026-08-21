import {
  processTransactions,
} from "./attendanceProcessor";

import {
  MachineTransaction,
} from "../types";

async function runOutOfOrderPunchTest(): Promise<void> {
  console.log("========================================");
  console.log("OUT-OF-ORDER PUNCH TEST");
  console.log("========================================");

  /*
   * Deliberately provide the OUT punch first.
   *
   * Actual chronological order:
   *
   * 07:00 → IN
   * 15:00 → OUT
   */
  const transactions: MachineTransaction[] = [
    {
      machineUserId: "10",
      transactionTime:
        "2026-08-22T15:00:00+05:30",
      verificationType: "FINGERPRINT",
      deviceSerial: "MOCK-X2008",
    },
    {
      machineUserId: "10",
      transactionTime:
        "2026-08-22T07:00:00+05:30",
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

    if (results.length !== 1) {
      throw new Error(
        `Expected 1 result, received ${results.length}`
      );
    }

    const result = results[0];

    if (
      result.employeeId !== 10
    ) {
      throw new Error(
        `Expected employeeId 10, received ${result.employeeId}`
      );
    }

    if (
      result.checkIn !==
      "2026-08-22T07:00:00+05:30"
    ) {
      throw new Error(
        `Expected check-in at 07:00, received ${result.checkIn}`
      );
    }

    if (
      result.checkOut !==
      "2026-08-22T15:00:00+05:30"
    ) {
      throw new Error(
        `Expected checkout at 15:00, received ${result.checkOut}`
      );
    }

    if (
      result.totalHours !== 8
    ) {
      throw new Error(
        `Expected 8 total hours, received ${result.totalHours}`
      );
    }

    if (
      result.requiredHours !== 8
    ) {
      throw new Error(
        `Expected 8 required hours, received ${result.requiredHours}`
      );
    }

    if (
      result.overtimeHours !== 0
    ) {
      throw new Error(
        `Expected 0 overtime hours, received ${result.overtimeHours}`
      );
    }

    if (
      result.attendanceStatus !==
      "PRESENT"
    ) {
      throw new Error(
        `Expected PRESENT, received ${result.attendanceStatus}`
      );
    }

    if (
      result.processingStatus !==
      "PROCESSED"
    ) {
      throw new Error(
        `Expected PROCESSED, received ${result.processingStatus}`
      );
    }

    console.log("");
    console.log(
      "OUT-OF-ORDER PUNCH TEST: PASSED"
    );

  } catch (error) {
    console.error("");
    console.error(
      "OUT-OF-ORDER PUNCH TEST: FAILED"
    );

    if (error instanceof Error) {
      console.error(error.message);
    } else {
      console.error(error);
    }

    process.exitCode = 1;
  }
}

runOutOfOrderPunchTest();