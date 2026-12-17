import { Pool, PoolClient } from "pg";
import defaultPool from "../../config/db";
import { resolveEmployeeShiftWithClient } from "./shiftResolution.service";
import { processTransactionsWithClient } from "./attendanceMachineProcessor.service";
import { syncAttendanceToDatabaseWithClient } from "./attendanceSync.service";
import { lockAndCheckFinalizedPayroll } from "../payrollLock.service";
import { MachineTransaction, ShiftMapping } from "./types";
import { getPreviousLocalWorkDate } from "./attendanceQueue.service";

/**
 * Worker application-level default constants.
 * Note: Migration 004 does not define a max_retries column;
 * these are managed as application configuration defaults.
 */
export const DEFAULT_BATCH_SIZE = 5;
export const DEFAULT_LEASE_SECONDS = 60;
export const MAX_JOB_RETRIES = 5;
export const BASE_BACKOFF_SECONDS = 30;
export const MAX_BACKOFF_SECONDS = 900;
export const DEFAULT_POLL_INTERVAL_MS = 5000;

export interface WorkerConfig {
  batchSize?: number;
  leaseSeconds?: number;
  maxRetries?: number;
  baseBackoffSeconds?: number;
  maxBackoffSeconds?: number;
  pollIntervalMs?: number;
}

export interface ClaimedAttendanceJob {
  id: number;
  employeeId: number;
  workDate: string; // YYYY-MM-DD
  version: number;
  retryCount: number;
  claimToken: string; // UUID
  claimedAt: Date;
  leaseExpiresAt: Date;
}

export type JobProcessingOutcome =
  | "COMPLETED"
  | "RETRY"
  | "FAILED"
  | "QUARANTINED"
  | "SKIPPED_LOST_OWNERSHIP";

export interface JobProcessResult {
  jobId: number;
  employeeId: number;
  workDate: string;
  outcome: JobProcessingOutcome;
  error?: string;
  retryCount?: number;
  backoffSeconds?: number;
}

export interface BatchProcessResult {
  claimedCount: number;
  completedCount: number;
  retryCount: number;
  failedCount: number;
  quarantinedCount: number;
  lostOwnershipCount: number;
  results: JobProcessResult[];
}

/**
 * Computes the calendar date immediately following the given work date (YYYY-MM-DD).
 * Uses UTC-based calendar arithmetic to reliably handle month/year rollovers.
 */
export function getNextLocalWorkDate(workDate: string): string {
  const [yearStr, monthStr, dayStr] = workDate.split("-");
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10) - 1;
  const day = parseInt(dayStr, 10);

  const nextInstant = new Date(Date.UTC(year, month, day + 1));
  const y = nextInstant.getUTCFullYear();
  const m = String(nextInstant.getUTCMonth() + 1).padStart(2, "0");
  const d = String(nextInstant.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Calculates exponential backoff in seconds based on retry count.
 * Formula: Math.min(baseSeconds * 2^retryCount, maxSeconds)
 */
export function calculateBackoffSeconds(
  retryCount: number,
  baseSeconds = BASE_BACKOFF_SECONDS,
  maxSeconds = MAX_BACKOFF_SECONDS
): number {
  const exp = Math.min(baseSeconds * Math.pow(2, retryCount), maxSeconds);
  return Math.round(exp);
}

/**
 * Evaluates whether a shift assignment spans across midnight.
 * A night shift is defined by endTime < startTime (e.g. 08:00:00 < 20:00:00).
 */
export function isOvernightShift(shift: ShiftMapping): boolean {
  return shift.endTime < shift.startTime;
}

export interface ShiftWindowUtc {
  windowStartUtc: string; // YYYY-MM-DD HH:mm:ss.sss
  windowEndUtc: string;
  isNightShift: boolean;
}

/**
 * Computes the evidence-based punch query window in UTC based on employee shift schedule.
 *
 * IST is fixed at UTC+05:30.
 *
 * Rules:
 * 1. Day Shift (endTime >= startTime, e.g. 08:00–17:00 IST):
 *    Window IST: [workDate 00:00:00, workDate 23:59:59.999]
 *    Window UTC: [(workDate - 1) 18:30:00.000, workDate 18:29:59.999]
 *    Prevents unclosed day shifts from bleeding into the next morning.
 *
 * 2. Overnight Shift (endTime < startTime, e.g. 20:00–08:00 IST):
 *    Window IST: [workDate 12:00:00, (workDate + 1) 14:00:00]
 *    Window UTC: [workDate 06:30:00.000, (workDate + 1) 08:30:00.000]
 *    Captures both evening check-in and next-morning checkout up to 14:00.
 */
export function calculateShiftWindowUtc(
  shift: ShiftMapping,
  workDate: string
): ShiftWindowUtc {
  const isNight = isOvernightShift(shift);

  if (isNight) {
    const nextDate = getNextLocalWorkDate(workDate);
    return {
      windowStartUtc: `${workDate} 06:30:00.000`,
      windowEndUtc: `${nextDate} 08:30:00.000`,
      isNightShift: true,
    };
  }

  const prevDate = getPreviousLocalWorkDate(workDate);
  return {
    windowStartUtc: `${prevDate} 18:30:00.000`,
    windowEndUtc: `${workDate} 18:30:00.000`,
    isNightShift: false,
  };
}

/**
 * Transaction 1: Atomically claims a batch of mapped jobs from the queue.
 *
 * Invariant Guarantees:
 * - Uses `FOR UPDATE SKIP LOCKED` inside a Common Table Expression (CTE).
 * - Claims only mapped jobs (`employee_id IS NOT NULL`).
 * - Generates a distinct `gen_random_uuid()` claim token for every claimed job.
 * - Reopened terminal jobs (which were reset to `PENDING` by new punches) have their
 *   `retry_count` reset to 0 so they do not inherit stale retry history.
 * - Active backoffs for `RETRY` and running leases for `PROCESSING` are strictly preserved.
 */
export async function claimAttendanceJobs(
  client: PoolClient,
  limit = DEFAULT_BATCH_SIZE,
  leaseSeconds = DEFAULT_LEASE_SECONDS
): Promise<ClaimedAttendanceJob[]> {
  const query = `
    WITH claimable AS (
      SELECT id
      FROM public.attendance_processing_jobs
      WHERE employee_id IS NOT NULL
        AND (
          (status = 'PENDING')
          OR (status = 'RETRY' AND lease_expires_at <= NOW())
          OR (status = 'PROCESSING' AND lease_expires_at <= NOW())
        )
      ORDER BY work_date ASC, id ASC
      FOR UPDATE SKIP LOCKED
      LIMIT $1::integer
    )
    UPDATE public.attendance_processing_jobs j
    SET status = 'PROCESSING',
        claim_token = gen_random_uuid(),
        claimed_at = NOW(),
        lease_expires_at = NOW() + ($2::text || ' seconds')::interval,
        retry_count = CASE
          WHEN j.status = 'PENDING' THEN 0
          ELSE j.retry_count
        END,
        updated_at = NOW()
    FROM claimable c
    WHERE j.id = c.id
    RETURNING
      j.id,
      j.employee_id,
      j.work_date::text AS work_date,
      j.version,
      j.retry_count,
      j.claim_token,
      j.claimed_at,
      j.lease_expires_at;
  `;

  const res = await client.query(query, [limit, leaseSeconds]);

  return res.rows.map((row) => ({
    id: Number(row.id),
    employeeId: Number(row.employee_id),
    workDate: String(row.work_date),
    version: Number(row.version),
    retryCount: Number(row.retry_count),
    claimToken: String(row.claim_token),
    claimedAt: new Date(row.claimed_at),
    leaseExpiresAt: new Date(row.lease_expires_at),
  }));
}

/**
 * Fenced Failure Transition: Updates a job to RETRY, FAILED, or QUARANTINED.
 *
 * Invariant Guarantees:
 * - Requires matching `id`, matching `claim_token`, matching `version`,
 *   AND an active unexpired lease (`lease_expires_at > NOW()`).
 * - A stale worker whose lease expired or who lost ownership modifies 0 rows.
 * - Returns `true` if transition was successfully recorded, `false` if ownership was lost.
 */
export async function fencedJobFailure(
  client: PoolClient,
  job: ClaimedAttendanceJob,
  newStatus: "RETRY" | "FAILED" | "QUARANTINED",
  errorMessage: string,
  backoffSeconds = 0
): Promise<boolean> {
  const query = `
    UPDATE public.attendance_processing_jobs
    SET status = $1::character varying(50),
        retry_count = CASE
          WHEN $1::character varying(50) = 'RETRY' THEN retry_count + 1
          ELSE retry_count
        END,
        claim_token = NULL,
        claimed_at = NULL,
        lease_expires_at = CASE
          WHEN $1::character varying(50) = 'RETRY' THEN NOW() + ($2::text || ' seconds')::interval
          ELSE NULL
        END,
        last_error = $3::text,
        updated_at = NOW()
    WHERE id = $4::integer
      AND claim_token = $5::uuid
      AND version = $6::integer
      AND lease_expires_at > NOW();
  `;

  const res = await client.query(query, [
    newStatus,
    backoffSeconds,
    errorMessage,
    job.id,
    job.claimToken,
    job.version,
  ]);

  return res.rowCount === 1;
}

/**
 * Fetches raw biometric punches from the staging table for a specific employee
 * across the specified UTC window.
 *
 * CRITICAL TIMESTAMP INVARIANT:
 * `punch_time` is `TIMESTAMP WITHOUT TIME ZONE` storing UTC wall-clock time.
 * To bypass host OS timezone parsing in node-postgres and eliminate Windows/Linux
 * host distortion, timestamps are formatted via PostgreSQL `to_char` as explicit
 * IST strings (`+05:30`).
 */
export async function fetchRawPunchesForJob(
  client: PoolClient,
  employeeId: number,
  windowStartUtc: string,
  windowEndUtc: string
): Promise<MachineTransaction[]> {
  const query = `
    SELECT
      p.id,
      p.device_serial,
      p.employee_code,
      to_char(p.punch_time + INTERVAL '5 hours 30 minutes', 'YYYY-MM-DD"T"HH24:MI:SS"+05:30"') AS transaction_time,
      p.direction
    FROM public.attendance_machine_sqlserver_punches p
    WHERE p.employee_id = $1::integer
      AND p.punch_time >= $2::timestamp
      AND p.punch_time < $3::timestamp
    ORDER BY p.punch_time ASC, p.id ASC;
  `;

  const res = await client.query(query, [employeeId, windowStartUtc, windowEndUtc]);

  return res.rows.map((row) => ({
    machineUserId: String(row.employee_code),
    transactionTime: String(row.transaction_time),
    verificationType: row.direction ? String(row.direction) : "FINGERPRINT",
    deviceSerial: String(row.device_serial),
  }));
}

/**
 * Processes a single claimed job adhering to the strict Two-Transaction architecture:
 *
 * Phase 1: Compute (Non-transactional / read-only)
 *   - Resolves shift pattern / daily duty.
 *   - Quarantines job if shift is missing or ambiguous.
 *   - Calculates shift-derived window.
 *   - Fetches punches with explicit IST formatting.
 *   - Runs in-memory attendance processor pairing.
 *
 * Phase 2: Transaction 2 (Atomic Commit Fence & Persistence)
 *   - Locks job row with `FOR UPDATE` verifying token, version, and unexpired lease.
 *   - If fence holds: executes `syncAttendanceToDatabaseWithClient()` and marks job `COMPLETED`.
 *   - If fence fails: immediately rolls back without touching attendance.
 *
 * Failure Paths:
 *   - Fenced update to `RETRY` (with exponential backoff) or `FAILED` (if max retries reached).
 *   - Fenced update to `QUARANTINED` for shift/data anomalies.
 */
export async function processClaimedJob(
  job: ClaimedAttendanceJob,
  pool: Pool = defaultPool,
  config?: WorkerConfig
): Promise<JobProcessResult> {
  const maxRetries = config?.maxRetries ?? MAX_JOB_RETRIES;
  const baseBackoff = config?.baseBackoffSeconds ?? BASE_BACKOFF_SECONDS;
  const maxBackoff = config?.maxBackoffSeconds ?? MAX_BACKOFF_SECONDS;

  // Use a pooled client for compute queries (released before Tx 2)
  const computeClient = await pool.connect();
  let shiftResolutionResult;

  try {
    shiftResolutionResult = await resolveEmployeeShiftWithClient(
      computeClient,
      job.employeeId,
      job.workDate
    );
  } finally {
    computeClient.release();
  }

  // 1. Shift validation & quarantine handling
  if (shiftResolutionResult.status === "NO_SHIFT_ASSIGNMENT") {
    const client = await pool.connect();
    try {
      const fenced = await fencedJobFailure(
        client,
        job,
        "QUARANTINED",
        "No shift assignment found for this employee and date."
      );
      return {
        jobId: job.id,
        employeeId: job.employeeId,
        workDate: job.workDate,
        outcome: fenced ? "QUARANTINED" : "SKIPPED_LOST_OWNERSHIP",
        error: "No shift assignment found for this employee and date.",
      };
    } finally {
      client.release();
    }
  }

  if (shiftResolutionResult.status === "AMBIGUOUS_SHIFT_ASSIGNMENT") {
    const client = await pool.connect();
    try {
      const fenced = await fencedJobFailure(
        client,
        job,
        "QUARANTINED",
        "Multiple active shift assignments found for this employee and date."
      );
      return {
        jobId: job.id,
        employeeId: job.employeeId,
        workDate: job.workDate,
        outcome: fenced ? "QUARANTINED" : "SKIPPED_LOST_OWNERSHIP",
        error: "Multiple active shift assignments found for this employee and date.",
      };
    } finally {
      client.release();
    }
  }

  const shift = shiftResolutionResult.shift!;

  // 2. Shift-derived windowing & punch extraction (Compute Phase)
  const shiftWindow = calculateShiftWindowUtc(shift, job.workDate);

  let transactions: MachineTransaction[] = [];
  const punchClient = await pool.connect();
  try {
    transactions = await fetchRawPunchesForJob(
      punchClient,
      job.employeeId,
      shiftWindow.windowStartUtc,
      shiftWindow.windowEndUtc
    );
  } finally {
    punchClient.release();
  }

  // Run pairing and attendance calculation in memory
  // A dedicated client is provided for any subqueries inside processor
  const processorClient = await pool.connect();
  let processedRecords;
  try {
    processedRecords = await processTransactionsWithClient(
      processorClient,
      transactions
    );
  } finally {
    processorClient.release();
  }

  // Find the calculated record matching the job's workDate
  const matchingRecord = processedRecords.find(
    (record) => record.workDate === job.workDate
  );

  // 3. Transaction 2: Atomic Verification Fence & Persistence
  const tx2Client = await pool.connect();
  try {
    await tx2Client.query("BEGIN");

    // Canonical lock order: advisory lock -> payroll check -> job fence -> attendance
    const finalizedConflict = await lockAndCheckFinalizedPayroll(tx2Client, [
      { employeeId: job.employeeId, startDate: job.workDate },
    ]);

    // Atomic Ownership Fence
    const fenceQuery = `
      SELECT id
      FROM public.attendance_processing_jobs
      WHERE id = $1::integer
        AND claim_token = $2::uuid
        AND version = $3::integer
        AND lease_expires_at > NOW()
      FOR UPDATE;
    `;

    const fenceRes = await tx2Client.query(fenceQuery, [
      job.id,
      job.claimToken,
      job.version,
    ]);

    if (fenceRes.rows.length === 0) {
      // Ownership lost: lease expired, version changed, or reclaimed by another worker
      await tx2Client.query("ROLLBACK");
      return {
        jobId: job.id,
        employeeId: job.employeeId,
        workDate: job.workDate,
        outcome: "SKIPPED_LOST_OWNERSHIP",
        error: "Atomic commit fence rejected: lease expired or version modified.",
      };
    }

    if (finalizedConflict) {
      await tx2Client.query(
        `
        UPDATE public.attendance_processing_jobs
        SET status = 'QUARANTINED',
            claim_token = NULL,
            claimed_at = NULL,
            lease_expires_at = NULL,
            last_error = $2,
            version = version + 1,
            updated_at = NOW()
        WHERE id = $1::integer
        `,
        [
          job.id,
          `Cannot modify attendance for ${job.workDate}: finalized payroll already exists for ${finalizedConflict.payroll_month}/${finalizedConflict.payroll_year}.`,
        ]
      );
      await tx2Client.query("COMMIT");
      return {
        jobId: job.id,
        employeeId: job.employeeId,
        workDate: job.workDate,
        outcome: "QUARANTINED",
        error: `Cannot modify attendance for ${job.workDate}: finalized payroll already exists.`,
      };
    }

    // Persist calculated attendance if a matching record exists
    if (matchingRecord) {
      const syncResult = await syncAttendanceToDatabaseWithClient(
        tx2Client,
        [matchingRecord]
      );
      if (syncResult && syncResult.errors > 0) {
        const errorDetail = syncResult.details?.find(
          (d) => d.action === "ERROR"
        );
        throw new Error(
          errorDetail?.message
            ? `Attendance persistence failed: ${errorDetail.message}`
            : "Attendance persistence failed"
        );
      }
    }

    // Mark job COMPLETED and reset claim & retry state
    const completeQuery = `
      UPDATE public.attendance_processing_jobs
      SET status = 'COMPLETED',
          retry_count = 0,
          claim_token = NULL,
          claimed_at = NULL,
          lease_expires_at = NULL,
          last_error = NULL,
          updated_at = NOW()
      WHERE id = $1::integer
        AND claim_token = $2::uuid
        AND version = $3::integer
        AND lease_expires_at > NOW();
    `;

    const completeRes = await tx2Client.query(completeQuery, [
      job.id,
      job.claimToken,
      job.version,
    ]);

    if (completeRes.rowCount !== 1) {
      // Lease expired between fence check and complete update
      await tx2Client.query("ROLLBACK");
      return {
        jobId: job.id,
        employeeId: job.employeeId,
        workDate: job.workDate,
        outcome: "SKIPPED_LOST_OWNERSHIP",
        error: "Lease expired immediately before completion update.",
      };
    }

    await tx2Client.query("COMMIT");

    return {
      jobId: job.id,
      employeeId: job.employeeId,
      workDate: job.workDate,
      outcome: "COMPLETED",
    };
  } catch (error) {
    try {
      await tx2Client.query("ROLLBACK");
    } catch {
      // Suppress rollback errors
    }

    // Transient error handling with exponential backoff or terminal failure
    const errorMessage =
      error instanceof Error ? error.message : "Unknown processing error";

    const nextRetryCount = job.retryCount + 1;
    const isTerminalFailure = nextRetryCount >= maxRetries;

    const failureClient = await pool.connect();
    try {
      if (isTerminalFailure) {
        const fenced = await fencedJobFailure(
          failureClient,
          job,
          "FAILED",
          `Max retries (${maxRetries}) exceeded. Last error: ${errorMessage}`
        );
        return {
          jobId: job.id,
          employeeId: job.employeeId,
          workDate: job.workDate,
          outcome: fenced ? "FAILED" : "SKIPPED_LOST_OWNERSHIP",
          error: errorMessage,
          retryCount: nextRetryCount,
        };
      } else {
        const backoffSeconds = calculateBackoffSeconds(
          job.retryCount,
          baseBackoff,
          maxBackoff
        );
        const fenced = await fencedJobFailure(
          failureClient,
          job,
          "RETRY",
          errorMessage,
          backoffSeconds
        );
        return {
          jobId: job.id,
          employeeId: job.employeeId,
          workDate: job.workDate,
          outcome: fenced ? "RETRY" : "SKIPPED_LOST_OWNERSHIP",
          error: errorMessage,
          retryCount: nextRetryCount,
          backoffSeconds,
        };
      }
    } finally {
      failureClient.release();
    }
  } finally {
    tx2Client.release();
  }
}

/**
 * Processes a single batch of claimed jobs.
 *
 * Transaction Boundaries:
 * - Transaction 1: Acquires client, executes `claimAttendanceJobs()`, commits immediately.
 * - Compute & Tx 2: Executed sequentially per claimed job.
 */
export async function processNextBatch(
  pool: Pool = defaultPool,
  config?: WorkerConfig
): Promise<BatchProcessResult> {
  const batchSize = config?.batchSize ?? DEFAULT_BATCH_SIZE;
  const leaseSeconds = config?.leaseSeconds ?? DEFAULT_LEASE_SECONDS;

  // Transaction 1: Atomic Batch Claim
  const tx1Client = await pool.connect();
  let claimedJobs: ClaimedAttendanceJob[] = [];
  try {
    await tx1Client.query("BEGIN");
    claimedJobs = await claimAttendanceJobs(tx1Client, batchSize, leaseSeconds);
    await tx1Client.query("COMMIT");
  } catch (error) {
    try {
      await tx1Client.query("ROLLBACK");
    } catch {
      // Suppress rollback error
    }
    throw error;
  } finally {
    tx1Client.release();
  }

  const results: JobProcessResult[] = [];
  let completedCount = 0;
  let retryCount = 0;
  let failedCount = 0;
  let quarantinedCount = 0;
  let lostOwnershipCount = 0;

  for (const job of claimedJobs) {
    const jobResult = await processClaimedJob(job, pool, config);
    results.push(jobResult);

    switch (jobResult.outcome) {
      case "COMPLETED":
        completedCount++;
        break;
      case "RETRY":
        retryCount++;
        break;
      case "FAILED":
        failedCount++;
        break;
      case "QUARANTINED":
        quarantinedCount++;
        break;
      case "SKIPPED_LOST_OWNERSHIP":
        lostOwnershipCount++;
        break;
    }
  }

  return {
    claimedCount: claimedJobs.length,
    completedCount,
    retryCount,
    failedCount,
    quarantinedCount,
    lostOwnershipCount,
    results,
  };
}

/**
 * Creates an explicitly controllable worker instance for testing or background orchestration.
 * Does NOT start automatically. Lifecycle is controlled via `.start()` and `.stop()`.
 */
export function createAttendanceQueueWorker(
  pool: Pool = defaultPool,
  config?: WorkerConfig
) {
  let running = false;
  let timer: NodeJS.Timeout | null = null;
  let activePollPromise: Promise<void> | null = null;
  const pollInterval = config?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;

  async function pollLoop() {
    if (!running) return;

    try {
      const batchResult = await processNextBatch(pool, config);
      // If no jobs were claimed, wait for pollIntervalMs; otherwise process immediately
      const delay = batchResult.claimedCount === 0 ? pollInterval : 0;
      if (running) {
        timer = setTimeout(schedulePoll, delay);
      }
    } catch (err) {
      console.error("Attendance queue worker batch error:", err);
      // On unexpected top-level error, back off before retrying
      if (running) {
        timer = setTimeout(schedulePoll, pollInterval);
      }
    }
  }

  function schedulePoll() {
    if (!running) return;
    const current = pollLoop().finally(() => {
      if (activePollPromise === current) {
        activePollPromise = null;
      }
    });
    activePollPromise = current;
  }

  return {
    start() {
      if (running) return;
      running = true;
      schedulePoll();
    },
    async stop() {
      running = false;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (activePollPromise) {
        await activePollPromise;
      }
    },
    isRunning() {
      return running;
    },
    async processOnce() {
      return processNextBatch(pool, config);
    },
  };
}
