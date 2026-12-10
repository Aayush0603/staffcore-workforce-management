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

const PERSONAL_FIELDS = [
  "gender",
  "date_of_birth",
  "blood_group",
  "marital_status",
  "father_name",
  "mother_name",
  "spouse_name",
  "emergency_contact",
  "physically_challenged",
] as const;

function collectPersonalFields(body: unknown): string[] {
  const b = body as Record<string, unknown>;
  return PERSONAL_FIELDS.filter((key) => b[key] !== undefined);
}

function validatePersonalBody(body: unknown):
  | {
      valid: true;
      data: {
        gender: string | null;
        date_of_birth: string | null;
        blood_group: string | null;
        marital_status: string | null;
        father_name: string | null;
        mother_name: string | null;
        spouse_name: string | null;
        emergency_contact: string | null;
        physically_challenged: boolean;
      };
    }
  | { valid: false; message: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, message: "Invalid request body" };
  }

  const b = body as Record<string, unknown>;
  const gender = parseOptionalTrimmedString(b.gender);
  const dob = parseOptionalTrimmedString(b.date_of_birth);
  const bloodGroup = parseOptionalTrimmedString(b.blood_group);
  const maritalStatus = parseOptionalTrimmedString(b.marital_status);
  const fatherName = parseOptionalTrimmedString(b.father_name);
  const motherName = parseOptionalTrimmedString(b.mother_name);
  const spouseName = parseOptionalTrimmedString(b.spouse_name);
  const emergencyContact = parseOptionalTrimmedString(b.emergency_contact);

  if (
    !gender.valid ||
    !dob.valid ||
    !bloodGroup.valid ||
    !maritalStatus.valid ||
    !fatherName.valid ||
    !motherName.valid ||
    !spouseName.valid ||
    !emergencyContact.valid
  ) {
    return { valid: false, message: "Invalid string field in personal details" };
  }

  if (dob.value && !isValidIsoDate(dob.value)) {
    return { valid: false, message: "Invalid date_of_birth: expected YYYY-MM-DD" };
  }

  const physicallyChallenged =
    b.physically_challenged === undefined ? false : b.physically_challenged;
  if (typeof physicallyChallenged !== "boolean") {
    return { valid: false, message: "physically_challenged must be a boolean" };
  }

  return {
    valid: true,
    data: {
      gender: gender.value,
      date_of_birth: dob.value,
      blood_group: bloodGroup.value,
      marital_status: maritalStatus.value,
      father_name: fatherName.value,
      mother_name: motherName.value,
      spouse_name: spouseName.value,
      emergency_contact: emergencyContact.value,
      physically_challenged: physicallyChallenged,
    },
  };
}

export const createPersonalDetails = async (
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

    const validated = validatePersonalBody(req.body);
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
      INSERT INTO employee_personal_details
      (
        employee_id,
        gender,
        date_of_birth,
        blood_group,
        marital_status,
        father_name,
        mother_name,
        spouse_name,
        emergency_contact,
        physically_challenged
      )
      VALUES
      ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      RETURNING *
      `,
      [
        employeeId,
        d.gender,
        d.date_of_birth,
        d.blood_group,
        d.marital_status,
        d.father_name,
        d.mother_name,
        d.spouse_name,
        d.emergency_contact,
        d.physically_challenged,
      ]
    );

    const savedRow = result.rows[0];
    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "CREATE",
      module: "EMPLOYEE_PERSONAL",
      recordId: Number(savedRow.id),
      details: {
        employee_id: employeeId,
        updated_fields: collectPersonalFields(req.body),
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
        console.error("Personal details creation rollback failed:", rollbackErr);
      });
    }
    console.error(error);

    if (error?.code === "23503") {
      res.status(404).json({ success: false, message: "Employee not found" });
      return;
    }

    res.status(500).json({
      success: false,
      message: "Failed to create personal details",
    });
  } finally {
    if (client) {
      client.release();
    }
  }
};

export const getPersonalDetails = async (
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
      FROM employee_personal_details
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
      message: "Failed to fetch personal details",
    });
  }
};

export const updatePersonalDetails = async (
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

    const validated = validatePersonalBody(req.body);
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
      UPDATE employee_personal_details
      SET
        gender = $1,
        date_of_birth = $2,
        blood_group = $3,
        marital_status = $4,
        father_name = $5,
        mother_name = $6,
        spouse_name = $7,
        emergency_contact = $8,
        physically_challenged = $9,
        updated_at = CURRENT_TIMESTAMP
      WHERE employee_id = $10
      RETURNING *
      `,
      [
        d.gender,
        d.date_of_birth,
        d.blood_group,
        d.marital_status,
        d.father_name,
        d.mother_name,
        d.spouse_name,
        d.emergency_contact,
        d.physically_challenged,
        employeeId,
      ]
    );

    if (result.rowCount === 0 || result.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(404).json({ success: false, message: "Personal details not found" });
      return;
    }

    const savedRow = result.rows[0];
    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "UPDATE",
      module: "EMPLOYEE_PERSONAL",
      recordId: Number(savedRow.id),
      details: {
        employee_id: employeeId,
        updated_fields: collectPersonalFields(req.body),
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
        console.error("Personal details update rollback failed:", rollbackErr);
      });
    }
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Failed to update personal details",
    });
  } finally {
    if (client) {
      client.release();
    }
  }
};