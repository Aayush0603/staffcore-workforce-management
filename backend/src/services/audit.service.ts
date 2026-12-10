import { PoolClient } from "pg";
import pool from "../config/db";

export interface CreateAuditLogParams {
  userId: number;
  action: string;
  module: string;
  recordId?: number | null;
  details?: string | Record<string, unknown> | null;
}

export interface InsertAuditLogParams {
  userId: number;
  action: string;
  module: string;
  recordId?: number | null;
  details?: string | Record<string, unknown> | null;
}

/**
 * Validates audit log input parameters against the database schema:
 * - user_id: INTEGER NOT NULL (> 0)
 * - action: VARCHAR(50) NOT NULL
 * - module: VARCHAR(100) NOT NULL
 * - record_id: INTEGER NULL
 * - details: TEXT NULL
 */
export function validateAuditLogParams(params: InsertAuditLogParams): {
  userId: number;
  action: string;
  module: string;
  recordId: number | null;
  details: string | null;
} {
  const { userId, action, module, recordId, details } = params;

  if (
    typeof userId !== "number" ||
    !Number.isInteger(userId) ||
    !Number.isSafeInteger(userId) ||
    userId <= 0
  ) {
    throw new Error(
      "Invalid userId for audit log: must be a positive safe integer"
    );
  }

  if (typeof action !== "string" || action.trim().length === 0) {
    throw new Error(
      "Invalid action for audit log: action is required"
    );
  }

  const trimmedAction = action.trim();
  if (trimmedAction.length > 50) {
    throw new Error(
      "Invalid action for audit log: action exceeds maximum length of 50 characters"
    );
  }

  if (typeof module !== "string" || module.trim().length === 0) {
    throw new Error(
      "Invalid module for audit log: module is required"
    );
  }

  const trimmedModule = module.trim();
  if (trimmedModule.length > 100) {
    throw new Error(
      "Invalid module for audit log: module exceeds maximum length of 100 characters"
    );
  }

  let validatedRecordId: number | null = null;
  if (recordId !== undefined && recordId !== null) {
    if (
      typeof recordId !== "number" ||
      !Number.isInteger(recordId) ||
      !Number.isSafeInteger(recordId)
    ) {
      throw new Error(
        "Invalid recordId for audit log: must be an integer or null"
      );
    }
    validatedRecordId = recordId;
  }

  let formattedDetails: string | null = null;
  if (details !== undefined && details !== null) {
    if (typeof details === "object") {
      formattedDetails = JSON.stringify(details);
    } else {
      formattedDetails = String(details);
    }
  }

  return {
    userId,
    action: trimmedAction,
    module: trimmedModule,
    recordId: validatedRecordId,
    details: formattedDetails,
  };
}

/**
 * Inserts an audit log record using an existing transaction client.
 *
 * Safety & Transaction Guarantees:
 * - Uses the provided PoolClient exclusively; never acquires a new pool connection.
 * - Leaves transaction lifecycle (BEGIN, COMMIT, ROLLBACK) to the caller.
 * - Propagates validation and database errors directly to the caller without swallowing.
 */
export const insertAuditLogInTransaction = async (
  client: PoolClient,
  params: InsertAuditLogParams
): Promise<void> => {
  if (!client || typeof client.query !== "function") {
    throw new Error(
      "Invalid database transaction client provided for audit logging"
    );
  }

  const validated = validateAuditLogParams(params);

  await client.query(
    `
    INSERT INTO audit_logs
    (
      user_id,
      action,
      module,
      record_id,
      details
    )
    VALUES ($1, $2, $3, $4, $5)
    `,
    [
      validated.userId,
      validated.action,
      validated.module,
      validated.recordId,
      validated.details,
    ]
  );
};

/**
 * Fire-and-forget audit logging using the general connection pool.
 * Suppresses database errors to avoid crashing non-transactional workflows.
 */
export const createAuditLog = async ({
  userId,
  action,
  module,
  recordId = null,
  details = null,
}: CreateAuditLogParams): Promise<void> => {
  try {
    let formattedDetails: string | null = null;
    if (details !== undefined && details !== null) {
      if (typeof details === "object") {
        formattedDetails = JSON.stringify(details);
      } else {
        formattedDetails = String(details);
      }
    }

    await pool.query(
      `
      INSERT INTO audit_logs
      (
        user_id,
        action,
        module,
        record_id,
        details
      )
      VALUES ($1, $2, $3, $4, $5)
      `,
      [
        userId,
        action,
        module,
        recordId ?? null,
        formattedDetails,
      ]
    );
  } catch (error) {
    /*
     * Audit logging must never crash the
     * main business operation.
     */
    console.error(
      "AUDIT LOG ERROR:",
      error
    );
  }
};
