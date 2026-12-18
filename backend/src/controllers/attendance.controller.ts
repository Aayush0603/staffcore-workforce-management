import { Request, Response } from "express";
import pool from "../config/db";
import { AuthRequest } from "../middleware/auth.middleware";
import { insertAuditLogInTransaction } from "../services/audit.service";

import {
  calculateAttendance,
  calculateAttendanceFromHours,
} from "../services/attendance/attendanceCalculation.service";

import {
  resolveEmployeeShift,
  resolveEmployeeShiftWithClient,
} from "../services/attendanceMachine/shiftResolution.service";

import {
  getTimestampMs,
} from "../services/attendanceMachine/attendanceSync.service";
import {
  lockAndCheckFinalizedPayroll,
  parseBusinessDatePeriod,
} from "../services/payrollLock.service";

const normalizeDateString = (value: unknown): string => {
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  return String(value ?? "").slice(0, 10);
};

const parsePositiveInteger = (value: unknown): number | null => {
  if (typeof value === "number") {
    return Number.isInteger(value) && Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^[1-9]\d*$/.test(trimmed)) {
      const num = Number(trimmed);
      return Number.isSafeInteger(num) ? num : null;
    }
  }
  return null;
};

const isValidCalendarDateTime = (
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number
): boolean => {
  if (year < 1970 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  if (hour < 0 || hour > 23) return false;
  if (minute < 0 || minute > 59) return false;
  if (second < 0 || second > 59) return false;

  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= daysInMonth[month - 1];
};

const nextIsoCalendarDate = (isoDate: string): string => {
  const [y, m, d] = isoDate.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return next.toISOString().slice(0, 10);
};

const parseIstCheckoutInput = (
  rawValue: unknown,
  attendanceDate: string
):
  | { ok: true; naiveIst: string; ms: number }
  | { ok: false; message: string } => {
  if (typeof rawValue !== "string" || !rawValue.trim()) {
    return { ok: false, message: "Invalid check_out timestamp" };
  }

  const trimmed = rawValue.trim();
  const match =
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,6})?)?(Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(
      trimmed
    );

  if (!match) {
    return {
      ok: false,
      message:
        "Invalid check_out format. Expected YYYY-MM-DDTHH:mm or YYYY-MM-DD HH:mm:ss",
    };
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;
  const tz = match[7];

  if (!isValidCalendarDateTime(year, month, day, hour, minute, second)) {
    return { ok: false, message: "Invalid check_out calendar date or time" };
  }

  const pad = (n: number) => String(n).padStart(2, "0");
  const isoString = `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}${tz || "+05:30"}`;
  const ms = new Date(isoString).getTime();

  if (Number.isNaN(ms)) {
    return { ok: false, message: "Invalid check_out timestamp" };
  }

  const istInstant = new Date(ms + 5.5 * 60 * 60 * 1000);
  const istDate = `${istInstant.getUTCFullYear()}-${pad(istInstant.getUTCMonth() + 1)}-${pad(istInstant.getUTCDate())}`;
  const naiveIst = `${istDate} ${pad(istInstant.getUTCHours())}:${pad(istInstant.getUTCMinutes())}:${pad(istInstant.getUTCSeconds())}`;

  const allowedNextDate = nextIsoCalendarDate(attendanceDate);
  if (istDate !== attendanceDate && istDate !== allowedNextDate) {
    return {
      ok: false,
      message: `Check-out date (${istDate}) must be on attendance date (${attendanceDate}) or the next calendar day in IST`,
    };
  }

  return { ok: true, naiveIst, ms };
};

export const checkIn = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    const { employee_id } = req.body;

    if (!employee_id) {
      res.status(400).json({
        success: false,
        message: "employee_id is required",
      });
      return;
    }

    const authUser = req.user;
    if (authUser?.role !== "ADMIN") {
      res.status(403).json({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      return;
    }

    /*
     * Get the attendance date directly from
     * PostgreSQL so the lookup and insert
     * use exactly the same date.
     */
    const dateResult = await pool.query(
      `SELECT CURRENT_DATE AS attendance_date`
    );

    const attendanceDate =
      dateResult.rows[0].attendance_date;

    /*
     * Make sure the employee exists.
     */
    const employeeResult =
      await pool.query(
        `
        SELECT id
        FROM employees
        WHERE id = $1
        `,
        [employee_id]
      );

    if (
      employeeResult.rows.length === 0
    ) {
      res.status(404).json({
        success: false,
        message: "Employee not found",
      });
      return;
    }

    /*
     * Prevent duplicate attendance for
     * the same employee and attendance date.
     */
    const existing =
      await pool.query(
        `
        SELECT *
        FROM attendance
        WHERE employee_id = $1
          AND attendance_date = $2
        `,
        [
          employee_id,
          attendanceDate,
        ]
      );

    if (
      existing.rows.length > 0
    ) {
      res.status(400).json({
        success: false,
        message: "Already checked in today",
      });
      return;
    }

    const period = parseBusinessDatePeriod(normalizeDateString(attendanceDate));
    const finalizedCheck = await pool.query(
      `
      SELECT id, payroll_month, payroll_year
      FROM payroll
      WHERE employee_id = $1
        AND payroll_year = $2
        AND payroll_month = $3
        AND status = 'FINALIZED'
      LIMIT 1
      `,
      [employee_id, period.year, period.month]
    );

    if (finalizedCheck.rows.length > 0) {
      res.status(409).json({
        success: false,
        message: `Cannot check in: finalized payroll already exists for ${period.month}/${period.year}.`,
      });
      return;
    }

    /*
     * Create the attendance record.
     */
    const result =
      await pool.query(
        `
        INSERT INTO attendance
        (
          employee_id,
          attendance_date,
          check_in
        )
        VALUES
        (
          $1,
          $2,
          CURRENT_TIMESTAMP
        )
        RETURNING *
        `,
        [
          employee_id,
          attendanceDate,
        ]
      );

    res.status(201).json({
      success: true,
      data: result.rows[0],
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Check-in failed",
    });
  }
};


export const checkOut = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    const { employee_id } = req.body;

    if (!employee_id) {
      res.status(400).json({
        success: false,
        message: "employee_id is required",
      });
      return;
    }

    const authUser = req.user;
    if (authUser?.role !== "ADMIN") {
      res.status(403).json({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      return;
    }

    /*
     * Use the database date consistently.
     */
    const dateResult = await pool.query(
      `SELECT CURRENT_DATE AS attendance_date`
    );

    const attendanceDate =
      dateResult.rows[0].attendance_date;

    /*
     * Find today's attendance record.
     */
    const attendanceResult =
      await pool.query(
        `
        SELECT *
        FROM attendance
        WHERE employee_id = $1
          AND attendance_date = $2
        `,
        [
          employee_id,
          attendanceDate,
        ]
      );

    if (
      attendanceResult.rows.length === 0
    ) {
      res.status(404).json({
        success: false,
        message: "No check-in found for today",
      });
      return;
    }

    const attendance =
      attendanceResult.rows[0];

    if (!attendance.check_in) {
      res.status(400).json({
        success: false,
        message: "No check-in found for today",
      });
      return;
    }

    if (attendance.check_out) {
      res.status(400).json({
        success: false,
        message: "Already checked out",
      });
      return;
    }

    const checkoutPeriod = parseBusinessDatePeriod(normalizeDateString(attendanceDate));
    const checkoutFinalizedCheck = await pool.query(
      `
      SELECT id, payroll_month, payroll_year
      FROM payroll
      WHERE employee_id = $1
        AND payroll_year = $2
        AND payroll_month = $3
        AND status = 'FINALIZED'
      LIMIT 1
      `,
      [employee_id, checkoutPeriod.year, checkoutPeriod.month]
    );

    if (checkoutFinalizedCheck.rows.length > 0) {
      res.status(409).json({
        success: false,
        message: `Cannot check out: finalized payroll already exists for ${checkoutPeriod.month}/${checkoutPeriod.year}.`,
      });
      return;
    }

    /*
     * Resolve the employee's shift for the
     * actual attendance date.
     */
    const shift =
      await resolveEmployeeShift(
        Number(employee_id),
        attendanceDate
      );

    /*
     * Never guess when there is no valid
     * or there are multiple valid shifts.
     */
    if (
      shift.status ===
      "NO_SHIFT_ASSIGNMENT"
    ) {
      res.status(400).json({
        success: false,
        message:
          "No shift assignment found for this employee and date.",
      });
      return;
    }

    if (
      shift.status ===
      "AMBIGUOUS_SHIFT_ASSIGNMENT"
    ) {
      res.status(400).json({
        success: false,
        message:
          "Multiple active shift assignments found for this employee and date.",
      });
      return;
    }

    const requiredHours =
      shift.shift!.requiredHours;

    const checkInTime =
      new Date(attendance.check_in);

    const checkOutTime =
      new Date();

    /*
     * Calculate attendance using the shared
     * attendance calculation service.
     */
    const calculation =
      calculateAttendance(
        checkInTime,
        checkOutTime,
        requiredHours
      );

    /*
     * Atomic checkout protection.
     *
     * The UPDATE will only succeed if
     * check_out is still NULL.
     *
     * This prevents two simultaneous
     * checkout requests from both
     * successfully updating the same record.
     */
    const result =
      await pool.query(
        `
        UPDATE attendance
        SET
          check_out = CURRENT_TIMESTAMP,
          total_hours = $1,
          overtime_hours = $2,
          status = $3
        WHERE id = $4
          AND check_out IS NULL
        RETURNING *
        `,
        [
          calculation.totalHours,
          calculation.overtimeHours,
          calculation.status,
          attendance.id,
        ]
      );

    /*
     * Another request may have checked out
     * the attendance after our initial SELECT.
     */
    if (
      result.rows.length === 0
    ) {
      res.status(409).json({
        success: false,
        message:
          "Attendance has already been checked out.",
      });
      return;
    }

    res.status(200).json({
      success: true,
      data: result.rows[0],
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Check-out failed",
    });
  }
};


export const getAttendance = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    const authUser = req.user;

    if (!authUser || !authUser.role) {
      res.status(403).json({
        success: false,
        message: "Forbidden: Missing role",
      });
      return;
    }

    if (authUser.role === "ADMIN") {
      const result = await pool.query(`
        SELECT
          a.id,
          a.attendance_date,
          a.check_in,
          a.check_out,
          a.total_hours,
          a.overtime_hours,
          a.fine_minutes,
          a.status,
          a.remarks,
          e.employee_code,
          e.full_name,
          d.name AS department_name,
          a.is_manual_override,
          a.override_user_id,
          a.override_at,
          a.override_reason,
          a.has_machine_conflict,
          a.conflict_details,
          a.machine_status,
          a.machine_total_hours,
          a.machine_overtime_hours,
          a.machine_check_in::text AS machine_check_in,
          a.machine_check_out::text AS machine_check_out
        FROM attendance a
        LEFT JOIN employees e
          ON a.employee_id = e.id
        LEFT JOIN departments d
          ON e.department_id = d.id
        ORDER BY a.attendance_date DESC
      `);

      res.status(200).json({
        success: true,
        count: result.rows.length,
        data: result.rows,
      });
      return;
    } else {
      res.status(403).json({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      return;
    }

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Failed to fetch attendance",
    });
  }
};

export const getMonthlyAttendance = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    const authUser = req.user;

    if (!authUser || !authUser.role) {
      res.status(403).json({
        success: false,
        message: "Forbidden: Missing role",
      });
      return;
    }

    if (authUser.role !== "ADMIN") {
      res.status(403).json({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      return;
    }

    const month = Number(req.query.month);
    const year = Number(req.query.year);

    if (
      !Number.isInteger(month) ||
      month < 1 ||
      month > 12 ||
      !Number.isInteger(year)
    ) {
      res.status(400).json({
        success: false,
        message: "Invalid month or year",
      });
      return;
    }

    const queryParams: unknown[] = [month, year];

    /*
     * Generate every calendar day of the requested month.
     *
     * PostgreSQL generate_series allows us to evaluate
     * every employee against every eligible working date.
     */
    const result = await pool.query(
      `
      WITH month_days AS (
        SELECT
          generate_series(
            make_date($2, $1, 1),
            (
              make_date($2, $1, 1)
              + INTERVAL '1 month'
              - INTERVAL '1 day'
            )::date,
            INTERVAL '1 day'
          )::date AS attendance_date
      ),

      eligible_employees AS (
        SELECT
          e.id AS employee_id,
          e.employee_code,
          e.full_name,
          e.designation,
          e.joining_date,
          e.leaving_date,
          md.attendance_date
        FROM employees e
        CROSS JOIN month_days md
        WHERE
          md.attendance_date >= e.joining_date
          AND (
            e.leaving_date IS NULL
            OR md.attendance_date <= e.leaving_date
          )
      )

      SELECT
        ee.employee_id,
        ee.employee_code,
        ee.full_name,
        ee.designation,
        ee.attendance_date,

        a.id,
        a.check_in,
        a.check_out,
        a.total_hours,
        a.overtime_hours,
        a.fine_minutes,
        a.status,
        a.remarks,

        s.id AS shift_id,
        s.shift_name,
        s.required_hours

      FROM eligible_employees ee

      LEFT JOIN attendance a
        ON a.employee_id = ee.employee_id
        AND a.attendance_date = ee.attendance_date

      LEFT JOIN LATERAL (
        SELECT
          s.id,
          s.shift_name,
          s.required_hours
        FROM employee_shift_assignments esa
        JOIN shifts s
          ON esa.shift_id = s.id
        WHERE
          esa.employee_id = ee.employee_id
          AND esa.effective_from <= ee.attendance_date
          AND (
            esa.effective_to IS NULL
            OR esa.effective_to >= ee.attendance_date
          )
        ORDER BY
          esa.effective_from DESC,
          esa.id DESC
        LIMIT 1
      ) s ON TRUE

      ORDER BY
        ee.employee_code,
        ee.attendance_date
      `,
      queryParams
    );

    /*
     * Convert database rows into the monthly-report
     * representation.
     *
     * Important business rules:
     *
     * 1. No attendance record
     *    -> ABSENT
     *
     * 2. Check-in exists but checkout is missing
     *    -> MISSING_CHECKOUT
     *
     * 3. Existing attendance status is respected.
     *
     * 4. A missing shift assignment is not guessed.
     */
const todayDate = new Intl.DateTimeFormat(
  "en-CA",
  {
    timeZone: "Asia/Kolkata",
  }
).format(new Date());

const data = result.rows.map((row) => {
  let monthlyStatus = row.status;

  const attendanceDate =
    typeof row.attendance_date === "string"
      ? row.attendance_date
      : new Date(
          row.attendance_date
        )
          .toISOString()
          .split("T")[0];

  if (attendanceDate > todayDate) {
    monthlyStatus = "FUTURE";
  }

/*
 * No valid shift assignment means the employee
 * was not scheduled for that date.
 *
 * We must not guess ABSENT when there is
 * no shift assignment.
 */
else if (!row.shift_id) {
  monthlyStatus = "UNMARKED";
}

/*
 * Past/current eligible date with no attendance
 * means ABSENT.
 */
else if (!row.id) {
  monthlyStatus = "ABSENT";
}

/*
 * Check-in exists but checkout is missing.
 */
else if (
  row.check_in &&
  !row.check_out
) {
  monthlyStatus =
    "MISSING_CHECKOUT";
}

      return {
        id: row.id,
        employee_id: row.employee_id,
        employee_code: row.employee_code,
        full_name: row.full_name,
        designation: row.designation,

        attendance_date:
          row.attendance_date,

        check_in:
          row.check_in,

        check_out:
          row.check_out,

        total_hours:
          row.total_hours,

        overtime_hours:
          row.overtime_hours ?? 0,

        fine_minutes:
          row.fine_minutes ?? 0,

        status:
          monthlyStatus,

        remarks:
          row.remarks,

        shift_id:
          row.shift_id ?? null,

        shift_name:
          row.shift_name ?? null,

        required_hours:
          row.required_hours ?? null,
      };
    });

    res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message:
        "Failed to fetch monthly attendance",
    });
  }
};
  export const getAttendanceDashboard =
  async (
    req: AuthRequest,
    res: Response
  ): Promise<void> => {

    try {
      const authUser = req.user;
      if (authUser?.role !== "ADMIN") {
        res.status(403).json({
          success: false,
          message: "Forbidden: Insufficient privileges",
        });
        return;
      }

      const result =
        await pool.query(`
          SELECT
            COUNT(*) FILTER (
              WHERE status = 'PRESENT'
            ) AS present,

            COUNT(*) FILTER (
              WHERE status = 'ABSENT'
            ) AS absent,

            COUNT(*) FILTER (
              WHERE status = 'HALF_DAY'
            ) AS half_day,

            COUNT(*) FILTER (
              WHERE status = 'PAID_LEAVE'
            ) AS paid_leave,

            COUNT(*) FILTER (
              WHERE status = 'MISSING_CHECKOUT'
            ) AS missing_checkout,

            COUNT(*) FILTER (
              WHERE status = 'UNMARKED'
            ) AS unmarked

          FROM attendance
          WHERE attendance_date =
          (NOW() AT TIME ZONE 'Asia/Kolkata')::date
        `);

      res.status(200).json({
        success: true,
        data: result.rows[0],
      });

    } catch (error) {

      console.error(error);

      res.status(500).json({
        success: false,
        message:
          "Failed to fetch dashboard summary",
      });
    }
  };


  export const updateAttendance =
  async (
    req: AuthRequest,
    res: Response
  ): Promise<void> => {
    const { id } = req.params;

    const authUser = req.user;
    if (!authUser || authUser.role !== "ADMIN") {
      res.status(403).json({
        success: false,
        message: "Forbidden: Admin privileges required",
      });
      return;
    }

    const adminUserId = parsePositiveInteger(authUser.id);
    if (!adminUserId) {
      res.status(401).json({
        success: false,
        message: "Unauthorized: Invalid or missing administrator identity",
      });
      return;
    }

    const attendanceId = parsePositiveInteger(id);
    if (!attendanceId) {
      res.status(400).json({
        success: false,
        message: "Invalid attendance ID: must be a positive integer",
      });
      return;
    }

    const {
      status,
      remarks,
      overtime_hours,
      override_reason,
      check_out,
    } = req.body;

    const hasCheckoutCompletion =
      check_out !== undefined &&
      check_out !== null &&
      String(check_out).trim() !== "";

    /*
     * Validate attendance status (required when not completing a missing checkout;
     * when check_out is provided, status and hours are recalculated from shift rules).
     */
    const allowedStatuses = [
      "PRESENT",
      "ABSENT",
      "HALF_DAY",
      "PAID_LEAVE",
      "UNMARKED",
    ];

    if (!hasCheckoutCompletion) {
      if (
        !status ||
        !allowedStatuses.includes(status)
      ) {
        res.status(400).json({
          success: false,
          message:
            "Invalid attendance status",
        });
        return;
      }
    }

    /*
     * Validate overtime when not completing a missing checkout.
     */
    const overtimeHours = hasCheckoutCompletion
      ? 0
      : Number(overtime_hours);

    if (
      !hasCheckoutCompletion &&
      (!Number.isFinite(overtimeHours) || overtimeHours < 0)
    ) {
      res.status(400).json({
        success: false,
        message:
          "Overtime hours must be a non-negative number",
      });
      return;
    }

    /*
     * Validate override reason.
     */
    if (
      typeof override_reason !== "string" ||
      override_reason.trim().length === 0
    ) {
      res.status(400).json({
        success: false,
        message:
          "Override reason is required and cannot be empty",
      });
      return;
    }

    const trimmedReason = override_reason.trim();
    if (trimmedReason.length > 500) {
      res.status(400).json({
        success: false,
        message:
          "Override reason cannot exceed 500 characters",
      });
      return;
    }

    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      /*
       * Load existing attendance record with row-level lock.
       */
      const selectResult = await client.query(
        `
        SELECT
          id,
          employee_id,
          attendance_date,
          check_in::text AS check_in,
          check_out::text AS check_out,
          total_hours,
          status,
          remarks,
          overtime_hours,
          fine_minutes,
          is_manual_override,
          override_user_id,
          override_at,
          override_reason,
          machine_status,
          machine_total_hours,
          machine_overtime_hours,
          machine_check_in,
          machine_check_out,
          has_machine_conflict,
          conflict_details
        FROM attendance
        WHERE id = $1
        FOR UPDATE
        `,
        [attendanceId]
      );

      if (selectResult.rows.length === 0) {
        await client.query("ROLLBACK");
        res.status(404).json({
          success: false,
          message: "Attendance record not found",
        });
        return;
      }

      const previousRecord = selectResult.rows[0];
      const overrideDate = normalizeDateString(previousRecord.attendance_date);
      const finalizedConflict = await lockAndCheckFinalizedPayroll(client, [
        { employeeId: Number(previousRecord.employee_id), startDate: overrideDate },
      ]);

      if (finalizedConflict) {
        await client.query("ROLLBACK");
        res.status(409).json({
          success: false,
          message: `Cannot modify attendance for ${overrideDate}: finalized payroll already exists for ${finalizedConflict.payroll_month}/${finalizedConflict.payroll_year}.`,
        });
        return;
      }

      /*
       * Apply manual correction and update override metadata.
       * When check_out is supplied, validate it against check_in and IST date,
       * then recalculate total_hours, overtime_hours and status from assigned shift.
       * Preserves existing fine_minutes, machine_* shadow columns, and conflict flags.
       */
      let finalStatus = status;
      let finalOvertimeHours = overtimeHours;
      let finalCheckOut: string | null | undefined = undefined;
      let finalTotalHours: number | undefined = undefined;

      if (hasCheckoutCompletion) {
        if (!previousRecord.check_in) {
          await client.query("ROLLBACK");
          res.status(400).json({
            success: false,
            message: "Cannot complete checkout without an existing check-in time",
          });
          return;
        }

        const parsedCheckout = parseIstCheckoutInput(check_out, overrideDate);
        if (!parsedCheckout.ok) {
          await client.query("ROLLBACK");
          res.status(400).json({
            success: false,
            message: parsedCheckout.message,
          });
          return;
        }

        const checkInMs = getTimestampMs(previousRecord.check_in);
        if (checkInMs === null) {
          await client.query("ROLLBACK");
          res.status(400).json({
            success: false,
            message: "Existing check-in timestamp is invalid",
          });
          return;
        }

        if (parsedCheckout.ms <= checkInMs) {
          await client.query("ROLLBACK");
          res.status(400).json({
            success: false,
            message: "Check-out time must be later than check-in time",
          });
          return;
        }

        const workedHours = (parsedCheckout.ms - checkInMs) / (1000 * 60 * 60);
        if (workedHours > 24) {
          await client.query("ROLLBACK");
          res.status(400).json({
            success: false,
            message: "Worked duration cannot exceed 24 hours",
          });
          return;
        }

        const shiftResolution = await resolveEmployeeShiftWithClient(
          client,
          Number(previousRecord.employee_id),
          overrideDate
        );
        const requiredHours =
          shiftResolution.status === "SHIFT_FOUND" &&
          shiftResolution.shift &&
          shiftResolution.shift.requiredHours > 0
            ? shiftResolution.shift.requiredHours
            : 8;

        const calculated = calculateAttendanceFromHours(workedHours, requiredHours);
        finalCheckOut = parsedCheckout.naiveIst;
        finalTotalHours = calculated.totalHours;
        finalStatus = calculated.status;
        finalOvertimeHours = calculated.overtimeHours;
      }

      const updateResult = hasCheckoutCompletion
        ? await client.query(
            `
            UPDATE attendance
            SET
              check_out = $1,
              total_hours = $2,
              status = $3,
              remarks = $4,
              overtime_hours = $5,
              is_manual_override = TRUE,
              override_user_id = $6,
              override_at = NOW(),
              override_reason = $7,
              updated_at = NOW()
            WHERE id = $8
            RETURNING *
            `,
            [
              finalCheckOut,
              finalTotalHours,
              finalStatus,
              remarks ?? previousRecord.remarks ?? null,
              finalOvertimeHours,
              adminUserId,
              trimmedReason,
              attendanceId,
            ]
          )
        : await client.query(
            `
            UPDATE attendance
            SET
              status = $1,
              remarks = $2,
              overtime_hours = $3,
              is_manual_override = TRUE,
              override_user_id = $4,
              override_at = NOW(),
              override_reason = $5,
              updated_at = NOW()
            WHERE id = $6
            RETURNING *
            `,
            [
              finalStatus,
              remarks ?? null,
              finalOvertimeHours,
              adminUserId,
              trimmedReason,
              attendanceId,
            ]
          );

      const updatedRecord = updateResult.rows[0];

      /*
       * Insert atomic audit log record within the same transaction.
       */
      await insertAuditLogInTransaction(client, {
        userId: adminUserId,
        action: "ATTENDANCE_MANUAL_OVERRIDE",
        module: "ATTENDANCE",
        recordId: attendanceId,
        details: {
          attendance_id: attendanceId,
          employee_id: previousRecord.employee_id,
          attendance_date: previousRecord.attendance_date,
          previous: {
            status: previousRecord.status,
            remarks: previousRecord.remarks,
            overtime_hours: previousRecord.overtime_hours,
            fine_minutes: previousRecord.fine_minutes,
            check_in: previousRecord.check_in,
            check_out: previousRecord.check_out,
            total_hours: previousRecord.total_hours,
          },
          updated: {
            status: updatedRecord.status,
            remarks: updatedRecord.remarks,
            overtime_hours: updatedRecord.overtime_hours,
            fine_minutes: updatedRecord.fine_minutes,
            check_in: updatedRecord.check_in,
            check_out: updatedRecord.check_out,
            total_hours: updatedRecord.total_hours,
          },
          override_reason: trimmedReason,
        },
      });

      await client.query("COMMIT");

      res.status(200).json({
        success: true,
        data: updatedRecord,
      });
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // Rollback error suppressed
      }
      console.error("Attendance manual override failed:", error);

      res.status(500).json({
        success: false,
        message: "Attendance update failed",
      });
    } finally {
      client.release();
    }
  };

  /**
   * Clear an active manual attendance override and restore the latest valid
   * machine-calculated attendance snapshot.
   *
   * ADMIN-only endpoint.
   * Executes inside a single transaction with row-level locks on attendance
   * and the parent employee row to eliminate phantom-insert race conditions.
   */
  export const clearAttendanceOverride = async (
    req: AuthRequest,
    res: Response
  ): Promise<void> => {
    const { id } = req.params;

    const authUser = req.user;
    if (!authUser || authUser.role !== "ADMIN") {
      res.status(403).json({
        success: false,
        message: "Forbidden: Admin privileges required",
      });
      return;
    }

    const adminUserId = parsePositiveInteger(authUser.id);
    if (!adminUserId) {
      res.status(401).json({
        success: false,
        message: "Unauthorized: Invalid or missing administrator identity",
      });
      return;
    }

    const attendanceId = parsePositiveInteger(id);
    if (!attendanceId) {
      res.status(400).json({
        success: false,
        message: "Invalid attendance ID: must be a positive integer",
      });
      return;
    }

    const { clear_reason } = req.body;
    if (typeof clear_reason !== "string" || clear_reason.trim().length < 5) {
      res.status(400).json({
        success: false,
        message: "clear_reason is required and must be at least 5 characters long",
      });
      return;
    }

    const trimmedReason = clear_reason.trim();
    if (trimmedReason.length > 500) {
      res.status(400).json({
        success: false,
        message: "clear_reason cannot exceed 500 characters",
      });
      return;
    }

    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      /*
       * Step 1: Lock existing attendance record with row-level lock.
       */
      const selectResult = await client.query(
        `
        SELECT
          id,
          employee_id,
          attendance_date::text AS attendance_date,
          check_in::text AS check_in,
          check_out::text AS check_out,
          total_hours,
          overtime_hours,
          fine_minutes,
          status,
          remarks,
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
        WHERE id = $1
        FOR UPDATE
        `,
        [attendanceId]
      );

      if (selectResult.rows.length === 0) {
        await client.query("ROLLBACK");
        res.status(404).json({
          success: false,
          message: "Attendance record not found",
        });
        return;
      }

      const existingRow = selectResult.rows[0];
      const clearDate = normalizeDateString(existingRow.attendance_date);
      const finalizedConflict = await lockAndCheckFinalizedPayroll(client, [
        { employeeId: Number(existingRow.employee_id), startDate: clearDate },
      ]);

      if (finalizedConflict) {
        await client.query("ROLLBACK");
        res.status(409).json({
          success: false,
          message: `Cannot clear override for ${clearDate}: finalized payroll already exists for ${finalizedConflict.payroll_month}/${finalizedConflict.payroll_year}.`,
        });
        return;
      }

      if (!existingRow.is_manual_override) {
        await client.query("ROLLBACK");
        res.status(409).json({
          success: false,
          message: "Attendance record does not have an active manual override",
        });
        return;
      }

      /*
       * Step 2 & 3: Validate employee identity and acquire shared lock on the parent employee row.
       * Serializes against concurrent daily-duty and shift-assignment writes.
       */
      const employeeId = parsePositiveInteger(existingRow.employee_id);
      if (!employeeId) {
        await client.query("ROLLBACK");
        res.status(422).json({
          success: false,
          message: "Cannot clear manual override: Attendance record references an invalid or missing employee identity.",
        });
        return;
      }

      const empLockResult = await client.query(
        "SELECT id FROM employees WHERE id = $1 FOR SHARE",
        [employeeId]
      );

      if (empLockResult.rowCount === 0) {
        await client.query("ROLLBACK");
        res.status(422).json({
          success: false,
          message: "Cannot clear manual override: Referenced employee record does not exist.",
        });
        return;
      }

      /*
       * Step 4: Resolve the employee's shift for this date on the same transaction client.
       * The SELECT query casts attendance_date::text, guaranteeing a YYYY-MM-DD string.
       * Parse directly as a string without Date conversion to eliminate any timezone drift.
       */
      if (
        typeof existingRow.attendance_date !== "string" ||
        !/^\d{4}-\d{2}-\d{2}/.test(existingRow.attendance_date.trim())
      ) {
        await client.query("ROLLBACK");
        res.status(422).json({
          success: false,
          message:
            "Cannot clear manual override: Attendance record has an invalid or missing attendance date.",
        });
        return;
      }

      const attendanceDate = existingRow.attendance_date.split("T")[0].trim();

      const shiftResult = await resolveEmployeeShiftWithClient(
        client,
        employeeId,
        attendanceDate
      );

      if (shiftResult.status === "NO_SHIFT_ASSIGNMENT") {
        await client.query("ROLLBACK");
        res.status(422).json({
          success: false,
          message: "Cannot clear manual override: Employee has no assigned daily duty or shift for this date. Hospital policy requires attendance records without an assigned shift to remain quarantined until HR assigns a shift.",
        });
        return;
      }

      if (shiftResult.status === "AMBIGUOUS_SHIFT_ASSIGNMENT") {
        await client.query("ROLLBACK");
        res.status(422).json({
          success: false,
          message: "Cannot clear manual override: Multiple conflicting shift assignments found for this employee and date. Shift ambiguity must be resolved by HR before restoring machine attendance.",
        });
        return;
      }

      if (shiftResult.status !== "SHIFT_FOUND" || !shiftResult.shift) {
        await client.query("ROLLBACK");
        res.status(422).json({
          success: false,
          message: "Cannot clear manual override: Unable to resolve a valid shift assignment.",
        });
        return;
      }

      const resolvedShift = shiftResult.shift;
      const rawRequired = Number(resolvedShift.requiredHours);
      if (!Number.isFinite(rawRequired) || rawRequired <= 0 || rawRequired > 24) {
        await client.query("ROLLBACK");
        res.status(422).json({
          success: false,
          message: `Cannot clear manual override: Assigned shift '${resolvedShift.shiftName}' has invalid required hours.`,
        });
        return;
      }

      /*
       * Step 5: Lock applicable shift definition row with FOR SHARE.
       */
      await client.query(
        "SELECT id FROM shifts WHERE id = $1 FOR SHARE",
        [resolvedShift.shiftId]
      );

      /*
       * Step 6: Validate machine snapshot against the concrete processor and persistence contract.
       */
      if (!existingRow.machine_check_in) {
        await client.query("ROLLBACK");
        res.status(422).json({
          success: false,
          message: "Cannot clear manual override: No biometric machine check-in punch exists for this record.",
        });
        return;
      }

      if (
        existingRow.machine_total_hours === null ||
        existingRow.machine_total_hours === undefined ||
        existingRow.machine_overtime_hours === null ||
        existingRow.machine_overtime_hours === undefined ||
        !existingRow.machine_status
      ) {
        await client.query("ROLLBACK");
        res.status(422).json({
          success: false,
          message: "Cannot clear manual override: Incomplete machine attendance snapshot.",
        });
        return;
      }

      const rawTotal = Number(existingRow.machine_total_hours);
      const rawOvertime = Number(existingRow.machine_overtime_hours);

      if (!Number.isFinite(rawTotal) || !Number.isFinite(rawOvertime)) {
        await client.query("ROLLBACK");
        res.status(422).json({
          success: false,
          message: "Cannot clear manual override: Machine hours are not finite numbers.",
        });
        return;
      }

      if (rawTotal <= 0) {
        await client.query("ROLLBACK");
        res.status(422).json({
          success: false,
          message: "Cannot clear manual override: Machine total hours must be greater than zero.",
        });
        return;
      }

      if (rawTotal > 24) {
        await client.query("ROLLBACK");
        res.status(422).json({
          success: false,
          message: "Cannot clear manual override: Machine total hours cannot exceed 24 hours.",
        });
        return;
      }

      if (rawOvertime < 0 || rawOvertime > 24 || rawOvertime > rawTotal) {
        await client.query("ROLLBACK");
        res.status(422).json({
          success: false,
          message: "Cannot clear manual override: Invalid machine overtime hours.",
        });
        return;
      }

      const validMachineStatuses = ["PRESENT", "HALF_DAY", "ABSENT"];
      if (!validMachineStatuses.includes(existingRow.machine_status)) {
        await client.query("ROLLBACK");
        res.status(422).json({
          success: false,
          message: `Cannot clear manual override: Invalid machine status '${existingRow.machine_status}'.`,
        });
        return;
      }

      // Check timestamps ordering
      const checkInMs = getTimestampMs(existingRow.machine_check_in);
      if (checkInMs === null) {
        await client.query("ROLLBACK");
        res.status(422).json({
          success: false,
          message: "Cannot clear manual override: Invalid machine check-in timestamp format.",
        });
        return;
      }

      if (existingRow.machine_check_out) {
        const checkOutMs = getTimestampMs(existingRow.machine_check_out);
        if (checkOutMs === null) {
          await client.query("ROLLBACK");
          res.status(422).json({
            success: false,
            message: "Cannot clear manual override: Invalid machine check-out timestamp format.",
          });
          return;
        }

        if (checkInMs > checkOutMs) {
          await client.query("ROLLBACK");
          res.status(422).json({
            success: false,
            message: "Cannot clear manual override: Machine check-in timestamp cannot be later than check-out timestamp.",
          });
          return;
        }

        const elapsedHours = (checkOutMs - checkInMs) / (1000 * 60 * 60);
        if (rawTotal > elapsedHours + 0.01) {
          await client.query("ROLLBACK");
          res.status(422).json({
            success: false,
            message: "Cannot clear manual override: Machine worked hours cannot exceed total elapsed punch span.",
          });
          return;
        }
      }

      /*
       * Step 7: Check calculation consistency against authoritative shift policy.
       */
      const canonicalTotal = Number(rawTotal.toFixed(2));
      const canonicalOvertime = Number(rawOvertime.toFixed(2));
      const canonicalRequired = Number(rawRequired.toFixed(2));

      const expected = calculateAttendanceFromHours(canonicalTotal, canonicalRequired);

      if (
        existingRow.machine_status !== expected.status ||
        canonicalOvertime !== expected.overtimeHours
      ) {
        await client.query("ROLLBACK");
        res.status(422).json({
          success: false,
          message: `Cannot clear manual override: Machine shadow calculations are inconsistent with shift '${resolvedShift.shiftName}' (Stored: status='${existingRow.machine_status}', overtime=${canonicalOvertime}; Expected: status='${expected.status}', overtime=${expected.overtimeHours}). Recalculation refused to preserve audit integrity.`,
        });
        return;
      }

      /*
       * Step 8: Remarks policy and defensive limit verification.
       * Preserve existing remarks string exactly without trimming.
       * Resulting remarks must not exceed 2,000 characters.
       */
      const existingRemarks =
        existingRow.remarks !== null && existingRow.remarks !== undefined
          ? String(existingRow.remarks)
          : "";
      const noticeLength = 41; // '[Manual override cleared on YYYY-MM-DD]'
      const resultingRemarksLength =
        existingRemarks.length > 0
          ? existingRemarks.length + 1 + noticeLength // includes 1 separator space
          : noticeLength;

      if (resultingRemarksLength > 2000) {
        await client.query("ROLLBACK");
        res.status(422).json({
          success: false,
          message:
            "Cannot clear manual override: Resulting remarks would exceed the maximum length limit of 2,000 characters.",
        });
        return;
      }

      /*
       * Step 9: Restore primary columns from machine shadow columns and clear override metadata.
       */
      const updateResult = await client.query(
        `
        UPDATE attendance
        SET
          status = machine_status,
          total_hours = machine_total_hours,
          overtime_hours = machine_overtime_hours,
          check_in = machine_check_in,
          check_out = machine_check_out,
          remarks = CASE
            WHEN remarks IS NOT NULL AND length(remarks) > 0
              THEN remarks || ' [Manual override cleared on ' || TO_CHAR(NOW() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') || ']'
            ELSE '[Manual override cleared on ' || TO_CHAR(NOW() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') || ']'
          END,
          is_manual_override = FALSE,
          override_user_id = NULL,
          override_at = NULL,
          override_reason = NULL,
          has_machine_conflict = FALSE,
          conflict_details = NULL,
          updated_at = NOW()
        WHERE id = $1
        RETURNING *
        `,
        [attendanceId]
      );

      const updatedRecord = updateResult.rows[0];

      /*
       * Step 10: Insert transactional audit log.
       */
      await insertAuditLogInTransaction(client, {
        userId: adminUserId,
        action: "ATTENDANCE_OVERRIDE_CLEARED",
        module: "ATTENDANCE",
        recordId: attendanceId,
        details: {
          attendance_id: attendanceId,
          employee_id: employeeId,
          attendance_date: attendanceDate,
          admin_user_id: adminUserId,
          clear_reason: trimmedReason,
          shift: {
            shift_id: resolvedShift.shiftId,
            shift_name: resolvedShift.shiftName,
            required_hours: canonicalRequired,
          },
          previous_manual: {
            status: existingRow.status,
            total_hours: existingRow.total_hours,
            overtime_hours: existingRow.overtime_hours,
            check_in: existingRow.check_in,
            check_out: existingRow.check_out,
            fine_minutes: existingRow.fine_minutes,
            remarks: existingRow.remarks,
            override_user_id: existingRow.override_user_id,
            override_at: existingRow.override_at,
            override_reason: existingRow.override_reason,
          },
          restored_machine: {
            status: updatedRecord.status,
            total_hours: updatedRecord.total_hours,
            overtime_hours: updatedRecord.overtime_hours,
            check_in: updatedRecord.check_in,
            check_out: updatedRecord.check_out,
            fine_minutes: updatedRecord.fine_minutes,
          },
          remarks_diff: {
            previous: existingRow.remarks,
            resulting: updatedRecord.remarks,
          },
        },
      });

      await client.query("COMMIT");

      res.status(200).json({
        success: true,
        message: "Manual attendance override cleared and machine calculation restored successfully.",
        data: updatedRecord,
      });
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackErr) {
        console.error("Rollback failed in clearAttendanceOverride:", rollbackErr);
      }
      console.error("Attendance clear override failed:", error);

      res.status(500).json({
        success: false,
        message: "Failed to clear attendance manual override",
      });
    } finally {
      client.release();
    }
  };

const MAX_BULK_ATTENDANCE_BATCH_SIZE = 500;
const BULK_ATTENDANCE_STATUSES = new Set([
  "PRESENT",
  "ABSENT",
  "HALF_DAY",
  "PAID_LEAVE",
  "UNMARKED",
]);

const isValidIsoCalendarDate = (value: unknown): value is string => {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;

  const daysInMonth = [
    31,
    (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28,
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
};

export const bulkMarkAttendance = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  const authUser = req.user;
  if (!authUser || authUser.role !== "ADMIN") {
    res.status(403).json({
      success: false,
      message: "Forbidden: Admin privileges required",
    });
    return;
  }

  const adminUserId = parsePositiveInteger(authUser.id);
  if (!adminUserId) {
    res.status(401).json({
      success: false,
      message: "Unauthorized: Invalid administrator identity",
    });
    return;
  }

  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    res.status(400).json({
      success: false,
      message: "Invalid request body",
    });
    return;
  }

  const { attendance_date, records } = body as {
    attendance_date?: unknown;
    records?: unknown;
  };

  if (!isValidIsoCalendarDate(attendance_date)) {
    res.status(400).json({
      success: false,
      message: "Valid attendance_date in YYYY-MM-DD format is required",
    });
    return;
  }
  const normalizedDate = attendance_date.trim();

  if (!Array.isArray(records) || records.length === 0) {
    res.status(400).json({
      success: false,
      message: "records must be a non-empty array",
    });
    return;
  }

  if (records.length > MAX_BULK_ATTENDANCE_BATCH_SIZE) {
    res.status(400).json({
      success: false,
      message: `Bulk attendance batch cannot exceed ${MAX_BULK_ATTENDANCE_BATCH_SIZE} records`,
    });
    return;
  }

  const validatedRecords: Array<{ employee_id: number; status: string }> = [];
  const seenEmployeeIds = new Set<number>();

  for (let i = 0; i < records.length; i++) {
    const item = records[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      res.status(400).json({
        success: false,
        message: `Invalid attendance record at index ${i}`,
      });
      return;
    }

    const recordKeys = Object.keys(item);
    for (const key of recordKeys) {
      if (key !== "employee_id" && key !== "status") {
        res.status(400).json({
          success: false,
          message: `Unexpected property "${key}" in attendance record at index ${i}`,
        });
        return;
      }
    }

    const rawRecord = item as { employee_id?: unknown; status?: unknown };
    const employeeId = parsePositiveInteger(rawRecord.employee_id);
    if (!employeeId) {
      res.status(400).json({
        success: false,
        message: `Invalid employee_id at index ${i}: must be a positive integer`,
      });
      return;
    }

    if (seenEmployeeIds.has(employeeId)) {
      res.status(400).json({
        success: false,
        message: `Duplicate employee_id ${employeeId} in bulk attendance request`,
      });
      return;
    }
    seenEmployeeIds.add(employeeId);

    if (
      typeof rawRecord.status !== "string" ||
      !BULK_ATTENDANCE_STATUSES.has(rawRecord.status)
    ) {
      res.status(400).json({
        success: false,
        message: `Invalid attendance status at index ${i}`,
      });
      return;
    }

    validatedRecords.push({
      employee_id: employeeId,
      status: rawRecord.status,
    });
  }

  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;

    const sortedRecords = [...validatedRecords].sort(
      (a, b) => a.employee_id - b.employee_id
    );

    const finalizedConflict = await lockAndCheckFinalizedPayroll(
      client,
      sortedRecords.map((r) => ({
        employeeId: r.employee_id,
        startDate: normalizedDate,
      }))
    );

    if (finalizedConflict) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(409).json({
        success: false,
        message: `Cannot bulk mark attendance for ${normalizedDate}: finalized payroll already exists for employee ${finalizedConflict.employeeId} (${finalizedConflict.payroll_month}/${finalizedConflict.payroll_year}).`,
      });
      return;
    }

    let insertedCount = 0;

    for (const record of sortedRecords) {
      const insertResult = await client.query(
        `
        INSERT INTO attendance
        (
          employee_id,
          attendance_date,
          status,
          overtime_hours,
          fine_minutes
        )
        VALUES
        (
          $1,
          $2::date,
          $3,
          0,
          0
        )
        ON CONFLICT (employee_id, attendance_date) DO NOTHING
        RETURNING id
        `,
        [record.employee_id, normalizedDate, record.status]
      );

      if (insertResult.rows.length > 0) {
        insertedCount++;
      }
    }

    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "BULK_MARK",
      module: "ATTENDANCE",
      recordId: null,
      details: {
        attendance_date: normalizedDate,
        requested_count: validatedRecords.length,
        inserted_count: insertedCount,
        skipped_count: validatedRecords.length - insertedCount,
      },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(201).json({
      success: true,
      message: `${insertedCount} attendance records saved`,
    });
  } catch (error: any) {
    if (transactionStarted) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("Bulk attendance rollback failed:", rollbackError);
      }
    }

    console.error("Bulk attendance save failed:", error);

    if (error?.code === "23503") {
      res.status(400).json({
        success: false,
        message: "One or more referenced employees do not exist",
      });
      return;
    }

    res.status(500).json({
      success: false,
      message: "Failed to save attendance",
    });
  } finally {
    client.release();
  }
};

export const deleteAttendance = async (
  req: Request,
  res: Response
): Promise<void> => {
  const adminUserId = (req as AuthRequest).user?.id;
  if (!adminUserId) {
    res.status(401).json({
      success: false,
      message: "Authentication required",
    });
    return;
  }

  const attendanceId = parsePositiveInteger(req.params.id);
  if (!attendanceId) {
    res.status(400).json({
      success: false,
      message: "Invalid attendance ID",
    });
    return;
  }

  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;

    const targetRes = await client.query(
      `
      SELECT id, employee_id, attendance_date::text AS attendance_date
      FROM attendance
      WHERE id = $1
      FOR UPDATE
      `,
      [attendanceId]
    );

    if (targetRes.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(404).json({
        success: false,
        message: "Attendance record not found",
      });
      return;
    }

    const targetRow = targetRes.rows[0];
    const deleteDate = normalizeDateString(targetRow.attendance_date);
    const finalizedConflict = await lockAndCheckFinalizedPayroll(client, [
      { employeeId: Number(targetRow.employee_id), startDate: deleteDate },
    ]);

    if (finalizedConflict) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(409).json({
        success: false,
        message: `Cannot delete attendance for ${deleteDate}: finalized payroll already exists for ${finalizedConflict.payroll_month}/${finalizedConflict.payroll_year}.`,
      });
      return;
    }

    const result = await client.query(
      `
      DELETE FROM attendance
      WHERE id = $1
      RETURNING id, employee_id, attendance_date
      `,
      [attendanceId]
    );

    const deletedRow = result.rows[0];
    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "DELETE",
      module: "ATTENDANCE",
      recordId: attendanceId,
      details: {
        employee_id: Number(deletedRow.employee_id),
        attendance_date: deletedRow.attendance_date,
      },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(200).json({
      success: true,
      message: "Attendance deleted",
    });
  } catch (error) {
    if (transactionStarted) {
      await client.query("ROLLBACK").catch((rollbackErr: unknown) => {
        console.error("Attendance deletion rollback failed:", rollbackErr);
      });
    }
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Delete failed",
    });
  } finally {
    client.release();
  }
};