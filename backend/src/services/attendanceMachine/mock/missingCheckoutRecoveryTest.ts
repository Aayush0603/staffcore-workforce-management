import {
  processTransactions,
} from "./attendanceProcessor";

import {
  syncAttendanceToDatabase,
} from "../attendanceSync.service";

import {
  MachineTransaction,
} from "../types";

async function runMissingCheckoutRecoveryTest(): Promise<void> {
  console.log("========================================");
  console.log("MISSING CHECKOUT RECOVERY TEST");
  console.log("========================================");

  /*
   * PHASE 1
   *
   * Employee 10 punches IN,
   * but there is no checkout yet.
   */
  const phase1Transactions: MachineTransaction[] = [
    {
      machineUserId: "10",
      transactionTime:
        "2026-08-19T07:00:00+05:30",
      verificationType: "FINGERPRINT",
      deviceSerial: "MOCK-X2008",
    },
  ];

  try {
    console.log("");
    console.log("PHASE 1: CHECK-IN ONLY");
    console.log("========================================");

    const phase1Processed =
      await processTransactions(
        phase1Transactions
      );

    console.dir(
      phase1Processed,
      {
        depth: null,
      }
    );

    if (phase1Processed.length !== 1) {
      throw new Error(
        `Expected 1 Phase 1 result, received ${phase1Processed.length}`
      );
    }

    const phase1Record =
      phase1Processed[0];

    if (
      phase1Record.employeeId !== 10
    ) {
      throw new Error(
        `Expected employeeId 10, received ${phase1Record.employeeId}`
      );
    }

    if (
      phase1Record.processingStatus !==
      "MISSING_CHECKOUT"
    ) {
      throw new Error(
        `Expected MISSING_CHECKOUT, received ${phase1Record.processingStatus}`
      );
    }

    if (
      phase1Record.checkOut !== null
    ) {
      throw new Error(
        "Phase 1 should not have a checkout."
      );
    }

    if (
      phase1Record.totalHours !== 0
    ) {
      throw new Error(
        `Expected Phase 1 totalHours 0, received ${phase1Record.totalHours}`
      );
    }

    console.log("");
    console.log(
      "PHASE 1 PROCESSING: PASSED"
    );

    /*
     * Synchronize Phase 1.
     *
     * The current sync service is expected
     * to skip MISSING_CHECKOUT records.
     */
    const phase1Sync =
      await syncAttendanceToDatabase(
        phase1Processed
      );

    console.log("");
    console.log(
      "PHASE 1 SYNC RESULT"
    );
    console.log("========================================");

    console.log(
      `Processed : ${phase1Sync.processed}`
    );

    console.log(
      `Inserted  : ${phase1Sync.inserted}`
    );

    console.log(
      `Updated   : ${phase1Sync.updated}`
    );

    console.log(
      `Skipped   : ${phase1Sync.skipped}`
    );

    console.log(
      `Errors    : ${phase1Sync.errors}`
    );

    console.table(
      phase1Sync.details
    );

    if (
      phase1Sync.errors !== 0
    ) {
      throw new Error(
        "Phase 1 synchronization returned errors."
      );
    }

    if (
      phase1Sync.skipped !== 1
    ) {
      throw new Error(
        `Expected Phase 1 to skip 1 missing-checkout record, received ${phase1Sync.skipped}`
      );
    }

    console.log("");
    console.log(
      "PHASE 1 SYNC: PASSED"
    );

    /*
 * PHASE 2
 *
 * The machine now returns both the original
 * check-in and the later checkout.
 */
const phase2Transactions: MachineTransaction[] = [
  {
    machineUserId: "10",
    transactionTime:
      "2026-08-19T07:00:00+05:30",
    verificationType: "FINGERPRINT",
    deviceSerial: "MOCK-X2008",
  },
  {
    machineUserId: "10",
    transactionTime:
      "2026-08-19T15:00:00+05:30",
    verificationType: "FINGERPRINT",
    deviceSerial: "MOCK-X2008",
  },
];

console.log("");
console.log("PHASE 2: CHECK-IN + LATE CHECKOUT");
console.log("========================================");

const phase2Processed =
  await processTransactions(
    phase2Transactions
  );

console.dir(
  phase2Processed,
  {
    depth: null,
  }
);

if (phase2Processed.length !== 1) {
  throw new Error(
    `Expected 1 Phase 2 result, received ${phase2Processed.length}`
  );
}

const phase2Record =
  phase2Processed[0];

if (
  phase2Record.employeeId !== 10
) {
  throw new Error(
    `Expected employeeId 10, received ${phase2Record.employeeId}`
  );
}

if (
  phase2Record.processingStatus !==
  "PROCESSED"
) {
  throw new Error(
    `Expected PROCESSED, received ${phase2Record.processingStatus}`
  );
}

if (
  phase2Record.checkOut === null
) {
  throw new Error(
    "Phase 2 should contain a checkout."
  );
}

if (
  phase2Record.totalHours !== 8
) {
  throw new Error(
    `Expected 8 total hours, received ${phase2Record.totalHours}`
  );
}

if (
  phase2Record.requiredHours !== 8
) {
  throw new Error(
    `Expected 8 required hours, received ${phase2Record.requiredHours}`
  );
}

if (
  phase2Record.overtimeHours !== 0
) {
  throw new Error(
    `Expected 0 overtime hours, received ${phase2Record.overtimeHours}`
  );
}

if (
  phase2Record.attendanceStatus !==
  "PRESENT"
) {
  throw new Error(
    `Expected PRESENT, received ${phase2Record.attendanceStatus}`
  );
}

console.log("");
console.log(
  "PHASE 2 PROCESSING: PASSED"
);

/*
 * Synchronize the completed attendance.
 */
const phase2Sync =
  await syncAttendanceToDatabase(
    phase2Processed
  );

console.log("");
console.log(
  "PHASE 2 SYNC RESULT"
);
console.log("========================================");

console.log(
  `Processed : ${phase2Sync.processed}`
);

console.log(
  `Inserted  : ${phase2Sync.inserted}`
);

console.log(
  `Updated   : ${phase2Sync.updated}`
);

console.log(
  `Skipped   : ${phase2Sync.skipped}`
);

console.log(
  `Errors    : ${phase2Sync.errors}`
);

console.table(
  phase2Sync.details
);

if (
  phase2Sync.errors !== 0
) {
  throw new Error(
    "Phase 2 synchronization returned errors."
  );
}

if (
  phase2Sync.inserted !== 1
) {
  throw new Error(
    `Expected Phase 2 to insert 1 attendance record, received ${phase2Sync.inserted}`
  );
}

console.log("");
console.log(
  "PHASE 2 SYNC: PASSED"
);

console.log("");
console.log(
  "MISSING CHECKOUT RECOVERY TEST: PASSED"
);

} catch (error) {
    console.error("");
    console.error(
      "MISSING CHECKOUT RECOVERY TEST: FAILED"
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

runMissingCheckoutRecoveryTest();