import pool from "../../config/db";

import {
  storeSqlServerPunch,
} from "./sqlServerMachinePunch.service";

import {
  SqlServerPunch,
} from "./essl/reader/esslSqlServerReader";

const TEST_DEVICE_SERIAL =
  "TEST-MOCK-SQLSERVER-DEVICE";

const TEST_SOURCE_TABLE =
  "dbo.Atten_TEST";

async function saveCursorWithinTransaction(
  client: any,
  deviceSerial: string,
  sourceTable: string,
  lastLogDateTime: Date,
  lastEmployeeCode: string,
) {
  const result =
    await client.query(
      `
      INSERT INTO attendance_machine_sqlserver_cursors
      (
        device_serial,
        source_table,
        last_log_date_time,
        last_employee_code,
        updated_at
      )
      VALUES
      (
        $1,
        $2,
        $3,
        $4,
        CURRENT_TIMESTAMP
      )
      ON CONFLICT (device_serial)
      DO UPDATE SET
        source_table =
          EXCLUDED.source_table,

        last_log_date_time =
          EXCLUDED.last_log_date_time,

        last_employee_code =
          EXCLUDED.last_employee_code,

        updated_at =
          CURRENT_TIMESTAMP

      RETURNING
        device_serial,
        source_table,
        last_log_date_time,
        last_employee_code
      `,
      [
        deviceSerial,
        sourceTable,
        lastLogDateTime,
        lastEmployeeCode,
      ],
    );

  return result.rows[0];
}

async function cleanup(): Promise<void> {
  await pool.query(
    `
    DELETE FROM attendance_machine_sqlserver_punches
    WHERE
      device_serial = $1
      AND source_table = $2
    `,
    [
      TEST_DEVICE_SERIAL,
      TEST_SOURCE_TABLE,
    ],
  );

  await pool.query(
    `
    DELETE FROM attendance_machine_sqlserver_cursors
    WHERE device_serial = $1
    `,
    [
      TEST_DEVICE_SERIAL,
    ],
  );
}

async function main(): Promise<void> {
  console.log("========================================");
  console.log(
    "SQL SERVER MOCK SYNCHRONIZATION TEST",
  );
  console.log("========================================");
  console.log("");

  const testPunches: SqlServerPunch[] = [
    {
      employeeCode: "41",

      punchTime:
        new Date(
          "2026-08-28T08:00:00",
        ),

      direction: "in",
    },

    {
      employeeCode: "41",

      punchTime:
        new Date(
          "2026-08-28T17:00:00",
        ),

      direction: "out",
    },

    {
      employeeCode: "8",

      punchTime:
        new Date(
          "2026-08-28T08:15:00",
        ),

      direction: "in",
    },

    {
      employeeCode: "8",

      punchTime:
        new Date(
          "2026-08-28T17:15:00",
        ),

      direction: "out",
    },
  ];

  try {
    await cleanup();

    /*
     * ================================================
     * TEST 1
     * ================================================
     *
     * Store punches and cursor in one transaction.
     */
    console.log(
      "TEST 1: COMMIT PUNCHES + CURSOR",
    );
    console.log(
      "----------------------------------------",
    );

    const client =
      await pool.connect();

    try {
      await client.query(
        "BEGIN",
      );

      for (
        const punch of testPunches
      ) {
        await storeSqlServerPunch(
          client,
          punch,
          TEST_DEVICE_SERIAL,
          TEST_SOURCE_TABLE,
          null,
        );
      }

      const lastPunch =
        testPunches[
          testPunches.length - 1
        ];

      await saveCursorWithinTransaction(
        client,
        TEST_DEVICE_SERIAL,
        TEST_SOURCE_TABLE,
        lastPunch.punchTime,
        lastPunch.employeeCode,
      );

      await client.query(
        "COMMIT",
      );

      console.log(
        "Transaction committed successfully.",
      );
    } catch (error) {
      await client.query(
        "ROLLBACK",
      );

      throw error;
    } finally {
      client.release();
    }

    const committedPunches =
      await pool.query(
        `
        SELECT
          employee_code,
          punch_time,
          direction,
          source_record_key
        FROM attendance_machine_sqlserver_punches
        WHERE
          device_serial = $1
          AND source_table = $2
        ORDER BY
          punch_time ASC,
          employee_code ASC
        `,
        [
          TEST_DEVICE_SERIAL,
          TEST_SOURCE_TABLE,
        ],
      );

    console.log("");
    console.log(
      "Committed punches:",
    );

    console.table(
      committedPunches.rows,
    );

    if (
      committedPunches.rows.length !==
      4
    ) {
      throw new Error(
        `TEST 1 FAILED: Expected 4 punches, found ${committedPunches.rows.length}.`,
      );
    }

    const committedCursor =
      await pool.query(
        `
        SELECT
          device_serial,
          source_table,
          last_log_date_time,
          last_employee_code
        FROM attendance_machine_sqlserver_cursors
        WHERE device_serial = $1
        `,
        [
          TEST_DEVICE_SERIAL,
        ],
      );

    console.log("");
    console.log(
      "Committed cursor:",
    );

    console.table(
      committedCursor.rows,
    );

    if (
      committedCursor.rows.length !==
      1
    ) {
      throw new Error(
        "TEST 1 FAILED: Cursor was not committed.",
      );
    }

    const cursorRow =
      committedCursor.rows[0];

    if (
      String(
        cursorRow.last_employee_code,
      ) !== "8"
    ) {
      throw new Error(
        "TEST 1 FAILED: Cursor employee code is incorrect.",
      );
    }

    console.log("");
    console.log(
      "TEST 1 PASSED.",
    );

    /*
     * ================================================
     * TEST 2
     * ================================================
     *
     * Duplicate insertion must not create
     * duplicate raw punches.
     */
    console.log("");
    console.log(
      "TEST 2: DUPLICATE PROTECTION",
    );
    console.log(
      "----------------------------------------",
    );

    const duplicateClient =
      await pool.connect();

    try {
      await duplicateClient.query(
        "BEGIN",
      );

      for (
        const punch of testPunches
      ) {
        await storeSqlServerPunch(
          duplicateClient,
          punch,
          TEST_DEVICE_SERIAL,
          TEST_SOURCE_TABLE,
          null,
        );
      }

      await duplicateClient.query(
        "COMMIT",
      );
    } catch (error) {
      await duplicateClient.query(
        "ROLLBACK",
      );

      throw error;
    } finally {
      duplicateClient.release();
    }

    const duplicateCheck =
      await pool.query(
        `
        SELECT COUNT(*) AS count
        FROM attendance_machine_sqlserver_punches
        WHERE
          device_serial = $1
          AND source_table = $2
        `,
        [
          TEST_DEVICE_SERIAL,
          TEST_SOURCE_TABLE,
        ],
      );

    const duplicateCount =
      Number(
        duplicateCheck.rows[0].count,
      );

    console.log(
      "Total stored punches after duplicate attempt:",
      duplicateCount,
    );

    if (
      duplicateCount !== 4
    ) {
      throw new Error(
        `TEST 2 FAILED: Expected 4 punches, found ${duplicateCount}.`,
      );
    }

    console.log(
      "TEST 2 PASSED.",
    );

    /*
     * ================================================
     * TEST 3
     * ================================================
     *
     * Deliberately fail after storing a punch
     * and saving the cursor.
     *
     * Both must roll back.
     */
    console.log("");
    console.log(
      "TEST 3: ROLLBACK PUNCH + CURSOR",
    );
    console.log(
      "----------------------------------------",
    );

    const rollbackPunch: SqlServerPunch = {
      employeeCode: "17",

      punchTime:
        new Date(
          "2026-08-28T18:00:00",
        ),

      direction: "out",
    };

    const rollbackClient =
      await pool.connect();

    try {
      await rollbackClient.query(
        "BEGIN",
      );

      await storeSqlServerPunch(
        rollbackClient,
        rollbackPunch,
        TEST_DEVICE_SERIAL,
        TEST_SOURCE_TABLE,
        null,
      );

      await saveCursorWithinTransaction(
        rollbackClient,
        TEST_DEVICE_SERIAL,
        TEST_SOURCE_TABLE,
        rollbackPunch.punchTime,
        rollbackPunch.employeeCode,
      );

      throw new Error(
        "INTENTIONAL_TEST_FAILURE",
      );
    } catch (error) {
      console.log(
        "Expected failure:",
        error instanceof Error
          ? error.message
          : error,
      );

      await rollbackClient.query(
        "ROLLBACK",
      );

      console.log(
        "Transaction rolled back successfully.",
      );
    } finally {
      rollbackClient.release();
    }

    const rollbackPunchCheck =
      await pool.query(
        `
        SELECT COUNT(*) AS count
        FROM attendance_machine_sqlserver_punches
        WHERE
          device_serial = $1
          AND source_table = $2
          AND employee_code = $3
        `,
        [
          TEST_DEVICE_SERIAL,
          TEST_SOURCE_TABLE,
          "17",
        ],
      );

    const rollbackPunchCount =
      Number(
        rollbackPunchCheck.rows[0].count,
      );

    console.log(
      "Rolled-back punch rows:",
      rollbackPunchCount,
    );

    if (
      rollbackPunchCount !== 0
    ) {
      throw new Error(
        "TEST 3 FAILED: Rolled-back punch still exists.",
      );
    }

    const rollbackCursor =
      await pool.query(
        `
        SELECT
          last_employee_code
        FROM attendance_machine_sqlserver_cursors
        WHERE device_serial = $1
        `,
        [
          TEST_DEVICE_SERIAL,
        ],
      );

    if (
      rollbackCursor.rows.length !==
      1
    ) {
      throw new Error(
        "TEST 3 FAILED: Existing cursor disappeared.",
      );
    }

    if (
      String(
        rollbackCursor.rows[0]
          .last_employee_code,
      ) !== "8"
    ) {
      throw new Error(
        "TEST 3 FAILED: Cursor advanced despite rollback.",
      );
    }

    console.log(
      "Cursor correctly remained at employee code 8.",
    );

    console.log(
      "TEST 3 PASSED.",
    );

    /*
     * ================================================
     * CLEANUP
     * ================================================
     */
    console.log("");
    console.log(
      "CLEANING UP TEST DATA",
    );
    console.log(
      "----------------------------------------",
    );

    await cleanup();

    console.log(
      "Test data cleaned up.",
    );

    console.log("");
    console.log("========================================");
    console.log(
      "ALL SQL SERVER MOCK SYNC TESTS PASSED",
    );
    console.log("========================================");
  } catch (error: unknown) {
    console.error("");
    console.error(
      "SQL SERVER MOCK SYNC TEST FAILED",
    );
    console.error("");

    console.dir(
      error,
      {
        depth: null,
      },
    );

    try {
      await cleanup();

      console.log("");
      console.log(
        "Test data cleaned up after failure.",
      );
    } catch (cleanupError) {
      console.error(
        "Cleanup failed:",
      );

      console.error(
        cleanupError,
      );
    }

    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main();