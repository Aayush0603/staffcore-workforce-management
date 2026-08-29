import pool from "../../config/db";

import {
  storeSqlServerPunch,
} from "./sqlServerMachinePunch.service";

import {
  SqlServerPunch,
} from "./essl/reader/esslSqlServerReader";

async function main(): Promise<void> {
  console.log("========================================");
  console.log("SQL SERVER MACHINE PUNCH TEST");
  console.log("========================================");
  console.log("");

  const testPunch: SqlServerPunch = {
    employeeCode: "TEST-EMP-001",

    punchTime:
      new Date(
        "2026-08-28T08:00:00",
      ),

    direction: "in",
  };

  const deviceSerial =
    "TEST-SQLSERVER-DEVICE";

  const sourceTable =
    "dbo.Atten";

  const client =
    await pool.connect();

  try {
    await client.query("BEGIN");

    console.log(
      "TEST 1: INSERT SQL SERVER PUNCH",
    );
    console.log("----------------------------------------");

    const first =
      await storeSqlServerPunch(
        client,
        testPunch,
        deviceSerial,
        sourceTable,
        null,
      );

    console.log(
      "Stored punch:",
      first,
    );

    console.log("");
    console.log(
      "TEST 2: INSERT SAME PUNCH AGAIN",
    );
    console.log("----------------------------------------");

    const second =
      await storeSqlServerPunch(
        client,
        testPunch,
        deviceSerial,
        sourceTable,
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
        "TEST FAILED: Duplicate SQL Server punch was created.",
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
        FROM attendance_machine_sqlserver_punches
        WHERE
          source_table = $1
          AND source_record_key = $2
        `,
        [
          sourceTable,
          [
            testPunch.employeeCode,
            testPunch.punchTime.toISOString(),
          ].join("|"),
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

    /*
     * Roll back the test data.
     *
     * We don't want TEST-EMP-001 to remain
     * in the production database.
     */
    await client.query("ROLLBACK");

    console.log("");
    console.log(
      "Test transaction rolled back.",
    );

    console.log("");
    console.log("========================================");
    console.log(
      "ALL SQL SERVER MACHINE PUNCH TESTS PASSED",
    );
    console.log("========================================");
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Ignore rollback errors.
    }

    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(
  (error: unknown) => {
    console.error("");
    console.error(
      "SQL SERVER MACHINE PUNCH TEST: FAILED",
    );
    console.error(error);
    process.exitCode = 1;
  },
);