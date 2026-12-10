/**
 * Attendance Agent Configuration
 *
 * Validates and exposes configuration parameters for the local Node.js
 * attendance agent communicating between hospital SQL Server and the cloud backend.
 */

export interface AgentConfig {
  /** Local SQL Server connection string (e.g. Server=.\\SQLEXPRESS;Database=TimeTrack;Trusted_Connection=Yes;Driver={ODBC Driver 17 for SQL Server};) */
  sqlServerConnectionString: string;
  /** Attendance machine device serial (e.g. UDR3261000320) */
  deviceSerial: string;
  /** Source table name in TimeTrack database (default: dbo.Atten) */
  sourceTable: string;
  /** Cloud backend base URL (e.g. https://hospital.example.com or http://localhost:5000) */
  backendUrl: string;
  /** Secret key for M2M authentication with cloud endpoint */
  agentSecret: string;
  /** Extraction mode: 'backfill' (from 2026-10-01), 'routine' (14-day overlap), or 'full' (all records) */
  extractionMode: "backfill" | "routine" | "full";
  /** Historical backfill boundary (default: 2026-10-01T00:00:00+05:30) */
  backfillBoundaryDate: string;
  /** Routine overlap window in days (default: 14) */
  routineOverlapDays: number;
  /** Maximum punches per ingestion batch (default: 1000, matching backend MAX_PUNCH_BATCH_SIZE) */
  batchSize: number;
  /** Maximum retry attempts per batch (default: 3) */
  maxRetries: number;
  /** Delay between retries in milliseconds (default: 1000) */
  retryDelayMs: number;
  /** HTTP request timeout in milliseconds (default: 15000) */
  requestTimeoutMs: number;
  /** Dry-run mode: extracts, validates, and logs payload counts without sending HTTP requests (default: false) */
  dryRun: boolean;
  /** Target execution environment (e.g. 'production', 'development', 'test') */
  nodeEnv?: string;
}

export const CANONICAL_SOURCE_TABLE = "dbo.Atten";
export const MAX_AGENT_BATCH_SIZE = 1000;
const LOCAL_HOSTNAMES = Object.freeze(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function isLocalHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    LOCAL_HOSTNAMES.includes(hostname.toLowerCase()) ||
    LOCAL_HOSTNAMES.includes(normalized)
  );
}

/**
 * Validates the cloud backend URL according to security rules:
 * - Production: Strictly requires HTTPS (plain HTTP rejected even for localhost/loopback).
 * - Non-production: Plain HTTP allowed ONLY for local loopback hosts (localhost, 127.0.0.1, ::1).
 * - Remote hosts always require HTTPS.
 */
export function validateBackendUrl(backendUrl: string, isProduction: boolean): string {
  const trimmed = backendUrl.trim();
  if (!trimmed) {
    throw new Error("Configuration error: AGENT_BACKEND_URL is required.");
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    throw new Error(`Configuration error: AGENT_BACKEND_URL must be a valid URL (got '${trimmed}').`);
  }

  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new Error(
      `Configuration error: AGENT_BACKEND_URL must use 'http:' or 'https:' protocol (got '${parsedUrl.protocol}').`
    );
  }

  if (parsedUrl.protocol === "http:") {
    if (isProduction) {
      throw new Error(
        `Configuration error: AGENT_BACKEND_URL cannot use plain HTTP in production (got '${trimmed}'). HTTPS is strictly required in production.`
      );
    }
    if (!isLocalHostname(parsedUrl.hostname)) {
      throw new Error(
        `Configuration error: AGENT_BACKEND_URL must use HTTPS for remote hosts (got '${trimmed}'). Plain HTTP is only permitted for localhost/127.0.0.1/::1 in non-production environments.`
      );
    }
  }

  return trimmed.replace(/\/+$/, "");
}

/**
 * Parses and strictly validates integer configuration parameters:
 * Rejects trailing characters, decimals, empty strings, NaN, Infinity, and out-of-range values.
 */
export function parseStrictInteger(
  rawValue: string,
  varName: string,
  options?: { min?: number; max?: number }
): number {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    throw new Error(`Configuration error: ${varName} cannot be an empty string.`);
  }

  if (!/^-?\d+$/.test(trimmed)) {
    throw new Error(
      `Configuration error: ${varName} must be a valid integer without decimals or trailing characters (got '${rawValue}').`
    );
  }

  const val = Number(trimmed);
  if (!Number.isSafeInteger(val)) {
    throw new Error(`Configuration error: ${varName} must be a safe integer (got '${rawValue}').`);
  }

  if (options?.min !== undefined && val < options.min) {
    if (options?.max !== undefined) {
      throw new Error(
        `Configuration error: ${varName} must be between ${options.min} and ${options.max} (got ${val}).`
      );
    }
    const phrasing = options.min === 0 ? "non-negative" : "positive";
    throw new Error(
      `Configuration error: ${varName} must be a ${phrasing} integer (at least ${options.min}, got ${val}).`
    );
  }

  if (options?.max !== undefined && val > options.max) {
    if (options?.min !== undefined) {
      throw new Error(
        `Configuration error: ${varName} must be between ${options.min} and ${options.max} (got ${val}).`
      );
    }
    throw new Error(
      `Configuration error: ${varName} must be at most ${options.max} (got ${val}).`
    );
  }

  return val;
}

export function validateAndLoadConfig(env: NodeJS.ProcessEnv = process.env): AgentConfig {
  const sqlServerConnectionString = env.AGENT_SQLSERVER_CONNECTION_STRING?.trim();
  if (!sqlServerConnectionString) {
    throw new Error("Configuration error: AGENT_SQLSERVER_CONNECTION_STRING is required.");
  }

  const deviceSerial = env.AGENT_DEVICE_SERIAL?.trim();
  if (!deviceSerial) {
    throw new Error("Configuration error: AGENT_DEVICE_SERIAL is required.");
  }

  const rawNodeEnv = env.NODE_ENV?.trim();
  const isProduction = rawNodeEnv?.toLowerCase() === "production";
  const backendUrl = validateBackendUrl(env.AGENT_BACKEND_URL || "", isProduction);

  const rawSourceTable = env.AGENT_SOURCE_TABLE?.trim() || CANONICAL_SOURCE_TABLE;
  if (rawSourceTable.toLowerCase() !== CANONICAL_SOURCE_TABLE.toLowerCase()) {
    throw new Error(
      `Configuration error: AGENT_SOURCE_TABLE must be '${CANONICAL_SOURCE_TABLE}' (got '${rawSourceTable}').`
    );
  }

  const agentSecret = env.ATTENDANCE_AGENT_SECRET?.trim() || env.AGENT_SECRET?.trim();
  if (!agentSecret) {
    throw new Error("Configuration error: ATTENDANCE_AGENT_SECRET or AGENT_SECRET is required.");
  }

  const rawMode = env.AGENT_EXTRACTION_MODE?.trim().toLowerCase() || "routine";
  if (rawMode !== "backfill" && rawMode !== "routine" && rawMode !== "full") {
    throw new Error(
      `Configuration error: AGENT_EXTRACTION_MODE must be 'backfill', 'routine', or 'full' (got '${rawMode}').`
    );
  }

  const routineOverlapDays =
    env.AGENT_ROUTINE_OVERLAP_DAYS !== undefined
      ? parseStrictInteger(env.AGENT_ROUTINE_OVERLAP_DAYS, "AGENT_ROUTINE_OVERLAP_DAYS", { min: 1 })
      : 14;

  const batchSize =
    env.AGENT_BATCH_SIZE !== undefined
      ? parseStrictInteger(env.AGENT_BATCH_SIZE, "AGENT_BATCH_SIZE", {
          min: 1,
          max: MAX_AGENT_BATCH_SIZE,
        })
      : MAX_AGENT_BATCH_SIZE;

  const maxRetries =
    env.AGENT_MAX_RETRIES !== undefined
      ? parseStrictInteger(env.AGENT_MAX_RETRIES, "AGENT_MAX_RETRIES", { min: 0 })
      : 3;

  const retryDelayMs =
    env.AGENT_RETRY_DELAY_MS !== undefined
      ? parseStrictInteger(env.AGENT_RETRY_DELAY_MS, "AGENT_RETRY_DELAY_MS", { min: 1 })
      : 1000;

  const requestTimeoutMs =
    env.AGENT_REQUEST_TIMEOUT_MS !== undefined
      ? parseStrictInteger(env.AGENT_REQUEST_TIMEOUT_MS, "AGENT_REQUEST_TIMEOUT_MS", { min: 1 })
      : 15000;

  const dryRun =
    env.AGENT_DRY_RUN?.trim().toLowerCase() === "true" ||
    env.AGENT_DRY_RUN?.trim() === "1";

  return {
    sqlServerConnectionString,
    deviceSerial,
    sourceTable: CANONICAL_SOURCE_TABLE,
    backendUrl,
    agentSecret,
    extractionMode: rawMode,
    backfillBoundaryDate: env.AGENT_BACKFILL_BOUNDARY_DATE?.trim() || "2026-10-01T00:00:00+05:30",
    routineOverlapDays,
    batchSize,
    maxRetries,
    retryDelayMs,
    requestTimeoutMs,
    dryRun,
    nodeEnv: rawNodeEnv,
  };
}
