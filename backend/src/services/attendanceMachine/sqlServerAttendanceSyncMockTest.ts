import pool from "../../config/db";

import {
  convertSqlServerPunchesToMachineTransactions,
} from "./essl/reader/esslSqlServerTransactionAdapter";

import {
  processTransactionsWithClient,
} from "./attendanceMachineProcessor.service";

import {
  syncAttendanceToDatabaseWithClient,
} from "./attendanceSync.service";

import {
  getAttendanceMachineSqlServerCursor,
} from "./attendanceMachineSqlServerCursor.service";

interface MockSqlServerPunch {
  employeeCode: string;
  punchTime: Date;
  direction: string | null;
}

async function storeMockSqlServerPunches(
  client: any,
  deviceSerial: string,
  punches: MockSqlServerPunch[],
): Promise<number> {
  let stored = 0;

  for (const punch of punches) {
    const sourceTable =
      "dbo.Atten_TEST";

    const sourceRecordKey = [
      punch.employeeCode,
      punch.punchTime.toISOString(),
    ].join("|");

    const result = await client.query(
      `
      INSERT INTO attendance_machine_sqlserver_punches
      (
        device_serial,
        source_table,
        employee_code,
        punch_time,
        direction,
        source_record_key
      )
      VALUES
      (
        $1,
        $2,
        $3,
        $4,
        $5,
        $6
      )
      ON CONFLICT
      (
        source_table,
        source_record_key
      )
      DO NOTHING
      RETURNING id
      `,
      [
        deviceSerial,
        sourceTable,
        punch.employeeCode,
        punch.punchTime,
        punch.direction,
        sourceRecordKey,
      ],
    );

    if (result.rows.length > 0) {
      stored++;
    }
  }

  return stored;
}

async function saveMockCursor(
  client: any,
  deviceSerial: string,
  punch: MockSqlServerPunch,
) {
  const result = await client.query(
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
      "dbo.Atten_TEST",
      punch.punchTime,
      punch.employeeCode,
    ],
  );

  return result.rows[0];
}

async function cleanup(
  deviceSerial: string,
): Promise<void> {
  await pool.query(
    `
    DELETE FROM attendance_machine_sqlserver_punches
    WHERE device_serial = $1
      AND source_table = 'dbo.Atten_TEST'
    `,
    [deviceSerial],
  );

  await pool.query(
    `
    DELETE FROM attendance_machine_sqlserver_cursors
    WHERE device_serial = $1
    `,
    [deviceSerial],
  );
}

async function main(): Promise<void> {
  const deviceSerial =
    "TEST-SQLSERVER-ORCHESTRATION";

  console.log(
    "========================================",
  );

  console.log(
    "SQL SERVER COMPLETE ORCHESTRATION TEST",
  );

  console.log(
    "========================================",
  );

  /*
   * Always clean old test data first.
   */
  await cleanup(deviceSerial);

  try {
    /*
     * =====================================================
     * TEST 1
     * =====================================================
     *
     * Normal completed attendance.
     *
     * This preserves the original test.
     */
    console.log("");

    console.log(
      "TEST 1: COMPLETE ATTENDANCE FLOW",
    );

    console.log(
      "----------------------------------------",
    );

    const normalPunches:
      MockSqlServerPunch[] = [
        {
          employeeCode: "2",

          punchTime:
            new Date(
              "2026-08-20T07:00:00+05:30",
            ),

          direction: "in",
        },

        {
          employeeCode: "2",

          punchTime:
            new Date(
              "2026-08-20T15:00:00+05:30",
            ),

          direction: "out",
        },
      ];

    const normalTransactions =
      convertSqlServerPunchesToMachineTransactions(
        normalPunches,
        "MOCK-X2008",
      );

    const client =
      await pool.connect();

    try {
      await client.query(
        "BEGIN",
      );

      const stored =
        await storeMockSqlServerPunches(
          client,
          deviceSerial,
          normalPunches,
        );

      const processed =
        await processTransactionsWithClient(
          client,
          normalTransactions,
        );

      const attendance =
        await syncAttendanceToDatabaseWithClient(
          client,
          processed,
        );

      const cursor =
        await saveMockCursor(
          client,
          deviceSerial,
          normalPunches[
            normalPunches.length - 1
          ],
        );

      await client.query(
        "COMMIT",
      );

      console.log(
        "Stored punches:",
        stored,
      );

      console.log(
        "Processed attendance:",
        processed,
      );

      console.log(
        "Attendance result:",
        attendance,
      );

      console.log(
        "Cursor:",
        cursor,
      );

      if (stored !== 2) {
        throw new Error(
          "TEST 1 FAILED: Expected 2 stored punches.",
        );
      }

      if (
        processed.length !== 1 ||
        processed[0].processingStatus !==
          "PROCESSED"
      ) {
        throw new Error(
          "TEST 1 FAILED: Attendance was not processed.",
        );
      }

      if (
        attendance.inserted !== 1 &&
        attendance.updated !== 1
      ) {
        throw new Error(
          "TEST 1 FAILED: Attendance was neither inserted nor updated.",
        );
      }

      console.log(
        "TEST 1 PASSED.",
      );
    } finally {
      client.release();
    }

    /*
     * =====================================================
     * TEST 2
     * =====================================================
     *
     * Duplicate protection.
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

      const duplicateCount =
        await storeMockSqlServerPunches(
          duplicateClient,
          deviceSerial,
          normalPunches,
        );

      await duplicateClient.query(
        "ROLLBACK",
      );

      console.log(
        "New rows created by duplicate attempt:",
        duplicateCount,
      );

      if (
        duplicateCount !== 0
      ) {
        throw new Error(
          "TEST 2 FAILED: Duplicate punches were inserted.",
        );
      }

      console.log(
        "TEST 2 PASSED.",
      );
    } finally {
      duplicateClient.release();
    }

    /*
     * =====================================================
     * TEST 3
     * =====================================================
     *
     * Night shift.
     */
    console.log("");

    console.log(
      "TEST 3: NIGHT SHIFT ORCHESTRATION",
    );

    console.log(
      "----------------------------------------",
    );

    const nightPunches:
      MockSqlServerPunch[] = [
        {
          employeeCode: "2",

          punchTime:
            new Date(
              "2026-08-21T22:00:00+05:30",
            ),

          direction: "in",
        },

        {
          employeeCode: "2",

          punchTime:
            new Date(
              "2026-08-22T07:00:00+05:30",
            ),

          direction: "out",
        },
      ];

    const nightTransactions =
      convertSqlServerPunchesToMachineTransactions(
        nightPunches,
        "MOCK-X2008",
      );

    const nightClient =
      await pool.connect();

    try {
      await nightClient.query(
        "BEGIN",
      );

      const nightProcessed =
        await processTransactionsWithClient(
          nightClient,
          nightTransactions,
        );

      console.log(
        "Night shift result:",
        nightProcessed,
      );

      await nightClient.query(
        "ROLLBACK",
      );

      if (
        nightProcessed.length !== 1
      ) {
        throw new Error(
          "TEST 3 FAILED: Expected one night-shift result.",
        );
      }

      const result =
        nightProcessed[0];

      if (
        result.workDate !==
        "2026-08-21"
      ) {
        throw new Error(
          `TEST 3 FAILED: Expected work date 2026-08-21, got ${result.workDate}.`,
        );
      }

      if (
        result.totalHours !== 9
      ) {
        throw new Error(
          `TEST 3 FAILED: Expected 9 hours, got ${result.totalHours}.`,
        );
      }

      if (
        result.overtimeHours !== 1
      ) {
        throw new Error(
          `TEST 3 FAILED: Expected 1 overtime hour, got ${result.overtimeHours}.`,
        );
      }

      console.log(
        "TEST 3 PASSED.",
      );
    } finally {
      nightClient.release();
    }

    /*
     * =====================================================
     * TEST 4
     * =====================================================
     *
     * REAL HOSPITAL BEHAVIOR:
     *
     * eSSL currently stores every punch as "out".
     *
     * We deliberately send:
     *
     *     22:00 -> out
     *     07:00 -> out
     *
     * The processor must not depend on the direction
     * field to determine the punch pair.
     */
    console.log("");

    console.log(
      "TEST 4: ESSL OUT/OUT DIRECTION BEHAVIOR",
    );

    console.log(
      "----------------------------------------",
    );

    const outOutPunches:
      MockSqlServerPunch[] = [
        {
          employeeCode: "2",

          punchTime:
            new Date(
              "2026-08-25T22:00:00+05:30",
            ),

          direction: "out",
        },

        {
          employeeCode: "2",

          punchTime:
            new Date(
              "2026-08-26T07:00:00+05:30",
            ),

          direction: "out",
        },
      ];

    const outOutTransactions =
      convertSqlServerPunchesToMachineTransactions(
        outOutPunches,
        "MOCK-X2008",
      );

    const outOutClient =
      await pool.connect();

    try {
      await outOutClient.query(
        "BEGIN",
      );

      const outOutProcessed =
        await processTransactionsWithClient(
          outOutClient,
          outOutTransactions,
        );

      console.log(
        "OUT/OUT result:",
        outOutProcessed,
      );

      await outOutClient.query(
        "ROLLBACK",
      );

      if (
        outOutProcessed.length !== 1
      ) {
        throw new Error(
          "TEST 4 FAILED: Expected one attendance result.",
        );
      }

      const result =
        outOutProcessed[0];

      if (
        result.processingStatus !==
        "PROCESSED"
      ) {
        throw new Error(
          `TEST 4 FAILED: Expected PROCESSED, got ${result.processingStatus}.`,
        );
      }

      if (
        result.workDate !==
        "2026-08-25"
      ) {
        throw new Error(
          `TEST 4 FAILED: Expected work date 2026-08-25, got ${result.workDate}.`,
        );
      }

      if (
        result.totalHours !== 9
      ) {
        throw new Error(
          `TEST 4 FAILED: Expected 9 hours, got ${result.totalHours}.`,
        );
      }

      if (
        result.overtimeHours !== 1
      ) {
        throw new Error(
          `TEST 4 FAILED: Expected 1 overtime hour, got ${result.overtimeHours}.`,
        );
      }

      console.log(
        "TEST 4 PASSED.",
      );
    } finally {
      outOutClient.release();
    }

    /*
     * =====================================================
     * TEST 5
     * =====================================================
     *
     * Multiple completed punch pairs.
     *
     * Example:
     *
     * 22:00 -> 02:00 = 4 hours
     * 03:00 -> 07:00 = 4 hours
     *
     * Total = 8 hours.
     *
     * This simulates a worker who has multiple completed
     * punch pairs during the same work period.
     */
    console.log("");

    console.log(
      "TEST 5: MULTIPLE PUNCH PAIRS",
    );

    console.log(
      "----------------------------------------",
    );

    const multiplePairPunches:
      MockSqlServerPunch[] = [
        {
          employeeCode: "2",

          punchTime:
            new Date(
              "2026-08-27T22:00:00+05:30",
            ),

          direction: "out",
        },

        {
          employeeCode: "2",

          punchTime:
            new Date(
              "2026-08-28T02:00:00+05:30",
            ),

          direction: "out",
        },

        {
          employeeCode: "2",

          punchTime:
            new Date(
              "2026-08-28T03:00:00+05:30",
            ),

          direction: "out",
        },

        {
          employeeCode: "2",

          punchTime:
            new Date(
              "2026-08-28T07:00:00+05:30",
            ),

          direction: "out",
        },
      ];

    const multiplePairTransactions =
      convertSqlServerPunchesToMachineTransactions(
        multiplePairPunches,
        "MOCK-X2008",
      );

    const multiplePairClient =
      await pool.connect();

    try {
      await multiplePairClient.query(
        "BEGIN",
      );

      const multiplePairProcessed =
        await processTransactionsWithClient(
          multiplePairClient,
          multiplePairTransactions,
        );

      console.log(
        "Multiple-pair result:",
        multiplePairProcessed,
      );

      await multiplePairClient.query(
        "ROLLBACK",
      );

      if (
        multiplePairProcessed.length !== 1
      ) {
        throw new Error(
          "TEST 5 FAILED: Expected one aggregated attendance result.",
        );
      }

      const result =
        multiplePairProcessed[0];

      if (
        result.processingStatus !==
        "PROCESSED"
      ) {
        throw new Error(
          `TEST 5 FAILED: Expected PROCESSED, got ${result.processingStatus}.`,
        );
      }

      if (
        result.workDate !==
        "2026-08-27"
      ) {
        throw new Error(
          `TEST 5 FAILED: Expected work date 2026-08-27, got ${result.workDate}.`,
        );
      }

      if (
        result.totalHours !== 8
      ) {
        throw new Error(
          `TEST 5 FAILED: Expected 8 hours, got ${result.totalHours}.`,
        );
      }

      if (
        result.overtimeHours !== 0
      ) {
        throw new Error(
          `TEST 5 FAILED: Expected 0 overtime hours, got ${result.overtimeHours}.`,
        );
      }

      console.log(
        "TEST 5 PASSED.",
      );
    } finally {
      multiplePairClient.release();
    }

    /*
     * =====================================================
     * TEST 6
     * =====================================================
     *
     * Unknown employee.
     */
    console.log("");

    console.log(
      "TEST 6: UNKNOWN EMPLOYEE",
    );

    console.log(
      "----------------------------------------",
    );

    const unknownPunches:
      MockSqlServerPunch[] = [
        {
          employeeCode:
            "999999",

          punchTime:
            new Date(
              "2026-08-23T07:00:00+05:30",
            ),

          direction: "in",
        },

        {
          employeeCode:
            "999999",

          punchTime:
            new Date(
              "2026-08-23T15:00:00+05:30",
            ),

          direction: "out",
        },
      ];

    const unknownTransactions =
      convertSqlServerPunchesToMachineTransactions(
        unknownPunches,
        "MOCK-X2008",
      );

    const unknownClient =
      await pool.connect();

    try {
      await unknownClient.query(
        "BEGIN",
      );

      const unknownResult =
        await processTransactionsWithClient(
          unknownClient,
          unknownTransactions,
        );

      console.log(
        "Unknown employee result:",
        unknownResult,
      );

      await unknownClient.query(
        "ROLLBACK",
      );

      if (
        unknownResult.length !== 1 ||
        unknownResult[0]
          .processingStatus !==
          "UNKNOWN_MACHINE_USER"
      ) {
        throw new Error(
          "TEST 6 FAILED: Unknown employee was not rejected.",
        );
      }

      console.log(
        "TEST 6 PASSED.",
      );
    } finally {
      unknownClient.release();
    }

    /*
     * =====================================================
     * TEST 7
     * =====================================================
     *
     * Transaction rollback.
     */
    console.log("");

    console.log(
      "TEST 7: ROLLBACK PROTECTION",
    );

    console.log(
      "----------------------------------------",
    );

    const rollbackPunch:
      MockSqlServerPunch = {
        employeeCode: "2",

        punchTime:
          new Date(
            "2026-08-24T07:00:00+05:30",
          ),

        direction: "in",
      };

    const rollbackClient =
      await pool.connect();

    try {
      await rollbackClient.query(
        "BEGIN",
      );

      await storeMockSqlServerPunches(
        rollbackClient,
        deviceSerial,
        [rollbackPunch],
      );

      await saveMockCursor(
        rollbackClient,
        deviceSerial,
        rollbackPunch,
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

    const rollbackCheck =
      await pool.query(
        `
        SELECT COUNT(*) AS count
        FROM attendance_machine_sqlserver_punches
        WHERE device_serial = $1
          AND source_table = 'dbo.Atten_TEST'
          AND source_record_key =
            '2|2026-08-24T01:30:00.000Z'
        `,
        [deviceSerial],
      );

    const rollbackCount =
      Number(
        rollbackCheck.rows[0].count,
      );

    const cursorAfterRollback =
      await getAttendanceMachineSqlServerCursor(
        deviceSerial,
      );

    console.log(
      "Rollback punch rows:",
      rollbackCount,
    );

    console.log(
      "Cursor after rollback:",
      cursorAfterRollback,
    );

    if (
      rollbackCount !== 0
    ) {
      throw new Error(
        "TEST 7 FAILED: Rolled-back punch still exists.",
      );
    }

    /*
     * The cursor from TEST 1 should still exist.
     */
    if (
      !cursorAfterRollback
    ) {
      throw new Error(
        "TEST 7 FAILED: Existing cursor disappeared.",
      );
    }

    console.log(
      "TEST 7 PASSED.",
    );

    console.log("");

    console.log(
      "========================================",
    );

    console.log(
      "ALL SQL SERVER ORCHESTRATION TESTS PASSED",
    );

    console.log(
      "========================================",
    );
  } finally {
    await cleanup(
      deviceSerial,
    );
  }
}

main()
  .catch(
    (error: unknown) => {
      console.error("");

      console.error(
        "SQL SERVER ORCHESTRATION TEST FAILED",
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