import { PoolClient } from "pg";
import pool from "../config/db";
import { resolveEmployeeShiftWithClient } from "./attendanceMachine/shiftResolution.service";
import { isValidIsoDate, parsePositiveInteger } from "../utils/validation";

export type OvertimeEligibilityReason =
  | "ELIGIBLE"
  | "SHIFT_NOT_ALLOWED"
  | "CATEGORY_NOT_ELIGIBLE"
  | "MISSING_SHIFT"
  | "MISSING_CATEGORY"
  | "AMBIGUOUS_ASSIGNMENT"
  | "LOOKUP_ERROR";

export interface OvertimeShiftDiagnostic {
  shiftId: number;
  shiftName: string;
  overtimeAllowed: boolean;
}

export interface OvertimeCategoryDiagnostic {
  assignmentId: number;
  categoryId: number;
  categoryCode: string;
  isOvertimeEligible: boolean;
  isActive: boolean;
}

export interface OvertimeEligibilityResult {
  eligible: boolean;
  reason: OvertimeEligibilityReason;
  message: string;
  shift: OvertimeShiftDiagnostic | null;
  category: OvertimeCategoryDiagnostic | null;
  error?: string;
}

function formatErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "Unknown database error");
}

/**
 * Resolves whether an employee is eligible for payable overtime on an explicit
 * hospital work date (YYYY-MM-DD) using the caller's transaction client.
 *
 * Default-deny: returns eligible=true only when both the resolved shift has
 * overtime_allowed=true and the employee's effective category on workDate has
 * is_overtime_eligible=true.
 */
export async function resolveEmployeeOvertimeEligibilityWithClient(
  client: PoolClient,
  employeeId: number,
  workDate: string
): Promise<OvertimeEligibilityResult> {
  const validEmployeeId = parsePositiveInteger(employeeId);
  if (!validEmployeeId || !isValidIsoDate(workDate)) {
    return {
      eligible: false,
      reason: "LOOKUP_ERROR",
      message: "Invalid employeeId or workDate (expected YYYY-MM-DD).",
      shift: null,
      category: null,
    };
  }

  const normalizedWorkDate = workDate.trim();
  let shiftDiagnostic: OvertimeShiftDiagnostic | null = null;

  try {
    const shiftResult = await resolveEmployeeShiftWithClient(
      client,
      validEmployeeId,
      normalizedWorkDate
    );

    if (shiftResult.status === "NO_SHIFT_ASSIGNMENT") {
      return {
        eligible: false,
        reason: "MISSING_SHIFT",
        message: shiftResult.message,
        shift: null,
        category: null,
      };
    }

    if (shiftResult.status === "AMBIGUOUS_SHIFT_ASSIGNMENT") {
      return {
        eligible: false,
        reason: "AMBIGUOUS_ASSIGNMENT",
        message: shiftResult.message,
        shift: null,
        category: null,
      };
    }

    if (!shiftResult.shift) {
      return {
        eligible: false,
        reason: "MISSING_SHIFT",
        message: "Shift resolution did not return a shift record.",
        shift: null,
        category: null,
      };
    }

    const overtimeAllowed = shiftResult.shift.overtimeAllowed === true;
    shiftDiagnostic = {
      shiftId: shiftResult.shift.shiftId,
      shiftName: shiftResult.shift.shiftName,
      overtimeAllowed,
    };

    if (!overtimeAllowed) {
      return {
        eligible: false,
        reason: "SHIFT_NOT_ALLOWED",
        message: `Shift '${shiftDiagnostic.shiftName}' does not allow overtime.`,
        shift: shiftDiagnostic,
        category: null,
      };
    }

    // Resolve category effective on the explicit work_date without filtering by ec.is_active
    // so deactivated categories remain historically accurate for past attendance dates.
    const categoryResult = await client.query(
      `
      SELECT
        eca.id AS assignment_id,
        eca.category_id,
        ec.code AS category_code,
        ec.is_overtime_eligible,
        ec.is_active
      FROM employee_category_assignments eca
      JOIN employee_categories ec
        ON ec.id = eca.category_id
      WHERE eca.employee_id = $1
        AND eca.effective_from <= $2::date
        AND (
          eca.effective_to IS NULL
          OR eca.effective_to >= $2::date
        )
      ORDER BY eca.effective_from DESC, eca.id DESC
      `,
      [validEmployeeId, normalizedWorkDate]
    );

    if (categoryResult.rows.length === 0) {
      return {
        eligible: false,
        reason: "MISSING_CATEGORY",
        message: "No employee category assignment found for this employee and work date.",
        shift: shiftDiagnostic,
        category: null,
      };
    }

    if (categoryResult.rows.length > 1) {
      return {
        eligible: false,
        reason: "AMBIGUOUS_ASSIGNMENT",
        message: "Multiple active employee category assignments found for this employee and work date.",
        shift: shiftDiagnostic,
        category: null,
      };
    }

    const row = categoryResult.rows[0];
    const isOvertimeEligible = row.is_overtime_eligible === true;
    const categoryDiagnostic: OvertimeCategoryDiagnostic = {
      assignmentId: Number(row.assignment_id),
      categoryId: Number(row.category_id),
      categoryCode: String(row.category_code),
      isOvertimeEligible,
      isActive: row.is_active === true,
    };

    if (!isOvertimeEligible) {
      return {
        eligible: false,
        reason: "CATEGORY_NOT_ELIGIBLE",
        message: `Employee category '${categoryDiagnostic.categoryCode}' is not overtime eligible.`,
        shift: shiftDiagnostic,
        category: categoryDiagnostic,
      };
    }

    return {
      eligible: true,
      reason: "ELIGIBLE",
      message: "Employee is eligible for payable overtime on this work date.",
      shift: shiftDiagnostic,
      category: categoryDiagnostic,
    };
  } catch (error: unknown) {
    const errorMessage = formatErrorMessage(error);
    console.error("Overtime eligibility lookup failed:", error);
    return {
      eligible: false,
      reason: "LOOKUP_ERROR",
      message: "Failed to resolve overtime eligibility due to a database lookup error.",
      shift: shiftDiagnostic,
      category: null,
      error: errorMessage,
    };
  }
}

/**
 * Convenience wrapper acquiring a PoolClient from the default pool.
 */
export async function resolveEmployeeOvertimeEligibility(
  employeeId: number,
  workDate: string
): Promise<OvertimeEligibilityResult> {
  let client: PoolClient | undefined;
  try {
    client = await pool.connect();
    return await resolveEmployeeOvertimeEligibilityWithClient(client, employeeId, workDate);
  } catch (error: unknown) {
    const errorMessage = formatErrorMessage(error);
    console.error("Overtime eligibility connection failed:", error);
    return {
      eligible: false,
      reason: "LOOKUP_ERROR",
      message: "Failed to acquire database connection for overtime eligibility lookup.",
      shift: null,
      category: null,
      error: errorMessage,
    };
  } finally {
    if (client) {
      client.release();
    }
  }
}
