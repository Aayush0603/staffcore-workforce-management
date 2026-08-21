import {
  readIncrementalPunches,
  SyncCursor,
} from "./esslIncrementalReader";

async function runTest(
  name: string,
  cursor?: SyncCursor,
) {
  console.log("");
  console.log("========================================");
  console.log(name);
  console.log("========================================");
  console.log("");

  if (cursor) {
    console.log("Cursor:");
    console.log(cursor);
  } else {
    console.log("Cursor: NONE");
  }

  console.log("");

  const punches =
    await readIncrementalPunches(cursor);

  console.log(
    `Punches returned: ${punches.length}`,
  );

  if (punches.length > 0) {
    console.log("");
    console.log("First punch:");
    console.log(punches[0]);

    console.log("");
    console.log("Last punch:");
    console.log(
      punches[punches.length - 1],
    );
  }

  return punches;
}

async function main() {
  console.log("========================================");
  console.log("eSSL INCREMENTAL READER TEST");
  console.log("========================================");

  /*
   * TEST 1
   *
   * No cursor.
   *
   * Expected:
   *
   * DeviceLogs_7_2026 → all
   * DeviceLogs_8_2026 → all
   */
  const allPunches =
    await runTest(
      "TEST 1: READ WITHOUT CURSOR",
    );

  /*
   * TEST 2
   *
   * Cursor is inside July.
   *
   * Expected:
   *
   * DeviceLogs_7_2026
   *     → DeviceLogId greater than 800
   *
   * DeviceLogs_8_2026
   *     → all records
   *
   * This is the first real cross-month test.
   */
  const julyCursor: SyncCursor = {
  deviceId: 14,
  sourceTable: "DeviceLogs_7_2026",
  deviceLogId: 800,
};

  const afterJulyCursor =
    await runTest(
      "TEST 2: CURSOR IN JULY → READ REMAINING JULY + ALL AUGUST",
      julyCursor,
    );

  /*
   * TEST 3
   *
   * Cursor is inside August.
   *
   * Expected:
   *
   * DeviceLogs_7_2026
   *     → skipped
   *
   * DeviceLogs_8_2026
   *     → DeviceLogId greater than 800
   */
  const augustCursor: SyncCursor = {
  deviceId: 14,
  sourceTable: "DeviceLogs_8_2026",
  deviceLogId: 800,
};

  const afterAugustCursor =
    await runTest(
      "TEST 3: CURSOR IN AUGUST → READ REMAINING AUGUST ONLY",
      augustCursor,
    );

  /*
   * TEST 4
   *
   * Cursor is at the final known DeviceLogId.
   *
   * Expected:
   *
   * DeviceLogs_7_2026 → skipped
   * DeviceLogs_8_2026 → no rows
   *
   * Therefore:
   *
   * 0 punches
   */
  const endCursor: SyncCursor = {
  deviceId: 14,
  sourceTable: "DeviceLogs_8_2026",
  deviceLogId: 809,
};

  const afterEndCursor =
    await runTest(
      "TEST 4: CURSOR AT END → EXPECT ZERO NEW PUNCHES",
      endCursor,
    );

  console.log("");
  console.log("========================================");
  console.log("TEST SUMMARY");
  console.log("========================================");

  console.log(
    `TEST 1 total: ${allPunches.length}`,
  );

  console.log(
    `TEST 2 total: ${afterJulyCursor.length}`,
  );

  console.log(
    `TEST 3 total: ${afterAugustCursor.length}`,
  );

  console.log(
    `TEST 4 total: ${afterEndCursor.length}`,
  );

  /*
   * Basic assertions.
   *
   * These protect us from accidentally breaking
   * cursor behavior later.
   */

  if (allPunches.length !== 1715) {
    throw new Error(
      `TEST 1 FAILED: Expected 1715 punches, got ${allPunches.length}`,
    );
  }

  if (afterAugustCursor.length !== 9) {
    throw new Error(
      `TEST 3 FAILED: Expected 9 punches, got ${afterAugustCursor.length}`,
    );
  }

  if (afterEndCursor.length !== 0) {
    throw new Error(
      `TEST 4 FAILED: Expected 0 punches, got ${afterEndCursor.length}`,
    );
  }

  console.log("");
  console.log(
    "ALL CURRENT MDB CURSOR TESTS PASSED",
  );
  console.log("");
}

main().catch((error) => {
  console.error("");
  console.error(
    "INCREMENTAL READER TEST: FAILED",
  );
  console.error(error);
});