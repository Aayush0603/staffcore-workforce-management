
import { Request, Response } from "express";
import { PoolClient } from "pg";
import pool from "../config/db";
import { AuthRequest } from "../middleware/auth.middleware";
import { insertAuditLogInTransaction } from "../services/audit.service";
import { lockAndCheckFinalizedPayroll } from "../services/payrollLock.service";

type DutyInput = {
  employee_id: number;
  shift_id: number;
  duty_date?: string;
  start_date?: string;
  end_date?: string;
};

type BulkDutyItem = {
  employee_id: number;
  shift_id: number;
};

const MAX_BULK_DUTY_ITEMS = 200;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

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
): Promise<{ employeeExists: boolean; employeeActive: boolean; shiftExists: boolean }> => {
  const employeeResult = await client.query(
    "SELECT id, status FROM employees WHERE id = $1 FOR UPDATE",
    [employeeId]
  );

  const shiftResult = await client.query(
    "SELECT id FROM shifts WHERE id = $1",
    [shiftId]
  );

  const empRow = employeeResult.rows[0];
  return {
    employeeExists: employeeResult.rowCount !== 0,
    employeeActive: Boolean(empRow && String(empRow.status).toUpperCase() === "ACTIVE"),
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

    if (!isPlainObject(req.body)) {
      res.status(400).json({
        success: false,
        message: "Invalid request body",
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

    const parsedEmployeeId = parsePositiveInteger(employee_id);
    const parsedShiftId = parsePositiveInteger(shift_id);

    if (!parsedEmployeeId || !parsedShiftId) {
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

    const finalizedConflict = await lockAndCheckFinalizedPayroll(client, [
      {
        employeeId: parsedEmployeeId,
        startDate: dates[0],
        endDate: dates[dates.length - 1],
      },
    ]);

    if (finalizedConflict) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      res.status(409).json({
        success: false,
        message: `Cannot assign daily duty: finalized payroll already exists for ${finalizedConflict.payroll_month}/${finalizedConflict.payroll_year}.`,
      });
      return;
    }

    const existence = await employeeAndShiftExist(
      client,
      parsedEmployeeId,
      parsedShiftId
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

    if (!existence.employeeActive) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      res.status(409).json({
        success: false,
        message: "Cannot assign daily duty to an inactive employee",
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
        [parsedEmployeeId, parsedShiftId, date]
      );

      assignedDuties.push(result.rows[0]);
    }

    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "ASSIGN",
      module: "DAILY_DUTIES",
      recordId: assignedDuties.length === 1 ? Number(assignedDuties[0].id) : null,
      details: {
        employee_id: parsedEmployeeId,
        shift_id: parsedShiftId,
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

    if (!isPlainObject(req.body)) {
      res.status(400).json({
        success: false,
        message: "Invalid request body",
      });
      return;
    }

    const employeeId = parsePositiveInteger(req.params.employeeId);
    const { dutyDate } = req.params;
    const shiftId = parsePositiveInteger(req.body.shift_id);

    if (
      !employeeId ||
      !isValidDate(dutyDate) ||
      !shiftId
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

    const finalizedConflict = await lockAndCheckFinalizedPayroll(client, [
      { employeeId, startDate: dutyDate },
    ]);

    if (finalizedConflict) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      res.status(409).json({
        success: false,
        message: `Cannot update daily duty for ${dutyDate}: finalized payroll already exists for ${finalizedConflict.payroll_month}/${finalizedConflict.payroll_year}.`,
      });
      return;
    }

    const existence = await employeeAndShiftExist(
      client,
      employeeId,
      shiftId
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

    if (!existence.employeeActive) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      res.status(409).json({
        success: false,
        message: "Cannot update daily duty for an inactive employee",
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
      [shiftId, employeeId, dutyDate]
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
        shift_id: shiftId,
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

/**
 * DELETE /api/daily-duties/:employeeId/:dutyDate
 */
export const deleteDailyDuty = async (
  req: Request,
  res: Response
): Promise<void> => {
  let client: PoolClient | undefined;
  let transactionStarted = false;

  try {
    const authUser = (req as AuthRequest).user;
    if (!authUser?.id || authUser.role !== "ADMIN") {
      res.status(authUser?.id ? 403 : 401).json({
        success: false,
        message: authUser?.id ? "Forbidden: Insufficient privileges" : "Authentication required",
      });
      return;
    }

    const employeeId = parsePositiveInteger(req.params.employeeId);
    const { dutyDate } = req.params;

    if (!employeeId || !isValidDate(dutyDate)) {
      res.status(400).json({
        success: false,
        message: "Valid employeeId and dutyDate are required",
      });
      return;
    }

    client = await pool.connect();
    await client.query("BEGIN");
    transactionStarted = true;

    const finalizedConflict = await lockAndCheckFinalizedPayroll(client, [
      { employeeId, startDate: dutyDate },
    ]);

    if (finalizedConflict) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      res.status(409).json({
        success: false,
        message: `Cannot delete daily duty for ${dutyDate}: finalized payroll already exists for ${finalizedConflict.payroll_month}/${finalizedConflict.payroll_year}.`,
      });
      return;
    }

    const empRes = await client.query(
      "SELECT id FROM employees WHERE id = $1 FOR UPDATE",
      [employeeId]
    );
    if (empRes.rowCount === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      res.status(404).json({
        success: false,
        message: "Employee not found",
      });
      return;
    }

    const deleteRes = await client.query(
      `
      DELETE FROM employee_daily_duties
      WHERE employee_id = $1
        AND duty_date = $2::date
      RETURNING *
      `,
      [employeeId, dutyDate]
    );

    if (deleteRes.rowCount === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      res.status(404).json({
        success: false,
        message: "No daily duty exists for this employee and date",
      });
      return;
    }

    const deletedDuty = deleteRes.rows[0];

    await insertAuditLogInTransaction(client, {
      userId: Number(authUser.id),
      action: "DELETE",
      module: "DAILY_DUTIES",
      recordId: Number(deletedDuty.id),
      details: {
        employee_id: employeeId,
        shift_id: Number(deletedDuty.shift_id),
        duty_date: dutyDate,
      },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(200).json({
      success: true,
      message: "Daily duty deleted successfully",
      data: deletedDuty,
    });
  } catch (error) {
    if (transactionStarted && client) {
      await client.query("ROLLBACK").catch((rollbackError) => {
        console.error("Daily-duty delete rollback failed:", rollbackError);
      });
    }

    console.error("Failed to delete daily duty:", error);

    res.status(500).json({
      success: false,
      message: "Failed to delete daily duty",
    });
  } finally {
    client?.release();
  }
};

/**
 * POST /api/daily-duties/bulk
 *
 * Body:
 * {
 *   "duty_date": "2026-12-16",
 *   "assignments": [
 *     { "employee_id": 12, "shift_id": 3 },
 *     { "employee_id": 15, "shift_id": 7 }
 *   ]
 * }
 */
export const bulkAssignDailyDuty = async (
  req: Request,
  res: Response
): Promise<void> => {
  let client: PoolClient | undefined;
  let transactionStarted = false;

  try {
    const authUser = (req as AuthRequest).user;
    if (!authUser?.id || authUser.role !== "ADMIN") {
      res.status(authUser?.id ? 403 : 401).json({
        success: false,
        message: authUser?.id ? "Forbidden: Insufficient privileges" : "Authentication required",
      });
      return;
    }

    if (!isPlainObject(req.body)) {
      res.status(400).json({
        success: false,
        message: "Invalid request body",
      });
      return;
    }

    const { duty_date, assignments } = req.body as {
      duty_date?: unknown;
      assignments?: unknown;
    };

    if (!isValidDate(duty_date)) {
      res.status(400).json({
        success: false,
        message: "duty_date must be a valid YYYY-MM-DD date",
      });
      return;
    }

    if (!Array.isArray(assignments) || assignments.length === 0) {
      res.status(400).json({
        success: false,
        message: "assignments must be a non-empty array",
      });
      return;
    }

    if (assignments.length > MAX_BULK_DUTY_ITEMS) {
      res.status(400).json({
        success: false,
        message: `Bulk assignment cannot exceed ${MAX_BULK_DUTY_ITEMS} items`,
      });
      return;
    }

    const validatedItems: BulkDutyItem[] = [];
    const seenEmployees = new Set<number>();

    for (let i = 0; i < assignments.length; i++) {
      const item = assignments[i];
      if (!isPlainObject(item)) {
        res.status(400).json({
          success: false,
          message: `Invalid assignment entry at index ${i}`,
        });
        return;
      }

      const employeeId = parsePositiveInteger(item.employee_id);
      const shiftId = parsePositiveInteger(item.shift_id);
      if (!employeeId || !shiftId) {
        res.status(400).json({
          success: false,
          message: `Valid employee_id and shift_id are required at index ${i}`,
        });
        return;
      }

      if (seenEmployees.has(employeeId)) {
        res.status(400).json({
          success: false,
          message: `Duplicate employee_id ${employeeId} in bulk daily duty request`,
        });
        return;
      }

      seenEmployees.add(employeeId);
      validatedItems.push({ employee_id: employeeId, shift_id: shiftId });
    }

    const sortedItems = [...validatedItems].sort(
      (a, b) => a.employee_id - b.employee_id
    );

    client = await pool.connect();
    await client.query("BEGIN");
    transactionStarted = true;

    const finalizedConflict = await lockAndCheckFinalizedPayroll(
      client,
      sortedItems.map((item) => ({
        employeeId: item.employee_id,
        startDate: duty_date,
      }))
    );

    if (finalizedConflict) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      res.status(409).json({
        success: false,
        message: `Cannot assign bulk daily duties for ${duty_date}: finalized payroll already exists for employee ${finalizedConflict.employeeId} (${finalizedConflict.payroll_month}/${finalizedConflict.payroll_year}).`,
      });
      return;
    }

    const employeeIds = sortedItems.map((item) => item.employee_id);
    const shiftIds = Array.from(new Set(sortedItems.map((item) => item.shift_id)));

    const empRes = await client.query(
      `
      SELECT id, status
      FROM employees
      WHERE id = ANY($1::integer[])
      ORDER BY id ASC
      FOR UPDATE
      `,
      [employeeIds]
    );

    const empStatusMap = new Map<number, string>();
    for (const row of empRes.rows) {
      empStatusMap.set(Number(row.id), String(row.status).toUpperCase());
    }

    for (const item of sortedItems) {
      const empStatus = empStatusMap.get(item.employee_id);
      if (!empStatus) {
        await client.query("ROLLBACK");
        transactionStarted = false;

        res.status(404).json({
          success: false,
          message: `Employee ${item.employee_id} not found`,
        });
        return;
      }
      if (empStatus !== "ACTIVE") {
        await client.query("ROLLBACK");
        transactionStarted = false;

        res.status(409).json({
          success: false,
          message: `Cannot assign daily duty to inactive employee ${item.employee_id}`,
        });
        return;
      }
    }

    const shiftRes = await client.query(
      "SELECT id FROM shifts WHERE id = ANY($1::integer[])",
      [shiftIds]
    );
    const validShiftIds = new Set(shiftRes.rows.map((r) => Number(r.id)));
    for (const sid of shiftIds) {
      if (!validShiftIds.has(sid)) {
        await client.query("ROLLBACK");
        transactionStarted = false;

        res.status(404).json({
          success: false,
          message: `Shift ${sid} not found`,
        });
        return;
      }
    }

    const assignedDuties = [];
    for (const item of sortedItems) {
      const upsertRes = await client.query(
        `
        INSERT INTO employee_daily_duties
          (employee_id, shift_id, duty_date)
        VALUES ($1, $2, $3::date)
        ON CONFLICT (employee_id, duty_date)
        DO UPDATE SET
          shift_id = EXCLUDED.shift_id
        RETURNING *
        `,
        [item.employee_id, item.shift_id, duty_date]
      );
      assignedDuties.push(upsertRes.rows[0]);
    }

    await insertAuditLogInTransaction(client, {
      userId: Number(authUser.id),
      action: "ASSIGN_BULK",
      module: "DAILY_DUTIES",
      recordId: null,
      details: {
        duty_date,
        duty_count: assignedDuties.length,
        employee_ids: employeeIds,
      },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(200).json({
      success: true,
      message: "Bulk daily duties assigned successfully",
      count: assignedDuties.length,
      data: assignedDuties,
    });
  } catch (error) {
    if (transactionStarted && client) {
      await client.query("ROLLBACK").catch((rollbackError) => {
        console.error("Bulk daily-duty rollback failed:", rollbackError);
      });
    }

    console.error("Failed to assign bulk daily duties:", error);

    res.status(500).json({
      success: false,
      message: "Failed to assign bulk daily duties",
    });
  } finally {
    client?.release();
  }
};
