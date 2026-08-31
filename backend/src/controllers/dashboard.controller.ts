import { Request, Response } from "express";
import pool from "../config/db";

export const getDashboardStats = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    /*
     * ---------------------------------------------------------
     * DASHBOARD DATABASE QUERIES
     * ---------------------------------------------------------
     *
     * These queries are independent of each other, so they are
     * executed concurrently to avoid unnecessary database
     * round-trip delays.
     */
    const [
      totalEmployeesResult,
      activeEmployeesResult,
      todayAttendanceResult,
      attendanceTrendResult,
      monthlyPayrollResult,
    ] = await Promise.all([
      /*
       * TOTAL EMPLOYEES
       */
      pool.query(`
        SELECT COUNT(*) AS count
        FROM employees
      `),

      /*
       * ACTIVE EMPLOYEES
       */
      pool.query(`
        SELECT COUNT(*) AS count
        FROM employees
        WHERE status = 'ACTIVE'
      `),

      /*
       * TODAY'S ATTENDANCE
       */
      pool.query(`
        SELECT
          COUNT(*) FILTER (
            WHERE a.status = 'PRESENT'
          ) AS present,

          COUNT(*) FILTER (
            WHERE a.status = 'HALF_DAY'
          ) AS half_day,

          COUNT(*) FILTER (
            WHERE a.status = 'ABSENT'
          ) AS absent,

          COUNT(*) FILTER (
            WHERE a.status = 'UNMARKED'
          ) AS unmarked,

          COUNT(*) FILTER (
            WHERE a.status = 'PAID_LEAVE'
          ) AS paid_leave

        FROM attendance a
        INNER JOIN employees e
          ON e.id = a.employee_id
        WHERE
          a.attendance_date = CURRENT_DATE
          AND e.status = 'ACTIVE'
      `),

      /*
       * LAST 7 DAYS ATTENDANCE
       */
      pool.query(`
        WITH dates AS (
          SELECT
            generate_series(
              CURRENT_DATE - INTERVAL '6 days',
              CURRENT_DATE,
              INTERVAL '1 day'
            )::date AS attendance_date
        ),

        active_employees AS (
          SELECT id
          FROM employees
          WHERE status = 'ACTIVE'
        ),

        daily_attendance AS (
          SELECT
            a.attendance_date,

            COUNT(*) FILTER (
              WHERE a.status = 'PRESENT'
            ) AS present,

            COUNT(*) FILTER (
              WHERE a.status = 'HALF_DAY'
            ) AS half_day,

            COUNT(*) FILTER (
              WHERE a.status = 'ABSENT'
            ) AS recorded_absent,

            COUNT(*) FILTER (
              WHERE a.status = 'UNMARKED'
            ) AS unmarked,

            COUNT(*) FILTER (
              WHERE a.status = 'PAID_LEAVE'
            ) AS paid_leave

          FROM attendance a
          INNER JOIN employees e
            ON e.id = a.employee_id

          WHERE
            e.status = 'ACTIVE'
            AND a.attendance_date >=
              CURRENT_DATE - INTERVAL '6 days'
            AND a.attendance_date <=
              CURRENT_DATE

          GROUP BY a.attendance_date
        )

        SELECT
          dates.attendance_date,

          COALESCE(
            daily_attendance.present,
            0
          ) AS present,

          COALESCE(
            daily_attendance.half_day,
            0
          ) AS half_day,

          GREATEST(
            (
              SELECT COUNT(*)
              FROM active_employees
            )
            -
            COALESCE(
              daily_attendance.present,
              0
            )
            -
            COALESCE(
              daily_attendance.half_day,
              0
            )
            -
            COALESCE(
              daily_attendance.unmarked,
              0
            )
            -
            COALESCE(
              daily_attendance.paid_leave,
              0
            ),
            0
          ) AS absent

        FROM dates

        LEFT JOIN daily_attendance
          ON daily_attendance.attendance_date =
            dates.attendance_date

        ORDER BY dates.attendance_date ASC
      `),

      /*
       * MONTHLY PAYROLL
       */
      pool.query(`
        SELECT
          COALESCE(
            SUM(net_salary),
            0
          ) AS total
        FROM payroll
        WHERE payroll_month =
          EXTRACT(MONTH FROM CURRENT_DATE)
        AND payroll_year =
          EXTRACT(YEAR FROM CURRENT_DATE)
      `),
    ]);

    const totalEmployees = Number(
      totalEmployeesResult.rows[0].count
    );

    const activeEmployees = Number(
      activeEmployeesResult.rows[0].count
    );

    const present = Number(
      todayAttendanceResult.rows[0].present
    );

    const halfDay = Number(
      todayAttendanceResult.rows[0].half_day
    );

    const recordedAbsent = Number(
      todayAttendanceResult.rows[0].absent
    );

    const unmarked = Number(
      todayAttendanceResult.rows[0].unmarked
    );

    const paidLeave = Number(
      todayAttendanceResult.rows[0].paid_leave
    );

    /*
     * ---------------------------------------------------------
     * TOTAL PRESENT TODAY
     * ---------------------------------------------------------
     */
    const presentToday =
      present + halfDay;

    /*
     * ---------------------------------------------------------
     * TOTAL ABSENT TODAY
     * ---------------------------------------------------------
     */
    const absentToday = Math.max(
      activeEmployees -
        presentToday -
        unmarked -
        paidLeave,
      0
    );

    /*
     * ---------------------------------------------------------
     * ATTENDANCE TREND
     * ---------------------------------------------------------
     */
    const attendanceTrend =
      attendanceTrendResult.rows.map(
        (row) => ({
          date: row.attendance_date,
          present: Number(row.present),
          halfDay: Number(row.half_day),
          absent: Number(row.absent),
        })
      );

    /*
     * ---------------------------------------------------------
     * MONTHLY PAYROLL
     * ---------------------------------------------------------
     */
    const monthlyPayroll = Number(
      monthlyPayrollResult.rows[0].total
    );

    /*
     * ---------------------------------------------------------
     * ATTENDANCE PERCENTAGE
     * ---------------------------------------------------------
     *
     * Present + Half Day are treated as employees who
     * attended today.
     */
    const attendancePercentage =
      activeEmployees > 0
        ? Math.round(
            (presentToday /
              activeEmployees) *
              100
          )
        : 0;

    /*
     * ---------------------------------------------------------
     * RESPONSE
     * ---------------------------------------------------------
     */
    res.status(200).json({
      success: true,

      data: {
        totalEmployees,

        activeEmployees,

        presentToday,

        absentToday,

        attendancePercentage,

        monthlyPayroll,

        attendanceTrend,
      },
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message:
        "Failed to fetch dashboard stats",
    });
  }
};