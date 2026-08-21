import {
  getAttendanceMachineCursor,
  saveAttendanceMachineCursor,
} from "./attendanceMachineCursor.service";

async function main() {
  const testDeviceId = 14;

  console.log("========================================");
  console.log("ATTENDANCE MACHINE CURSOR TEST");
  console.log("========================================");
  console.log("");

  /*
   * TEST 1
   *
   * The real device should currently have
   * no persisted cursor.
   */
  console.log("TEST 1: READ INITIAL CURSOR");
  console.log("----------------------------------------");

  const initialCursor =
    await getAttendanceMachineCursor(
      testDeviceId,
    );

  console.log(
    "Initial cursor:",
    initialCursor,
  );

  /*
   * TEST 2
   *
   * Save a test cursor.
   */
  console.log("");
  console.log("TEST 2: SAVE CURSOR");
  console.log("----------------------------------------");

  const savedCursor =
    await saveAttendanceMachineCursor(
      testDeviceId,
      "DeviceLogs_8_2026",
      809,
    );

  console.log(
    "Saved cursor:",
    savedCursor,
  );

  /*
   * TEST 3
   *
   * Read it back from PostgreSQL.
   */
  console.log("");
  console.log("TEST 3: READ SAVED CURSOR");
  console.log("----------------------------------------");

  const loadedCursor =
    await getAttendanceMachineCursor(
      testDeviceId,
    );

  console.log(
    "Loaded cursor:",
    loadedCursor,
  );

  /*
   * TEST 4
   *
   * Update the same device cursor.
   */
  console.log("");
  console.log("TEST 4: UPDATE CURSOR");
  console.log("----------------------------------------");

  const updatedCursor =
    await saveAttendanceMachineCursor(
      testDeviceId,
      "DeviceLogs_8_2026",
      810,
    );

  console.log(
    "Updated cursor:",
    updatedCursor,
  );

  /*
   * TEST 5
   *
   * Verify that the row was updated rather
   * than a second row being created.
   */
  console.log("");
  console.log("TEST 5: VERIFY FINAL CURSOR");
  console.log("----------------------------------------");

  const finalCursor =
    await getAttendanceMachineCursor(
      testDeviceId,
    );

  console.log(
    "Final cursor:",
    finalCursor,
  );

  if (!finalCursor) {
    throw new Error(
      "TEST FAILED: Cursor was not found.",
    );
  }

  if (
    finalCursor.deviceId !==
    testDeviceId
  ) {
    throw new Error(
      "TEST FAILED: Device ID mismatch.",
    );
  }

  if (
    finalCursor.sourceTable !==
    "DeviceLogs_8_2026"
  ) {
    throw new Error(
      "TEST FAILED: Source table mismatch.",
    );
  }

  if (
    finalCursor.deviceLogId !== 810
  ) {
    throw new Error(
      "TEST FAILED: DeviceLogId mismatch.",
    );
  }

  console.log("");
  console.log("ALL CURSOR TESTS PASSED");
  console.log("");
}

main().catch((error) => {
  console.error("");
  console.error(
    "ATTENDANCE MACHINE CURSOR TEST: FAILED",
  );
  console.error(error);
});