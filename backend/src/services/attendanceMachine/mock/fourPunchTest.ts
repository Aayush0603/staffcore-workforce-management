import {
  processTransactions,
} from "./attendanceProcessor";

import {
  MachineTransaction,
} from "../types";

async function runFourPunchTest(): Promise<void> {
  console.log("========================================");
  console.log("FOUR PUNCH TEST");
  console.log("========================================");

  const transactions: MachineTransaction[] = [
    {
      machineUserId: "10",
      transactionTime:
        "2026-08-21T07:00:00+05:30",
      verificationType: "FINGERPRINT",
      deviceSerial: "MOCK-X2008",
    },
    {
      machineUserId: "10",
      transactionTime:
        "2026-08-21T12:00:00+05:30",
      verificationType: "FINGERPRINT",
      deviceSerial: "MOCK-X2008",
    },
    {
      machineUserId: "10",
      transactionTime:
        "2026-08-21T13:00:00+05:30",
      verificationType: "FINGERPRINT",
      deviceSerial: "MOCK-X2008",
    },
    {
      machineUserId: "10",
      transactionTime:
        "2026-08-21T16:00:00+05:30",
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
     * We expect two attendance periods
     * because the processor currently pairs
     * transactions sequentially.
     */
    if (results.length !== 2) {
      throw new Error(
        `Expected 2 results, received ${results.length}`
      );
    }

    const first = results[0];
    const second = results[1];

    /*
     * First period:
     * 07:00 → 12:00 = 5 hours
     */
    if (
      first.checkIn !==
      "2026-08-21T07:00:00+05:30"
    ) {
      throw new Error(
        "First period has incorrect check-in."
      );
    }

    if (
      first.checkOut !==
      "2026-08-21T12:00:00+05:30"
    ) {
      throw new Error(
        "First period has incorrect checkout."
      );
    }

    if (
      first.totalHours !== 5
    ) {
      throw new Error(
        `Expected first period to have 5 hours, received ${first.totalHours}`
      );
    }

    /*
     * Second period:
     * 13:00 → 16:00 = 3 hours
     */
    if (
      second.checkIn !==
      "2026-08-21T13:00:00+05:30"
    ) {
      throw new Error(
        "Second period has incorrect check-in."
      );
    }

    if (
      second.checkOut !==
      "2026-08-21T16:00:00+05:30"
    ) {
      throw new Error(
        "Second period has incorrect checkout."
      );
    }

    if (
      second.totalHours !== 3
    ) {
      throw new Error(
        `Expected second period to have 3 hours, received ${second.totalHours}`
      );
    }

    /*
     * Verify the processor currently creates
     * two separate records rather than combining
     * the periods.
     */
    const combinedHours =
      first.totalHours +
      second.totalHours;

    if (
      combinedHours !== 8
    ) {
      throw new Error(
        `Expected combined hours to equal 8, received ${combinedHours}`
      );
    }

    console.log("");
    console.log(
      "Combined working hours: 8"
    );

    console.log(
      "First period: 5 hours"
    );

    console.log(
      "Second period: 3 hours"
    );

    console.log("");
    console.log(
      "FOUR PUNCH TEST: PASSED"
    );

  } catch (error) {
    console.error("");
    console.error(
      "FOUR PUNCH TEST: FAILED"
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

runFourPunchTest();