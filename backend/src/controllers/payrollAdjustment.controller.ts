import { Request, Response } from "express";
import pool from "../config/db";
import { AuthRequest } from "../middleware/auth.middleware";
import { insertAuditLogInTransaction } from "../services/audit.service";
import {
  parseFiniteNonNegativeNumber,
  parseOptionalNonNegativeNumber,
} from "../utils/validation";

const collectProvidedAdjustmentFields = (
  body: Record<string, unknown>
): string[] => {
  const fields: string[] = [];
  if (body.electricity_bill !== undefined) fields.push("electricity_bill");
  if (body.advance_amount !== undefined) fields.push("advance_amount");
  if (body.bonus !== undefined) fields.push("bonus");
  if (body.special_allowance !== undefined) fields.push("special_allowance");
  if (body.remarks !== undefined) fields.push("remarks");
  return fields;
};

export const createPayrollAdjustment = async (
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
    employee_id,
    payroll_month,
    payroll_year,
    electricity_bill,
    advance_amount,
    bonus,
    special_allowance,
    remarks,
  } = body as Record<string, unknown>;

  const employeeId = Number(employee_id);
  const payrollMonth = Number(payroll_month);
  const payrollYear = Number(payroll_year);

  if (
    !Number.isInteger(employeeId) ||
    employeeId <= 0 ||
    !Number.isInteger(payrollMonth) ||
    payrollMonth < 1 ||
    payrollMonth > 12 ||
    !Number.isInteger(payrollYear) ||
    payrollYear < 1900 ||
    payrollYear > 2100
  ) {
    res.status(400).json({
      success: false,
      message: "Invalid employee ID, month, or year",
    });
    return;
  }

  const parsedElectricity = parseOptionalNonNegativeNumber(electricity_bill, 0);
  const parsedAdvance = parseOptionalNonNegativeNumber(advance_amount, 0);
  const parsedBonus = parseOptionalNonNegativeNumber(bonus, 0);
  const parsedSpecial = parseOptionalNonNegativeNumber(special_allowance, 0);

  if (
    !parsedElectricity.valid ||
    !parsedAdvance.valid ||
    !parsedBonus.valid ||
    !parsedSpecial.valid
  ) {
    res.status(400).json({
      success: false,
      message: "Adjustment amounts must be finite non-negative numbers",
    });
    return;
  }

  if (remarks !== undefined && remarks !== null && typeof remarks !== "string") {
    res.status(400).json({
      success: false,
      message: "remarks must be a string or null",
    });
    return;
  }
  const normalizedRemarks = remarks ?? null;

  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;

    /*
     * Transaction-scoped PostgreSQL advisory lock based on employee ID,
     * payroll year and month to serialize adjustment operations with recalculations.
     */
    const lockPeriod = payrollYear * 100 + payrollMonth;
    await client.query(
      "SELECT pg_advisory_xact_lock($1, $2)",
      [employeeId, lockPeriod]
    );

    /*
     * Finalization protection: Check whether payroll exists for this employee
     * and period. If it exists and is FINALIZED, reject adjustment modifications.
     */
    const payrollCheck = await client.query(
      `
      SELECT id, status
      FROM payroll
      WHERE employee_id = $1
        AND payroll_month = $2
        AND payroll_year = $3
      FOR UPDATE
      `,
      [employeeId, payrollMonth, payrollYear]
    );

    if (
      payrollCheck.rows.length > 0 &&
      payrollCheck.rows[0].status === "FINALIZED"
    ) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(409).json({
        success: false,
        message:
          "Cannot create or modify adjustment: Payroll for this period has already been finalized.",
      });
      return;
    }

    const result = await client.query(
      `
      INSERT INTO payroll_adjustments
      (
        employee_id,
        payroll_month,
        payroll_year,
        electricity_bill,
        advance_amount,
        bonus,
        special_allowance,
        remarks
      )
      VALUES
      (
        $1,$2,$3,$4,$5,$6,$7,$8
      )
      ON CONFLICT
      (
        employee_id,
        payroll_month,
        payroll_year
      )
      DO UPDATE SET
        electricity_bill = EXCLUDED.electricity_bill,
        advance_amount = EXCLUDED.advance_amount,
        bonus = EXCLUDED.bonus,
        special_allowance = EXCLUDED.special_allowance,
        remarks = EXCLUDED.remarks
      RETURNING *, (xmax = 0) AS is_inserted;
      `,
      [
        employeeId,
        payrollMonth,
        payrollYear,
        parsedElectricity.value,
        parsedAdvance.value,
        parsedBonus.value,
        parsedSpecial.value,
        normalizedRemarks,
      ]
    );

    const { is_inserted: isInserted, ...savedAdjustment } = result.rows[0];
    const auditAction = isInserted === false ? "UPDATE" : "CREATE";

    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: auditAction,
      module: "PAYROLL_ADJUSTMENT",
      recordId: Number(savedAdjustment.id),
      details: {
        employee_id: employeeId,
        payroll_month: payrollMonth,
        payroll_year: payrollYear,
        updated_fields: collectProvidedAdjustmentFields(
          body as Record<string, unknown>
        ),
      },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(201).json({
      success: true,
      data: savedAdjustment,
    });
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("Rollback failed:", rollbackError);
      }
    }
    console.error("Failed to create adjustment:", error);

    res.status(500).json({
      success: false,
      message: "Failed to create adjustment",
    });
  } finally {
    client.release();
  }
};

export const getPayrollAdjustments = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {

    const result = await pool.query(`
      SELECT
        pa.*,
        e.employee_code,
        e.full_name
      FROM payroll_adjustments pa
      LEFT JOIN employees e
      ON pa.employee_id = e.id
      ORDER BY pa.id DESC
    `);

    res.status(200).json({
      success: true,
      data: result.rows,
    });

  } catch (error) {

    console.error(error);

    res.status(500).json({
      success: false,
      message: "Failed to fetch adjustments",
    });

  }
};

export const updatePayrollAdjustment = async (
  req: Request,
  res: Response
): Promise<void> => {
  const adminUserId = (req as AuthRequest).user?.id;
  if (!adminUserId) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  const { id } = req.params;
  const adjustmentId = Number(id);

  if (!Number.isInteger(adjustmentId) || adjustmentId <= 0) {
    res.status(400).json({
      success: false,
      message: "Invalid adjustment ID",
    });
    return;
  }

  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    res.status(400).json({ success: false, message: "Invalid request body" });
    return;
  }

  const {
    electricity_bill,
    advance_amount,
    bonus,
    special_allowance,
    remarks,
  } = body as Record<string, unknown>;

  const validateProvidedAmount = (val: unknown): { valid: boolean; value: number | null } => {
    if (val === undefined) return { valid: true, value: null };
    const parsed = parseFiniteNonNegativeNumber(val);
    return parsed === null ? { valid: false, value: null } : { valid: true, value: parsed };
  };

  const parsedElectricity = validateProvidedAmount(electricity_bill);
  const parsedAdvance = validateProvidedAmount(advance_amount);
  const parsedBonus = validateProvidedAmount(bonus);
  const parsedSpecial = validateProvidedAmount(special_allowance);

  if (
    !parsedElectricity.valid ||
    !parsedAdvance.valid ||
    !parsedBonus.valid ||
    !parsedSpecial.valid
  ) {
    res.status(400).json({
      success: false,
      message: "Adjustment amounts must be finite non-negative numbers",
    });
    return;
  }

  if (remarks !== undefined && remarks !== null && typeof remarks !== "string") {
    res.status(400).json({
      success: false,
      message: "remarks must be a string or null",
    });
    return;
  }
  const providedRemarks = remarks === undefined ? null : remarks;

  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;

    /*
     * Query existing adjustment record to determine employee_id, payroll_month,
     * and payroll_year for acquiring the shared advisory lock in consistent order.
     */
    const existingResult = await client.query(
      `
      SELECT id, employee_id, payroll_month, payroll_year
      FROM payroll_adjustments
      WHERE id = $1
      `,
      [adjustmentId]
    );

    if (existingResult.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(404).json({
        success: false,
        message: "Payroll adjustment not found",
      });
      return;
    }

    const adjustmentRow = existingResult.rows[0];
    const employeeId = Number(adjustmentRow.employee_id);
    const payrollMonth = Number(adjustmentRow.payroll_month);
    const payrollYear = Number(adjustmentRow.payroll_year);

    /*
     * Transaction-scoped PostgreSQL advisory lock using the same key formula.
     */
    const lockPeriod = payrollYear * 100 + payrollMonth;
    await client.query(
      "SELECT pg_advisory_xact_lock($1, $2)",
      [employeeId, lockPeriod]
    );

    /*
     * Finalization protection: Check whether payroll exists for this employee
     * and period. If it is FINALIZED, reject adjustment modifications.
     */
    const payrollCheck = await client.query(
      `
      SELECT id, status
      FROM payroll
      WHERE employee_id = $1
        AND payroll_month = $2
        AND payroll_year = $3
      FOR UPDATE
      `,
      [employeeId, payrollMonth, payrollYear]
    );

    if (
      payrollCheck.rows.length > 0 &&
      payrollCheck.rows[0].status === "FINALIZED"
    ) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(409).json({
        success: false,
        message:
          "Cannot update adjustment: Payroll for this period has already been finalized.",
      });
      return;
    }

    const result = await client.query(
      `
      UPDATE payroll_adjustments
      SET
        electricity_bill = COALESCE($1, electricity_bill),
        advance_amount = COALESCE($2, advance_amount),
        bonus = COALESCE($3, bonus),
        special_allowance = COALESCE($4, special_allowance),
        remarks = COALESCE($5, remarks)
      WHERE id = $6
      RETURNING *
      `,
      [
        parsedElectricity.value,
        parsedAdvance.value,
        parsedBonus.value,
        parsedSpecial.value,
        providedRemarks,
        adjustmentId,
      ]
    );

    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "UPDATE",
      module: "PAYROLL_ADJUSTMENT",
      recordId: adjustmentId,
      details: {
        employee_id: employeeId,
        payroll_month: payrollMonth,
        payroll_year: payrollYear,
        updated_fields: collectProvidedAdjustmentFields(
          body as Record<string, unknown>
        ),
      },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(200).json({
      success: true,
      data: result.rows[0],
    });
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("Rollback failed:", rollbackError);
      }
    }
    console.error("Failed to update adjustment:", error);

    res.status(500).json({
      success: false,
      message: "Failed to update adjustment",
    });
  } finally {
    client.release();
  }
};

export const getAdjustmentByEmployee = async (
  req: Request,
  res: Response
): Promise<void> => {

  try {

    const {
      employeeId,
      month,
      year,
    } = req.query;

    const result = await pool.query(
      `
      SELECT *
      FROM payroll_adjustments
      WHERE employee_id = $1
      AND payroll_month = $2
      AND payroll_year = $3
      ORDER BY id DESC
      LIMIT 1
      `,
      [
        employeeId,
        month,
        year,
      ]
    );

    res.status(200).json({
      success: true,
      data: result.rows[0] || null,
    });

  } catch (error) {

    console.error(error);

    res.status(500).json({
      success: false,
      message: "Failed to fetch adjustment",
    });

  }
};