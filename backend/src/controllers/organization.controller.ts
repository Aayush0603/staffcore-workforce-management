import { Request, Response } from "express";
import { PoolClient } from "pg";
import pool from "../config/db";
import { AuthRequest } from "../middleware/auth.middleware";
import { insertAuditLogInTransaction } from "../services/audit.service";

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

function collectOrganizationFields(body: unknown): string[] {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return [];
  }
  const b = body as Record<string, unknown>;
  return ORGANIZATION_FIELDS.filter((key) => b[key] !== undefined);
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

      const body = (req.body ?? {}) as Record<string, unknown>;
      const {
  organization_name,
  address,
  city,
  state,
  pincode,
  phone,
  email,
  website,
  gst_number,
  pan_number,
  authorized_signatory,
  authorized_designation,
  logo_url,
  signature_url,
} = body;

      const updatedFields = collectOrganizationFields(body);

      client = await pool.connect();
      await client.query("BEGIN");
      transactionStarted = true;

      const result =
        await client.query(
          `
          UPDATE organization_settings
          SET
            organization_name = $1,
            address = $2,
            city = $3,
            state = $4,
            pincode = $5,
            phone = $6,
            email = $7,
            website = $8,
            gst_number = $9,
            pan_number = $10,
            authorized_signatory = $11,
            authorized_designation = $12,
            logo_url = $13,
            signature_url = $14
          WHERE id = 1
          RETURNING *
          `,
          [
            organization_name,
            address,
            city,
            state,
            pincode,
            phone,
            email,
            website,
            gst_number,
            pan_number,
            authorized_signatory,
            authorized_designation,
            logo_url,
            signature_url,
          ]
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