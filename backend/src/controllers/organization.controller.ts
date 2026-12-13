import { Request, Response } from "express";
import { PoolClient } from "pg";
import pool from "../config/db";
import { AuthRequest } from "../middleware/auth.middleware";
import { insertAuditLogInTransaction } from "../services/audit.service";
import { isValidEmail, parseOptionalTrimmedString } from "../utils/validation";

const ORGANIZATION_FIELDS = [
  "organization_name",
  "address",
  "city",
  "state",
  "pincode",
  "phone",
  "email",
  "website",
  "gst_number",
  "pan_number",
  "authorized_signatory",
  "authorized_designation",
  "logo_url",
  "signature_url",
] as const;

type OrganizationField = (typeof ORGANIZATION_FIELDS)[number];

const ORGANIZATION_FIELD_MAX_LENGTHS: Partial<Record<OrganizationField, number>> = {
  organization_name: 255,
  city: 100,
  state: 100,
  pincode: 20,
  phone: 20,
  email: 255,
  website: 255,
  gst_number: 50,
  pan_number: 50,
  authorized_signatory: 255,
  authorized_designation: 255,
};

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function isValidOrganizationAssetUrl(value: string): boolean {
  if (value.startsWith("/uploads/")) {
    return /^\/uploads\/[^\s]+$/.test(value) && !value.includes("..");
  }
  return isValidHttpUrl(value);
}

function validateAndBuildOrganizationUpdates(
  body: unknown
):
  | { valid: true; updatedFields: OrganizationField[]; values: (string | null)[] }
  | { valid: false; message: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, message: "Invalid request body" };
  }

  const record = body as Record<string, unknown>;
  const updatedFields: OrganizationField[] = [];
  const values: (string | null)[] = [];

  for (const field of ORGANIZATION_FIELDS) {
    if (record[field] === undefined) {
      continue;
    }

    const raw = record[field];

    if (field === "organization_name") {
      if (typeof raw !== "string" || raw.trim().length === 0) {
        return { valid: false, message: "organization_name must be a non-empty string" };
      }
      const trimmed = raw.trim();
      if (trimmed.length > 255) {
        return { valid: false, message: "organization_name must not exceed 255 characters" };
      }
      updatedFields.push(field);
      values.push(trimmed);
      continue;
    }

    if (raw === null) {
      updatedFields.push(field);
      values.push(null);
      continue;
    }

    const parsed = parseOptionalTrimmedString(raw);
    if (!parsed.valid) {
      return { valid: false, message: `${field} must be a string or null` };
    }

    if (parsed.value === null) {
      updatedFields.push(field);
      values.push("");
      continue;
    }

    const trimmed = parsed.value;
    const maxLen = ORGANIZATION_FIELD_MAX_LENGTHS[field];
    if (maxLen !== undefined && trimmed.length > maxLen) {
      return { valid: false, message: `${field} must not exceed ${maxLen} characters` };
    }

    if (field === "email" && !isValidEmail(trimmed)) {
      return { valid: false, message: "email must be a valid email address" };
    }

    if (field === "pincode" && !/^[A-Za-z0-9\s-]{3,20}$/.test(trimmed)) {
      return {
        valid: false,
        message: "pincode must be 3 to 20 alphanumeric, space, or hyphen characters",
      };
    }

    if (field === "website" && !isValidHttpUrl(trimmed)) {
      return { valid: false, message: "website must be a valid http or https URL" };
    }

    if ((field === "logo_url" || field === "signature_url") && !isValidOrganizationAssetUrl(trimmed)) {
      return {
        valid: false,
        message: `${field} must be a valid /uploads/... path or http/https URL`,
      };
    }

    updatedFields.push(field);
    values.push(trimmed);
  }

  if (updatedFields.length === 0) {
    return { valid: false, message: "At least one valid organization field is required" };
  }

  return { valid: true, updatedFields, values };
}

export const getOrganization = async (
  req: Request,
  res: Response
): Promise<void> => {

  try {

    const result =
      await pool.query(`
        SELECT *
        FROM organization_settings
        LIMIT 1
      `);

    res.status(200).json({
      success: true,
      data:
        result.rows[0] || null,
    });

  } catch (error) {

    console.error(error);

    res.status(500).json({
      success: false,
      message:
        "Failed to fetch organization settings",
    });
  }
};

export const updateOrganization =
  async (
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

      const validation = validateAndBuildOrganizationUpdates(req.body);
      if (!validation.valid) {
        res.status(400).json({
          success: false,
          message: validation.message,
        });
        return;
      }

      const { updatedFields, values } = validation;
      const setClause = updatedFields
        .map((field, index) => `${field} = $${index + 1}`)
        .join(", ");

      client = await pool.connect();
      await client.query("BEGIN");
      transactionStarted = true;

      const result = await client.query(
        `
        UPDATE organization_settings
        SET ${setClause}
        WHERE id = 1
        RETURNING *
        `,
        values
      );

      if (result.rows.length === 0) {
        await client.query("ROLLBACK");
        transactionStarted = false;
        res.status(404).json({
          success: false,
          message: "Organization settings not found",
        });
        return;
      }

      const updatedRow = result.rows[0];

      await insertAuditLogInTransaction(client, {
        userId: adminUserId,
        action: "UPDATE",
        module: "ORGANIZATION_SETTINGS",
        recordId: Number(updatedRow.id),
        details: {
          updated_fields: updatedFields,
        },
      });

      await client.query("COMMIT");
      transactionStarted = false;

      res.status(200).json({
        success: true,
        data: updatedRow,
      });

    } catch (error) {
      if (transactionStarted && client) {
        await client.query("ROLLBACK").catch((rollbackErr: unknown) => {
          console.error("Organization update rollback failed:", rollbackErr);
        });
      }

      console.error(error);

      res.status(500).json({
        success: false,
        message:
          "Failed to update organization settings",
      });
    } finally {
      if (client) {
        client.release();
      }
    }
  };