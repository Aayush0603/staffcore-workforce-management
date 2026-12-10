import { Response } from "express";
import pool from "../config/db";
import type { AuthRequest } from "../middleware/auth.middleware";

export const getNotifications = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: "Unauthorized",
      });
      return;
    }

    if (req.user.role !== "ADMIN") {
      res.status(403).json({
        success: false,
        message: "Forbidden",
      });
      return;
    }
    /*
     * ---------------------------------------------------------
     * MISSING CHECKOUT NOTIFICATIONS
     * ---------------------------------------------------------
     *
     * We calculate the expected checkout time from the
     * employee's current shift.
     *
     * Normal shift:
     * expected checkout = check-in + required hours
     *
     * Overnight shift:
     * PostgreSQL handles the elapsed time naturally because
     * we calculate from the actual check-in timestamp.
     *
     * We only return an alert when:
     *
     * 1. Employee has checked in
     * 2. Employee has NOT checked out
     * 3. Expected working time has already passed
     */

    const result = await pool.query(`
      SELECT
        a.id,
        a.employee_id,
        e.employee_code,
        e.full_name,
        a.attendance_date,
        a.check_in,
        a.check_out,
        a.status,
        s.shift_name,
        s.start_time,
        s.end_time,
        s.required_hours,

        (
          a.check_in
          + (
              COALESCE(
                s.required_hours,
                8
              ) * INTERVAL '1 hour'
            )
        ) AS expected_checkout

      FROM attendance a

      INNER JOIN employees e
        ON e.id = a.employee_id

      LEFT JOIN shifts s
        ON s.id = e.shift_id

      WHERE a.check_in IS NOT NULL

        AND a.check_out IS NULL

        AND (
          a.check_in
          + (
              COALESCE(
                s.required_hours,
                8
              ) * INTERVAL '1 hour'
            )
        ) < CURRENT_TIMESTAMP

      ORDER BY expected_checkout ASC
    `);

    const notifications =
      result.rows.map(
        (row) => ({
          id: `missing-checkout-${row.id}`,

          type: "MISSING_CHECKOUT",

          title: "Missing Checkout",

          message: `${row.full_name} has not checked out.`,

          employeeId:
            row.employee_id,

          employeeCode:
            row.employee_code,

          employeeName:
            row.full_name,

          attendanceId:
            row.id,

          attendanceDate:
            row.attendance_date,

          checkIn:
            row.check_in,

          expectedCheckout:
            row.expected_checkout,

          shiftName:
            row.shift_name,

          priority: "HIGH",

          createdAt:
            row.check_in,
        })
      );

    res.status(200).json({
      success: true,
      count:
        notifications.length,
      data: notifications,
    });
  } catch (error) {
    console.error(
      "Failed to fetch notifications:",
      error
    );

    res.status(500).json({
      success: false,
      message:
        "Failed to fetch notifications",
    });
  }
};