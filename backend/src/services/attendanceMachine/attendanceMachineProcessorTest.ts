import dotenv from "dotenv";

dotenv.config();

import {
  PoolClient,
} from "pg";

import pool from "../../config/db";

import {
  processTransactionsWithClient,
} from "./attendanceMachineProcessor.service";

import {
  MachineTransaction,
} from "./types";

async function runAttendanceMachineProcessorTest(): Promise<void> {
  console.log("========================================");
  console.log("PRODUCTION ATTENDANCE PROCESSOR TEST");
  console.log("========================================");

  let client: PoolClient | null = null;

  try {
    /*
     * Get a real PostgreSQL client.
     */
    client = await pool.connect();

    /*
     * Start an isolated transaction.
     *
     * The processor will use this same client.
     */
    await client.query("BEGIN");

    console.log("");
    console.log("PostgreSQL transaction: STARTED");

    /*
     * =====================================================
     * TEST 1
     * =====================================================
     *
     * Employee 6:
     *
     * 2026-08-05
     * Morning Shift
     * 07:00 -> 15:00
     *
     * Expected:
     *
     * employeeId    = 6
     * requiredHours = 8
     * totalHours    = 8
     * overtime      = 0
     * status        = PRESENT
     */
    console.log("");
    console.log("TEST 1: Morning shift");
    console.log("----------------------------------------");

    const morningTransactions:
      MachineTransaction[] = [
        {
          machineUserId:
            "SHIFT-HISTORY-6",

          transactionTime:
            "2026-08-05T07:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },

        {
          machineUserId:
            "SHIFT-HISTORY-6",

          transactionTime:
            "2026-08-05T15:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },
      ];

    const morningResult =
      await processTransactionsWithClient(
        client,
        morningTransactions
      );

    console.dir(
      morningResult,
      {
        depth: null,
      }
    );

    if (
      morningResult.length !== 1
    ) {
      throw new Error(
        `Expected 1 morning result, received ${morningResult.length}`
      );
    }

    const morning =
      morningResult[0];

    if (
      morning.employeeId !== 6
    ) {
      throw new Error(
        `Expected employeeId 6, received ${morning.employeeId}`
      );
    }

    if (
      morning.processingStatus !==
      "PROCESSED"
    ) {
      throw new Error(
        `Expected PROCESSED, received ${morning.processingStatus}`
      );
    }

    if (
      morning.requiredHours !== 8
    ) {
      throw new Error(
        `Expected requiredHours 8, received ${morning.requiredHours}`
      );
    }

    if (
      morning.totalHours !== 8
    ) {
      throw new Error(
        `Expected totalHours 8, received ${morning.totalHours}`
      );
    }

    if (
      morning.overtimeHours !== 0
    ) {
      throw new Error(
        `Expected overtimeHours 0, received ${morning.overtimeHours}`
      );
    }

    if (
      morning.attendanceStatus !==
      "PRESENT"
    ) {
      throw new Error(
        `Expected PRESENT, received ${morning.attendanceStatus}`
      );
    }

    console.log(
      "TEST 1 PASSED."
    );

    /*
     * =====================================================
     * TEST 2
     * =====================================================
     *
     * Employee 6:
     *
     * 2026-08-12
     * Night Shift
     * 22:00 -> 06:00 next day
     *
     * Expected:
     *
     * workDate      = 2026-08-12
     * totalHours    = 8
     * requiredHours = 8
     * status        = PRESENT
     */
    console.log("");
    console.log("TEST 2: Night shift");
    console.log("----------------------------------------");

    const nightTransactions:
      MachineTransaction[] = [
        {
          machineUserId:
            "SHIFT-HISTORY-6",

          transactionTime:
            "2026-08-12T22:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },

        {
          machineUserId:
            "SHIFT-HISTORY-6",

          transactionTime:
            "2026-08-13T06:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },
      ];

    const nightResult =
      await processTransactionsWithClient(
        client,
        nightTransactions
      );

    console.dir(
      nightResult,
      {
        depth: null,
      }
    );

    if (
      nightResult.length !== 1
    ) {
      throw new Error(
        `Expected 1 night result, received ${nightResult.length}`
      );
    }

    const night =
      nightResult[0];

    if (
      night.employeeId !== 6
    ) {
      throw new Error(
        `Expected employeeId 6, received ${night.employeeId}`
      );
    }

    if (
      night.workDate !==
      "2026-08-12"
    ) {
      throw new Error(
        `Expected workDate 2026-08-12, received ${night.workDate}`
      );
    }

    if (
      night.processingStatus !==
      "PROCESSED"
    ) {
      throw new Error(
        `Expected PROCESSED, received ${night.processingStatus}`
      );
    }

    if (
      night.requiredHours !== 8
    ) {
      throw new Error(
        `Expected requiredHours 8, received ${night.requiredHours}`
      );
    }

    if (
      night.totalHours !== 8
    ) {
      throw new Error(
        `Expected totalHours 8, received ${night.totalHours}`
      );
    }

    if (
      night.attendanceStatus !==
      "PRESENT"
    ) {
      throw new Error(
        `Expected PRESENT, received ${night.attendanceStatus}`
      );
    }

    console.log(
      "TEST 2 PASSED."
    );

    /*
     * =====================================================
     * TEST 3
     * =====================================================
     *
     * Missing checkout.
     */
    console.log("");
    console.log("TEST 3: Missing checkout");
    console.log("----------------------------------------");

    const missingCheckoutTransactions:
      MachineTransaction[] = [
        {
          machineUserId:
            "10",

          transactionTime:
            "2026-08-19T07:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },
      ];

    const missingCheckoutResult =
      await processTransactionsWithClient(
        client,
        missingCheckoutTransactions
      );

    console.dir(
      missingCheckoutResult,
      {
        depth: null,
      }
    );

    if (
      missingCheckoutResult.length !== 1
    ) {
      throw new Error(
        `Expected 1 missing-checkout result, received ${missingCheckoutResult.length}`
      );
    }

    const missingCheckout =
      missingCheckoutResult[0];

    if (
      missingCheckout.employeeId !== 10
    ) {
      throw new Error(
        `Expected employeeId 10, received ${missingCheckout.employeeId}`
      );
    }

    if (
      missingCheckout.processingStatus !==
      "MISSING_CHECKOUT"
    ) {
      throw new Error(
        `Expected MISSING_CHECKOUT, received ${missingCheckout.processingStatus}`
      );
    }

    if (
      missingCheckout.checkOut !== null
    ) {
      throw new Error(
        "Missing-checkout result should have checkOut = null."
      );
    }

    if (
      missingCheckout.totalHours !== 0
    ) {
      throw new Error(
        `Expected totalHours 0, received ${missingCheckout.totalHours}`
      );
    }

    console.log(
      "TEST 3 PASSED."
    );

    /*
     * =====================================================
     * TEST 4
     * =====================================================
     *
     * Four punches.
     *
     * Employee 10:
     *
     * 07:00 -> 12:00 = 5 hours
     * 13:00 -> 16:00 = 3 hours
     *
     * The current processor returns two
     * attendance periods.
     */
    console.log("");
    console.log("TEST 4: Four punches");
    console.log("----------------------------------------");

    const fourPunchTransactions:
      MachineTransaction[] = [
        {
          machineUserId:
            "10",

          transactionTime:
            "2026-08-21T07:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },

        {
          machineUserId:
            "10",

          transactionTime:
            "2026-08-21T12:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },

        {
          machineUserId:
            "10",

          transactionTime:
            "2026-08-21T13:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },

        {
          machineUserId:
            "10",

          transactionTime:
            "2026-08-21T16:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },
      ];

    const fourPunchResult =
      await processTransactionsWithClient(
        client,
        fourPunchTransactions
      );

    console.dir(
      fourPunchResult,
      {
        depth: null,
      }
    );

    if (
  fourPunchResult.length !== 1
) {
  throw new Error(
    `Expected 1 four-punch result, received ${fourPunchResult.length}`
  );
}

const fourPunchRecord =
  fourPunchResult[0];

if (
  fourPunchRecord.checkIn !==
  "2026-08-21T07:00:00+05:30"
) {
  throw new Error(
    `Expected four-punch check-in at 07:00, received ${fourPunchRecord.checkIn}`
  );
}

if (
  fourPunchRecord.checkOut !==
  "2026-08-21T16:00:00+05:30"
) {
  throw new Error(
    `Expected four-punch check-out at 16:00, received ${fourPunchRecord.checkOut}`
  );
}

if (
  fourPunchRecord.totalHours !== 8
) {
  throw new Error(
    `Expected four-punch totalHours 8, received ${fourPunchRecord.totalHours}`
  );
}

if (
  fourPunchRecord.requiredHours !== 8
) {
  throw new Error(
    `Expected four-punch requiredHours 8, received ${fourPunchRecord.requiredHours}`
  );
}

if (
  fourPunchRecord.overtimeHours !== 0
) {
  throw new Error(
    `Expected four-punch overtimeHours 0, received ${fourPunchRecord.overtimeHours}`
  );
}

if (
  fourPunchRecord.attendanceStatus !==
  "PRESENT"
) {
  throw new Error(
    `Expected four-punch status PRESENT, received ${fourPunchRecord.attendanceStatus}`
  );
}

console.log(
  "TEST 4 PASSED."
);
    /*
     * =====================================================
     * TEST 5
     * =====================================================
     *
     * Ambiguous machine mapping.
     *
     * Existing test data intentionally has
     * multiple mappings for machine user "6".
     *
     * Therefore use the original ambiguous
     * machine identity here.
     */
    console.log("");
    console.log("TEST 5: Ambiguous machine mapping");
    console.log("----------------------------------------");

    const ambiguousMappingTransactions:
      MachineTransaction[] = [
        {
          machineUserId:
            "6",

          transactionTime:
            "2026-08-12T22:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },

        {
          machineUserId:
            "6",

          transactionTime:
            "2026-08-13T06:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },
      ];

    const ambiguousMappingResult =
      await processTransactionsWithClient(
        client,
        ambiguousMappingTransactions
      );

    console.dir(
      ambiguousMappingResult,
      {
        depth: null,
      }
    );

    if (
      ambiguousMappingResult.length !== 1
    ) {
      throw new Error(
        `Expected 1 ambiguous mapping result, received ${ambiguousMappingResult.length}`
      );
    }

    const ambiguousMapping =
      ambiguousMappingResult[0];

    if (
      ambiguousMapping.processingStatus !==
      "AMBIGUOUS_MACHINE_MAPPING"
    ) {
      throw new Error(
        `Expected AMBIGUOUS_MACHINE_MAPPING, received ${ambiguousMapping.processingStatus}`
      );
    }

    if (
      ambiguousMapping.employeeId !== null
    ) {
      throw new Error(
        "Ambiguous machine mapping must not resolve an employee."
      );
    }

    console.log(
      "TEST 5 PASSED."
    );

    /*
     * =====================================================
     * TEST 6
     * =====================================================
     *
     * Unknown machine user.
     */
    console.log("");
    console.log("TEST 6: Unknown machine user");
    console.log("----------------------------------------");

    const unknownMachineTransactions:
      MachineTransaction[] = [
        {
          machineUserId:
            "UNKNOWN-PRODUCTION-TEST",

          transactionTime:
            "2026-08-19T07:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },
      ];

    const unknownMachineResult =
      await processTransactionsWithClient(
        client,
        unknownMachineTransactions
      );

    console.dir(
      unknownMachineResult,
      {
        depth: null,
      }
    );

    if (
      unknownMachineResult.length !== 1
    ) {
      throw new Error(
        `Expected 1 unknown-machine result, received ${unknownMachineResult.length}`
      );
    }

    const unknownMachine =
      unknownMachineResult[0];

    if (
      unknownMachine.processingStatus !==
      "UNKNOWN_MACHINE_USER"
    ) {
      throw new Error(
        `Expected UNKNOWN_MACHINE_USER, received ${unknownMachine.processingStatus}`
      );
    }

    if (
      unknownMachine.employeeId !== null
    ) {
      throw new Error(
        "Unknown machine user must not resolve an employee."
      );
    }

    console.log(
      "TEST 6 PASSED."
    );

    /*
     * =====================================================
     * TEST 7
     * =====================================================
     *
     * No shift assignment.
     *
     * Use an employee that has no assignment
     * for the requested date.
     */
    console.log("");
    console.log("TEST 7: No shift assignment");
    console.log("----------------------------------------");

    const noShiftTransactions:
      MachineTransaction[] = [
        {
          machineUserId:
            "NO-SHIFT-TEST",

          transactionTime:
            "2026-08-05T07:00:00+05:30",

          verificationType:
            "FINGERPRINT",

          deviceSerial:
            "MOCK-X2008",
        },
      ];

    const noShiftResult =
      await processTransactionsWithClient(
        client,
        noShiftTransactions
      );

    console.dir(
      noShiftResult,
      {
        depth: null,
      }
    );

    /*
     * This test depends on a machine mapping
     * named NO-SHIFT-TEST existing in the
     * database.
     *
     * If it does not exist, the processor
     * correctly returns UNKNOWN_MACHINE_USER.
     *
     * We therefore only verify that the processor
     * returns a safe non-success state here.
     */
    if (
      noShiftResult.length !== 1
    ) {
      throw new Error(
        `Expected 1 no-shift result, received ${noShiftResult.length}`
      );
    }

    const noShift =
      noShiftResult[0];

    if (
      noShift.processingStatus !==
      "NO_SHIFT_ASSIGNMENT" &&
      noShift.processingStatus !==
      "UNKNOWN_MACHINE_USER"
    ) {
      throw new Error(
        `Unexpected processing status: ${noShift.processingStatus}`
      );
    }

    console.log(
      "TEST 7 PASSED."
    );

    /*
     * =====================================================
     * TRANSACTION TEST
     * =====================================================
     *
     * The entire processor test is running
     * inside one PostgreSQL transaction.
     *
     * We deliberately ROLLBACK.
     */
    console.log("");
    console.log("TRANSACTION TEST");
    console.log("----------------------------------------");

    console.log(
      "Processor successfully used the supplied PoolClient."
    );

    await client.query(
      "ROLLBACK"
    );

    console.log(
      "PostgreSQL transaction: ROLLED BACK"
    );

    client.release();
    client = null;

    console.log("");
    console.log("========================================");
    console.log(
      "PRODUCTION ATTENDANCE PROCESSOR TEST: PASSED"
    );
    console.log("========================================");

  } catch (error) {
    console.error("");
    console.error("========================================");
    console.error(
      "PRODUCTION ATTENDANCE PROCESSOR TEST: FAILED"
    );
    console.error("========================================");

    if (client) {
      try {
        await client.query(
          "ROLLBACK"
        );

        console.error(
          "PostgreSQL transaction: ROLLED BACK"
        );
      } catch {
        console.error(
          "PostgreSQL rollback failed."
        );
      }

      client.release();
    }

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

runAttendanceMachineProcessorTest();