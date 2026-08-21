import {
  processTransactions,
} from "./attendanceProcessor";

import {
  MachineTransaction,
} from "../types";

async function runNoShiftAssignmentTest(): Promise<void> {
  console.log("========================================");
  console.log("NO SHIFT ASSIGNMENT TEST");
  console.log("========================================");

  const transactions: MachineTransaction[] = [
    {
      machineUserId: "8",
      transactionTime:
        "2026-08-19T08:00:00+05:30",
      verificationType: "FINGERPRINT",
      deviceSerial: "MOCK-X2008",
    },
    {
      machineUserId: "8",
      transactionTime:
        "2026-08-19T16:00:00+05:30",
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

    if (
      result.employeeId !== 8
    ) {
      throw new Error(
        `Expected employeeId 8, received ${result.employeeId}`
      );
    }

    if (
      result.processingStatus !==
      "NO_SHIFT_ASSIGNMENT"
    ) {
      throw new Error(
        `Expected NO_SHIFT_ASSIGNMENT, received ${result.processingStatus}`
      );
    }

    if (
      result.requiredHours !== null
    ) {
      throw new Error(
        `Expected requiredHours to be null, received ${result.requiredHours}`
      );
    }

    if (
      result.totalHours !== 0
    ) {
      throw new Error(
        `Expected totalHours 0, received ${result.totalHours}`
      );
    }

    if (
      result.overtimeHours !== 0
    ) {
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
      "NO SHIFT ASSIGNMENT TEST: PASSED"
    );
  } catch (error) {
    console.error("");
    console.error(
      "NO SHIFT ASSIGNMENT TEST: FAILED"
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

runNoShiftAssignmentTest();