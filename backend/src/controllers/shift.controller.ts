import { Request, Response } from "express";
import { PoolClient } from "pg";
import pool from "../config/db";
import { AuthRequest } from "../middleware/auth.middleware";
import { insertAuditLogInTransaction } from "../services/audit.service";
import {
  isValidIsoDate,
  isValidTimeString,
  parseFiniteNonNegativeNumber,
  parseOptionalNonNegativeNumber,
  parsePositiveInteger,
} from "../utils/validation";

export const getShifts = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const result = await pool.query(
      "SELECT * FROM shifts ORDER BY id"
    );

    res.status(200).json({
      success: true,
      count: result.rows.length,
      data: result.rows,
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Failed to fetch shifts",
    });
  }
};

export const createShift = async (
  req: Request,
  res: Response
): Promise<void> => {
  let client: PoolClient | undefined;
  let transactionStarted = false;

  try {
    const adminUserId = (req as AuthRequest).user?.id;
    if (!adminUserId) {
      res.status(401).json({ success: false, message: "Authentication required" });
      return;
    }

    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      res.status(400).json({ success: false, message: "Invalid request body" });
      return;
    }

    const {
      shift_name,
      start_time,
      end_time,
      grace_minutes,
      overtime_allowed,
      required_hours,
    } = body as Record<string, unknown>;

    if (typeof shift_name !== "string" || shift_name.trim().length === 0) {
      res.status(400).json({ success: false, message: "shift_name is required" });
      return;
    }

    if (!isValidTimeString(start_time) || !isValidTimeString(end_time)) {
      res.status(400).json({
        success: false,
        message: "start_time and end_time must be valid HH:MM or HH:MM:SS times",
      });
      return;
    }

    const parsedRequiredHours = parseFiniteNonNegativeNumber(required_hours);
    if (parsedRequiredHours === null || parsedRequiredHours <= 0) {
      res.status(400).json({
        success: false,
        message: "required_hours must be a finite number greater than zero",
      });
      return;
    }

    const parsedGraceMinutes = parseOptionalNonNegativeNumber(grace_minutes, 0);
    if (!parsedGraceMinutes.valid) {
      res.status(400).json({
        success: false,
        message: "grace_minutes must be a finite non-negative number",
      });
      return;
    }

    let normalizedOvertimeAllowed = true;
    if (overtime_allowed !== undefined && overtime_allowed !== null) {
      if (typeof overtime_allowed !== "boolean") {
        res.status(400).json({
          success: false,
          message: "overtime_allowed must be a boolean",
        });
        return;
      }
      normalizedOvertimeAllowed = overtime_allowed;
    }

    client = await pool.connect();
    await client.query("BEGIN");
    transactionStarted = true;

    const result = await client.query(
      `
      INSERT INTO shifts
(
  shift_name,
  start_time,
  end_time,
  grace_minutes,
  overtime_allowed,
  required_hours
)
VALUES ($1,$2,$3,$4,$5,$6)
      RETURNING *
      `,
      [
  shift_name.trim(),
  start_time.trim(),
  end_time.trim(),
  parsedGraceMinutes.value,
  normalizedOvertimeAllowed,
  parsedRequiredHours,
]
    );

    const createdShift = result.rows[0];

    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "CREATE",
      module: "SHIFTS",
      recordId: Number(createdShift.id),
      details: {
        shift_name: createdShift.shift_name,
        required_hours: Number(createdShift.required_hours),
        overtime_allowed: Boolean(createdShift.overtime_allowed),
      },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(201).json({
      success: true,
      data: createdShift,
    });
  } catch (error: any) {
    if (transactionStarted && client) {
      await client.query("ROLLBACK").catch((rollbackErr: unknown) => {
        console.error("Shift creation rollback failed:", rollbackErr);
      });
    }
    console.error(error);

    if (error?.code === "23505") {
      res.status(409).json({
        success: false,
        message: "Shift name already exists",
      });
      return;
    }

    res.status(500).json({
      success: false,
      message: "Failed to create shift",
    });
  } finally {
    if (client) {
      client.release();
    }
  }
};

export const assignShift = async (
  req: Request,
  res: Response
): Promise<void> => {
  const adminUserId = (req as AuthRequest).user?.id;
  if (!adminUserId) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    res.status(400).json({ success: false, message: "Invalid request body" });
    return;
  }

  const {
    employee_id: rawEmployeeId,
    shift_id: rawShiftId,
    effective_from: rawEffectiveFrom,
  } = body as Record<string, unknown>;

  const employee_id = parsePositiveInteger(rawEmployeeId);
  const shift_id = parsePositiveInteger(rawShiftId);

  if (!employee_id || !shift_id || !isValidIsoDate(rawEffectiveFrom)) {
    res.status(400).json({
      success: false,
      message:
        "Valid employee_id, shift_id and effective_from (YYYY-MM-DD) are required",
    });
    return;
  }

  const effective_from = rawEffectiveFrom.trim();
  const client = await pool.connect();
  let transactionStarted = false;

  try {

    await client.query("BEGIN");
    transactionStarted = true;

    /*
     * Make sure employee exists and lock employee row against concurrent shift changes.
     */
    const employeeResult =
      await client.query(
        `
        SELECT id
        FROM employees
        WHERE id = $1
        FOR UPDATE
        `,
        [employee_id]
      );

    if (
      employeeResult.rows.length === 0
    ) {
      await client.query("ROLLBACK");

      res.status(404).json({
        success: false,
        message: "Employee not found",
      });

      return;
    }

    /*
     * Make sure shift exists.
     */
    const shiftResult =
      await client.query(
        `
        SELECT id
        FROM shifts
        WHERE id = $1
        `,
        [shift_id]
      );

    if (
      shiftResult.rows.length === 0
    ) {
      await client.query("ROLLBACK");

      res.status(404).json({
        success: false,
        message: "Shift not found",
      });

      return;
    }

    /*
     * Check whether another assignment
     * already starts on the same date.
     */
    const duplicate =
      await client.query(
        `
        SELECT id
        FROM employee_shift_assignments
        WHERE employee_id = $1
        AND effective_from = $2
        LIMIT 1
        `,
        [
          employee_id,
          effective_from,
        ]
      );

    if (duplicate.rows.length > 0) {
      await client.query("ROLLBACK");

      res.status(409).json({
        success: false,
        message:
          "An employee shift assignment already exists for this effective date.",
      });

      return;
    }

    /*
     * Close the currently active assignment.
     *
     * IMPORTANT:
     * The old assignment ends one day before
     * the NEW assignment starts.
     */
    await client.query(
      `
      UPDATE employee_shift_assignments
      SET effective_to =
        ($2::date - INTERVAL '1 day')::date
      WHERE employee_id = $1
      AND effective_to IS NULL
      AND effective_from < $2::date
      `,
      [
        employee_id,
        effective_from,
      ]
    );

    /*
     * Insert the new assignment.
     */
    const result =
      await client.query(
        `
        INSERT INTO employee_shift_assignments
        (
          employee_id,
          shift_id,
          effective_from
        )
        VALUES ($1, $2, $3)
        RETURNING *
        `,
        [
          employee_id,
          shift_id,
          effective_from,
        ]
      );

    /*
     * Keep employees.shift_id synchronized
     * with the current assignment.
     */
    await client.query(
      `
      UPDATE employees
      SET shift_id = $1
      WHERE id = $2
      `,
      [
        shift_id,
        employee_id,
      ]
    );

    const assignmentRow = result.rows[0];

    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "ASSIGN",
      module: "SHIFT_ASSIGNMENTS",
      recordId: Number(assignmentRow.id),
      details: {
        employee_id,
        shift_id,
        effective_from,
      },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(201).json({
      success: true,
      data: assignmentRow,
    });

  } catch (error) {
    if (transactionStarted) {
      await client.query("ROLLBACK").catch((rollbackErr: unknown) => {
        console.error("Shift assignment rollback failed:", rollbackErr);
      });
    }

    console.error(error);

    res.status(500).json({
      success: false,
      message:
        "Failed to assign shift",
    });

  } finally {
    client.release();
  }
};

export const getCurrentShift = async (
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

    const { employeeId } = req.params;
    const parsedRequestedEmployeeId = parsePositiveInteger(employeeId);
    if (!parsedRequestedEmployeeId) {
      res.status(400).json({
        success: false,
        message: "Invalid employee ID",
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

    const result = await pool.query(
      `
      SELECT
  esa.*,
  s.shift_name,
  s.start_time,
  s.end_time,
  s.required_hours
      FROM employee_shift_assignments esa
      JOIN shifts s
        ON esa.shift_id = s.id
      WHERE esa.employee_id = $1
      AND esa.effective_to IS NULL
      `,
      [parsedRequestedEmployeeId]
    );

    res.status(200).json({
      success: true,
      data: result.rows[0]
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Failed to fetch current shift"
    });
  }
};

export const getShiftHistory = async (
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

    const { employeeId } = req.params;
    const parsedRequestedEmployeeId = parsePositiveInteger(employeeId);
    if (!parsedRequestedEmployeeId) {
      res.status(400).json({
        success: false,
        message: "Invalid employee ID",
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

    const result = await pool.query(
      `
     SELECT
  esa.*,
  s.shift_name,
  s.required_hours
      FROM employee_shift_assignments esa
      JOIN shifts s
        ON esa.shift_id = s.id
      WHERE esa.employee_id = $1
      ORDER BY effective_from DESC
      `,
      [parsedRequestedEmployeeId]
    );

    res.status(200).json({
      success: true,
      data: result.rows
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Failed to fetch shift history"
    });
  }
};