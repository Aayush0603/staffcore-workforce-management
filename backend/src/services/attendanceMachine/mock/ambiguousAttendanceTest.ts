import {
  processTransactions,
} from "./attendanceProcessor";

import {
  MachineTransaction,
} from "../types";

async function runAmbiguousAttendanceTest(): Promise<void> {
  console.log("========================================");
  console.log("AMBIGUOUS MACHINE → ATTENDANCE TEST");
  console.log("========================================");

  const transactions: MachineTransaction[] = [
    {
      machineUserId: "6",
      transactionTime:
        "2026-08-12T22:00:00+05:30",
      verificationType: "FINGERPRINT",
      deviceSerial: "MOCK-X2008",
    },
    {
      machineUserId: "6",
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

    if (
      result.employeeId !== null
    ) {
      throw new Error(
        `Ambiguous machine identity must not resolve to an employee. Received employeeId: ${result.employeeId}`
      );
    }

    if (
      result.processingStatus !==
      "AMBIGUOUS_MACHINE_MAPPING"
    ) {
      throw new Error(
        `Expected AMBIGUOUS_MACHINE_MAPPING, received ${result.processingStatus}`
      );
    }

    if (
      result.checkOut !== null
    ) {
      throw new Error(
        "Ambiguous mapping must not produce a checkout."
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
      result.requiredHours !== null
    ) {
      throw new Error(
        "Required hours must be null when employee mapping is ambiguous."
      );
    }

    console.log("");
    console.log(
      "AMBIGUOUS ATTENDANCE TEST: PASSED"
    );
  } catch (error) {
    console.error("");
    console.error(
      "AMBIGUOUS ATTENDANCE TEST: FAILED"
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

runAmbiguousAttendanceTest();