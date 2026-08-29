import pool from "../../config/db";

import {
  processTransactionsWithClient,
} from "./attendanceMachineProcessor.service";

import {
  MachineTransaction,
} from "./types";

async function runTest(
  name: string,
  transactions: MachineTransaction[],
): Promise<void> {
  console.log("");
  console.log("========================================");
  console.log(name);
  console.log("========================================");

  const client =
    await pool.connect();

  try {
    await client.query("BEGIN");

    const results =
      await processTransactionsWithClient(
        client,
        transactions,
      );

    console.dir(
      results,
      {
        depth: null,
      },
    );

    await client.query("ROLLBACK");

    console.log("");
    console.log(
      "Transaction rolled back.",
    );

    if (
      results.length === 0
    ) {
      throw new Error(
        "Test failed: no processing result returned.",
      );
    }

    return;
  } catch (error) {
    try {
      await client.query(
        "ROLLBACK",
      );
    } catch {
      // Ignore rollback errors.
    }

    throw error;
  } finally {
    client.release();
  }
}

async function main(): Promise<void> {
  console.log("========================================");
  console.log(
    "SQL SERVER → ATTENDANCE PROCESSOR TEST",
  );
  console.log("========================================");

  /*
   * TEST 1
   *
   * Normal day shift.
   *
   * Existing test mapping:
   *
   * machine user 2
   * device MOCK-X2008
   * employee EMP001
   *
   * The existing employee has a valid shift
   * assignment in the test database.
   */
  await runTest(
    "TEST 1: NORMAL DAY SHIFT",
    [
      {
        machineUserId: "2",

        transactionTime:
          "2026-08-05T07:00:00+05:30",

        verificationType:
          "in",

        deviceSerial:
          "MOCK-X2008",
      },

      {
        machineUserId: "2",

        transactionTime:
          "2026-08-05T15:00:00+05:30",

        verificationType:
          "out",

        deviceSerial:
          "MOCK-X2008",
      },
    ],
  );

  /*
   * TEST 2
   *
   * Multiple completed punch pairs.
   *
   * Expected logical result:
   *
   * 07:00 → 12:00 = 5 hours
   * 13:00 → 16:00 = 3 hours
   *
   * Total = 8 hours
   *
   * The existing processor should aggregate
   * these into one attendance result.
   */
  await runTest(
    "TEST 2: MULTIPLE PUNCH PAIRS",
    [
      {
        machineUserId: "2",

        transactionTime:
          "2026-08-06T07:00:00+05:30",

        verificationType:
          "in",

        deviceSerial:
          "MOCK-X2008",
      },

      {
        machineUserId: "2",

        transactionTime:
          "2026-08-06T12:00:00+05:30",

        verificationType:
          "out",

        deviceSerial:
          "MOCK-X2008",
      },

      {
        machineUserId: "2",

        transactionTime:
          "2026-08-06T13:00:00+05:30",

        verificationType:
          "in",

        deviceSerial:
          "MOCK-X2008",
      },

      {
        machineUserId: "2",

        transactionTime:
          "2026-08-06T16:00:00+05:30",

        verificationType:
          "out",

        deviceSerial:
          "MOCK-X2008",
      },
    ],
  );

  /*
   * TEST 3
   *
   * Missing checkout.
   */
  await runTest(
    "TEST 3: MISSING CHECKOUT",
    [
      {
        machineUserId: "2",

        transactionTime:
          "2026-08-07T07:00:00+05:30",

        verificationType:
          "in",

        deviceSerial:
          "MOCK-X2008",
      },
    ],
  );

  /*
   * TEST 4
   *
   * Unknown machine user.
   */
  await runTest(
    "TEST 4: UNKNOWN MACHINE USER",
    [
      {
        machineUserId:
          "999999",

        transactionTime:
          "2026-08-08T07:00:00+05:30",

        verificationType:
          "in",

        deviceSerial:
          "MOCK-X2008",
      },

      {
        machineUserId:
          "999999",

        transactionTime:
          "2026-08-08T15:00:00+05:30",

        verificationType:
          "out",

        deviceSerial:
          "MOCK-X2008",
      },
    ],
  );

  /*
   * TEST 5
   *
   * Unknown device.
   */
  await runTest(
    "TEST 5: UNKNOWN DEVICE",
    [
      {
        machineUserId: "2",

        transactionTime:
          "2026-08-09T07:00:00+05:30",

        verificationType:
          "in",

        deviceSerial:
          "UNKNOWN-DEVICE",
      },

      {
        machineUserId: "2",

        transactionTime:
          "2026-08-09T15:00:00+05:30",

        verificationType:
          "out",

        deviceSerial:
          "UNKNOWN-DEVICE",
      },
    ],
  );

  /*
   * TEST 6
   *
   * Night-shift boundary test.
   *
   * IMPORTANT:
   *
   * The first punch is 22:00 IST on August 10.
   * The second punch is 07:00 IST on August 11.
   *
   * We are specifically observing what workDate
   * the existing processor produces.
   *
   * We are NOT assuming the result is correct yet.
   */
  await runTest(
    "TEST 6: NIGHT SHIFT DATE BOUNDARY",
    [
      {
        machineUserId: "2",

        transactionTime:
          "2026-08-10T22:00:00+05:30",

        verificationType:
          "in",

        deviceSerial:
          "MOCK-X2008",
      },

      {
        machineUserId: "2",

        transactionTime:
          "2026-08-11T07:00:00+05:30",

        verificationType:
          "out",

        deviceSerial:
          "MOCK-X2008",
      },
    ],
  );

  console.log("");
  console.log("========================================");
  console.log(
    "PROCESSOR COMPATIBILITY TEST COMPLETED",
  );
  console.log("========================================");
}

main()
  .catch(
    (error: unknown) => {
      console.error("");
      console.error(
        "PROCESSOR COMPATIBILITY TEST FAILED",
      );
      console.error("");

      console.dir(
        error,
        {
          depth: null,
        },
      );

      process.exitCode = 1;
    },
  )
  .finally(
    async () => {
      await pool.end();
    },
  );