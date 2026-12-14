import { AgentConfig, validateAndLoadConfig } from "./agentConfig";
import {
  buildExtractionQuery,
  readAttenPunches,
  SqlServerConnector,
} from "./agentSqlServerReader";
import { buildAgentBatches, RawSqlAttenRow } from "./agentPayloadBuilder";
import {
  AgentIngestionClient,
  BatchSendResult,
} from "./agentIngestionClient";

export interface AgentRunSummary {
  mode: "backfill" | "routine" | "full";
  deviceSerial: string;
  sourceTable: string;
  queryDescription: string;
  rowsExtracted: number;
  totalBatches: number;
  successfulBatches: number;
  failedBatches: number;
  totalPunchesTransferred: number;
  success: boolean;
  batchResults: BatchSendResult[];
  error?: string;
}

/**
 * Attendance Agent Orchestrator
 *
 * Coordinates the full extraction and transfer lifecycle:
 * 1. Validates configuration.
 * 2. Prepares parameterized extraction query based on mode (backfill, routine, full).
 * 3. Reads records from SQL Server dbo.Atten.
 * 4. Normalizes timestamps into canonical ISO with explicit +05:30 offset.
 * 5. Partitions records into bounded batches (<= 1000 items).
 * 6. Dispatches batches to cloud endpoint with M2M header authentication.
 * 7. Records operational telemetry without logging credentials.
 */
export class AttendanceAgentService {
  private readonly config: AgentConfig;
  private readonly client: AgentIngestionClient;

  constructor(
    configOverride?: AgentConfig,
    clientOverride?: AgentIngestionClient
  ) {
    this.config = configOverride ?? validateAndLoadConfig();
    this.client =
      clientOverride ??
      new AgentIngestionClient({
        backendUrl: this.config.backendUrl,
        agentSecret: this.config.agentSecret,
        timeoutMs: this.config.requestTimeoutMs,
        maxRetries: this.config.maxRetries,
        retryDelayMs: this.config.retryDelayMs,
        nodeEnv: this.config.nodeEnv,
      });
  }

  /**
   * Run the sync operation.
   *
   * @param connector Injectable connector for SQL Server execution (allows unit test isolation).
   * @param referenceDate Optional reference Date for routine window calculation.
   */
  public async runSync(
    connector: SqlServerConnector,
    referenceDate?: Date,
    runOptions?: { isShuttingDown?: () => boolean }
  ): Promise<AgentRunSummary> {
    console.log(
      `[AttendanceAgent] Starting sync in mode='${this.config.extractionMode}' for device='${this.config.deviceSerial}'`
    );

    const querySpec = buildExtractionQuery(this.config.extractionMode, {
      backfillDate: this.config.backfillBoundaryDate,
      routineDays: this.config.routineOverlapDays,
      referenceDate,
      sourceTable: this.config.sourceTable,
    });

    console.log(`[AttendanceAgent] Extraction query: ${querySpec.description}`);

    let rawRows: RawSqlAttenRow[] = [];
    try {
      rawRows = await readAttenPunches(
        this.config.sqlServerConnectionString,
        querySpec,
        connector
      );
      console.log(`[AttendanceAgent] Extracted ${rawRows.length} rows from SQL Server.`);
    } catch (sqlErr) {
      const msg = sqlErr instanceof Error ? sqlErr.message : String(sqlErr);
      console.error(`[AttendanceAgent] Failed reading from SQL Server: ${msg}`);
      return {
        mode: this.config.extractionMode,
        deviceSerial: this.config.deviceSerial,
        sourceTable: this.config.sourceTable,
        queryDescription: querySpec.description,
        rowsExtracted: 0,
        totalBatches: 0,
        successfulBatches: 0,
        failedBatches: 0,
        totalPunchesTransferred: 0,
        success: false,
        batchResults: [],
        error: `SQL Server read failed: ${msg}`,
      };
    }

    if (rawRows.length === 0) {
      console.log(
        "[AttendanceAgent] Zero punches extracted from SQL Server. No HTTP batches to dispatch."
      );
      return {
        mode: this.config.extractionMode,
        deviceSerial: this.config.deviceSerial,
        sourceTable: this.config.sourceTable,
        queryDescription: querySpec.description,
        rowsExtracted: 0,
        totalBatches: 0,
        successfulBatches: 0,
        failedBatches: 0,
        totalPunchesTransferred: 0,
        success: true,
        batchResults: [],
      };
    }

    const batches = buildAgentBatches(
      rawRows,
      this.config.deviceSerial,
      this.config.sourceTable,
      this.config.batchSize
    );

    console.log(
      `[AttendanceAgent] Built ${batches.length} batch(es) for cloud delivery.`
    );

    // Safe Dry-Run Mode: validates payload building and displays sanitized summary without network traffic
    if (this.config.dryRun) {
      const totalPunchesInBatches = batches.reduce(
        (sum, b) => sum + b.punches.length,
        0
      );
      console.log(
        `[AttendanceAgent] DRY-RUN MODE: No HTTP requests sent. Extracted: ${rawRows.length} rows, Batches: ${batches.length}, Total Punches: ${totalPunchesInBatches}.`
      );
      return {
        mode: this.config.extractionMode,
        deviceSerial: this.config.deviceSerial,
        sourceTable: this.config.sourceTable,
        queryDescription: querySpec.description,
        rowsExtracted: rawRows.length,
        totalBatches: batches.length,
        successfulBatches: 0,
        failedBatches: 0,
        totalPunchesTransferred: 0,
        success: true,
        batchResults: [],
      };
    }

    const batchResults: BatchSendResult[] = [];
    let successfulBatches = 0;
    let failedBatches = 0;
    let totalPunchesTransferred = 0;
    let interruptedByShutdown = false;

    for (let i = 0; i < batches.length; i++) {
      if (runOptions?.isShuttingDown?.()) {
        console.warn(
          `[AttendanceAgent] Shutdown requested; stopping before batch ${i + 1}/${batches.length}.`
        );
        interruptedByShutdown = true;
        break;
      }

      const batch = batches[i];
      console.log(
        `[AttendanceAgent] Sending batch ${i + 1}/${batches.length} (${batch.punches.length} punches)...`
      );

      const result = await this.client.sendBatch(batch, i, {
        isShuttingDown: runOptions?.isShuttingDown,
      });
      batchResults.push(result);

      if (result.acknowledged) {
        successfulBatches++;
        totalPunchesTransferred += result.stored;
        console.log(
          `[AttendanceAgent] Batch ${i + 1} acknowledged by cloud. Stored/deduped: ${result.stored}`
        );
      } else {
        failedBatches++;
        console.error(
          `[AttendanceAgent] Batch ${i + 1} FAILED after ${result.attempts} attempts: ${result.error}`
        );
        // On batch failure, stop dispatching subsequent batches to preserve order and avoid cascading failures
        break;
      }
    }

    const allSucceeded =
      !interruptedByShutdown &&
      failedBatches === 0 &&
      (batches.length === 0 || successfulBatches === batches.length);

    console.log(
      `[AttendanceAgent] Sync finished. Status: ${
        allSucceeded ? "SUCCESS" : interruptedByShutdown ? "INTERRUPTED" : "PARTIAL/FAILED"
      }. Transferred punches: ${totalPunchesTransferred}. Batches: ${successfulBatches}/${batches.length}`
    );

    return {
      mode: this.config.extractionMode,
      deviceSerial: this.config.deviceSerial,
      sourceTable: this.config.sourceTable,
      queryDescription: querySpec.description,
      rowsExtracted: rawRows.length,
      totalBatches: batches.length,
      successfulBatches,
      failedBatches,
      totalPunchesTransferred,
      success: allSucceeded,
      batchResults,
      error:
        failedBatches > 0
          ? batchResults[batchResults.length - 1].error
          : interruptedByShutdown
            ? "Interrupted by shutdown signal."
            : undefined,
    };
  }
}
