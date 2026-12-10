import { PoolClient } from "pg";

import {
  SqlServerPunch,
} from "./essl/reader/esslSqlServerReader";

export interface StoredSqlServerPunch {
  id: number;

  deviceSerial: string;

  sourceTable: string;

  employeeCode: string;

  punchTime: Date;

  direction: string | null;

  sourceRecordKey: string;

  employeeId: number | null;

  createdAt: Date;

  isInserted: boolean;
}

/**
 * Thrown when an incoming duplicate raw punch resolves to an employee ID that
 * conflicts with an established non-NULL employee ID already stored in the staging table.
 */
export class AttendanceMappingConflictError extends Error {
  public readonly sourceRecordKey: string;
  public readonly existingEmployeeId: number;
  public readonly incomingEmployeeId: number;

  constructor(
    sourceRecordKey: string,
    existingEmployeeId: number,
    incomingEmployeeId: number,
  ) {
    super(
      `Attendance mapping conflict detected for source record key '${sourceRecordKey}': existing employee_id ${existingEmployeeId} conflicts with resolved employee_id ${incomingEmployeeId}`,
    );
    this.name = "AttendanceMappingConflictError";
    this.sourceRecordKey = sourceRecordKey;
    this.existingEmployeeId = existingEmployeeId;
    this.incomingEmployeeId = incomingEmployeeId;
  }
}

/**
 * Store one raw SQL Server attendance punch.
 *
 * SQL Server source:
 *
 *   dbo.Atten
 *
 * Record identity:
 *
 *   EmployeeCode + LogDateTime
 *
 * The caller owns the PostgreSQL transaction.
 *
 * This function does NOT:
 *
 * - resolve employee mapping
 * - calculate attendance
 * - resolve shifts
 * - update attendance
 * - advance the SQL Server cursor
 * - BEGIN / COMMIT / ROLLBACK
/**
 * Formats a JavaScript Date as a UTC-naive timestamp string (YYYY-MM-DD HH:mm:ss.sss)
 * with NO timezone designator or offset.
 *
 * This ensures that when passed to PostgreSQL for a TIMESTAMP WITHOUT TIME ZONE
 * column, PostgreSQL stores the exact UTC wall-clock values without applying any
 * ambient session timezone transformations or stripping local offsets.
 */
export function formatUtcNaiveTimestamp(date: Date): string {
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  const y = date.getUTCFullYear();
  const m = pad(date.getUTCMonth() + 1);
  const d = pad(date.getUTCDate());
  const h = pad(date.getUTCHours());
  const min = pad(date.getUTCMinutes());
  const s = pad(date.getUTCSeconds());
  const ms = pad(date.getUTCMilliseconds(), 3);
  return `${y}-${m}-${d} ${h}:${min}:${s}.${ms}`;
}

export async function storeSqlServerPunch(
  client: PoolClient,
  punch: SqlServerPunch,
  deviceSerial: string,
  sourceTable: string,
  employeeId: number | null = null,
): Promise<StoredSqlServerPunch> {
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

  if (!punch.employeeCode.trim()) {
    throw new Error(
      "SQL Server punch EmployeeCode is required.",
    );
  }

  if (
    !(punch.punchTime instanceof Date) ||
    Number.isNaN(
      punch.punchTime.getTime(),
    )
  ) {
    throw new Error(
      "SQL Server punch contains an invalid punch time.",
    );
  }

  /*
   * SQL Server dbo.Atten does not provide an identity column or primary key.
   *
   * Source Identity Key:
   *   sourceRecordKey = [EmployeeCode, punchTime.toISOString()].join("|")
   *
   * Documented Collision & Idempotency Limitations:
   * 1. Multi-punch within the same second: If an employee triggers multiple raw punches
   *    within the same second/millisecond, they share the identical sourceRecordKey
   *    and will be deduped via ON CONFLICT (source_table, source_record_key) DO UPDATE.
   * 2. Multi-device uniqueness: The composite constraint is UNIQUE (source_table, source_record_key).
   *    If distinct physical devices sync identical EmployeeCode and timestamp into the
   *    same source_table, they collide.
   * 3. Direction exclusion: Direction is deliberately excluded from the identity key because
   *    the onsite eTimeTrackLite installation defaults Direction='out' for all rows,
   *    and source coordinate cursors track (LogDateTime, EmployeeCode).
   * 4. Exactly-once capture: Because the source SQL Server table lacks a stable primary key
   *    or commit sequence number, exactly-once capture from source cannot be guaranteed.
   *    Deduplication and idempotency are enforced cloud-side via this composite constraint.
   */
  const sourceRecordKey =
    [
      punch.employeeCode,
      punch.punchTime.toISOString(),
    ].join("|");

  /*
   * PostgreSQL TIMESTAMP WITHOUT TIME ZONE Semantics:
   * When inserting into a TIMESTAMP WITHOUT TIME ZONE column, PostgreSQL silently
   * discards any input timezone offset without conversion (unlike TIMESTAMPTZ).
   *
   * By default, node-postgres formats Date objects using the Node process's local
   * timezone with an explicit offset (e.g. +05:30 under Asia/Kolkata). If passed
   * as a Date object to a TIMESTAMP WITHOUT TIME ZONE column, PostgreSQL would strip
   * the local offset and store the local time numbers, which would then be corrupted
   * when downstream queries add + INTERVAL '5 hours 30 minutes'.
   *
   * To ensure 100% deterministic, timezone-independent storage matching the established
   * application contract (storing UTC wall-clock numbers without offset):
   * We format the Date explicitly using its UTC components into 'YYYY-MM-DD HH:mm:ss.sss'.
   * Because the string contains no timezone offset, PostgreSQL stores the UTC wall-clock
   * value directly, allowing downstream '+ INTERVAL 5 hours 30 minutes' to correctly
   * reconstruct the hospital's local time under any Node or database timezone setting.
   */
  const utcNaiveTimestamp = formatUtcNaiveTimestamp(punch.punchTime);

  /*
   * Explicit Two-Step Insert / Conflict Detection:
   *
   * Step 1A:
   * Execute INSERT ... ON CONFLICT (source_table, source_record_key) DO NOTHING RETURNING ...
   * If a row is returned, this was a genuinely new raw punch insert (isInserted = true).
   *
   * Step 1B:
   * If 0 rows were returned, an existing raw punch already exists.
   * Execute UPDATE ... SET employee_id = COALESCE(..., $1) WHERE ... RETURNING ...
   * If existing employee_id is non-NULL and conflicts with incoming resolved employeeId,
   * detect and surface AttendanceMappingConflictError to safely abort the transaction.
   *
   * Bounded Retry:
   * If the conflicting row was concurrently removed between Step 1A and Step 1B,
   * bounded retry re-attempts Step 1A up to maxAttempts times.
   */
  const maxAttempts = 3;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    // Step 1A: Attempt clean insert
    const insertResult = await client.query(
      `
      INSERT INTO attendance_machine_sqlserver_punches
      (
        device_serial,
        source_table,
        employee_code,
        punch_time,
        direction,
        source_record_key,
        employee_id
      )
      VALUES
      (
        $1,
        $2,
        $3,
        $4,
        $5,
        $6,
        $7
      )
      ON CONFLICT
      (
        source_table,
        source_record_key
      )
      DO NOTHING
      RETURNING
        id,
        device_serial,
        source_table,
        employee_code,
        punch_time,
        direction,
        source_record_key,
        employee_id,
        created_at
      `,
      [
        deviceSerial,
        sourceTable,
        punch.employeeCode,
        utcNaiveTimestamp,
        punch.direction,
        sourceRecordKey,
        employeeId,
      ],
    );

    if (insertResult.rows.length > 0) {
      const row = insertResult.rows[0];
      return {
        id: Number(row.id),
        deviceSerial: String(row.device_serial),
        sourceTable: String(row.source_table),
        employeeCode: String(row.employee_code),
        punchTime: new Date(row.punch_time),
        direction: row.direction === null ? null : String(row.direction),
        sourceRecordKey: String(row.source_record_key),
        employeeId: row.employee_id === null ? null : Number(row.employee_id),
        createdAt: new Date(row.created_at),
        isInserted: true,
      };
    }

    // Step 1B: Conflict resolution via explicit UPDATE
    const updateResult = await client.query(
      `
      UPDATE attendance_machine_sqlserver_punches
      SET
        employee_id =
          COALESCE(
            attendance_machine_sqlserver_punches.employee_id,
            $1
          )
      WHERE source_table = $2
        AND source_record_key = $3
      RETURNING
        id,
        device_serial,
        source_table,
        employee_code,
        punch_time,
        direction,
        source_record_key,
        employee_id,
        created_at
      `,
      [
        employeeId,
        sourceTable,
        sourceRecordKey,
      ],
    );

    if (updateResult.rows.length > 0) {
      const row = updateResult.rows[0];
      const existingEmployeeId =
        row.employee_id === null ? null : Number(row.employee_id);

      // Mandatory mapping-conflict safeguard:
      // If the staging row had an existing non-NULL employee_id and the newly resolved
      // employeeId for date T is non-NULL and different, abort immediately.
      if (
        employeeId !== null &&
        existingEmployeeId !== null &&
        existingEmployeeId !== employeeId
      ) {
        throw new AttendanceMappingConflictError(
          sourceRecordKey,
          existingEmployeeId,
          employeeId,
        );
      }

      return {
        id: Number(row.id),
        deviceSerial: String(row.device_serial),
        sourceTable: String(row.source_table),
        employeeCode: String(row.employee_code),
        punchTime: new Date(row.punch_time),
        direction: row.direction === null ? null : String(row.direction),
        sourceRecordKey: String(row.source_record_key),
        employeeId: existingEmployeeId,
        createdAt: new Date(row.created_at),
        isInserted: false,
      };
    }

    // If update returned 0 rows, the conflicting row disappeared concurrently; retry attempt
  }

  throw new Error(
    `Failed to store SQL Server punch after ${maxAttempts} conflict retries for source record key: ${sourceRecordKey}`,
  );
}