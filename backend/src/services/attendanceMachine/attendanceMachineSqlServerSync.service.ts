import pool from "../../config/db";
import { PoolClient } from "pg";

import {
  readSqlServerPunches,
  SqlServerCursor,
  SqlServerPunch,
} from "./essl/reader/esslSqlServerReader";

import {
  getAttendanceMachineSqlServerCursor,
} from "./attendanceMachineSqlServerCursor.service";

import {
  storeSqlServerPunch,
} from "./sqlServerMachinePunch.service";

export interface AttendanceMachineSqlServerSyncResult {
  deviceSerial: string;

  previousCursor:
    | SqlServerCursor
    | null;

  punchesRead: number;

  punchesStored: number;

  newCursor:
    | SqlServerCursor
    | null;

  status:
    | "NO_NEW_PUNCHES"
    | "SYNCED";

  message: string;
}

/**
 * Save the SQL Server synchronization cursor
 * inside the caller's PostgreSQL transaction.
 *
 * SQL Server cursor identity:
 *
 *   LogDateTime + EmployeeCode
 *
 * One cursor exists for each physical device.
 */
async function saveCursorWithinTransaction(
  client: PoolClient,
  deviceSerial: string,
  sourceTable: string,
  lastLogDateTime: Date,
  lastEmployeeCode: string,
): Promise<SqlServerCursor> {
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
 * Synchronize raw SQL Server eSSL punches
 * into PostgreSQL.
 *
 * This function intentionally does NOT:
 *
 * - resolve employees
 * - calculate attendance
 * - resolve shifts
 * - update final attendance
 *
 * Its responsibility is:
 *
 *   SQL Server dbo.Atten
 *          ↓
 *   raw SQL Server punches
 *          ↓
 *   SQL Server cursor
 *
 * Raw punch storage and cursor advancement
 * happen inside the same PostgreSQL transaction.
 */
export async function syncSqlServerAttendanceMachine(
  connectionString: string,
  deviceSerial: string,
  sourceTable: string = "dbo.Atten",
): Promise<AttendanceMachineSqlServerSyncResult> {
  if (!connectionString.trim()) {
    throw new Error(
      "SQL Server connection string is required.",
    );
  }

  if (!deviceSerial.trim()) {
    throw new Error(
      "Attendance machine device serial is required.",
    );
  }

  if (!sourceTable.trim()) {
    throw new Error(
      "SQL Server source table is required.",
    );
  }

  /*
   * Read the persisted PostgreSQL cursor.
   */
  const persistedCursor =
    await getAttendanceMachineSqlServerCursor(
      deviceSerial,
    );

  const readerCursor:
    | SqlServerCursor
    | undefined =
    persistedCursor
      ? {
          lastLogDateTime:
            persistedCursor.lastLogDateTime,

          lastEmployeeCode:
            persistedCursor.lastEmployeeCode,
        }
      : undefined;

  /*
   * Read new records from SQL Server.
   *
   * This is read-only.
   */
  const punches =
    await readSqlServerPunches(
      {
        connectionString,
      },
      readerCursor,
    );

  if (
    punches.length === 0
  ) {
    return {
      deviceSerial,

      previousCursor:
        readerCursor ?? null,

      punchesRead: 0,

      punchesStored: 0,

      newCursor:
        readerCursor ?? null,

      status:
        "NO_NEW_PUNCHES",

      message:
        "No new SQL Server attendance punches found.",
    };
  }

  /*
   * Acquire PostgreSQL transaction connection.
   */
  const client =
    await pool.connect();

  try {
    await client.query(
      "BEGIN",
    );

    let punchesStored = 0;

    /*
     * Store all SQL Server punches.
     *
     * The database uniqueness constraint makes
     * repeated synchronization safe.
     */
    for (
      const punch of punches
    ) {
      await storeSqlServerPunch(
        client,
        punch,
        deviceSerial,
        sourceTable,
        null,
      );

      punchesStored++;
    }

    /*
     * readSqlServerPunches() returns records in:
     *
     *   LogDateTime ASC
     *   EmployeeCode ASC
     *
     * Therefore the final record represents the
     * newest cursor position.
     */
    const lastPunch:
      SqlServerPunch =
        punches[
          punches.length - 1
        ];

    const newCursor =
      await saveCursorWithinTransaction(
        client,
        deviceSerial,
        sourceTable,
        lastPunch.punchTime,
        lastPunch.employeeCode,
      );

    /*
     * Commit raw punches and cursor together.
     */
    await client.query(
      "COMMIT",
    );

    return {
      deviceSerial,

      previousCursor:
        readerCursor ?? null,

      punchesRead:
        punches.length,

      punchesStored,

      newCursor,

      status:
        "SYNCED",

      message:
        "SQL Server attendance punches synchronized successfully.",
    };
  } catch (error) {
    /*
     * If anything fails, neither raw punches nor
     * cursor advancement should be committed.
     */
    await client.query(
      "ROLLBACK",
    );

    throw error;
  } finally {
    client.release();
  }
}