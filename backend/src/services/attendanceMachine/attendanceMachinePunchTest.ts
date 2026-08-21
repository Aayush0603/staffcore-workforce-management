import pool from "../../config/db";

import {
  storeMachinePunch,
} from "./attendanceMachinePunch.service";

import {
  NormalizedPunch,
} from "./essl/reader/esslIncrementalReader";

async function main() {
  console.log("========================================");
  console.log("ATTENDANCE MACHINE PUNCH TEST");
  console.log("========================================");
  console.log("");

  const testPunch: NormalizedPunch = {
    sourceTable:
      "DeviceLogs_8_2026",

    deviceLogId:
      999999,

    deviceId:
      14,

    machineUserId:
      "TEST-USER",

    punchTime:
      new Date("2026-08-19T08:00:00"),

    workCode:
      0,
  };

  const client = await pool.connect();

  try {
    console.log(
      "TEST PUNCH:",
      testPunch,
    );

    console.log("");
    console.log("TEST 1: INSERT RAW PUNCH");
    console.log("----------------------------------------");

    const first =
      await storeMachinePunch(
        client,
        testPunch,
        null,
      );

    console.log(
      "Stored punch:",
      first,
    );

    console.log("");
    console.log("TEST 2: INSERT SAME PUNCH AGAIN");
    console.log("----------------------------------------");

    const second =
      await storeMachinePunch(
        client,
        testPunch,
        null,
      );

    console.log(
      "Stored punch:",
      second,
    );

    if (
      first.id !==
      second.id
    ) {
      throw new Error(
        "TEST FAILED: Duplicate raw punch was created.",
      );
    }

    console.log("");
    console.log(
      "TEST 3: VERIFY DATABASE ROW COUNT",
    );
    console.log("----------------------------------------");

    const countResult =
      await client.query(
        `
        SELECT COUNT(*) AS count
        FROM attendance_machine_punches
        WHERE device_id = $1
          AND source_table = $2
          AND device_log_id = $3
        `,
        [
          testPunch.deviceId,
          testPunch.sourceTable,
          testPunch.deviceLogId,
        ],
      );

    const count =
      Number(
        countResult.rows[0].count,
      );

    console.log(
      "Matching rows:",
      count,
    );

    if (count !== 1) {
      throw new Error(
        `TEST FAILED: Expected exactly 1 row, found ${count}.`,
      );
    }

    console.log("");
    console.log(
      "ALL MACHINE PUNCH TESTS PASSED",
    );
  } finally {
    await client.query(
      `
      DELETE FROM attendance_machine_punches
      WHERE device_id = $1
        AND source_table = $2
        AND device_log_id = $3
      `,
      [
        testPunch.deviceId,
        testPunch.sourceTable,
        testPunch.deviceLogId,
      ],
    );

    client.release();
  }

  await pool.end();
}

main().catch((error) => {
  console.error("");
  console.error(
    "ATTENDANCE MACHINE PUNCH TEST: FAILED",
  );
  console.error(error);
  process.exitCode = 1;
});