import { formatSqlServerTimestampToIST } from "./agentTimestamp";

/**
 * Raw punch row directly retrieved from SQL Server dbo.Atten.
 *
 * Source Table: dbo.Atten
 * Known Columns:
 * - EmployeeCode (varchar/nvarchar)
 * - LogDateTime (datetime)
 * - LogDate (datetime)
 * - LogTime (varchar/datetime)
 * - Direction (varchar, typically 'out')
 */
export interface RawSqlAttenRow {
  EmployeeCode: string | number;
  LogDateTime: unknown;
  LogDate?: unknown;
  LogTime?: unknown;
  Direction?: string | null;
}

/**
 * Validated punch formatted for POST /api/attendance-machine/agent-sync.
 */
export interface AgentSyncPunchPayload {
  employeeCode: string;
  punchTime: string; // ISO-8601 with +05:30
  direction: string | null;
}

/**
 * Complete batch payload for POST /api/attendance-machine/agent-sync.
 */
export interface AgentSyncBatchPayload {
  deviceSerial: string;
  sourceTable: string;
  punches: AgentSyncPunchPayload[];
}

export const MAX_PUNCH_BATCH_SIZE = 1000;

/**
 * Builds and validates batches of punches matching the backend contract:
 * - deviceSerial: string (<= 100 chars)
 * - sourceTable: string (<= 200 chars)
 * - punches: Array up to MAX_PUNCH_BATCH_SIZE (1000)
 *   - employeeCode: non-empty string (<= 100 chars)
 *   - punchTime: valid ISO-8601 with explicit timezone (e.g. +05:30)
 *   - direction: string | null (<= 50 chars)
 */
export function buildAgentBatches(
  rows: RawSqlAttenRow[],
  deviceSerial: string,
  sourceTable = "dbo.Atten",
  batchSize = MAX_PUNCH_BATCH_SIZE
): AgentSyncBatchPayload[] {
  if (!deviceSerial || !deviceSerial.trim()) {
    throw new Error("Device serial is required to build agent batches.");
  }

  if (
    typeof batchSize !== "number" ||
    !Number.isInteger(batchSize) ||
    batchSize < 1 ||
    batchSize > MAX_PUNCH_BATCH_SIZE
  ) {
    throw new Error(
      `Batch size must be a finite integer between 1 and ${MAX_PUNCH_BATCH_SIZE} (got ${batchSize}).`
    );
  }

  const validatedPunches: AgentSyncPunchPayload[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row) continue;

    const rawCode = row.EmployeeCode;
    if (rawCode === null || rawCode === undefined || String(rawCode).trim() === "") {
      throw new Error(`Row ${i} from SQL Server has missing or empty EmployeeCode.`);
    }
    const employeeCode = String(rawCode).trim();

    if (row.LogDateTime === null || row.LogDateTime === undefined) {
      throw new Error(`Row ${i} from SQL Server has missing LogDateTime for employee ${employeeCode}.`);
    }

    const wireTimestamp = formatSqlServerTimestampToIST(row.LogDateTime);
    const direction =
      row.Direction !== undefined && row.Direction !== null
        ? String(row.Direction).trim()
        : null;

    validatedPunches.push({
      employeeCode,
      punchTime: wireTimestamp,
      direction,
    });
  }

  const batches: AgentSyncBatchPayload[] = [];
  for (let i = 0; i < validatedPunches.length; i += batchSize) {
    batches.push({
      deviceSerial: deviceSerial.trim(),
      sourceTable: sourceTable.trim(),
      punches: validatedPunches.slice(i, i + batchSize),
    });
  }

  // If there are 0 punches, do not create or send an empty batch
  return batches;
}
