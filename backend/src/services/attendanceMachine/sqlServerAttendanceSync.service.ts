import { PoolClient } from "pg";

import pool from "../../config/db";

import {
  readSqlServerPunches,
  SqlServerCursor,
} from "./essl/reader/esslSqlServerReader";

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

import {
  storeSqlServerPunch,
} from "./sqlServerMachinePunch.service";

export interface SqlServerAttendanceSyncConfig {
  deviceSerial: string;
  connectionString: string;
}

export interface SqlServerAttendanceSyncResult {
  deviceSerial: string;

  previousCursor: SqlServerCursor | null;

  punchesRead: number;

  punchesStored: number;

  attendanceProcessed: number;

  attendanceInserted: number;

  attendanceUpdated: number;

  attendanceSkipped: number;

  attendanceErrors: number;

  newCursor: SqlServerCursor | null;

  status:
    | "NO_NEW_PUNCHES"
    | "SYNCED";

  message: string;
}

/**
 * Save the SQL Server synchronization cursor
 * using the caller's PostgreSQL transaction.
 */
async function saveCursorWithinTransaction(
  client: PoolClient,
  deviceSerial: string,
  sourceTable: string,
  lastLogDateTime: Date,
  lastEmployeeCode: string,
): Promise<SqlServerCursor> {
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
      sourceTable,
      lastLogDateTime,
      lastEmployeeCode,
    ],
  );

  const row =
    result.rows[0];

  return {
    lastLogDateTime:
      new Date(
        row.last_log_date_time,
      ),

    lastEmployeeCode:
      String(
        row.last_employee_code,
      ),
  };
}

/**
 * Synchronize attendance from the eSSL
 * SQL Server database into PostgreSQL.
 *
 * Responsibilities:
 *
 *   SQL Server
 *       ↓
 *   SQL Server reader
 *       ↓
 *   MachineTransaction
 *       ↓
 *   Existing attendance processor
 *       ↓
 *   Raw SQL Server punch storage
 *       ↓
 *   Final attendance synchronization
 *       ↓
 *   SQL Server cursor
 *
 * All PostgreSQL writes happen inside one
 * transaction.
 *
 * SQL Server itself remains read-only.
 */
export async function syncSqlServerAttendance(
  config: SqlServerAttendanceSyncConfig,
): Promise<SqlServerAttendanceSyncResult> {
  if (
    !config.deviceSerial.trim()
  ) {
    throw new Error(
      "SQL Server attendance device serial is required.",
    );
  }

  if (
    !config.connectionString.trim()
  ) {
    throw new Error(
      "SQL Server connection string is required.",
    );
  }

  /*
   * Acquire a PostgreSQL connection first.
   *
   * The transaction-level advisory lock ensures
   * that only one SQL Server attendance sync for
   * this device can run at a time.
   */
  const client =
    await pool.connect();

  try {
    await client.query(
      "BEGIN",
    );

    /*
     * Serialize synchronization per device.
     *
     * The lock automatically releases when this
     * PostgreSQL transaction commits or rolls back.
     */
    await client.query(
      `
      SELECT pg_advisory_xact_lock(
        hashtextextended($1, 0)
      )
      `,
      [
        config.deviceSerial,
      ],
    );

    /*
     * Read the persisted SQL Server cursor only
     * after acquiring the synchronization lock.
     */
const persistedCursor =
  await getAttendanceMachineSqlServerCursor(
    config.deviceSerial,
    client,
  );

    const readerCursor:
      SqlServerCursor | undefined =
      persistedCursor
        ? {
            lastLogDateTime:
              persistedCursor.lastLogDateTime,

            lastEmployeeCode:
              persistedCursor.lastEmployeeCode,
          }
        : undefined;

    /*
     * SQL Server remains read-only.
     */
    const punches =
      await readSqlServerPunches(
        {
          connectionString:
            config.connectionString,
        },
        readerCursor,
      );

    if (
      punches.length === 0
    ) {
      await client.query(
        "COMMIT",
      );

      return {
        deviceSerial:
          config.deviceSerial,

        previousCursor:
          readerCursor ?? null,

        punchesRead: 0,

        punchesStored: 0,

        attendanceProcessed: 0,

        attendanceInserted: 0,

        attendanceUpdated: 0,

        attendanceSkipped: 0,

        attendanceErrors: 0,

        newCursor:
          readerCursor ?? null,

        status:
          "NO_NEW_PUNCHES",

        message:
          "No new SQL Server attendance punches found.",
      };
    }

    /*
     * Convert SQL Server punches to the
     * existing attendance processor format.
     */
    const transactions =
      convertSqlServerPunchesToMachineTransactions(
        punches,
        config.deviceSerial,
      );

    /*
     * Store raw SQL Server punches.
     */
   let punchesStored = 0;

for (const punch of punches) {
  const stored =
    await storeSqlServerPunch(
      client,
      punch,
      config.deviceSerial,
      "dbo.Atten",
      null,
    );

  /*
   * storeSqlServerPunch() returns the existing
   * row as well when a duplicate is encountered.
   *
   * The synchronization itself is idempotent.
   *
   * Count this batch's source records as stored
   * because the raw punch is guaranteed to exist
   * after this operation.
   */
  if (stored) {
    punchesStored++;
  }
}

    /*
     * Process attendance using the
     * existing production processor.
     */
    const processedRecords =
      await processTransactionsWithClient(
        client,
        transactions,
      );

    /*
     * Synchronize completed attendance.
     *
     * Unknown mappings, ambiguous mappings,
     * missing checkouts and invalid shift
     * assignments are skipped according
     * to the existing attendance sync rules.
     */
    const attendanceResult =
  await syncAttendanceToDatabaseWithClient(
    client,
    processedRecords,
    { enforcePayrollLock: true },
  );

if (attendanceResult.errors > 0) {
  throw new Error(
    `Attendance synchronization failed with ${attendanceResult.errors} database error(s).`,
  );
}
    /*
     * Advance the cursor only after all
     * PostgreSQL processing has succeeded.
     */
    const lastPunch =
      punches[
        punches.length - 1
      ];

    const newCursor =
      await saveCursorWithinTransaction(
        client,
        config.deviceSerial,
        "dbo.Atten",
        lastPunch.punchTime,
        lastPunch.employeeCode,
      );

    /*
     * Commit:
     *
     * raw punches
     * +
     * attendance
     * +
     * cursor
     */
    await client.query(
      "COMMIT",
    );

    return {
      deviceSerial:
        config.deviceSerial,

      previousCursor:
        readerCursor ?? null,

      punchesRead:
        punches.length,

      punchesStored,

      attendanceProcessed:
        attendanceResult.processed,

      attendanceInserted:
        attendanceResult.inserted,

      attendanceUpdated:
        attendanceResult.updated,

      attendanceSkipped:
        attendanceResult.skipped,

      attendanceErrors:
        attendanceResult.errors,

      newCursor,

      status:
        "SYNCED",

      message:
        "SQL Server attendance synchronized successfully.",
    };
  } catch (error) {
    /*
     * Any PostgreSQL failure rolls back:
     *
     * raw punches
     * +
     * attendance
     * +
     * cursor
     */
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