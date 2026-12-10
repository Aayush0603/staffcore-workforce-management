import { RawSqlAttenRow } from "./agentPayloadBuilder";

export interface SqlReaderQuery {
  sql: string;
  parameters: unknown[];
  description: string;
}

export interface SqlServerConnection {
  query(sql: string, parameters?: unknown[]): Promise<any[]>;
  close(): Promise<void>;
}

export type SqlServerConnector = (
  connectionString: string
) => Promise<SqlServerConnection>;

export const ALLOWED_SOURCE_TABLE = "dbo.Atten";
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000; // +05:30 in milliseconds

/**
 * Validates the SQL Server source table identifier.
 * Strictly permits only 'dbo.Atten' to prevent SQL injection or arbitrary table reads.
 */
export function validateSourceTable(sourceTable?: string): string {
  if (!sourceTable || sourceTable.trim() === "") {
    return ALLOWED_SOURCE_TABLE;
  }
  const trimmed = sourceTable.trim();
  if (trimmed.toLowerCase() !== ALLOWED_SOURCE_TABLE.toLowerCase()) {
    throw new Error(
      `Invalid source table: '${sourceTable}'. Only '${ALLOWED_SOURCE_TABLE}' is permitted.`
    );
  }
  return ALLOWED_SOURCE_TABLE;
}

/**
 * Deterministically formats the routine extraction cutoff timestamp in Indian Standard Time (IST, UTC+05:30),
 * completely independent of the host operating system's local timezone.
 */
export function formatCutoffInIST(date: Date, overlapDays: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const cutoffMs = date.getTime() + IST_OFFSET_MS - overlapDays * 24 * 60 * 60 * 1000;
  const istDate = new Date(cutoffMs);

  return `${istDate.getUTCFullYear()}-${pad(istDate.getUTCMonth() + 1)}-${pad(
    istDate.getUTCDate()
  )} ${pad(istDate.getUTCHours())}:${pad(istDate.getUTCMinutes())}:${pad(
    istDate.getUTCSeconds()
  )}`;
}

/**
 * Builds the parameterized query according to extraction mode:
 *
 * 1. 'backfill':
 *    Extracts all punches on or after the historical boundary (e.g. 2026-10-01).
 *    Used on initial deployment or when rebuilding cloud staging.
 *
 * 2. 'routine':
 *    Extracts all punches from a rolling 14-day overlap window before current time (in IST).
 *    Safely absorbs late manual downloads in eTimeTrackLite without skipping rows.
 *
 * 3. 'full':
 *    Extracts all records from dbo.Atten without date filtering.
 *    Used only for manual full reconciliation of older historical data.
 */
export function buildExtractionQuery(
  mode: "backfill" | "routine" | "full",
  options: {
    backfillDate?: string; // YYYY-MM-DD
    routineDays?: number;
    referenceDate?: Date; // For deterministic testing
    sourceTable?: string;
  } = {}
): SqlReaderQuery {
  const sourceTable = validateSourceTable(options.sourceTable);
  const refDate = options.referenceDate ?? new Date();

  // Query only the 5 confirmed columns with LogDateTime explicitly converted to string via style 121 (YYYY-MM-DD HH:mm:ss.mmm)
  const baseSelect = `
    SELECT
      EmployeeCode,
      CONVERT(VARCHAR(23), LogDateTime, 121) AS LogDateTime,
      LogDate,
      LogTime,
      Direction
    FROM ${sourceTable}
  `.trim();

  const orderBy = `
    ORDER BY
      LogDateTime ASC,
      EmployeeCode ASC
  `.trim();

  if (mode === "full") {
    return {
      sql: `${baseSelect} ${orderBy}`,
      parameters: [],
      description: `Full table extraction from ${sourceTable} (all records)`,
    };
  }

  if (mode === "backfill") {
    const rawBoundary = options.backfillDate || "2026-10-01";
    // Extract YYYY-MM-DD
    const boundary = rawBoundary.split("T")[0];
    return {
      sql: `${baseSelect} WHERE LogDateTime >= ? ${orderBy}`,
      parameters: [`${boundary} 00:00:00`],
      description: `Backfill extraction from ${sourceTable} starting at ${boundary} 00:00:00`,
    };
  }

  // Routine mode (configurable IST overlap window, default 14 days)
  const overlapDays = options.routineDays ?? 14;
  const cutoffStr = formatCutoffInIST(refDate, overlapDays);

  return {
    sql: `${baseSelect} WHERE LogDateTime >= ? ${orderBy}`,
    parameters: [cutoffStr],
    description: `Routine ${overlapDays}-day overlapping window extraction from ${sourceTable} (since ${cutoffStr})`,
  };
}

/**
 * Execute the read against SQL Server using the provided connector.
 */
export async function readAttenPunches(
  connectionString: string,
  querySpec: SqlReaderQuery,
  connector: SqlServerConnector
): Promise<RawSqlAttenRow[]> {
  const connection = await connector(connectionString);
  try {
    const rows = await connection.query(querySpec.sql, querySpec.parameters);
    return rows as RawSqlAttenRow[];
  } finally {
    try {
      await connection.close();
    } catch {
      // Ignore close error to preserve query result
    }
  }
}
