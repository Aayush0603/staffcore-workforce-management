import {
  PoolClient,
} from "pg";

import pool from "../../config/db";

import {
  ProcessedAttendance,
} from "./types";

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
  }>;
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
         * A missing checkout is deliberately
         * not written to attendance yet.
         *
         * The next synchronization can recover
         * the completed attendance.
         */
        if (
          record.processingStatus ===
            "MISSING_CHECKOUT" ||
          !record.checkOut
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
              "Checkout is missing.",
          });

          continue;
        }

        /*
         * Check whether attendance already
         * exists for this employee/date.
         */
        const existing =
          await client.query(
            `
            SELECT id
            FROM attendance
            WHERE employee_id = $1
              AND attendance_date = $2
            LIMIT 1
            `,
            [
              record.employeeId,
              record.workDate,
            ],
          );

        /*
         * Existing attendance:
         * update machine-generated values.
         */
        if (
          existing.rows.length > 0
        ) {
          await client.query(
            `
            UPDATE attendance
            SET
              check_in = $1,
              check_out = $2,
              total_hours = $3,
              overtime_hours = $4,
              status = $5
            WHERE id = $6
            `,
            [
              record.checkIn,
              record.checkOut,
              record.totalHours,
              record.overtimeHours,
              record.attendanceStatus,
              existing.rows[0].id,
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
              "Existing attendance updated.",
          });

          continue;
        }

        /*
         * No attendance exists:
         * insert completed attendance.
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
            status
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
          `,
          [
            record.employeeId,
            record.workDate,
            record.checkIn,
            record.checkOut,
            record.totalHours,
            record.overtimeHours,
            record.attendanceStatus,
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
            "Attendance inserted successfully.",
        });
      } catch (error) {
        result.errors++;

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
 * Backward-compatible wrapper.
 *
 * Existing mock tests can continue using:
 *
 * syncAttendanceToDatabase(...)
 *
 * without needing a transaction client.
 */
export const syncAttendanceToDatabase =
  async (
    processedRecords: ProcessedAttendance[],
  ): Promise<AttendanceSyncResult> => {
    const client =
      await pool.connect();

    try {
      return await syncAttendanceToDatabaseWithClient(
        client,
        processedRecords,
      );
    } finally {
      client.release();
    }
  };