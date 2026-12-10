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
       * TODAY'S ATTENDANCE (IST, active employees base)
       */
      pool.query(`
        SELECT
          COUNT(*) FILTER (
            WHERE a.id IS NULL
          ) AS not_marked_yet,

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
            WHERE a.status = 'MISSING_CHECKOUT'
          ) AS missing_checkout,

          COUNT(*) FILTER (
            WHERE a.status = 'PAID_LEAVE'
          ) AS paid_leave,

          COUNT(*) FILTER (
            WHERE a.status = 'UNMARKED'
          ) AS unmarked

        FROM employees e
        LEFT JOIN attendance a
          ON a.employee_id = e.id
          AND a.attendance_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date
        WHERE e.status = 'ACTIVE'
      `),

      /*
       * LAST 7 DAYS ATTENDANCE (IST)
       */
      pool.query(`
        WITH dates AS (
          SELECT
            generate_series(
              (NOW() AT TIME ZONE 'Asia/Kolkata')::date - INTERVAL '6 days',
              (NOW() AT TIME ZONE 'Asia/Kolkata')::date,
              INTERVAL '1 day'
            )::date AS attendance_date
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
            ) AS recorded_absent

          FROM attendance a
          INNER JOIN employees e
            ON e.id = a.employee_id

          WHERE
            e.status = 'ACTIVE'
            AND a.attendance_date >=
              (NOW() AT TIME ZONE 'Asia/Kolkata')::date - INTERVAL '6 days'
            AND a.attendance_date <=
              (NOW() AT TIME ZONE 'Asia/Kolkata')::date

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

          COALESCE(
            daily_attendance.recorded_absent,
            0
          ) AS absent

        FROM dates

        LEFT JOIN daily_attendance
          ON daily_attendance.attendance_date =
            dates.attendance_date

        ORDER BY dates.attendance_date ASC
      `),

      /*
       * MONTHLY PAYROLL (IST)
       */
      pool.query(`
        SELECT
          COALESCE(
            SUM(net_salary),
            0
          ) AS total
        FROM payroll
        WHERE payroll_month =
          EXTRACT(MONTH FROM (NOW() AT TIME ZONE 'Asia/Kolkata')::date)
        AND payroll_year =
          EXTRACT(YEAR FROM (NOW() AT TIME ZONE 'Asia/Kolkata')::date)
      `),
    ]);

    const totalEmployees = Number(
      totalEmployeesResult.rows[0].count
    );

    const activeEmployees = Number(
      activeEmployeesResult.rows[0].count
    );

    const todayRow = todayAttendanceResult.rows[0] || {};

    const presentToday = Number(todayRow.present || 0);
    const halfDayToday = Number(todayRow.half_day || 0);
    const absentToday = Number(todayRow.absent || 0);
    const notMarkedYet = Number(todayRow.not_marked_yet || 0);
    const missingCheckoutToday = Number(todayRow.missing_checkout || 0);
    const paidLeaveToday = Number(todayRow.paid_leave || 0);
    const unmarkedToday = Number(todayRow.unmarked || 0);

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
            ((presentToday + halfDayToday) /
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

        halfDayToday,

        absentToday,

        notMarkedYet,

        missingCheckoutToday,

        paidLeaveToday,

        unmarkedToday,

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