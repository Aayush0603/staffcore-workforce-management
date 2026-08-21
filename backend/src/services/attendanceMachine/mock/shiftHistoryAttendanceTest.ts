import {
  processTransactions,
} from "./attendanceProcessor";

import {
  MachineTransaction,
} from "../types";

async function runShiftHistoryAttendanceTest(): Promise<void> {
  console.log("========================================");
  console.log("SHIFT HISTORY ATTENDANCE TEST");
  console.log("========================================");

  const transactions: MachineTransaction[] = [
    /*
     * Employee 6 - Morning Shift
     * 2026-08-05
     * Morning Shift: 07:00 -> 15:00
     */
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

    /*
     * Employee 6 - Night Shift
     * 2026-08-12
     * Night Shift: 22:00 -> 07:00
     */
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
        `Expected 2 attendance records, received ${results.length}`
      );
    }

    const morningRecord =
      results.find(
        (record) =>
          record.workDate ===
          "2026-08-05"
      );

    const nightRecord =
      results.find(
        (record) =>
          record.workDate ===
          "2026-08-12"
      );

    if (!morningRecord) {
      throw new Error(
        "Morning shift attendance record was not found."
      );
    }

    if (!nightRecord) {
      throw new Error(
        "Night shift attendance record was not found."
      );
    }

    /*
     * Morning Shift verification.
     */
    if (
      morningRecord.employeeId !== 6
    ) {
      throw new Error(
        "Morning record employee mapping is incorrect."
      );
    }

    if (
      morningRecord.requiredHours !== 8
    ) {
      throw new Error(
        `Morning shift required hours should be 8, received ${morningRecord.requiredHours}`
      );
    }

    if (
      morningRecord.totalHours !== 8
    ) {
      throw new Error(
        `Morning shift total hours should be 8, received ${morningRecord.totalHours}`
      );
    }

    if (
      morningRecord.overtimeHours !== 0
    ) {
      throw new Error(
        `Morning shift overtime should be 0, received ${morningRecord.overtimeHours}`
      );
    }

    if (
      morningRecord.attendanceStatus !==
      "PRESENT"
    ) {
      throw new Error(
        `Morning shift status should be PRESENT, received ${morningRecord.attendanceStatus}`
      );
    }

    /*
     * Night Shift verification.
     */
    if (
      nightRecord.employeeId !== 6
    ) {
      throw new Error(
        "Night record employee mapping is incorrect."
      );
    }

    if (
      nightRecord.requiredHours !== 8
    ) {
      throw new Error(
        `Night shift required hours should be 8, received ${nightRecord.requiredHours}`
      );
    }

    if (
      nightRecord.totalHours !== 8
    ) {
      throw new Error(
        `Night shift total hours should be 8, received ${nightRecord.totalHours}`
      );
    }

    if (
      nightRecord.overtimeHours !== 0
    ) {
      throw new Error(
        `Night shift overtime should be 0, received ${nightRecord.overtimeHours}`
      );
    }

    if (
      nightRecord.attendanceStatus !==
      "PRESENT"
    ) {
      throw new Error(
        `Night shift status should be PRESENT, received ${nightRecord.attendanceStatus}`
      );
    }

    console.log("");
    console.log(
      "MORNING SHIFT: PASSED"
    );

    console.log(
      "NIGHT SHIFT: PASSED"
    );

    console.log("");
    console.log(
      "SHIFT HISTORY ATTENDANCE TEST: PASSED"
    );
  } catch (error) {
    console.error("");
    console.error(
      "SHIFT HISTORY ATTENDANCE TEST: FAILED"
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

runShiftHistoryAttendanceTest();
