import { Request, Response } from "express";
import { PoolClient } from "pg";
import pool from "../config/db";
import { AuthRequest } from "../middleware/auth.middleware";
import { insertAuditLogInTransaction } from "../services/audit.service";
import { parseOptionalTrimmedString, parsePositiveInteger } from "../utils/validation";

const BANK_FIELDS = [
  "bank_name",
  "ifsc_code",
  "account_number",
  "account_holder_name",
  "upi_id",
] as const;

function collectBankFields(body: unknown): string[] {
  const b = body as Record<string, unknown>;
  return BANK_FIELDS.filter((key) => b[key] !== undefined);
}

function validateBankBody(body: unknown):
  | {
      valid: true;
      data: {
        bank_name: string | null;
        ifsc_code: string | null;
        account_number: string | null;
        account_holder_name: string | null;
        upi_id: string | null;
      };
    }
  | { valid: false; message: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, message: "Invalid request body" };
  }

  const b = body as Record<string, unknown>;
  const bankName = parseOptionalTrimmedString(b.bank_name);
  const ifscCode = parseOptionalTrimmedString(b.ifsc_code);
  const accountNumber = parseOptionalTrimmedString(b.account_number);
  const accountHolderName = parseOptionalTrimmedString(b.account_holder_name);
  const upiId = parseOptionalTrimmedString(b.upi_id);

  if (
    !bankName.valid ||
    !ifscCode.valid ||
    !accountNumber.valid ||
    !accountHolderName.valid ||
    !upiId.valid
  ) {
    return { valid: false, message: "Invalid string field in bank details" };
  }

  return {
    valid: true,
    data: {
      bank_name: bankName.value,
      ifsc_code: ifscCode.value,
      account_number: accountNumber.value,
      account_holder_name: accountHolderName.value,
      upi_id: upiId.value,
    },
  };
}

export const createBankDetails = async (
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

    const validated = validateBankBody(req.body);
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
      INSERT INTO employee_bank_details
      (
        employee_id,
        bank_name,
        ifsc_code,
        account_number,
        account_holder_name,
        upi_id
      )
      VALUES
      ($1,$2,$3,$4,$5,$6)
      RETURNING *
      `,
      [
        employeeId,
        d.bank_name,
        d.ifsc_code,
        d.account_number,
        d.account_holder_name,
        d.upi_id,
      ]
    );

    const savedRow = result.rows[0];
    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "CREATE",
      module: "EMPLOYEE_BANK",
      recordId: Number(savedRow.id),
      details: {
        employee_id: employeeId,
        updated_fields: collectBankFields(req.body),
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
      await client.query("ROLLBACK").catch(() => {
        console.error("Bank details creation rollback failed");
      });
    }
    console.error("Failed to create bank details");

    if (error?.code === "23503") {
      res.status(404).json({ success: false, message: "Employee not found" });
      return;
    }

    res.status(500).json({
      success: false,
      message:
        "Failed to create bank details",
    });
  } finally {
    if (client) {
      client.release();
    }
  }
};

export const getBankDetails = async (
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
      FROM employee_bank_details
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
        "Failed to fetch bank details",
    });
  }
};

export const updateBankDetails = async (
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

    const validated = validateBankBody(req.body);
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
      UPDATE employee_bank_details
      SET
        bank_name = $1,
        ifsc_code = $2,
        account_number = $3,
        account_holder_name = $4,
        upi_id = $5,
        updated_at = CURRENT_TIMESTAMP
      WHERE employee_id = $6
      RETURNING *
      `,
      [
        d.bank_name,
        d.ifsc_code,
        d.account_number,
        d.account_holder_name,
        d.upi_id,
        employeeId,
      ]
    );

    if (result.rowCount === 0 || result.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(404).json({ success: false, message: "Bank details not found" });
      return;
    }

    const savedRow = result.rows[0];
    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "UPDATE",
      module: "EMPLOYEE_BANK",
      recordId: Number(savedRow.id),
      details: {
        employee_id: employeeId,
        updated_fields: collectBankFields(req.body),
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
      await client.query("ROLLBACK").catch(() => {
        console.error("Bank details update rollback failed");
      });
    }
    console.error("Failed to update bank details");

    res.status(500).json({
      success: false,
      message:
        "Failed to update bank details",
    });
  } finally {
    if (client) {
      client.release();
    }
  }
};