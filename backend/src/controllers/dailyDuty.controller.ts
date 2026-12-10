
import { Request, Response } from "express";
import { PoolClient } from "pg";
import pool from "../config/db";
import { AuthRequest } from "../middleware/auth.middleware";
import { insertAuditLogInTransaction } from "../services/audit.service";

type DutyInput = {
  employee_id: number;
  shift_id: number;
  duty_date?: string;
  start_date?: string;
  end_date?: string;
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

const isPositiveInteger = (value: unknown): value is number => {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value > 0
  );
};

const isValidDate = (value: unknown): value is string => {
  if (typeof value !== "string") {
    return false;
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  return (
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
};

const dateRange = (
  startDate: string,
  endDate: string
): string[] => {
  const dates: string[] = [];
  const current = new Date(`${startDate}T00:00:00.000Z`);
  const end = new Date(`${endDate}T00:00:00.000Z`);

  while (current <= end) {
    dates.push(current.toISOString().slice(0, 10));
    current.setUTCDate(current.getUTCDate() + 1);
  }

  return dates;
};

const employeeAndShiftExist = async (
  client: PoolClient,
  employeeId: number,
  shiftId: number
): Promise<{ employeeExists: boolean; shiftExists: boolean }> => {
  const employeeResult = await client.query(
    "SELECT id FROM employees WHERE id = $1 FOR UPDATE",
    [employeeId]
  );

  const shiftResult = await client.query(
    "SELECT id FROM shifts WHERE id = $1",
    [shiftId]
  );

  return {
    employeeExists: employeeResult.rowCount !== 0,
    shiftExists: shiftResult.rowCount !== 0,
  };
};

/**
 * POST /api/daily-duties
 *
 * Single date:
 * {
 *   "employee_id": 23,
 *   "shift_id": 2,
 *   "duty_date": "2026-10-20"
 * }
 *
 * Date range:
 * {
 *   "employee_id": 23,
 *   "shift_id": 2,
 *   "start_date": "2026-10-20",
 *   "end_date": "2026-10-24"
 * }
 */
export const assignDailyDuty = async (
  req: Request,
  res: Response
): Promise<void> => {

  let client: PoolClient | undefined;
  let transactionStarted = false;

  try {
    const adminUserId = (req as AuthRequest).user?.id;
    if (!adminUserId) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });
      return;
    }

    const {
      employee_id,
      shift_id,
      duty_date,
      start_date,
      end_date,
    } = req.body as DutyInput;

    if (
      !isPositiveInteger(employee_id) ||
      !isPositiveInteger(shift_id)
    ) {
      res.status(400).json({
        success: false,
        message: "Valid employee_id and shift_id are required",
      });
      return;
    }

    const isSingleDate = duty_date !== undefined;
    const isDateRange =
      start_date !== undefined || end_date !== undefined;

    if (
      isSingleDate === isDateRange ||
      (isSingleDate && (start_date !== undefined || end_date !== undefined))
    ) {
      res.status(400).json({
        success: false,
        message:
          "Provide either duty_date or both start_date and end_date",
      });
      return;
    }

    let dates: string[];

    if (isSingleDate) {
      if (!isValidDate(duty_date)) {
        res.status(400).json({
          success: false,
          message: "duty_date must be a valid YYYY-MM-DD date",
        });
        return;
      }

      dates = [duty_date];
    } else {
      if (
        !isValidDate(start_date) ||
        !isValidDate(end_date)
      ) {
        res.status(400).json({
          success: false,
          message:
            "start_date and end_date must be valid YYYY-MM-DD dates",
        });
        return;
      }

      if (start_date > end_date) {
        res.status(400).json({
          success: false,
          message: "start_date cannot be after end_date",
        });
        return;
      }

      // Protect the API from accidentally enormous date ranges.
      const rangeLength =
        (Date.parse(`${end_date}T00:00:00Z`) -
          Date.parse(`${start_date}T00:00:00Z`)) /
          86400000 +
        1;

      if (rangeLength > 366) {
        res.status(400).json({
          success: false,
          message: "A duty assignment cannot exceed 366 days",
        });
        return;
      }

      dates = dateRange(start_date, end_date);
    }

    client = await pool.connect();
    await client.query("BEGIN");
    transactionStarted = true;

    const existence = await employeeAndShiftExist(
      client,
      employee_id,
      shift_id
    );

    if (!existence.employeeExists) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      res.status(404).json({
        success: false,
        message: "Employee not found",
      });
      return;
    }

    if (!existence.shiftExists) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      res.status(404).json({
        success: false,
        message: "Shift not found",
      });
      return;
    }

    const assignedDuties = [];

    for (const date of dates) {
      const result = await client.query(
        `
        INSERT INTO employee_daily_duties
          (employee_id, shift_id, duty_date)
        VALUES ($1, $2, $3::date)
        ON CONFLICT (employee_id, duty_date)
        DO UPDATE SET
          shift_id = EXCLUDED.shift_id
        RETURNING *
        `,
        [employee_id, shift_id, date]
      );

      assignedDuties.push(result.rows[0]);
    }

    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "ASSIGN",
      module: "DAILY_DUTIES",
      recordId: assignedDuties.length === 1 ? Number(assignedDuties[0].id) : null,
      details: {
        employee_id,
        shift_id,
        duty_count: assignedDuties.length,
        start_date: dates[0],
        end_date: dates[dates.length - 1],
      },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(200).json({
      success: true,
      message: "Daily duties assigned successfully",
      count: assignedDuties.length,
      data: assignedDuties,
    });

} catch (error) {
  if (transactionStarted && client) {
    await client.query("ROLLBACK").catch((rollbackError) => {
      console.error("Daily-duty rollback failed:", rollbackError);
    });
  }


    console.error("Failed to assign daily duties:", error);

    res.status(500).json({
      success: false,
      message: "Failed to assign daily duties",
    });
} finally {
  client?.release();
}

};

/**
 * GET /api/daily-duties
 *
 * Optional query parameters:
 * employee_id, start_date, end_date
 */
export const getDailyDuties = async (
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

    const employeeIdValue = req.query.employee_id;
    const startDateValue = req.query.start_date;
    const endDateValue = req.query.end_date;

    const conditions: string[] = [];
    const values: unknown[] = [];

    if (authUser.role === "ADMIN") {
      if (employeeIdValue !== undefined) {
        const parsedEmployeeId = parsePositiveInteger(employeeIdValue);
        if (!parsedEmployeeId) {
          res.status(400).json({
            success: false,
            message: "employee_id must be a positive integer",
          });
          return;
        }

        values.push(parsedEmployeeId);
        conditions.push(`edd.employee_id = $${values.length}`);
      }
    } else {
      res.status(403).json({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      return;
    }

    if (
      (startDateValue !== undefined && !isValidDate(startDateValue)) ||
      (endDateValue !== undefined && !isValidDate(endDateValue))
    ) {
      res.status(400).json({
        success: false,
        message: "Date filters must use valid YYYY-MM-DD dates",
      });
      return;
    }

    if (
      startDateValue !== undefined &&
      endDateValue !== undefined &&
      (startDateValue as string) > (endDateValue as string)
    ) {
      res.status(400).json({
        success: false,
        message: "start_date cannot be after end_date",
      });
      return;
    }

    if (startDateValue !== undefined) {
      values.push(startDateValue);
      conditions.push(`edd.duty_date >= $${values.length}::date`);
    }

    if (endDateValue !== undefined) {
      values.push(endDateValue);
      conditions.push(`edd.duty_date <= $${values.length}::date`);
    }

    const whereClause =
      conditions.length > 0
        ? `WHERE ${conditions.join(" AND ")}`
        : "";

    const result = await pool.query(
      `
      SELECT
        edd.id,
        edd.employee_id,
        e.employee_code,
        e.full_name,
        edd.shift_id,
        s.shift_name,
        s.start_time,
        s.end_time,
        s.required_hours,
        edd.duty_date,
        edd.created_at
      FROM employee_daily_duties edd
      JOIN employees e ON e.id = edd.employee_id
      JOIN shifts s ON s.id = edd.shift_id
      ${whereClause}
      ORDER BY edd.duty_date, e.full_name
      `,
      values
    );

    res.status(200).json({
      success: true,
      count: result.rows.length,
      data: result.rows,
    });
  } catch (error) {
    console.error("Failed to fetch daily duties:", error);

    res.status(500).json({
      success: false,
      message: "Failed to fetch daily duties",
    });
  }
};

/**
 * PUT /api/daily-duties/:employeeId/:dutyDate
 *
 * Body:
 * {
 *   "shift_id": 3
 * }
 */
export const updateDailyDuty = async (
  req: Request,
  res: Response
): Promise<void> => {

  let client: PoolClient | undefined;
  let transactionStarted = false;

  try {
    const adminUserId = (req as AuthRequest).user?.id;
    if (!adminUserId) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });
      return;
    }

    const employeeId = Number(req.params.employeeId);
    const { dutyDate } = req.params;
    const { shift_id } = req.body;

    if (
      !isPositiveInteger(employeeId) ||
      !isValidDate(dutyDate) ||
      !isPositiveInteger(shift_id)
    ) {
      res.status(400).json({
        success: false,
        message:
          "Valid employeeId, dutyDate and shift_id are required",
      });
      return;
    }

    client = await pool.connect();
    await client.query("BEGIN");
    transactionStarted = true;

    const existence = await employeeAndShiftExist(
      client,
      employeeId,
      shift_id
    );

    if (!existence.employeeExists) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      res.status(404).json({
        success: false,
        message: "Employee not found",
      });
      return;
    }

    if (!existence.shiftExists) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      res.status(404).json({
        success: false,
        message: "Shift not found",
      });
      return;
    }

    const result = await client.query(
      `
      UPDATE employee_daily_duties
      SET shift_id = $1
      WHERE employee_id = $2
        AND duty_date = $3::date
      RETURNING *
      `,
      [shift_id, employeeId, dutyDate]
    );

    if (result.rowCount === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      res.status(404).json({
        success: false,
        message: "No daily duty exists for this employee and date",
      });
      return;
    }

    const updatedDuty = result.rows[0];

    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "UPDATE",
      module: "DAILY_DUTIES",
      recordId: Number(updatedDuty.id),
      details: {
        employee_id: employeeId,
        shift_id,
        duty_date: dutyDate,
      },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(200).json({
      success: true,
      message: "Daily duty updated successfully",
      data: updatedDuty,
    });

  } catch (error) {
    if (transactionStarted && client) {
      await client.query("ROLLBACK").catch((rollbackError) => {
        console.error("Daily-duty rollback failed:", rollbackError);
      });
    }

    console.error("Failed to update daily duty:", error);

    res.status(500).json({
      success: false,
      message: "Failed to update daily duty",
    });
  } finally {
    client?.release();
  }

};
