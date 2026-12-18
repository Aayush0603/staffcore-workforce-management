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

function getHospitalTodayIsoDate(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
  }).format(new Date());
}

function subtractOneDay(isoDate: string): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day - 1));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function normalizeIsoDateString(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  const str = String(value).trim();
  return str.length >= 10 ? str.slice(0, 10) : null;
}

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

    const existingShift = await client.query(
      `
      SELECT id
      FROM shifts
      WHERE LOWER(BTRIM(shift_name)) = LOWER(BTRIM($1))
      LIMIT 1
      `,
      [shift_name]
    );

    if (existingShift.rows.length > 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(409).json({
        success: false,
        message: "Shift name already exists",
      });
      return;
    }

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
     * Make sure employee exists and is ACTIVE, and lock employee row against concurrent shift changes.
     */
    const employeeResult =
      await client.query(
        `
        SELECT id, status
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

    if (employeeResult.rows[0].status !== "ACTIVE") {
      await client.query("ROLLBACK");

      res.status(409).json({
        success: false,
        message: "Cannot assign shift to an inactive employee",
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
     * Lock all existing assignments for this employee in chronological order
     * so interval splitting, capping, and overlap checks are serialized.
     */
    const existingAssignmentsRes = await client.query(
      `
      SELECT
        id,
        shift_id,
        effective_from::text AS effective_from,
        effective_to::text AS effective_to
      FROM employee_shift_assignments
      WHERE employee_id = $1
      ORDER BY effective_from ASC, id ASC
      FOR UPDATE
      `,
      [employee_id]
    );

    const existingAssignments = existingAssignmentsRes.rows.map((row) => ({
      id: Number(row.id),
      shift_id: Number(row.shift_id),
      effective_from: normalizeIsoDateString(row.effective_from)!,
      effective_to: normalizeIsoDateString(row.effective_to),
    }));

    if (existingAssignments.some((row) => row.effective_from === effective_from)) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      res.status(409).json({
        success: false,
        message:
          "An employee shift assignment already exists for this effective date.",
      });

      return;
    }

    let prevAssignment: (typeof existingAssignments)[number] | null = null;
    let nextAssignment: (typeof existingAssignments)[number] | null = null;

    for (const row of existingAssignments) {
      if (row.effective_from < effective_from) {
        prevAssignment = row;
      } else if (!nextAssignment && row.effective_from > effective_from) {
        nextAssignment = row;
      }
    }

    const newEffectiveTo = nextAssignment
      ? subtractOneDay(nextAssignment.effective_from)
      : null;

    /*
     * Determine the complete affected interval whose assignment history will change,
     * including any truncated tail of prevAssignment (which may extend past
     * newEffectiveTo if pre-existing overlaps exist, or be open-ended if NULL).
     */
    const prevWillBeCapped =
      prevAssignment !== null &&
      (prevAssignment.effective_to === null ||
        prevAssignment.effective_to >= effective_from);

    let affectedIntervalEnd: string | null = newEffectiveTo;
    if (affectedIntervalEnd !== null && prevWillBeCapped && prevAssignment) {
      if (prevAssignment.effective_to === null) {
        affectedIntervalEnd = null;
      } else if (prevAssignment.effective_to > affectedIntervalEnd) {
        affectedIntervalEnd = prevAssignment.effective_to;
      }
    }

    /*
     * Discover all existing payroll months overlapping the complete affected
     * interval and acquire the same transaction-scoped advisory locks as
     * finalizePayroll in ascending chronological order to avoid deadlocks.
     */
    const affectedPayrollMonthsRes = await client.query(
      `
      SELECT DISTINCT (payroll_year * 100 + payroll_month) AS lock_period
      FROM payroll
      WHERE employee_id = $1
        AND (make_date(payroll_year, payroll_month, 1) + INTERVAL '1 month - 1 day')::date >= $2::date
        AND ($3::date IS NULL OR make_date(payroll_year, payroll_month, 1) <= $3::date)
      ORDER BY lock_period ASC
      `,
      [employee_id, effective_from, affectedIntervalEnd]
    );

    for (const periodRow of affectedPayrollMonthsRes.rows) {
      const lockPeriod = Number(periodRow.lock_period);
      await client.query(
        "SELECT pg_advisory_xact_lock($1, $2)",
        [employee_id, lockPeriod]
      );
    }

    /*
     * Reject backdated assignments that overlap any FINALIZED payroll month
     * across the complete affected interval so historical finalized payroll remains protected.
     */
    const finalizedPayrollRes = await client.query(
      `
      SELECT id, payroll_month, payroll_year
      FROM payroll
      WHERE employee_id = $1
        AND status = 'FINALIZED'
        AND (make_date(payroll_year, payroll_month, 1) + INTERVAL '1 month - 1 day')::date >= $2::date
        AND ($3::date IS NULL OR make_date(payroll_year, payroll_month, 1) <= $3::date)
      LIMIT 1
      `,
      [employee_id, effective_from, affectedIntervalEnd]
    );

    if (finalizedPayrollRes.rows.length > 0) {
      const conflictPayroll = finalizedPayrollRes.rows[0];
      await client.query("ROLLBACK");
      transactionStarted = false;

      res.status(409).json({
        success: false,
        message: `Cannot assign shift for ${effective_from}: finalized payroll already exists for ${conflictPayroll.payroll_month}/${conflictPayroll.payroll_year}.`,
      });

      return;
    }

    /*
     * Cap the immediately preceding assignment so its effective_to ends
     * the day before the new assignment starts.
     */
    const cappedPrevEnd = subtractOneDay(effective_from);
    if (
      prevAssignment &&
      (prevAssignment.effective_to === null ||
        prevAssignment.effective_to >= effective_from)
    ) {
      await client.query(
        `
        UPDATE employee_shift_assignments
        SET effective_to = $1::date
        WHERE id = $2
        `,
        [cappedPrevEnd, prevAssignment.id]
      );
      prevAssignment.effective_to = cappedPrevEnd;
    }

    /*
     * Insert the new assignment with its bounded effective_to (or NULL if latest).
     */
    const result =
      await client.query(
        `
        INSERT INTO employee_shift_assignments
        (
          employee_id,
          shift_id,
          effective_from,
          effective_to
        )
        VALUES ($1, $2, $3::date, $4::date)
        RETURNING *
        `,
        [
          employee_id,
          shift_id,
          effective_from,
          newEffectiveTo,
        ]
      );

    const assignmentRow = result.rows[0];
    const hospitalToday = getHospitalTodayIsoDate();

    const updatedTimeline = [
      ...existingAssignments,
      {
        id: Number(assignmentRow.id),
        shift_id,
        effective_from,
        effective_to: newEffectiveTo,
      },
    ];

    let activeTodayAssignment: (typeof updatedTimeline)[number] | null = null;
    for (const row of updatedTimeline) {
      if (
        row.effective_from <= hospitalToday &&
        (row.effective_to === null || row.effective_to >= hospitalToday)
      ) {
        if (
          !activeTodayAssignment ||
          row.effective_from > activeTodayAssignment.effective_from ||
          (row.effective_from === activeTodayAssignment.effective_from &&
            row.id > activeTodayAssignment.id)
        ) {
          activeTodayAssignment = row;
        }
      }
    }

    /*
     * Keep employees.shift_id synchronized strictly with the assignment
     * effective on today's Asia/Kolkata date.
     */
    if (activeTodayAssignment) {
      await client.query(
        `
        UPDATE employees
        SET shift_id = $1
        WHERE id = $2
        `,
        [activeTodayAssignment.shift_id, employee_id]
      );
    }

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

    const hospitalToday = getHospitalTodayIsoDate();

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
      AND esa.effective_from <= $2::date
      AND (
        esa.effective_to IS NULL
        OR esa.effective_to >= $2::date
      )
      ORDER BY esa.effective_from DESC, esa.id DESC
      LIMIT 1
      `,
      [parsedRequestedEmployeeId, hospitalToday]
    );

    res.status(200).json({
      success: true,
      data: result.rows[0] ?? null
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