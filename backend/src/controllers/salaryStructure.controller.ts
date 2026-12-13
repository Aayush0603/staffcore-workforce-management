import { Request, Response } from "express";
import { PoolClient } from "pg";
import pool from "../config/db";
import { AuthRequest } from "../middleware/auth.middleware";
import { insertAuditLogInTransaction } from "../services/audit.service";
import {
  isValidIsoDate,
  parseFiniteNonNegativeNumber,
  parseOptionalNonNegativeNumber,
  parsePositiveInteger,
} from "../utils/validation";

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

export const createSalaryStructure = async (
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
      basic_salary: rawBasicSalary,
      hra: rawHra,
      allowance: rawAllowance,
      overtime_rate: rawOvertimeRate,
      pf: rawPf,
      pt: rawPt,
      lic: rawLic,
      deduction: rawDeduction,
      effective_from: rawEffectiveFrom,
    } = body as Record<string, unknown>;

    const employee_id = parsePositiveInteger(rawEmployeeId);
    if (!employee_id) {
      res.status(400).json({ success: false, message: "Invalid employee_id" });
      return;
    }

    const basic_salary = parseFiniteNonNegativeNumber(rawBasicSalary);
    if (basic_salary === null) {
      res.status(400).json({
        success: false,
        message: "basic_salary must be a finite non-negative number",
      });
      return;
    }

    const hra = parseOptionalNonNegativeNumber(rawHra, 0);
    const allowance = parseOptionalNonNegativeNumber(rawAllowance, 0);
    const overtime_rate = parseOptionalNonNegativeNumber(rawOvertimeRate, 0);
    const pf = parseOptionalNonNegativeNumber(rawPf, 0);
    const pt = parseOptionalNonNegativeNumber(rawPt, 0);
    const lic = parseOptionalNonNegativeNumber(rawLic, 0);
    const deduction = parseOptionalNonNegativeNumber(rawDeduction, 0);

    if (
      !hra.valid ||
      !allowance.valid ||
      !overtime_rate.valid ||
      !pf.valid ||
      !pt.valid ||
      !lic.valid ||
      !deduction.valid
    ) {
      res.status(400).json({
        success: false,
        message: "Salary components and deductions must be finite non-negative numbers",
      });
      return;
    }

    if (!isValidIsoDate(rawEffectiveFrom)) {
      res.status(400).json({
        success: false,
        message: "Valid effective_from in YYYY-MM-DD format is required",
      });
      return;
    }
    const effective_from = rawEffectiveFrom.trim();

    if (!effective_from.endsWith("-01")) {
      res.status(400).json({
        success: false,
        message: "Salary structure effective_from must be the 1st day of a month (YYYY-MM-01)",
      });
      return;
    }

    client = await pool.connect();
    await client.query("BEGIN");
    transactionStarted = true;

    const employeeCheck = await client.query(
      `
      SELECT id
      FROM employees
      WHERE id = $1
      FOR UPDATE
      `,
      [employee_id]
    );

    if (employeeCheck.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(404).json({
        success: false,
        message: "Employee not found",
      });
      return;
    }

    const existingStructuresRes = await client.query(
      `
      SELECT
        id,
        effective_from::text AS effective_from,
        effective_to::text AS effective_to
      FROM salary_structures
      WHERE employee_id = $1
      ORDER BY effective_from ASC, id ASC
      FOR UPDATE
      `,
      [employee_id]
    );

    const existingStructures = existingStructuresRes.rows.map((row) => ({
      id: Number(row.id),
      effective_from: normalizeIsoDateString(row.effective_from)!,
      effective_to: normalizeIsoDateString(row.effective_to),
    }));

    if (existingStructures.some((row) => row.effective_from === effective_from)) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(409).json({
        success: false,
        message: "Salary structure already exists for this effective date",
      });
      return;
    }

    let prevStructure: (typeof existingStructures)[number] | null = null;
    let nextStructure: (typeof existingStructures)[number] | null = null;

    for (const row of existingStructures) {
      if (row.effective_from < effective_from) {
        prevStructure = row;
      } else if (!nextStructure && row.effective_from > effective_from) {
        nextStructure = row;
      }
    }

    const newEffectiveTo = nextStructure
      ? subtractOneDay(nextStructure.effective_from)
      : null;

    const prevWillBeCapped =
      prevStructure !== null &&
      (prevStructure.effective_to === null ||
        prevStructure.effective_to >= effective_from);

    let affectedIntervalEnd: string | null = newEffectiveTo;
    if (affectedIntervalEnd !== null && prevWillBeCapped && prevStructure) {
      if (prevStructure.effective_to === null) {
        affectedIntervalEnd = null;
      } else if (prevStructure.effective_to > affectedIntervalEnd) {
        affectedIntervalEnd = prevStructure.effective_to;
      }
    }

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
        message: `Cannot create salary structure for ${effective_from}: finalized payroll already exists for ${conflictPayroll.payroll_month}/${conflictPayroll.payroll_year}.`,
      });
      return;
    }

    const cappedPrevEnd = subtractOneDay(effective_from);
    if (prevWillBeCapped && prevStructure) {
      await client.query(
        `
        UPDATE salary_structures
        SET effective_to = $1::date
        WHERE id = $2
        `,
        [cappedPrevEnd, prevStructure.id]
      );
    }

    const result = await client.query(
      `
      INSERT INTO salary_structures
      (
        employee_id,
        basic_salary,
        hra,
        allowance,
        overtime_rate,
        pf,
        pt,
        lic,
        deduction,
        effective_from,
        effective_to
      )
      VALUES
      (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10::date,$11::date
      )
      RETURNING *
      `,
      [
        employee_id,
        basic_salary,
        hra.value,
        allowance.value,
        overtime_rate.value,
        pf.value,
        pt.value,
        lic.value,
        deduction.value,
        effective_from,
        newEffectiveTo,
      ]
    );

    const createdSalary = result.rows[0];

    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "CREATE",
      module: "SALARY_STRUCTURE",
      recordId: Number(createdSalary.id),
      details: {
        employee_id,
        effective_from,
      },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(201).json({
      success: true,
      data: createdSalary,
    });

  } catch (error: unknown) {
    if (transactionStarted && client) {
      await client.query("ROLLBACK").catch((rollbackErr: unknown) => {
        console.error("Salary structure creation rollback failed:", rollbackErr);
      });
    }
    console.error(error);

    const pgErrorCode =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { code?: unknown }).code)
        : "";
    if (pgErrorCode === "23514") {
      res.status(409).json({
        success: false,
        message: "Salary structure overlaps or conflicts with existing effective-date records",
      });
      return;
    }

    res.status(500).json({
      success: false,
      message: "Failed to create salary structure",
    });
  } finally {
    if (client) {
      client.release();
    }
  }
};

export const getSalaryStructures = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {

    const result = await pool.query(`
      SELECT
  ss.*,
  e.employee_code,
  e.full_name,
  e.designation
FROM salary_structures ss

INNER JOIN (
  SELECT
    employee_id,
    MAX(effective_from)
      AS latest_date
  FROM salary_structures
  GROUP BY employee_id
) latest

ON ss.employee_id =
   latest.employee_id

AND ss.effective_from =
    latest.latest_date

LEFT JOIN employees e
ON ss.employee_id = e.id

ORDER BY e.full_name;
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
      message: "Failed to fetch salary structures",
    });

  }
};

export const getSalaryHistory = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {

    const employeeId = parsePositiveInteger(req.params.employeeId);
    if (!employeeId) {
      res.status(400).json({
        success: false,
        message: "Invalid employee ID",
      });
      return;
    }

    const result = await pool.query(
      `
      SELECT *
      FROM salary_structures
      WHERE employee_id = $1
      ORDER BY effective_from DESC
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
      message: "Failed to fetch salary history",
    });

  }
};