import { Request, Response } from "express";
import { PoolClient } from "pg";
import pool from "../config/db";
import { AuthRequest } from "../middleware/auth.middleware";
import { insertAuditLogInTransaction } from "../services/audit.service";
import {
  isValidIsoDate,
  parseOptionalTrimmedString,
  parsePositiveInteger,
} from "../utils/validation";

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

function subtractOneDay(isoDate: string): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day - 1));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getHospitalTodayIsoDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
  }).format(now);
}

export function normalizeIsoDateString(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
    }).format(value);
  }
  const str = String(value).trim();
  return str.length >= 10 ? str.slice(0, 10) : null;
}

function getPgErrorCode(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code ?? "")
    : "";
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "");
}

export const getEmployeeCategories = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const rawActiveOnly = req.query?.active_only;
    const rawPage = req.query?.page;
    const rawLimit = req.query?.limit;

    let activeOnly: boolean | undefined;
    if (rawActiveOnly !== undefined) {
      if (rawActiveOnly === "true") {
        activeOnly = true;
      } else if (rawActiveOnly === "false") {
        activeOnly = false;
      } else {
        res.status(400).json({
          success: false,
          message: "active_only must be 'true' or 'false'",
        });
        return;
      }
    }

    let page = DEFAULT_PAGE;
    if (rawPage !== undefined) {
      const parsedPage = parsePositiveInteger(rawPage);
      if (!parsedPage) {
        res.status(400).json({
          success: false,
          message: "page must be a positive integer",
        });
        return;
      }
      page = parsedPage;
    }

    let limit = DEFAULT_LIMIT;
    if (rawLimit !== undefined) {
      const parsedLimit = parsePositiveInteger(rawLimit);
      if (!parsedLimit || parsedLimit > MAX_LIMIT) {
        res.status(400).json({
          success: false,
          message: `limit must be a positive integer between 1 and ${MAX_LIMIT}`,
        });
        return;
      }
      limit = parsedLimit;
    }

    const conditions: string[] = [];
    const filterValues: unknown[] = [];

    if (activeOnly !== undefined) {
      filterValues.push(activeOnly);
      conditions.push(`is_active = $${filterValues.length}`);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const countResult = await pool.query(
      `
      SELECT COUNT(*)::int AS total
      FROM employee_categories
      ${whereClause}
      `,
      filterValues
    );

    const total = Number(countResult.rows[0]?.total ?? 0);
    const offset = (page - 1) * limit;
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    const dataValues = [...filterValues, limit, offset];
    const limitIdx = filterValues.length + 1;
    const offsetIdx = filterValues.length + 2;

    const result = await pool.query(
      `
      SELECT
        id,
        code,
        name,
        description,
        is_overtime_eligible,
        is_active,
        created_at,
        updated_at
      FROM employee_categories
      ${whereClause}
      ORDER BY name ASC, id ASC
      LIMIT $${limitIdx} OFFSET $${offsetIdx}
      `,
      dataValues
    );

    res.status(200).json({
      success: true,
      count: result.rows.length,
      data: result.rows,
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
    });
  } catch (error) {
    console.error("Failed to fetch employee categories:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch employee categories",
    });
  }
};

export const createEmployeeCategory = async (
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
      code: rawCode,
      name: rawName,
      description: rawDescription,
      is_overtime_eligible: rawOvertimeEligible,
      is_active: rawIsActive,
    } = body as Record<string, unknown>;

    if (typeof rawCode !== "string" || rawCode.trim().length === 0) {
      res.status(400).json({ success: false, message: "code is required" });
      return;
    }
    const code = rawCode.trim();
    if (code.length > 50) {
      res.status(400).json({ success: false, message: "code must not exceed 50 characters" });
      return;
    }

    if (typeof rawName !== "string" || rawName.trim().length === 0) {
      res.status(400).json({ success: false, message: "name is required" });
      return;
    }
    const name = rawName.trim();
    if (name.length > 100) {
      res.status(400).json({ success: false, message: "name must not exceed 100 characters" });
      return;
    }

    let description: string | null = null;
    if (rawDescription !== undefined && rawDescription !== null) {
      const parsedDesc = parseOptionalTrimmedString(rawDescription);
      if (!parsedDesc.valid) {
        res.status(400).json({ success: false, message: "description must be a string or null" });
        return;
      }
      description = parsedDesc.value;
    }

    let isOvertimeEligible = false;
    if (rawOvertimeEligible !== undefined) {
      if (typeof rawOvertimeEligible !== "boolean") {
        res.status(400).json({ success: false, message: "is_overtime_eligible must be a boolean" });
        return;
      }
      isOvertimeEligible = rawOvertimeEligible;
    }

    let isActive = true;
    if (rawIsActive !== undefined) {
      if (typeof rawIsActive !== "boolean") {
        res.status(400).json({ success: false, message: "is_active must be a boolean" });
        return;
      }
      isActive = rawIsActive;
    }

    client = await pool.connect();
    await client.query("BEGIN");
    transactionStarted = true;

    const result = await client.query(
      `
      INSERT INTO employee_categories
      (
        code,
        name,
        description,
        is_overtime_eligible,
        is_active
      )
      VALUES ($1, $2, $3, $4, $5)
      RETURNING *
      `,
      [code, name, description, isOvertimeEligible, isActive]
    );

    const createdCategory = result.rows[0];

    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "CREATE",
      module: "EMPLOYEE_CATEGORIES",
      recordId: Number(createdCategory.id),
      details: {
        code: createdCategory.code,
        is_overtime_eligible: Boolean(createdCategory.is_overtime_eligible),
        is_active: Boolean(createdCategory.is_active),
      },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(201).json({
      success: true,
      data: createdCategory,
    });
  } catch (error: unknown) {
    if (transactionStarted && client) {
      await client.query("ROLLBACK").catch((rollbackErr: unknown) => {
        console.error("Category creation rollback failed:", rollbackErr);
      });
    }
    console.error("Failed to create employee category:", error);

    if (getPgErrorCode(error) === "23505") {
      res.status(409).json({
        success: false,
        message: "Category code already exists",
      });
      return;
    }

    res.status(500).json({
      success: false,
      message: "Failed to create employee category",
    });
  } finally {
    if (client) {
      client.release();
    }
  }
};

export const updateEmployeeCategory = async (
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

    const categoryId = parsePositiveInteger(req.params.id);
    if (!categoryId) {
      res.status(400).json({ success: false, message: "Invalid category ID" });
      return;
    }

    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      res.status(400).json({ success: false, message: "Invalid request body" });
      return;
    }

    const record = body as Record<string, unknown>;

    if (record.is_overtime_eligible !== undefined) {
      res.status(400).json({
        success: false,
        message:
          "is_overtime_eligible cannot be modified on an existing category. Create a new category version instead.",
      });
      return;
    }

    const setClauses: string[] = [];
    const values: unknown[] = [];
    const updatedFields: string[] = [];

    if (record.name !== undefined) {
      if (typeof record.name !== "string" || record.name.trim().length === 0) {
        res.status(400).json({ success: false, message: "name must be a non-empty string" });
        return;
      }
      const trimmedName = record.name.trim();
      if (trimmedName.length > 100) {
        res.status(400).json({ success: false, message: "name must not exceed 100 characters" });
        return;
      }
      values.push(trimmedName);
      setClauses.push(`name = $${values.length}`);
      updatedFields.push("name");
    }

    if (record.description !== undefined) {
      if (record.description === null) {
        values.push(null);
      } else {
        const parsedDesc = parseOptionalTrimmedString(record.description);
        if (!parsedDesc.valid) {
          res.status(400).json({ success: false, message: "description must be a string or null" });
          return;
        }
        values.push(parsedDesc.value);
      }
      setClauses.push(`description = $${values.length}`);
      updatedFields.push("description");
    }

    let requestedIsActive: boolean | undefined;
    if (record.is_active !== undefined) {
      if (typeof record.is_active !== "boolean") {
        res.status(400).json({ success: false, message: "is_active must be a boolean" });
        return;
      }
      requestedIsActive = record.is_active;
      values.push(record.is_active);
      setClauses.push(`is_active = $${values.length}`);
      updatedFields.push("is_active");
    }

    if (updatedFields.length === 0) {
      res.status(400).json({
        success: false,
        message: "At least one updatable field (name, description, is_active) is required",
      });
      return;
    }

    client = await pool.connect();
    await client.query("BEGIN");
    transactionStarted = true;

    const existingRes = await client.query(
      `
      SELECT id, is_active
      FROM employee_categories
      WHERE id = $1
      FOR UPDATE
      `,
      [categoryId]
    );

    if (existingRes.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(404).json({ success: false, message: "Employee category not found" });
      return;
    }

    const existingCategory = existingRes.rows[0];
    values.push(categoryId);
    const idParamIdx = values.length;

    const updateRes = await client.query(
      `
      UPDATE employee_categories
      SET ${setClauses.join(", ")},
          updated_at = NOW()
      WHERE id = $${idParamIdx}
      RETURNING *
      `,
      values
    );

    const updatedCategory = updateRes.rows[0];
    const isDeactivation =
      Boolean(existingCategory.is_active) && requestedIsActive === false;

    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: isDeactivation ? "DEACTIVATE" : "UPDATE",
      module: "EMPLOYEE_CATEGORIES",
      recordId: Number(updatedCategory.id),
      details: {
        updated_fields: updatedFields,
        is_active: Boolean(updatedCategory.is_active),
      },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(200).json({
      success: true,
      data: updatedCategory,
    });
  } catch (error) {
    if (transactionStarted && client) {
      await client.query("ROLLBACK").catch((rollbackErr: unknown) => {
        console.error("Category update rollback failed:", rollbackErr);
      });
    }
    console.error("Failed to update employee category:", error);
    res.status(500).json({
      success: false,
      message: "Failed to update employee category",
    });
  } finally {
    if (client) {
      client.release();
    }
  }
};

export const getUnassignedEmployees = async (
  _req: Request,
  res: Response
): Promise<void> => {
  try {
    const result = await pool.query(
      `
      SELECT *
      FROM v_unassigned_employee_categories
      ORDER BY full_name ASC, employee_id ASC
      `
    );

    res.status(200).json({
      success: true,
      count: result.rows.length,
      data: result.rows,
    });
  } catch (error) {
    console.error("Failed to fetch unassigned employees:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch unassigned employees",
    });
  }
};

export const getEmployeeCategoryAssignments = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const employeeId = parsePositiveInteger(req.params.employeeId);
    if (!employeeId) {
      res.status(400).json({ success: false, message: "Invalid employee ID" });
      return;
    }

    const result = await pool.query(
      `
      SELECT
        eca.id,
        eca.employee_id,
        eca.category_id,
        eca.effective_from::text AS effective_from,
        eca.effective_to::text AS effective_to,
        eca.assigned_by,
        eca.created_at,
        ec.code AS category_code,
        ec.name AS category_name,
        ec.is_overtime_eligible,
        ec.is_active AS category_is_active,
        (NOW() AT TIME ZONE 'Asia/Kolkata')::date::text AS current_date
      FROM employee_category_assignments eca
      JOIN employee_categories ec
        ON ec.id = eca.category_id
      WHERE eca.employee_id = $1
      ORDER BY eca.effective_from DESC, eca.id DESC
      `,
      [employeeId]
    );

    const assignments = result.rows;
    const dbToday =
      normalizeIsoDateString(assignments[0]?.current_date) ||
      getHospitalTodayIsoDate();

    let current: unknown = null;
    const future: unknown[] = [];
    const historical: unknown[] = [];

    for (const row of assignments) {
      const from = normalizeIsoDateString(row.effective_from)!;
      const to = normalizeIsoDateString(row.effective_to);

      if (from > dbToday) {
        future.push(row);
      } else if (to !== null && to < dbToday) {
        historical.push(row);
      } else if (!current) {
        current = row;
      } else {
        historical.push(row);
      }
    }

    res.status(200).json({
      success: true,
      data: {
        current,
        future,
        historical,
        assignments,
      },
    });
  } catch (error) {
    console.error("Failed to fetch employee category assignments:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch employee category assignments",
    });
  }
};

export const assignEmployeeCategory = async (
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
      employee_id: rawEmployeeId,
      category_id: rawCategoryId,
      effective_from: rawEffectiveFrom,
      effective_to: rawEffectiveTo,
    } = body as Record<string, unknown>;

    const employee_id = parsePositiveInteger(rawEmployeeId);
    const category_id = parsePositiveInteger(rawCategoryId);

    if (!employee_id || !category_id || !isValidIsoDate(rawEffectiveFrom)) {
      res.status(400).json({
        success: false,
        message: "Valid employee_id, category_id and effective_from (YYYY-MM-DD) are required",
      });
      return;
    }
    const effective_from = rawEffectiveFrom.trim();

    let requestedEffectiveTo: string | null | undefined;
    if (rawEffectiveTo !== undefined && rawEffectiveTo !== null && rawEffectiveTo !== "") {
      if (!isValidIsoDate(rawEffectiveTo)) {
        res.status(400).json({
          success: false,
          message: "effective_to must be a valid YYYY-MM-DD date",
        });
        return;
      }
      requestedEffectiveTo = rawEffectiveTo.trim();
      if (requestedEffectiveTo < effective_from) {
        res.status(400).json({
          success: false,
          message: "effective_to cannot be earlier than effective_from",
        });
        return;
      }
    }

    client = await pool.connect();
    await client.query("BEGIN");
    transactionStarted = true;

    const employeeRes = await client.query(
      `
      SELECT id
      FROM employees
      WHERE id = $1
      FOR UPDATE
      `,
      [employee_id]
    );

    if (employeeRes.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(404).json({ success: false, message: "Employee not found" });
      return;
    }

    const categoryRes = await client.query(
      `
      SELECT id, is_active
      FROM employee_categories
      WHERE id = $1
      `,
      [category_id]
    );

    if (categoryRes.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(404).json({ success: false, message: "Employee category not found" });
      return;
    }

    if (!categoryRes.rows[0].is_active) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(400).json({
        success: false,
        message: "Cannot assign an inactive employee category",
      });
      return;
    }

    const currentDateRes = await client.query(
      `SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date::text AS current_date`
    );
    const dbCurrentDate = normalizeIsoDateString(currentDateRes.rows[0]?.current_date)!;

    if (effective_from < dbCurrentDate) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(400).json({
        success: false,
        message:
          "Backdated historical category assignments are not permitted; effective_from must be on or after the current date.",
      });
      return;
    }

    const existingAssignmentsRes = await client.query(
      `
      SELECT
        id,
        category_id,
        effective_from::text AS effective_from,
        effective_to::text AS effective_to
      FROM employee_category_assignments
      WHERE employee_id = $1
      ORDER BY effective_from ASC, id ASC
      FOR UPDATE
      `,
      [employee_id]
    );

    const existingAssignments = existingAssignmentsRes.rows.map((row) => ({
      id: Number(row.id),
      category_id: Number(row.category_id),
      effective_from: normalizeIsoDateString(row.effective_from)!,
      effective_to: normalizeIsoDateString(row.effective_to),
    }));

    if (existingAssignments.some((row) => row.effective_from === effective_from)) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(409).json({
        success: false,
        message: "An employee category assignment already exists for this effective date.",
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

    if (
      requestedEffectiveTo &&
      nextAssignment &&
      requestedEffectiveTo >= nextAssignment.effective_from
    ) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(409).json({
        success: false,
        message: "Proposed category assignment overlaps an existing future assignment.",
      });
      return;
    }

    const resolvedEffectiveTo =
      requestedEffectiveTo ??
      (nextAssignment ? subtractOneDay(nextAssignment.effective_from) : null);

    if (
      prevAssignment &&
      (prevAssignment.effective_to === null ||
        prevAssignment.effective_to >= effective_from)
    ) {
      if (
        prevAssignment.effective_to !== null &&
        prevAssignment.effective_to < dbCurrentDate
      ) {
        await client.query("ROLLBACK");
        transactionStarted = false;
        res.status(409).json({
          success: false,
          message: "Cannot modify an expired historical category assignment.",
        });
        return;
      }

      const cappedPrevEnd = subtractOneDay(effective_from);
      await client.query(
        `
        UPDATE employee_category_assignments
        SET effective_to = $1::date
        WHERE id = $2
        `,
        [cappedPrevEnd, prevAssignment.id]
      );
    }

    const insertRes = await client.query(
      `
      INSERT INTO employee_category_assignments
      (
        employee_id,
        category_id,
        effective_from,
        effective_to,
        assigned_by
      )
      VALUES ($1, $2, $3::date, $4::date, $5)
      RETURNING
        id,
        employee_id,
        category_id,
        effective_from::text AS effective_from,
        effective_to::text AS effective_to,
        assigned_by,
        created_at
      `,
      [employee_id, category_id, effective_from, resolvedEffectiveTo, adminUserId]
    );

    const createdAssignment = insertRes.rows[0];

    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "ASSIGN",
      module: "EMPLOYEE_CATEGORY_ASSIGNMENTS",
      recordId: Number(createdAssignment.id),
      details: {
        employee_id,
        category_id,
        effective_from,
        effective_to: resolvedEffectiveTo,
      },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(201).json({
      success: true,
      data: createdAssignment,
    });
  } catch (error: unknown) {
    if (transactionStarted && client) {
      await client.query("ROLLBACK").catch((rollbackErr: unknown) => {
        console.error("Category assignment rollback failed:", rollbackErr);
      });
    }
    console.error("Failed to assign employee category:", error);

    if (getPgErrorCode(error) === "23514") {
      const msg = getErrorMessage(error);
      res.status(409).json({
        success: false,
        message: msg.includes("CATEGORY_ASSIGNMENT_IMMUTABLE")
          ? "Historical category assignment is immutable and cannot be modified."
          : "Category assignment overlaps an existing assignment or violates date constraints.",
      });
      return;
    }

    res.status(500).json({
      success: false,
      message: "Failed to assign employee category",
    });
  } finally {
    if (client) {
      client.release();
    }
  }
};
