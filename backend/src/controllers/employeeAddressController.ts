import { Request, Response } from "express";
import { PoolClient } from "pg";
import pool from "../config/db";
import { AuthRequest } from "../middleware/auth.middleware";
import { insertAuditLogInTransaction } from "../services/audit.service";
import { parseOptionalTrimmedString, parsePositiveInteger } from "../utils/validation";

const ALLOWED_ADDRESS_TYPES = new Set(["CURRENT", "PERMANENT"]);

const ADDRESS_FIELDS = [
  "address_type",
  "address_line1",
  "address_line2",
  "city",
  "state",
  "pincode",
] as const;

function collectAddressFields(body: unknown): string[] {
  const b = body as Record<string, unknown>;
  return ADDRESS_FIELDS.filter((key) => b[key] !== undefined);
}

function validateAddressBody(body: unknown):
  | {
      valid: true;
      data: {
        address_type: string;
        address_line1: string | null;
        address_line2: string | null;
        city: string | null;
        state: string | null;
        pincode: string | null;
      };
    }
  | { valid: false; message: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, message: "Invalid request body" };
  }

  const b = body as Record<string, unknown>;
  if (typeof b.address_type !== "string" || !ALLOWED_ADDRESS_TYPES.has(b.address_type)) {
    return { valid: false, message: "address_type must be CURRENT or PERMANENT" };
  }

  const line1 = parseOptionalTrimmedString(b.address_line1);
  const line2 = parseOptionalTrimmedString(b.address_line2);
  const city = parseOptionalTrimmedString(b.city);
  const state = parseOptionalTrimmedString(b.state);
  const pincode = parseOptionalTrimmedString(b.pincode);

  if (!line1.valid || !line2.valid || !city.valid || !state.valid || !pincode.valid) {
    return { valid: false, message: "Invalid string field in address details" };
  }

  return {
    valid: true,
    data: {
      address_type: b.address_type,
      address_line1: line1.value,
      address_line2: line2.value,
      city: city.value,
      state: state.value,
      pincode: pincode.value,
    },
  };
}

export const createAddress = async (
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

    const validated = validateAddressBody(req.body);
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
      INSERT INTO employee_addresses
      (
        employee_id,
        address_type,
        address_line1,
        address_line2,
        city,
        state,
        pincode
      )
      VALUES
      ($1,$2,$3,$4,$5,$6,$7)
      RETURNING *
      `,
      [
        employeeId,
        d.address_type,
        d.address_line1,
        d.address_line2,
        d.city,
        d.state,
        d.pincode,
      ]
    );

    const savedRow = result.rows[0];
    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "CREATE",
      module: "EMPLOYEE_ADDRESS",
      recordId: Number(savedRow.id),
      details: {
        employee_id: employeeId,
        address_type: d.address_type,
        updated_fields: collectAddressFields(req.body),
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
        console.error("Address creation rollback failed:", rollbackErr);
      });
    }
    console.error(error);

    if (error?.code === "23503") {
      res.status(404).json({ success: false, message: "Employee not found" });
      return;
    }

    res.status(500).json({
      success: false,
      message: "Failed to create address",
    });
  } finally {
    if (client) {
      client.release();
    }
  }
};

export const getAddress = async (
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
      FROM employee_addresses
      WHERE employee_id = $1
      ORDER BY id
      `,
      [employeeId]
    );

    res.status(200).json({
      success: true,
      data: result.rows,
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Failed to fetch address",
    });
  }
};

export const updateAddress = async (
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

    const validated = validateAddressBody(req.body);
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
      UPDATE employee_addresses
      SET
        address_line1 = $1,
        address_line2 = $2,
        city = $3,
        state = $4,
        pincode = $5
      WHERE
        employee_id = $6
        AND address_type = $7
      RETURNING *
      `,
      [
        d.address_line1,
        d.address_line2,
        d.city,
        d.state,
        d.pincode,
        employeeId,
        d.address_type,
      ]
    );

    if (result.rowCount === 0 || result.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(404).json({ success: false, message: "Address not found" });
      return;
    }

    const savedRow = result.rows[0];
    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "UPDATE",
      module: "EMPLOYEE_ADDRESS",
      recordId: Number(savedRow.id),
      details: {
        employee_id: employeeId,
        address_type: d.address_type,
        updated_fields: collectAddressFields(req.body),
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
        console.error("Address update rollback failed:", rollbackErr);
      });
    }
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Failed to update address",
    });
  } finally {
    if (client) {
      client.release();
    }
  }
};