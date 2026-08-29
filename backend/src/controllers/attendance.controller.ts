import { Request, Response } from "express";
import pool from "../config/db";

import {
  calculateAttendance,
} from "../services/attendance/attendanceCalculation.service";

import {
  resolveEmployeeShift,
} from "../services/attendanceMachine/shiftResolution.service";

export const checkIn = async (
  req: Request,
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
  req: Request,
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
  req: Request,
  res: Response
): Promise<void> => {
  try {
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
  d.name AS department_name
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

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Failed to fetch attendance",
    });
  }
};

export const getMonthlyAttendance = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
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
      [month, year]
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
    req: Request,
    res: Response
  ): Promise<void> => {

    try {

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
              WHERE status = 'UNMARKED'
            ) AS unmarked

          FROM attendance
          WHERE attendance_date =
          CURRENT_DATE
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
    req: Request,
    res: Response
  ): Promise<void> => {
    try {
      const { id } = req.params;

      const {
        status,
        remarks,
        overtime_hours,
        fine_minutes,
      } = req.body;

      /*
       * Validate attendance status.
       */
      const allowedStatuses = [
        "PRESENT",
        "ABSENT",
        "HALF_DAY",
        "PAID_LEAVE",
        "UNMARKED",
      ];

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

      /*
       * Validate overtime.
       */
      const overtimeHours =
        Number(overtime_hours);

      if (
        !Number.isFinite(overtimeHours) ||
        overtimeHours < 0
      ) {
        res.status(400).json({
          success: false,
          message:
            "Overtime hours must be a non-negative number",
        });
        return;
      }

      /*
       * Validate fine minutes.
       */
      const fineMinutes =
        Number(fine_minutes);

      if (
        !Number.isInteger(fineMinutes) ||
        fineMinutes < 0
      ) {
        res.status(400).json({
          success: false,
          message:
            "Fine minutes must be a non-negative integer",
        });
        return;
      }

      /*
       * Update the attendance record.
       */
      const result =
        await pool.query(
          `
          UPDATE attendance
          SET
            status = $1,
            remarks = $2,
            overtime_hours = $3,
            fine_minutes = $4
          WHERE id = $5
          RETURNING *
          `,
          [
            status,
            remarks ?? null,
            overtimeHours,
            fineMinutes,
            id,
          ]
        );

      /*
       * No attendance record exists.
       */
      if (
        result.rows.length === 0
      ) {
        res.status(404).json({
          success: false,
          message:
            "Attendance record not found",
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
        message:
          "Attendance update failed",
      });
    }
  };

  export const bulkMarkAttendance = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {

    const {
      attendance_date,
      records
    } = req.body;

    let insertedCount = 0;

    for (const record of records) {

      const existing =
        await pool.query(
          `
          SELECT id
          FROM attendance
          WHERE employee_id = $1
          AND attendance_date = $2
          `,
          [
            record.employee_id,
            attendance_date
          ]
        );

      if (
        existing.rows.length > 0
      ) {
        continue;
      }

      await pool.query(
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
          $2,
          $3,
          0,
          0
        )
        `,
        [
          record.employee_id,
          attendance_date,
          record.status
        ]
      );

      insertedCount++;
    }

    res.status(201).json({
      success: true,
      message:
        `${insertedCount} attendance records saved`
    });

  } catch (error) {

    console.error(error);

    res.status(500).json({
      success: false,
      message:
        "Failed to save attendance"
    });

  }
};

export const deleteAttendance = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const { id } = req.params;

    if (!id || !Number.isInteger(Number(id))) {
      res.status(400).json({
        success: false,
        message: "Invalid attendance ID",
      });
      return;
    }

    const result = await pool.query(
      `
      DELETE FROM attendance
      WHERE id = $1
      RETURNING id
      `,
      [Number(id)]
    );

    if (result.rows.length === 0) {
      res.status(404).json({
        success: false,
        message: "Attendance record not found",
      });
      return;
    }

    res.status(200).json({
      success: true,
      message: "Attendance deleted",
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Delete failed",
    });
  }
};