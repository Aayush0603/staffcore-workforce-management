import {
  processTransactions,
} from "./attendanceProcessor";

import {
  MachineTransaction,
} from "../types";

async function runAmbiguousShiftAttendanceTest(): Promise<void> {
  console.log("========================================");
  console.log("AMBIGUOUS SHIFT → ATTENDANCE TEST");
  console.log("========================================");

  const transactions: MachineTransaction[] = [
    {
      machineUserId: "9",
      transactionTime:
        "2026-08-12T22:00:00+05:30",
      verificationType: "FINGERPRINT",
      deviceSerial: "MOCK-X2008",
    },
    {
      machineUserId: "9",
      transactionTime:
        "2026-08-13T06:00:00+05:30",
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
        `Expected 1 processing result, received ${results.length}`
      );
    }

    const result = results[0];

    if (result.employeeId !== 9) {
      throw new Error(
        `Expected employeeId 9, received ${result.employeeId}`
      );
    }

    if (
      result.processingStatus !==
      "AMBIGUOUS_SHIFT_ASSIGNMENT"
    ) {
      throw new Error(
        `Expected AMBIGUOUS_SHIFT_ASSIGNMENT, received ${result.processingStatus}`
      );
    }

    if (result.checkOut !== null) {
      throw new Error(
        "Ambiguous shift assignment must not produce a checkout."
      );
    }

    if (result.totalHours !== 0) {
      throw new Error(
        `Expected totalHours 0, received ${result.totalHours}`
      );
    }

    if (result.requiredHours !== null) {
      throw new Error(
        "Required hours must be null for an ambiguous shift."
      );
    }

    if (result.overtimeHours !== 0) {
      throw new Error(
        `Expected overtimeHours 0, received ${result.overtimeHours}`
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
      "AMBIGUOUS SHIFT ATTENDANCE TEST: PASSED"
    );
  } catch (error) {
    console.error("");
    console.error(
      "AMBIGUOUS SHIFT ATTENDANCE TEST: FAILED"
    );

    if (error instanceof Error) {
      console.error(error.message);
    } else {
      console.error(error);
    }

    process.exitCode = 1;
  }
}

runAmbiguousShiftAttendanceTest();