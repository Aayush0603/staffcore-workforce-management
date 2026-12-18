import {
  PoolClient,
} from "pg";

import pool from "../../config/db";

import {
  ProcessedAttendance,
} from "./types";

import {
  calculateAttendanceFromHours,
} from "../attendance/attendanceCalculation.service";
import { lockAndCheckFinalizedPayroll } from "../payrollLock.service";

export interface AttendanceSyncResult {
  processed: number;
  inserted: number;
  updated: number;
  skipped: number;
  errors: number;

  details: Array<{
    employeeId: number | null;
    machineUserId: string;
    workDate: string;
    action: string;
    message: string;
    code?: string;
  }>;
}

export interface MachineAttendanceValues {
  machineStatus: string;
  machineTotalHours: number;
  machineOvertimeHours: number;
  machineCheckIn: string | null;
  machineCheckOut: string | null;
}

export interface ExistingAttendanceRecord {
  id: number;
  employee_id?: number | null;
  attendance_date?: string | Date | null;
  check_in?: string | Date | null;
  check_out?: string | Date | null;
  total_hours?: number | string | null;
  overtime_hours?: number | string | null;
  status?: string | null;
  remarks?: string | null;
  fine_minutes?: number | string | null;
  is_manual_override?: boolean | null;
  override_user_id?: number | null;
  override_at?: string | Date | null;
  override_reason?: string | null;
  machine_status?: string | null;
  machine_total_hours?: number | string | null;
  machine_overtime_hours?: number | string | null;
  machine_check_in?: string | Date | null;
  machine_check_out?: string | Date | null;
  has_machine_conflict?: boolean | null;
  conflict_details?: string | null;
}

export interface ConflictDetectionResult {
  hasConflict: boolean;
  conflictDetails: string | null;
  differences: string[];
}

/**
 * Validates calendar components to reject dates like February 30th.
 */
function isValidCalendarComponents(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number
): boolean {
  if (year < 1970 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  if (hour < 0 || hour > 23) return false;
  if (minute < 0 || minute > 59) return false;
  if (second < 0 || second > 59) return false;

  const isLeap =
    (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth = [
    31,
    isLeap ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];

  return day <= daysInMonth[month - 1];
}

const NAIVE_TIMESTAMP_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?$/;

const EXPLICIT_TZ_TIMESTAMP_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)$/;

/**
 * Safe timestamp comparison helper.
 *
 * Rules:
 * 1. Preserves timestamps that already contain an explicit timezone offset (+HH:mm or Z).
 * 2. Interprets timezone-naive hospital timestamps (YYYY-MM-DD HH:mm:ss or YYYY-MM-DDTHH:mm:ss)
 *    strictly as Indian Standard Time (IST, +05:30) to eliminate Windows/Linux host OS timezone distortion.
 * 3. Supports 1 to 6 decimal digits for fractional seconds (PostgreSQL microsecond text output).
 * 4. Does NOT parse naive timestamps through the host timezone.
 * 5. Rejects invalid calendar dates and invalid timestamps safely by returning null.
 * 6. Returns UTC epoch milliseconds for consistent instant comparison.
 */
export const getTimestampMs = (
  val: string | Date | null | undefined
): number | null => {
  if (!val) return null;

  if (val instanceof Date) {
    const time = val.getTime();
    return isNaN(time) ? null : time;
  }

  if (typeof val !== "string") {
    return null;
  }

  const trimmed = val.trim();
  if (!trimmed) {
    return null;
  }

  const pad = (n: number) => String(n).padStart(2, "0");

  // Case A: Explicit timezone offset or Z
  const tzMatch = EXPLICIT_TZ_TIMESTAMP_REGEX.exec(trimmed);
  if (tzMatch) {
    const year = parseInt(tzMatch[1], 10);
    const month = parseInt(tzMatch[2], 10);
    const day = parseInt(tzMatch[3], 10);
    const hour = parseInt(tzMatch[4], 10);
    const minute = parseInt(tzMatch[5], 10);
    const second = parseInt(tzMatch[6], 10);
    const msStr = tzMatch[7] ? tzMatch[7].padEnd(3, "0").slice(0, 3) : "";
    const tzOffset = tzMatch[8];

    if (!isValidCalendarComponents(year, month, day, hour, minute, second)) {
      return null;
    }

    const normalizedIso = `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}${msStr ? "." + msStr : ""}${tzOffset}`;
    const time = new Date(normalizedIso).getTime();
    return isNaN(time) ? null : time;
  }

  // Case B: Timezone-naive timestamp (assume hospital local time = IST +05:30)
  const naiveMatch = NAIVE_TIMESTAMP_REGEX.exec(trimmed);
  if (naiveMatch) {
    const year = parseInt(naiveMatch[1], 10);
    const month = parseInt(naiveMatch[2], 10);
    const day = parseInt(naiveMatch[3], 10);
    const hour = parseInt(naiveMatch[4], 10);
    const minute = parseInt(naiveMatch[5], 10);
    const second = parseInt(naiveMatch[6], 10);
    const msStr = naiveMatch[7] ? naiveMatch[7].padEnd(3, "0").slice(0, 3) : "";

    if (!isValidCalendarComponents(year, month, day, hour, minute, second)) {
      return null;
    }

    const isoWithIST = `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}${msStr ? "." + msStr : ""}+05:30`;
    const time = new Date(isoWithIST).getTime();
    return isNaN(time) ? null : time;
  }

  return null;
};

/**
 * Compare active manual attendance values with latest machine calculation.
 *
 * Explicit Conflict Rules:
 * 1. Status: compares trimmed strings.
 * 2. Total hours: compares numbers rounded to 2 decimal places (PostgreSQL NUMERIC(5,2)).
 * 3. Overtime hours: compares numbers rounded to 2 decimal places.
 * 4. Check-in: only compared if machine calculation exists (non-null). Matches by UTC epoch ms.
 * 5. Check-out: only compared if machine calculation exists (non-null). Matches by UTC epoch ms.
 * Null timestamps on both sides do not conflict. Missing machine checkout does not conflict.
 */
export function detectMachineConflict(
  existing: ExistingAttendanceRecord,
  machine: MachineAttendanceValues
): ConflictDetectionResult {
  const differences: string[] = [];

  // 1. Status comparison
  const manualStatus = existing.status ? String(existing.status).trim() : null;
  const machineStatus = machine.machineStatus ? String(machine.machineStatus).trim() : null;
  if (machineStatus && manualStatus !== machineStatus) {
    differences.push(
      `status: manual '${manualStatus ?? "NULL"}' vs machine '${machineStatus}'`
    );
  }

  // 2. Total hours comparison (rounded to 2 decimal places)
  const manualHours =
    existing.total_hours !== null && existing.total_hours !== undefined
      ? Number(Number(existing.total_hours).toFixed(2))
      : 0;
  const machineHours = Number(Number(machine.machineTotalHours).toFixed(2));
  if (manualHours !== machineHours) {
    differences.push(
      `total_hours: manual ${manualHours.toFixed(2)} vs machine ${machineHours.toFixed(2)}`
    );
  }

  // 3. Overtime hours comparison (rounded to 2 decimal places)
  const manualOvertime =
    existing.overtime_hours !== null && existing.overtime_hours !== undefined
      ? Number(Number(existing.overtime_hours).toFixed(2))
      : 0;
  const machineOvertime = Number(Number(machine.machineOvertimeHours).toFixed(2));
  if (manualOvertime !== machineOvertime) {
    differences.push(
      `overtime_hours: manual ${manualOvertime.toFixed(2)} vs machine ${machineOvertime.toFixed(2)}`
    );
  }

  // 4. Check-in timestamp comparison
  // Only compare when a valid machine calculation exists
  if (machine.machineCheckIn !== null && machine.machineCheckIn !== undefined) {
    const manualInMs = getTimestampMs(existing.check_in);
    const machineInMs = getTimestampMs(machine.machineCheckIn);
    if (manualInMs === null) {
      differences.push(
        `check_in: manual is null vs machine '${machine.machineCheckIn}'`
      );
    } else if (manualInMs !== machineInMs) {
      differences.push(
        `check_in: manual '${existing.check_in}' vs machine '${machine.machineCheckIn}'`
      );
    }
  }

  // 5. Check-out timestamp comparison
  // Only compare when a valid machine calculation exists
  if (machine.machineCheckOut !== null && machine.machineCheckOut !== undefined) {
    const manualOutMs = getTimestampMs(existing.check_out);
    const machineOutMs = getTimestampMs(machine.machineCheckOut);
    if (manualOutMs === null) {
      differences.push(
        `check_out: manual is null vs machine '${machine.machineCheckOut}'`
      );
    } else if (manualOutMs !== machineOutMs) {
      differences.push(
        `check_out: manual '${existing.check_out}' vs machine '${machine.machineCheckOut}'`
      );
    }
  }

  const hasConflict = differences.length > 0;
  const conflictDetails = hasConflict
    ? JSON.stringify({
        differences,
        manual: {
          status: existing.status,
          total_hours: existing.total_hours,
          overtime_hours: existing.overtime_hours,
          check_in: existing.check_in,
          check_out: existing.check_out,
        },
        machine: {
          status: machine.machineStatus,
          total_hours: machine.machineTotalHours,
          overtime_hours: machine.machineOvertimeHours,
          check_in: machine.machineCheckIn,
          check_out: machine.machineCheckOut,
        },
      })
    : null;

  return {
    hasConflict,
    conflictDetails,
    differences,
  };
}

/**
 * Synchronize processed attendance records
 * using a supplied PostgreSQL transaction client.
 *
 * IMPORTANT:
 * The caller owns BEGIN / COMMIT / ROLLBACK.
 */
export const syncAttendanceToDatabaseWithClient =
  async (
    client: PoolClient,
    processedRecords: ProcessedAttendance[],
    options?: { enforcePayrollLock?: boolean },
  ): Promise<AttendanceSyncResult> => {
    const result: AttendanceSyncResult = {
      processed:
        processedRecords.length,

      inserted: 0,
      updated: 0,
      skipped: 0,
      errors: 0,

      details: [],
    };

    for (
      const record of processedRecords
    ) {
      try {
        /*
         * Unknown or ambiguous machine
         * identities must never be inserted.
         */
        if (
          record.processingStatus ===
            "UNKNOWN_MACHINE_USER" ||
          record.processingStatus ===
            "AMBIGUOUS_MACHINE_MAPPING" ||
          record.employeeId === null
        ) {
          result.skipped++;

          result.details.push({
            employeeId: null,

            machineUserId:
              record.machineUserId,

            workDate:
              record.workDate,

            action: "SKIPPED",

            message:
              record.message,
          });

          continue;
        }

        /*
         * No shift assignment means we cannot
         * safely calculate attendance.
         */
        if (
          record.processingStatus ===
            "NO_SHIFT_ASSIGNMENT" ||
          record.processingStatus ===
            "AMBIGUOUS_SHIFT_ASSIGNMENT"
        ) {
          result.skipped++;

          result.details.push({
            employeeId:
              record.employeeId,

            machineUserId:
              record.machineUserId,

            workDate:
              record.workDate,

            action: "SKIPPED",

            message:
              record.message,
          });

          continue;
        }

        /*
         * Only skip when neither check-in nor completed working hours exist.
         * Single-punch records (checkIn present, checkOut null, totalHours = 0)
         * and multi-punch records with an unmatched final punch (totalHours > 0,
         * checkOut null) are both persisted as MISSING_CHECKOUT for HR review.
         */
        if (!record.checkIn && record.totalHours <= 0) {
          result.skipped++;

          result.details.push({
            employeeId:
              record.employeeId,

            machineUserId:
              record.machineUserId,

            workDate:
              record.workDate,

            action: "SKIPPED",

            message:
              "No valid check-in or completed working hours exist.",
          });

          continue;
        }

        if (options?.enforcePayrollLock) {
          const finalizedConflict = await lockAndCheckFinalizedPayroll(client, [
            { employeeId: record.employeeId, startDate: record.workDate },
          ]);

          if (finalizedConflict) {
            result.errors++;
            result.details.push({
              employeeId: record.employeeId,
              machineUserId: record.machineUserId,
              workDate: record.workDate,
              action: "ERROR",
              message: `Cannot modify attendance for ${record.workDate}: finalized payroll already exists for ${finalizedConflict.payroll_month}/${finalizedConflict.payroll_year}.`,
            });
            continue;
          }
        }

        /*
         * Check whether attendance already exists for this employee/date.
         * Uses FOR UPDATE row-level locking to serialize concurrent machine sync
         * and administrator manual override operations.
         */
        const existing =
          await client.query(
            `
            SELECT
              id,
              employee_id,
              attendance_date,
              check_in::text AS check_in,
              check_out::text AS check_out,
              total_hours,
              overtime_hours,
              status,
              remarks,
              fine_minutes,
              is_manual_override,
              override_user_id,
              override_at,
              override_reason,
              machine_status,
              machine_total_hours,
              machine_overtime_hours,
              machine_check_in::text AS machine_check_in,
              machine_check_out::text AS machine_check_out,
              has_machine_conflict,
              conflict_details
            FROM attendance
            WHERE employee_id = $1
              AND attendance_date = $2
            LIMIT 1
            FOR UPDATE
            `,
            [
              record.employeeId,
              record.workDate,
            ],
          );

        const hasValidShift =
          record.requiredHours !== null &&
          record.requiredHours !== undefined &&
          record.requiredHours > 0;

        /*
         * Existing attendance row:
         * Differentiate between active manual override and normal attendance.
         */
        if (
          existing.rows.length > 0
        ) {
          const existingRow = existing.rows[0];

          if (existingRow.is_manual_override) {
            /*
             * Active HR manual override:
             * NEVER overwrite primary fields (status, remarks, overtime_hours,
             * fine_minutes, check_in, check_out, total_hours).
             * Update machine shadow columns only, detect conflicts, and preserve override.
             */
            const prevMachineHours =
              existingRow.machine_total_hours !== null && existingRow.machine_total_hours !== undefined
                ? Number(existingRow.machine_total_hours)
                : 0;
            const machineTotalHours = Math.max(record.totalHours, prevMachineHours);

            const incomingInMs = getTimestampMs(record.checkIn);
            const prevMachineInMs = getTimestampMs(existingRow.machine_check_in);
            let machineCheckIn: string | null = record.checkIn ?? existingRow.machine_check_in ?? null;
            if (incomingInMs !== null && prevMachineInMs !== null) {
              machineCheckIn = incomingInMs <= prevMachineInMs ? record.checkIn : existingRow.machine_check_in;
            }

            const incomingOutMs = getTimestampMs(record.checkOut);
            const prevMachineOutMs = getTimestampMs(existingRow.machine_check_out);
            let machineCheckOut: string | null = record.checkOut ?? existingRow.machine_check_out ?? null;
            if (incomingOutMs !== null && prevMachineOutMs !== null) {
              machineCheckOut = incomingOutMs >= prevMachineOutMs ? record.checkOut : existingRow.machine_check_out;
            }

            let machineStatus: string;
            let machineOvertimeHours: number;

            if (
              machineCheckOut === null &&
              (record.processingStatus === "MISSING_CHECKOUT" || machineCheckIn !== null)
            ) {
              machineStatus = "MISSING_CHECKOUT";
              machineOvertimeHours = hasValidShift
                ? calculateAttendanceFromHours(
                    machineTotalHours,
                    record.requiredHours!
                  ).overtimeHours
                : (existingRow.machine_overtime_hours !== null && existingRow.machine_overtime_hours !== undefined
                    ? Number(existingRow.machine_overtime_hours)
                    : record.overtimeHours);
            } else if (hasValidShift) {
              const machineCalc = calculateAttendanceFromHours(
                machineTotalHours,
                record.requiredHours!
              );
              machineStatus = machineCalc.status;
              machineOvertimeHours = machineCalc.overtimeHours;
            } else {
              machineStatus =
                existingRow.machine_status && existingRow.machine_status !== "UNMARKED"
                  ? existingRow.machine_status
                  : record.attendanceStatus;
              machineOvertimeHours =
                existingRow.machine_overtime_hours !== null && existingRow.machine_overtime_hours !== undefined
                  ? Number(existingRow.machine_overtime_hours)
                  : record.overtimeHours;
            }

            const conflictResult = detectMachineConflict(existingRow, {
              machineStatus,
              machineTotalHours,
              machineOvertimeHours,
              machineCheckIn,
              machineCheckOut,
            });

            await client.query(
              `
              UPDATE attendance
              SET
                machine_check_in = $1,
                machine_check_out = $2,
                machine_total_hours = $3,
                machine_overtime_hours = $4,
                machine_status = $5,
                has_machine_conflict = $6,
                conflict_details = $7,
                updated_at = NOW()
              WHERE id = $8
              `,
              [
                machineCheckIn,
                machineCheckOut,
                machineTotalHours,
                machineOvertimeHours,
                machineStatus,
                conflictResult.hasConflict,
                conflictResult.conflictDetails,
                existingRow.id,
              ],
            );

            result.updated++;

            result.details.push({
              employeeId: record.employeeId,
              machineUserId: record.machineUserId,
              workDate: record.workDate,
              action: "UPDATED",
              message: conflictResult.hasConflict
                ? "Manual override preserved with machine conflict flagged."
                : "Manual override preserved; machine values match.",
            });

            continue;
          }

          /*
           * Non-manual, non-machine-generated record (e.g., checkIn / bulkMarkAttendance):
           * Preserve primary attendance columns; update machine_* shadow columns and flag conflict if status differs.
           */
          const isExplicitNonMachineRow =
            existingRow.machine_status === null &&
            (existingRow.machine_check_in === null ||
              existingRow.machine_check_in === undefined);

          if (isExplicitNonMachineRow) {
            const isMachineMissingCheckout =
              record.processingStatus === "MISSING_CHECKOUT" || !record.checkOut;
            const machineStatus = isMachineMissingCheckout
              ? "MISSING_CHECKOUT"
              : hasValidShift
                ? calculateAttendanceFromHours(
                    Math.max(record.totalHours, Number(existingRow.machine_total_hours) || 0),
                    record.requiredHours!,
                  ).status
                : record.attendanceStatus;
            const machineOvertimeHours = hasValidShift
              ? calculateAttendanceFromHours(
                  Math.max(record.totalHours, Number(existingRow.machine_total_hours) || 0),
                  record.requiredHours!,
                ).overtimeHours
              : record.overtimeHours;
            const hasConflict =
              Boolean(existingRow.status) &&
              existingRow.status !== "UNMARKED" &&
              existingRow.status !== machineStatus;

            await client.query(
              `
              UPDATE attendance
              SET
                machine_check_in = $1,
                machine_check_out = $2,
                machine_total_hours = $3,
                machine_overtime_hours = $4,
                machine_status = $5,
                has_machine_conflict = $6,
                conflict_details = $7,
                updated_at = NOW()
              WHERE id = $8
              `,
              [
                record.checkIn,
                record.checkOut,
                record.totalHours,
                machineOvertimeHours,
                machineStatus,
                hasConflict,
                hasConflict
                  ? `Machine status (${machineStatus}) differs from existing non-machine attendance (${existingRow.status}).`
                  : null,
                existingRow.id,
              ],
            );

            result.updated++;
            result.details.push({
              employeeId: record.employeeId,
              machineUserId: record.machineUserId,
              workDate: record.workDate,
              action: "UPDATED",
              message: hasConflict
                ? "Non-machine attendance preserved with machine conflict flagged."
                : "Non-machine attendance preserved; machine shadow columns populated.",
            });
            continue;
          }

          /*
           * Machine-generated attendance (no active manual override):
           * update machine-generated values on both primary and shadow columns.
           */
          const existingHours = Number(existingRow.total_hours) || 0;
          const finalTotalHours = Math.max(record.totalHours, existingHours);

          // Never erase an existing valid checkout with NULL; accept later valid checkouts
          const incomingInMs = getTimestampMs(record.checkIn);
          const existingInMs = getTimestampMs(existingRow.check_in);
          let finalCheckIn: string | null = record.checkIn ?? existingRow.check_in ?? null;
          if (incomingInMs !== null && existingInMs !== null) {
            finalCheckIn = incomingInMs <= existingInMs ? record.checkIn : existingRow.check_in;
          }

          const incomingOutMs = getTimestampMs(record.checkOut);
          const existingOutMs = getTimestampMs(existingRow.check_out);
          let finalCheckOut: string | null = record.checkOut ?? existingRow.check_out ?? null;
          if (incomingOutMs !== null && existingOutMs !== null) {
            finalCheckOut = incomingOutMs >= existingOutMs ? record.checkOut : existingRow.check_out;
          }

          let finalStatus: string;
          let finalOvertimeHours: number;

          if (
            finalCheckOut === null &&
            (record.processingStatus === "MISSING_CHECKOUT" || finalCheckIn !== null)
          ) {
            finalStatus = "MISSING_CHECKOUT";
            finalOvertimeHours = hasValidShift
              ? calculateAttendanceFromHours(
                  finalTotalHours,
                  record.requiredHours!
                ).overtimeHours
              : (existingRow.overtime_hours !== null && existingRow.overtime_hours !== undefined
                  ? Number(existingRow.overtime_hours)
                  : record.overtimeHours);
          } else if (hasValidShift) {
            // Keep status and overtime consistent with the final stored hours
            // whenever the required shift hours are reliably available.
            const calculation = calculateAttendanceFromHours(
              finalTotalHours,
              record.requiredHours!
            );
            finalStatus = calculation.status;
            finalOvertimeHours = calculation.overtimeHours;
          } else {
            // When shift requirements are unavailable, preserve reliable existing
            // status and overtime rather than inventing a calculation.
            finalStatus =
              existingRow.status && existingRow.status !== "UNMARKED"
                ? existingRow.status
                : record.attendanceStatus;
            finalOvertimeHours =
              existingRow.overtime_hours !== null && existingRow.overtime_hours !== undefined
                ? Number(existingRow.overtime_hours)
                : record.overtimeHours;
          }

          await client.query(
            `
            UPDATE attendance
            SET
              check_in = $1,
              check_out = $2,
              total_hours = $3,
              overtime_hours = $4,
              status = $5,
              machine_check_in = $1,
              machine_check_out = $2,
              machine_total_hours = $3,
              machine_overtime_hours = $4,
              machine_status = $5,
              has_machine_conflict = FALSE,
              conflict_details = NULL,
              updated_at = NOW()
            WHERE id = $6
            `,
            [
              finalCheckIn,
              finalCheckOut,
              finalTotalHours,
              finalOvertimeHours,
              finalStatus,
              existingRow.id,
            ],
          );

          result.updated++;

          result.details.push({
            employeeId:
              record.employeeId,

            machineUserId:
              record.machineUserId,

            workDate:
              record.workDate,

            action: "UPDATED",

            message:
              finalCheckOut === null
                ? "Existing attendance updated with missing checkout."
                : "Existing attendance updated.",
          });

          continue;
        }

        /*
         * No attendance exists:
         * insert completed attendance.
         *
         * Uses ON CONFLICT (employee_id, attendance_date) to guarantee
         * atomic idempotency during concurrent synchronization without
         * throwing unhandled 23505 unique-constraint violations.
         *
         * When conflict occurs against an active manual override:
         * - Preserves primary fields (check_in, check_out, total_hours, overtime_hours, status).
         * - Updates machine shadow columns.
         * - Flags conflict if machine values diverge from manual values.
         */
        await client.query(
          `
          INSERT INTO attendance
          (
            employee_id,
            attendance_date,
            check_in,
            check_out,
            total_hours,
            overtime_hours,
            status,
            is_manual_override,
            machine_check_in,
            machine_check_out,
            machine_total_hours,
            machine_overtime_hours,
            machine_status,
            has_machine_conflict,
            conflict_details,
            updated_at
          )
          VALUES
          (
            $1,
            $2,
            $3,
            $4,
            $5,
            $6,
            $7,
            FALSE,
            $3,
            $4,
            $5,
            $6,
            $7,
            FALSE,
            NULL,
            NOW()
          )
          ON CONFLICT (employee_id, attendance_date)
          DO UPDATE SET
            check_in = CASE
              WHEN attendance.is_manual_override = TRUE THEN attendance.check_in
              WHEN EXCLUDED.check_in IS NULL THEN attendance.check_in
              WHEN attendance.check_in IS NULL THEN EXCLUDED.check_in
              ELSE LEAST(attendance.check_in, EXCLUDED.check_in)
            END,
            check_out = CASE
              WHEN attendance.is_manual_override = TRUE THEN attendance.check_out
              WHEN EXCLUDED.check_out IS NULL THEN attendance.check_out
              WHEN attendance.check_out IS NULL THEN EXCLUDED.check_out
              ELSE GREATEST(attendance.check_out, EXCLUDED.check_out)
            END,
            total_hours = CASE
              WHEN attendance.is_manual_override = TRUE THEN attendance.total_hours
              ELSE GREATEST(attendance.total_hours, EXCLUDED.total_hours)
            END,
            overtime_hours = CASE
              WHEN attendance.is_manual_override = TRUE THEN attendance.overtime_hours
              WHEN ($8::numeric) IS NOT NULL AND ($8::numeric) > 0
                THEN GREATEST(GREATEST(attendance.total_hours, EXCLUDED.total_hours) - ($8::numeric), 0)
              ELSE COALESCE(attendance.overtime_hours, EXCLUDED.overtime_hours, 0)
            END,
            status = CASE
              WHEN attendance.is_manual_override = TRUE THEN attendance.status
              WHEN COALESCE(attendance.check_out, EXCLUDED.check_out) IS NULL
                AND (EXCLUDED.status = 'MISSING_CHECKOUT' OR COALESCE(attendance.check_in, EXCLUDED.check_in) IS NOT NULL)
                THEN 'MISSING_CHECKOUT'
              WHEN ($8::numeric) IS NOT NULL AND ($8::numeric) > 0 THEN
                CASE
                  WHEN GREATEST(attendance.total_hours, EXCLUDED.total_hours) >= ($8::numeric) THEN 'PRESENT'
                  WHEN GREATEST(attendance.total_hours, EXCLUDED.total_hours) >= 4 THEN 'HALF_DAY'
                  WHEN GREATEST(attendance.total_hours, EXCLUDED.total_hours) > 0 THEN 'ABSENT'
                  ELSE 'UNMARKED'
                END
              ELSE
                CASE
                  WHEN attendance.status IS NOT NULL AND attendance.status != 'UNMARKED' THEN attendance.status
                  ELSE EXCLUDED.status
                END
            END,
            machine_check_in = CASE
              WHEN EXCLUDED.machine_check_in IS NULL THEN attendance.machine_check_in
              WHEN attendance.machine_check_in IS NULL THEN EXCLUDED.machine_check_in
              ELSE LEAST(attendance.machine_check_in, EXCLUDED.machine_check_in)
            END,
            machine_check_out = CASE
              WHEN EXCLUDED.machine_check_out IS NULL THEN attendance.machine_check_out
              WHEN attendance.machine_check_out IS NULL THEN EXCLUDED.machine_check_out
              ELSE GREATEST(attendance.machine_check_out, EXCLUDED.machine_check_out)
            END,
            machine_total_hours = GREATEST(COALESCE(attendance.machine_total_hours, 0), EXCLUDED.machine_total_hours),
            machine_overtime_hours = CASE
              WHEN ($8::numeric) IS NOT NULL AND ($8::numeric) > 0
                THEN GREATEST(GREATEST(COALESCE(attendance.machine_total_hours, 0), EXCLUDED.machine_total_hours) - ($8::numeric), 0)
              ELSE COALESCE(attendance.machine_overtime_hours, EXCLUDED.machine_overtime_hours, 0)
            END,
            machine_status = CASE
              WHEN COALESCE(attendance.machine_check_out, EXCLUDED.machine_check_out) IS NULL
                AND (EXCLUDED.machine_status = 'MISSING_CHECKOUT' OR COALESCE(attendance.machine_check_in, EXCLUDED.machine_check_in) IS NOT NULL)
                THEN 'MISSING_CHECKOUT'
              WHEN ($8::numeric) IS NOT NULL AND ($8::numeric) > 0 THEN
                CASE
                  WHEN GREATEST(COALESCE(attendance.machine_total_hours, 0), EXCLUDED.machine_total_hours) >= ($8::numeric) THEN 'PRESENT'
                  WHEN GREATEST(COALESCE(attendance.machine_total_hours, 0), EXCLUDED.machine_total_hours) >= 4 THEN 'HALF_DAY'
                  WHEN GREATEST(COALESCE(attendance.machine_total_hours, 0), EXCLUDED.machine_total_hours) > 0 THEN 'ABSENT'
                  ELSE 'UNMARKED'
                END
              ELSE
                CASE
                  WHEN attendance.machine_status IS NOT NULL AND attendance.machine_status != 'UNMARKED' THEN attendance.machine_status
                  ELSE EXCLUDED.machine_status
                END
            END,
            has_machine_conflict = CASE
              WHEN attendance.is_manual_override = TRUE THEN
                CASE
                  WHEN attendance.status != (
                    CASE
                      WHEN COALESCE(attendance.machine_check_out, EXCLUDED.machine_check_out) IS NULL
                        AND (EXCLUDED.machine_status = 'MISSING_CHECKOUT' OR COALESCE(attendance.machine_check_in, EXCLUDED.machine_check_in) IS NOT NULL)
                        THEN 'MISSING_CHECKOUT'
                      WHEN ($8::numeric) IS NOT NULL AND ($8::numeric) > 0 THEN
                        CASE
                          WHEN GREATEST(COALESCE(attendance.machine_total_hours, 0), EXCLUDED.machine_total_hours) >= ($8::numeric) THEN 'PRESENT'
                          WHEN GREATEST(COALESCE(attendance.machine_total_hours, 0), EXCLUDED.machine_total_hours) >= 4 THEN 'HALF_DAY'
                          WHEN GREATEST(COALESCE(attendance.machine_total_hours, 0), EXCLUDED.machine_total_hours) > 0 THEN 'ABSENT'
                          ELSE 'UNMARKED'
                        END
                      ELSE
                        CASE
                          WHEN attendance.machine_status IS NOT NULL AND attendance.machine_status != 'UNMARKED' THEN attendance.machine_status
                          ELSE EXCLUDED.machine_status
                        END
                    END
                  )
                  OR ROUND(COALESCE(attendance.total_hours, 0)::numeric, 2) != ROUND(GREATEST(COALESCE(attendance.machine_total_hours, 0), EXCLUDED.machine_total_hours)::numeric, 2)
                  OR ROUND(COALESCE(attendance.overtime_hours, 0)::numeric, 2) != ROUND((
                    CASE
                      WHEN ($8::numeric) IS NOT NULL AND ($8::numeric) > 0
                        THEN GREATEST(GREATEST(COALESCE(attendance.machine_total_hours, 0), EXCLUDED.machine_total_hours) - ($8::numeric), 0)
                      ELSE COALESCE(attendance.machine_overtime_hours, EXCLUDED.machine_overtime_hours, 0)
                    END
                  )::numeric, 2)
                  OR (
                    EXCLUDED.machine_check_in IS NOT NULL
                    AND attendance.check_in IS DISTINCT FROM LEAST(COALESCE(attendance.machine_check_in, EXCLUDED.machine_check_in), EXCLUDED.machine_check_in)
                  )
                  OR (
                    EXCLUDED.machine_check_out IS NOT NULL
                    AND attendance.check_out IS DISTINCT FROM GREATEST(COALESCE(attendance.machine_check_out, EXCLUDED.machine_check_out), EXCLUDED.machine_check_out)
                  )
                  THEN TRUE
                  ELSE FALSE
                END
              ELSE FALSE
            END,
            conflict_details = CASE
              WHEN attendance.is_manual_override = TRUE THEN
                CASE
                  WHEN attendance.status != (
                    CASE
                      WHEN COALESCE(attendance.machine_check_out, EXCLUDED.machine_check_out) IS NULL
                        AND (EXCLUDED.machine_status = 'MISSING_CHECKOUT' OR COALESCE(attendance.machine_check_in, EXCLUDED.machine_check_in) IS NOT NULL)
                        THEN 'MISSING_CHECKOUT'
                      WHEN ($8::numeric) IS NOT NULL AND ($8::numeric) > 0 THEN
                        CASE
                          WHEN GREATEST(COALESCE(attendance.machine_total_hours, 0), EXCLUDED.machine_total_hours) >= ($8::numeric) THEN 'PRESENT'
                          WHEN GREATEST(COALESCE(attendance.machine_total_hours, 0), EXCLUDED.machine_total_hours) >= 4 THEN 'HALF_DAY'
                          WHEN GREATEST(COALESCE(attendance.machine_total_hours, 0), EXCLUDED.machine_total_hours) > 0 THEN 'ABSENT'
                          ELSE 'UNMARKED'
                        END
                      ELSE
                        CASE
                          WHEN attendance.machine_status IS NOT NULL AND attendance.machine_status != 'UNMARKED' THEN attendance.machine_status
                          ELSE EXCLUDED.machine_status
                        END
                    END
                  )
                  OR ROUND(COALESCE(attendance.total_hours, 0)::numeric, 2) != ROUND(GREATEST(COALESCE(attendance.machine_total_hours, 0), EXCLUDED.machine_total_hours)::numeric, 2)
                  OR ROUND(COALESCE(attendance.overtime_hours, 0)::numeric, 2) != ROUND((
                    CASE
                      WHEN ($8::numeric) IS NOT NULL AND ($8::numeric) > 0
                        THEN GREATEST(GREATEST(COALESCE(attendance.machine_total_hours, 0), EXCLUDED.machine_total_hours) - ($8::numeric), 0)
                      ELSE COALESCE(attendance.machine_overtime_hours, EXCLUDED.machine_overtime_hours, 0)
                    END
                  )::numeric, 2)
                  OR (
                    EXCLUDED.machine_check_in IS NOT NULL
                    AND attendance.check_in IS DISTINCT FROM LEAST(COALESCE(attendance.machine_check_in, EXCLUDED.machine_check_in), EXCLUDED.machine_check_in)
                  )
                  OR (
                    EXCLUDED.machine_check_out IS NOT NULL
                    AND attendance.check_out IS DISTINCT FROM GREATEST(COALESCE(attendance.machine_check_out, EXCLUDED.machine_check_out), EXCLUDED.machine_check_out)
                  )
                  THEN 'Conflict detected: machine calculation differs from active manual override'
                  ELSE NULL
                END
              ELSE NULL
            END,
            updated_at = NOW()
          `,
          [
            record.employeeId,
            record.workDate,
            record.checkIn,
            record.checkOut,
            record.totalHours,
            record.overtimeHours,
            record.processingStatus === "MISSING_CHECKOUT" || !record.checkOut
              ? "MISSING_CHECKOUT"
              : record.attendanceStatus,
            hasValidShift ? record.requiredHours : null,
          ],
        );

        result.inserted++;

        result.details.push({
          employeeId:
            record.employeeId,

          machineUserId:
            record.machineUserId,

          workDate:
            record.workDate,

          action: "INSERTED",

          message:
            record.processingStatus === "MISSING_CHECKOUT" || !record.checkOut
              ? "Attendance inserted with missing checkout."
              : "Attendance inserted successfully.",
        });
      } catch (error: any) {
        result.errors++;

        const pgCode =
          error && typeof error.code === "string" ? error.code : undefined;

        result.details.push({
          employeeId:
            record.employeeId,

          machineUserId:
            record.machineUserId,

          workDate:
            record.workDate,

          action: "ERROR",

          message:
            error instanceof Error
              ? error.message
              : "Unknown database error.",

          ...(pgCode ? { code: pgCode } : {}),
        });

        /*
         * IMPORTANT:
         *
         * Do not throw here.
         *
         * The production orchestration layer
         * will inspect result.errors and decide
         * whether the transaction should commit
         * or rollback.
         */
      }
    }

    return result;
  };

/**
 * Standalone synchronization wrapper with dedicated transaction management.
 *
 * Provides transactional boundary and row-locking protection for direct callers:
 * 1. Acquires a dedicated PostgreSQL connection from the pool.
 * 2. Starts an explicit transaction (BEGIN).
 * 3. Invokes syncAttendanceToDatabaseWithClient().
 * 4. Commits on successful processing (COMMIT).
 * 5. Rolls back on error (ROLLBACK) and preserves original error.
 * 6. Always releases client in finally.
 */
export const syncAttendanceToDatabase =
  async (
    processedRecords: ProcessedAttendance[],
  ): Promise<AttendanceSyncResult> => {
    const client =
      await pool.connect();

    try {
      await client.query("BEGIN");

      const result =
        await syncAttendanceToDatabaseWithClient(
          client,
          processedRecords,
        );

      if (result.errors > 0) {
        const firstErrorMessage =
          result.details.find((d) => d.action === "ERROR")?.message ||
          `Attendance synchronization failed with ${result.errors} error(s).`;
        throw new Error(firstErrorMessage);
      }

      await client.query("COMMIT");

      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // Rollback error suppressed to preserve original processing error
      }
      throw error;
    } finally {
      client.release();
    }
  };