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

const EMPLOYMENT_FIELDS = [
  "uan_number",
  "pan_number",
  "aadhaar_number",
  "pf_number",
  "pf_joining_date",
  "esi_number",
] as const;

function collectEmploymentFields(body: unknown): string[] {
  const b = body as Record<string, unknown>;
  return EMPLOYMENT_FIELDS.filter((key) => b[key] !== undefined);
}

function validateEmploymentBody(body: unknown):
  | {
      valid: true;
      data: {
        uan_number: string | null;
        pan_number: string | null;
        aadhaar_number: string | null;
        pf_number: string | null;
        pf_joining_date: string | null;
        esi_number: string | null;
      };
    }
  | { valid: false; message: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, message: "Invalid request body" };
  }

  const b = body as Record<string, unknown>;
  const uan = parseOptionalTrimmedString(b.uan_number);
  const pan = parseOptionalTrimmedString(b.pan_number);
  const aadhaar = parseOptionalTrimmedString(b.aadhaar_number);
  const pf = parseOptionalTrimmedString(b.pf_number);
  const pfJoiningDate = parseOptionalTrimmedString(b.pf_joining_date);
  const esi = parseOptionalTrimmedString(b.esi_number);

  if (!uan.valid || !pan.valid || !aadhaar.valid || !pf.valid || !pfJoiningDate.valid || !esi.valid) {
    return { valid: false, message: "Invalid string field in employment details" };
  }

  if (pfJoiningDate.value && !isValidIsoDate(pfJoiningDate.value)) {
    return { valid: false, message: "Invalid pf_joining_date: expected YYYY-MM-DD" };
  }

  return {
    valid: true,
    data: {
      uan_number: uan.value,
      pan_number: pan.value,
      aadhaar_number: aadhaar.value,
      pf_number: pf.value,
      pf_joining_date: pfJoiningDate.value,
      esi_number: esi.value,
    },
  };
}

export const createEmploymentDetails = async (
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

    const validated = validateEmploymentBody(req.body);
    if (!validated.valid) {
      res.status(400).json({ success: false, message: validated.message });
      return;
    }

    const d = validated.data;
    client = await pool.connect();
    await client.query("BEGIN");
    transactionStarted = true;

    const result = await client.query(
      `
      INSERT INTO employee_employment_details
      (
        employee_id,
        uan_number,
        pan_number,
        aadhaar_number,
        pf_number,
        pf_joining_date,
        esi_number
      )
      VALUES
      ($1,$2,$3,$4,$5,$6,$7)
      RETURNING *
      `,
      [
        employeeId,
        d.uan_number,
        d.pan_number,
        d.aadhaar_number,
        d.pf_number,
        d.pf_joining_date,
        d.esi_number,
      ]
    );

    const savedRow = result.rows[0];
    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "CREATE",
      module: "EMPLOYEE_EMPLOYMENT",
      recordId: Number(savedRow.id),
      details: {
        employee_id: employeeId,
        updated_fields: collectEmploymentFields(req.body),
      },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(201).json({
      success: true,
      data: savedRow,
    });

  } catch (error: any) {
    if (transactionStarted && client) {
      await client.query("ROLLBACK").catch((rollbackErr: unknown) => {
        console.error("Employment details creation rollback failed:", rollbackErr);
      });
    }
    console.error(error);

    if (error?.code === "23503") {
      res.status(404).json({ success: false, message: "Employee not found" });
      return;
    }

    res.status(500).json({
      success: false,
      message:
        "Failed to create employment details",
    });
  } finally {
    if (client) {
      client.release();
    }
  }
};

export const getEmploymentDetails = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const employeeId = parsePositiveInteger(req.params.id);
    if (!employeeId) {
      res.status(400).json({ success: false, message: "Invalid employee ID" });
      return;
    }

    const result = await pool.query(
      `
      SELECT *
      FROM employee_employment_details
      WHERE employee_id = $1
      `,
      [employeeId]
    );

    res.status(200).json({
      success: true,
      data: result.rows[0],
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message:
        "Failed to fetch employment details",
    });
  }
};

export const updateEmploymentDetails = async (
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

    const validated = validateEmploymentBody(req.body);
    if (!validated.valid) {
      res.status(400).json({ success: false, message: validated.message });
      return;
    }

    const d = validated.data;
    client = await pool.connect();
    await client.query("BEGIN");
    transactionStarted = true;

    const result = await client.query(
      `
      UPDATE employee_employment_details
      SET
        uan_number = $1,
        pan_number = $2,
        aadhaar_number = $3,
        pf_number = $4,
        pf_joining_date = $5,
        esi_number = $6,
        updated_at = CURRENT_TIMESTAMP
      WHERE employee_id = $7
      RETURNING *
      `,
      [
        d.uan_number,
        d.pan_number,
        d.aadhaar_number,
        d.pf_number,
        d.pf_joining_date,
        d.esi_number,
        employeeId,
      ]
    );

    if (result.rowCount === 0 || result.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(404).json({ success: false, message: "Employment details not found" });
      return;
    }

    const savedRow = result.rows[0];
    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "UPDATE",
      module: "EMPLOYEE_EMPLOYMENT",
      recordId: Number(savedRow.id),
      details: {
        employee_id: employeeId,
        updated_fields: collectEmploymentFields(req.body),
      },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(200).json({
      success: true,
      data: savedRow,
    });

  } catch (error) {
    if (transactionStarted && client) {
      await client.query("ROLLBACK").catch((rollbackErr: unknown) => {
        console.error("Employment details update rollback failed:", rollbackErr);
      });
    }
    console.error(error);

    res.status(500).json({
      success: false,
      message:
        "Failed to update employment details",
    });
  } finally {
    if (client) {
      client.release();
    }
  }
};