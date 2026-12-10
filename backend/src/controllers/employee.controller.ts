import { Request, Response } from "express";
import { PoolClient } from "pg";
import pool from "../config/db";
import { AuthRequest } from "../middleware/auth.middleware";
import { insertAuditLogInTransaction } from "../services/audit.service";
import {
  isValidEmail,
  isValidIsoDate,
  parseOptionalTrimmedString,
  parsePositiveInteger,
} from "../utils/validation";

const ALLOWED_EMPLOYEE_STATUSES = new Set(["ACTIVE", "INACTIVE"]);

const CREATE_EMPLOYEE_FIELDS = [
  "employee_code",
  "full_name",
  "email",
  "phone",
  "department_id",
  "designation",
  "joining_date",
  "leaving_date",
  "joining_letter_url",
  "status",
] as const;

const UPDATE_EMPLOYEE_FIELDS = [
  "full_name",
  "email",
  "phone",
  "department_id",
  "designation",
  "joining_date",
  "leaving_date",
  "joining_letter_url",
  "status",
] as const;

function collectAllowedFields(
  body: Record<string, unknown>,
  allowlist: readonly string[]
): string[] {
  return allowlist.filter((key) => body[key] !== undefined);
}

export const createEmployee = async (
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
      employee_code,
      full_name,
      email,
      phone,
      department_id,
      designation,
      joining_date,
      leaving_date,
      joining_letter_url,
      status,
    } = body as Record<string, unknown>;

    if (typeof employee_code !== "string" || employee_code.trim().length === 0) {
      res.status(400).json({ success: false, message: "employee_code is required" });
      return;
    }

    if (typeof full_name !== "string" || full_name.trim().length === 0) {
      res.status(400).json({ success: false, message: "full_name is required" });
      return;
    }

    const parsedEmail = parseOptionalTrimmedString(email);
    if (!parsedEmail.valid || (parsedEmail.value && !isValidEmail(parsedEmail.value))) {
      res.status(400).json({ success: false, message: "Invalid email address" });
      return;
    }

    const parsedPhone = parseOptionalTrimmedString(phone);
    if (!parsedPhone.valid || (parsedPhone.value && !/^[+\d\s()-]{6,20}$/.test(parsedPhone.value))) {
      res.status(400).json({ success: false, message: "Invalid phone number" });
      return;
    }

    let parsedDepartmentId: number | null = null;
    if (department_id !== undefined && department_id !== null && department_id !== "") {
      parsedDepartmentId = parsePositiveInteger(department_id);
      if (!parsedDepartmentId) {
        res.status(400).json({ success: false, message: "Invalid department_id" });
        return;
      }
    }

    const parsedDesignation = parseOptionalTrimmedString(designation);
    if (!parsedDesignation.valid) {
      res.status(400).json({ success: false, message: "Invalid designation" });
      return;
    }

    const parsedJoiningDate = parseOptionalTrimmedString(joining_date);
    if (!parsedJoiningDate.valid || (parsedJoiningDate.value && !isValidIsoDate(parsedJoiningDate.value))) {
      res.status(400).json({ success: false, message: "Invalid joining_date: expected YYYY-MM-DD" });
      return;
    }

    const parsedLeavingDate = parseOptionalTrimmedString(leaving_date);
    if (!parsedLeavingDate.valid || (parsedLeavingDate.value && !isValidIsoDate(parsedLeavingDate.value))) {
      res.status(400).json({ success: false, message: "Invalid leaving_date: expected YYYY-MM-DD" });
      return;
    }

    const parsedJoiningLetterUrl = parseOptionalTrimmedString(joining_letter_url);
    if (!parsedJoiningLetterUrl.valid) {
      res.status(400).json({ success: false, message: "Invalid joining_letter_url" });
      return;
    }

    let normalizedStatus = "ACTIVE";
    if (status !== undefined && status !== null && status !== "") {
      if (typeof status !== "string" || !ALLOWED_EMPLOYEE_STATUSES.has(status)) {
        res.status(400).json({ success: false, message: "Invalid status: must be ACTIVE or INACTIVE" });
        return;
      }
      normalizedStatus = status;
    }

    client = await pool.connect();
    await client.query("BEGIN");
    transactionStarted = true;

    const result = await client.query(
      `
      INSERT INTO employees
(
  employee_code,
  full_name,
  email,
  phone,
  department_id,
  designation,
  joining_date,
  leaving_date,
  joining_letter_url,
  status
)
VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      RETURNING *
      `,
      [
  employee_code.trim(),
  full_name.trim(),
  parsedEmail.value,
  parsedPhone.value,
  parsedDepartmentId,
  parsedDesignation.value,
  parsedJoiningDate.value,
  parsedLeavingDate.value,
  parsedJoiningLetterUrl.value,
  normalizedStatus,
]
    );

    const createdEmployee = result.rows[0];
    const employeeId = Number(createdEmployee.id);

    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "CREATE",
      module: "EMPLOYEES",
      recordId: employeeId,
      details: {
        employee_id: employeeId,
        updated_fields: collectAllowedFields(
          body as Record<string, unknown>,
          CREATE_EMPLOYEE_FIELDS
        ),
      },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(201).json({
      success: true,
      data: createdEmployee,
    });
  } catch (error: any) {
  if (transactionStarted && client) {
    await client.query("ROLLBACK").catch((rollbackErr: unknown) => {
      console.error("Employee creation rollback failed:", rollbackErr);
    });
  }

  console.error(error);

 if (error.code === "23505") {

  if (
    error.constraint ===
    "employees_employee_code_key"
  ) {

    res.status(400).json({
      success: false,
      message:
        "Employee Code already exists",
    });

    return;
  }

  if (
  error.constraint ===
  "unique_phone"
) {

    res.status(400).json({
      success: false,
      message:
        "Phone number already exists",
    });

    return;
  }

  if (
  error.constraint ===
  "employees_email_key"
) {

  res.status(400).json({
    success: false,
    message:
      "Email address already exists. Please use a different email.",
  });

  return;
 }
}

  res.status(500).json({
    success: false,
    message:
      "Failed to create employee",
  });
} finally {
  if (client) {
    client.release();
  }
}
};

export const getEmployees = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const result = await pool.query(`
  SELECT
    e.id,
    e.employee_code,
    e.full_name,
    e.email,
    e.phone,
    e.designation,
    e.joining_date,
    e.leaving_date,
    e.joining_letter_url,
    e.status,
    e.department_id,
    e.shift_id,
    d.name AS department_name,
    s.shift_name
  FROM employees e
  LEFT JOIN departments d
    ON e.department_id = d.id
  LEFT JOIN shifts s
    ON e.shift_id = s.id
  ORDER BY e.id DESC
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
      message: "Failed to fetch employees",
    });
  }
};

export const getEmployeeById = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const { id } = req.params;

    const result = await pool.query(
      `
      SELECT
        e.*,
        d.name AS department_name
      FROM employees e
      LEFT JOIN departments d
      ON e.department_id = d.id
      WHERE e.id = $1
      `,
      [id]
    );

    if (result.rows.length === 0) {
      res.status(404).json({
        success: false,
        message: "Employee not found"
      });
      return;
    }

    res.status(200).json({
      success: true,
      data: result.rows[0]
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Failed to fetch employee"
    });
  }
};

export const updateEmployee = async (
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

    const employeeId = parsePositiveInteger(req.params.id);
    if (!employeeId) {
      res.status(400).json({ success: false, message: "Invalid employee ID" });
      return;
    }

    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      res.status(400).json({ success: false, message: "Invalid request body" });
      return;
    }

    const {
      full_name,
      email,
      phone,
      department_id,
      designation,
      joining_date,
      leaving_date,
      joining_letter_url,
      status,
    } = body as Record<string, unknown>;

    if (typeof full_name !== "string" || full_name.trim().length === 0) {
      res.status(400).json({ success: false, message: "full_name is required" });
      return;
    }

    const parsedEmail = parseOptionalTrimmedString(email);
    if (!parsedEmail.valid || (parsedEmail.value && !isValidEmail(parsedEmail.value))) {
      res.status(400).json({ success: false, message: "Invalid email address" });
      return;
    }

    const parsedPhone = parseOptionalTrimmedString(phone);
    if (!parsedPhone.valid || (parsedPhone.value && !/^[+\d\s()-]{6,20}$/.test(parsedPhone.value))) {
      res.status(400).json({ success: false, message: "Invalid phone number" });
      return;
    }

    let parsedDepartmentId: number | null = null;
    if (department_id !== undefined && department_id !== null && department_id !== "") {
      parsedDepartmentId = parsePositiveInteger(department_id);
      if (!parsedDepartmentId) {
        res.status(400).json({ success: false, message: "Invalid department_id" });
        return;
      }
    }

    const parsedDesignation = parseOptionalTrimmedString(designation);
    if (!parsedDesignation.valid) {
      res.status(400).json({ success: false, message: "Invalid designation" });
      return;
    }

    const parsedJoiningDate = parseOptionalTrimmedString(joining_date);
    if (!parsedJoiningDate.valid || (parsedJoiningDate.value && !isValidIsoDate(parsedJoiningDate.value))) {
      res.status(400).json({ success: false, message: "Invalid joining_date: expected YYYY-MM-DD" });
      return;
    }

    const parsedLeavingDate = parseOptionalTrimmedString(leaving_date);
    if (!parsedLeavingDate.valid || (parsedLeavingDate.value && !isValidIsoDate(parsedLeavingDate.value))) {
      res.status(400).json({ success: false, message: "Invalid leaving_date: expected YYYY-MM-DD" });
      return;
    }

    const parsedJoiningLetterUrl = parseOptionalTrimmedString(joining_letter_url);
    if (!parsedJoiningLetterUrl.valid) {
      res.status(400).json({ success: false, message: "Invalid joining_letter_url" });
      return;
    }

    if (typeof status !== "string" || !ALLOWED_EMPLOYEE_STATUSES.has(status)) {
      res.status(400).json({ success: false, message: "Invalid status: must be ACTIVE or INACTIVE" });
      return;
    }

    client = await pool.connect();
    await client.query("BEGIN");
    transactionStarted = true;

    const result = await client.query(
  `
  UPDATE employees
SET
  full_name = $1,
  email = $2,
  phone = $3,
  department_id = $4,
  designation = $5,
  joining_date = $6,
  leaving_date = $7,
  joining_letter_url = $8,
  status = $9,
  updated_at = CURRENT_TIMESTAMP
WHERE id = $10

  RETURNING *
  `,
  [
  full_name.trim(),
  parsedEmail.value,
  parsedPhone.value,
  parsedDepartmentId,
  parsedDesignation.value,
  parsedJoiningDate.value,
  parsedLeavingDate.value,
  parsedJoiningLetterUrl.value,
  status,
  employeeId,
]
);

    if (result.rowCount === 0 || result.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(404).json({
        success: false,
        message: "Employee not found",
      });
      return;
    }

    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "UPDATE",
      module: "EMPLOYEES",
      recordId: employeeId,
      details: {
        employee_id: employeeId,
        updated_fields: collectAllowedFields(
          body as Record<string, unknown>,
          UPDATE_EMPLOYEE_FIELDS
        ),
      },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(200).json({
      success: true,
      data: result.rows[0]
    });

  } catch (error: any) {
  if (transactionStarted && client) {
    await client.query("ROLLBACK").catch((rollbackErr: unknown) => {
      console.error("Employee update rollback failed:", rollbackErr);
    });
  }

  console.error(error);

  if (error.code === "23505") {

    if (
  error.constraint ===
  "unique_phone"
) {

      res.status(400).json({
  success: false,
  message:
    "This mobile number is already assigned to another staff member. Please enter a different mobile number.",
});

      return;
    }

    if (
  error.constraint ===
  "employees_email_key"
) {

  res.status(400).json({
    success: false,
    message:
      "Email address already exists. Please use a different email.",
  });

  return;
  }
}

  res.status(500).json({
    success: false,
    message:
      "Failed to update employee",
  });
} finally {
  if (client) {
    client.release();
  }
}
};

export const deleteEmployee = async (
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

    const employeeId = parsePositiveInteger(req.params.id);
    if (!employeeId) {
      res.status(400).json({
        success: false,
        message: "Invalid employee ID",
      });
      return;
    }

    client = await pool.connect();
    await client.query("BEGIN");
    transactionStarted = true;

    const result = await client.query(
      `
      DELETE FROM employees
      WHERE id = $1
      RETURNING id
      `,
      [employeeId]
    );

    if (result.rowCount === 0 || result.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(404).json({
        success: false,
        message: "Employee not found",
      });
      return;
    }

    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "DELETE",
      module: "EMPLOYEES",
      recordId: employeeId,
      details: {
        employee_id: employeeId,
      },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(200).json({
      success: true,
      message: "Employee deleted successfully"
    });

  } catch (error: any) {
    if (transactionStarted && client) {
      await client.query("ROLLBACK").catch((rollbackErr: unknown) => {
        console.error("Employee deletion rollback failed:", rollbackErr);
      });
    }
    console.error(error);

    if (error?.code === "23503") {
      res.status(409).json({
        success: false,
        message: "Cannot delete employee with existing attendance, shift, or payroll records",
      });
      return;
    }

    res.status(500).json({
      success: false,
      message: "Failed to delete employee"
    });
  } finally {
    if (client) {
      client.release();
    }
  }
};