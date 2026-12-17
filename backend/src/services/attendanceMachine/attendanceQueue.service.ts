import { PoolClient } from "pg";
import defaultPool from "../../config/db";
import { resolveEmployeeShiftWithClient } from "./shiftResolution.service";
import { lockAndCheckFinalizedPayroll } from "../payrollLock.service";
import { insertAuditLogInTransaction } from "../audit.service";
import { resolveMachineEmployeeWithClient } from "./machineMapping.service";

/**
 * IST offset in milliseconds (+05:30 = 5 hours 30 minutes).
 */
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/**
 * Converts a punch UTC Date instant into the hospital's local calendar date (YYYY-MM-DD)
 * under Indian Standard Time (UTC+05:30).
 *
 * Guaranteed 100% independent of Node host timezone.
 */
export function getHospitalLocalWorkDate(punchTime: Date): string {
  const istInstant = new Date(punchTime.getTime() + IST_OFFSET_MS);
  const y = istInstant.getUTCFullYear();
  const m = String(istInstant.getUTCMonth() + 1).padStart(2, "0");
  const d = String(istInstant.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Calculates the calendar date immediately preceding the given work date (YYYY-MM-DD).
 *
 * Uses UTC-based calendar arithmetic to reliably handle month rollovers,
 * leap years, and year rollovers without host timezone influence.
 */
export function getPreviousLocalWorkDate(workDate: string): string {
  const [yearStr, monthStr, dayStr] = workDate.split("-");
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10) - 1;
  const day = parseInt(dayStr, 10);

  const prevInstant = new Date(Date.UTC(year, month, day - 1));
  const y = prevInstant.getUTCFullYear();
  const m = String(prevInstant.getUTCMonth() + 1).padStart(2, "0");
  const d = String(prevInstant.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Sorts raw punch records deterministically by (source_table ASC, source_record_key ASC)
 * before acquiring row-level locks or performing staging inserts.
 */
export function sortRawPunchesForDeterministicLocking<
  T extends { punchTime: Date; employeeCode: string }
>(punches: T[], sourceTable: string): T[] {
  return [...punches].sort((a, b) => {
    const keyA = [a.employeeCode, a.punchTime.toISOString()].join("|");
    const keyB = [b.employeeCode, b.punchTime.toISOString()].join("|");

    const tableCompare = sourceTable.localeCompare(sourceTable);
    if (tableCompare !== 0) return tableCompare;

    return keyA.localeCompare(keyB);
  });
}

export interface MappedQueueTarget {
  type: "MAPPED";
  employeeId: number;
  workDate: string;
  hasNewPunches: boolean;
}

export interface UnmappedQueueTarget {
  type: "UNMAPPED";
  deviceSerial: string;
  employeeCode: string;
  workDate: string;
  hasNewPunches: boolean;
}

export type QueueTarget = MappedQueueTarget | UnmappedQueueTarget;

/**
 * Sorts mapped queue targets deterministically by (employee_id ASC, work_date ASC).
 */
export function sortMappedTargets(
  targets: MappedQueueTarget[]
): MappedQueueTarget[] {
  return [...targets].sort((a, b) => {
    if (a.employeeId !== b.employeeId) {
      return a.employeeId - b.employeeId;
    }
    return a.workDate.localeCompare(b.workDate);
  });
}

/**
 * Sorts unmapped queue targets deterministically by (device_serial ASC, employee_code ASC, work_date ASC).
 */
export function sortUnmappedTargets(
  targets: UnmappedQueueTarget[]
): UnmappedQueueTarget[] {
  return [...targets].sort((a, b) => {
    const serialCompare = a.deviceSerial.localeCompare(b.deviceSerial);
    if (serialCompare !== 0) return serialCompare;

    const codeCompare = a.employeeCode.localeCompare(b.employeeCode);
    if (codeCompare !== 0) return codeCompare;

    return a.workDate.localeCompare(b.workDate);
  });
}

export interface EnqueuedJobSummary {
  id: number;
  employeeId: number | null;
  deviceSerial: string | null;
  employeeCode: string | null;
  workDate: string;
  status: string;
  version: number;
  hasNewPunches: boolean;
  action: "INSERTED" | "UPDATED" | "UNCHANGED";
  claimToken?: string | null;
  claimedAt?: Date | null;
  leaseExpiresAt?: Date | null;
}

export interface EnqueueResult {
  mappedTargetsCount: number;
  unmappedTargetsCount: number;
  jobs: EnqueuedJobSummary[];
}

export interface PunchWithInsertFlag {
  employeeCode: string;
  punchTime: Date;
  isInserted: boolean;
}

/**
 * Evaluates candidate queue targets for each punch (dates T and T-1 independently),
 * deduplicates targets across the batch, aggregates `hasNewPunches` flags,
 * sorts targets deterministically to prevent deadlocks, and enqueues jobs into
 * `public.attendance_processing_jobs` within the caller's transaction.
 */
export async function enqueueAttendanceJobsForPunches(
  client: PoolClient,
  deviceSerial: string,
  punches: PunchWithInsertFlag[]
): Promise<EnqueueResult> {
  const mappedTargetsMap = new Map<string, MappedQueueTarget>();
  const unmappedTargetsMap = new Map<string, UnmappedQueueTarget>();

  for (const punch of punches) {
    const workDateT = getHospitalLocalWorkDate(punch.punchTime);
    const workDatePrev = getPreviousLocalWorkDate(workDateT);

    // Independently resolve mapping for Date T
    const mappingT = await resolveMachineEmployeeWithClient(
      client,
      punch.employeeCode,
      deviceSerial,
      workDateT
    );

    if (mappingT.status === "MAPPED" && mappingT.mapping) {
      const key = `MAPPED:${mappingT.mapping.employeeId}:${workDateT}`;
      const existing = mappedTargetsMap.get(key);
      if (existing) {
        existing.hasNewPunches = existing.hasNewPunches || punch.isInserted;
      } else {
        mappedTargetsMap.set(key, {
          type: "MAPPED",
          employeeId: mappingT.mapping.employeeId,
          workDate: workDateT,
          hasNewPunches: punch.isInserted,
        });
      }
    } else {
      const key = `UNMAPPED:${deviceSerial}:${punch.employeeCode}:${workDateT}`;
      const existing = unmappedTargetsMap.get(key);
      if (existing) {
        existing.hasNewPunches = existing.hasNewPunches || punch.isInserted;
      } else {
        unmappedTargetsMap.set(key, {
          type: "UNMAPPED",
          deviceSerial,
          employeeCode: punch.employeeCode,
          workDate: workDateT,
          hasNewPunches: punch.isInserted,
        });
      }
    }

    // Independently resolve mapping for Date T-1
    const mappingPrev = await resolveMachineEmployeeWithClient(
      client,
      punch.employeeCode,
      deviceSerial,
      workDatePrev
    );

    if (mappingPrev.status === "MAPPED" && mappingPrev.mapping) {
      const key = `MAPPED:${mappingPrev.mapping.employeeId}:${workDatePrev}`;
      const existing = mappedTargetsMap.get(key);
      if (existing) {
        existing.hasNewPunches = existing.hasNewPunches || punch.isInserted;
      } else {
        mappedTargetsMap.set(key, {
          type: "MAPPED",
          employeeId: mappingPrev.mapping.employeeId,
          workDate: workDatePrev,
          hasNewPunches: punch.isInserted,
        });
      }
    } else {
      const key = `UNMAPPED:${deviceSerial}:${punch.employeeCode}:${workDatePrev}`;
      const existing = unmappedTargetsMap.get(key);
      if (existing) {
        existing.hasNewPunches = existing.hasNewPunches || punch.isInserted;
      } else {
        unmappedTargetsMap.set(key, {
          type: "UNMAPPED",
          deviceSerial,
          employeeCode: punch.employeeCode,
          workDate: workDatePrev,
          hasNewPunches: punch.isInserted,
        });
      }
    }
  }

  // Deterministic sorting to guarantee deadlock-free locking
  const sortedMapped = sortMappedTargets(Array.from(mappedTargetsMap.values()));
  const sortedUnmapped = sortUnmappedTargets(
    Array.from(unmappedTargetsMap.values())
  );

  const jobSummaries: EnqueuedJobSummary[] = [];

  // Execute Mapped Targets
  for (const target of sortedMapped) {
    if (target.hasNewPunches) {
      // New punch arrived: full UPSERT, increment version, reset terminal statuses to PENDING
      // Explicitly clear claim metadata when reopening from COMPLETED, FAILED, or QUARANTINED,
      // while strictly preserving active claim/lease metadata for PROCESSING and backoff for RETRY.
      const res = await client.query(
        `
        INSERT INTO public.attendance_processing_jobs (
          employee_id,
          work_date,
          status,
          version,
          retry_count,
          created_at,
          updated_at
        )
        VALUES ($1, $2, 'PENDING', 1, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        ON CONFLICT (employee_id, work_date) WHERE employee_id IS NOT NULL
        DO UPDATE SET
          version = attendance_processing_jobs.version + 1,
          status = CASE
            WHEN attendance_processing_jobs.status IN ('COMPLETED', 'FAILED', 'QUARANTINED')
              THEN 'PENDING'
            ELSE attendance_processing_jobs.status
          END,
          claim_token = CASE
            WHEN attendance_processing_jobs.status IN ('COMPLETED', 'FAILED', 'QUARANTINED')
              THEN NULL
            ELSE attendance_processing_jobs.claim_token
          END,
          claimed_at = CASE
            WHEN attendance_processing_jobs.status IN ('COMPLETED', 'FAILED', 'QUARANTINED')
              THEN NULL
            ELSE attendance_processing_jobs.claimed_at
          END,
          lease_expires_at = CASE
            WHEN attendance_processing_jobs.status IN ('COMPLETED', 'FAILED', 'QUARANTINED')
              THEN NULL
            ELSE attendance_processing_jobs.lease_expires_at
          END,
          updated_at = CURRENT_TIMESTAMP
        RETURNING
          id,
          employee_id,
          device_serial,
          employee_code,
          attendance_processing_jobs.work_date::text AS work_date,
          status,
          version,
          claim_token,
          claimed_at,
          lease_expires_at
        `,
        [target.employeeId, target.workDate]
      );
      const row = res.rows[0];
      const version = Number(row.version);
      jobSummaries.push({
        id: Number(row.id),
        employeeId: Number(row.employee_id),
        deviceSerial: null,
        employeeCode: null,
        workDate: typeof row.work_date === "string" ? row.work_date : target.workDate,
        status: String(row.status),
        version,
        hasNewPunches: true,
        action: version === 1 ? "INSERTED" : "UPDATED",
        claimToken: row.claim_token ? String(row.claim_token) : null,
        claimedAt: row.claimed_at ? new Date(row.claimed_at) : null,
        leaseExpiresAt: row.lease_expires_at ? new Date(row.lease_expires_at) : null,
      });
    } else {
      // Duplicate-only replay: ON CONFLICT DO NOTHING, leaves existing state, claims, and version untouched
      const res = await client.query(
        `
        INSERT INTO public.attendance_processing_jobs (
          employee_id,
          work_date,
          status,
          version,
          retry_count,
          created_at,
          updated_at
        )
        VALUES ($1, $2, 'PENDING', 1, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        ON CONFLICT (employee_id, work_date) WHERE employee_id IS NOT NULL
        DO NOTHING
        RETURNING
          id,
          employee_id,
          device_serial,
          employee_code,
          attendance_processing_jobs.work_date::text AS work_date,
          status,
          version,
          claim_token,
          claimed_at,
          lease_expires_at
        `,
        [target.employeeId, target.workDate]
      );

      if (res.rows.length > 0) {
        // Created missing queue row
        const row = res.rows[0];
        jobSummaries.push({
          id: Number(row.id),
          employeeId: Number(row.employee_id),
          deviceSerial: null,
          employeeCode: null,
          workDate: typeof row.work_date === "string" ? row.work_date : target.workDate,
          status: String(row.status),
          version: Number(row.version),
          hasNewPunches: false,
          action: "INSERTED",
          claimToken: row.claim_token ? String(row.claim_token) : null,
          claimedAt: row.claimed_at ? new Date(row.claimed_at) : null,
          leaseExpiresAt: row.lease_expires_at ? new Date(row.lease_expires_at) : null,
        });
      } else {
        // Row already existed: read current state without mutation
        const existingRes = await client.query(
          `
          SELECT
            id,
            employee_id,
            device_serial,
            employee_code,
            work_date::text AS work_date,
            status,
            version,
            claim_token,
            claimed_at,
            lease_expires_at
          FROM public.attendance_processing_jobs
          WHERE employee_id = $1
            AND work_date = $2
          `,
          [target.employeeId, target.workDate]
        );
        const row = existingRes.rows[0];
        jobSummaries.push({
          id: Number(row.id),
          employeeId: Number(row.employee_id),
          deviceSerial: null,
          employeeCode: null,
          workDate: typeof row.work_date === "string" ? row.work_date : target.workDate,
          status: String(row.status),
          version: Number(row.version),
          hasNewPunches: false,
          action: "UNCHANGED",
          claimToken: row.claim_token ? String(row.claim_token) : null,
          claimedAt: row.claimed_at ? new Date(row.claimed_at) : null,
          leaseExpiresAt: row.lease_expires_at ? new Date(row.lease_expires_at) : null,
        });
      }
    }
  }

  // Execute Unmapped Targets
  for (const target of sortedUnmapped) {
    if (target.hasNewPunches) {
      // New unmapped punch arrived: full UPSERT into QUARANTINED
      // Explicitly sets claim_token, claimed_at, and lease_expires_at to NULL.
      const res = await client.query(
        `
        INSERT INTO public.attendance_processing_jobs (
          device_serial,
          employee_code,
          work_date,
          status,
          version,
          retry_count,
          created_at,
          updated_at
        )
        VALUES ($1, $2, $3, 'QUARANTINED', 1, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        ON CONFLICT (device_serial, employee_code, work_date) WHERE employee_id IS NULL
        DO UPDATE SET
          version = attendance_processing_jobs.version + 1,
          status = 'QUARANTINED',
          claim_token = NULL,
          claimed_at = NULL,
          lease_expires_at = NULL,
          updated_at = CURRENT_TIMESTAMP
        RETURNING
          id,
          employee_id,
          device_serial,
          employee_code,
          attendance_processing_jobs.work_date::text AS work_date,
          status,
          version,
          claim_token,
          claimed_at,
          lease_expires_at
        `,
        [target.deviceSerial, target.employeeCode, target.workDate]
      );
      const row = res.rows[0];
      const version = Number(row.version);
      jobSummaries.push({
        id: Number(row.id),
        employeeId: null,
        deviceSerial: String(row.device_serial),
        employeeCode: String(row.employee_code),
        workDate: typeof row.work_date === "string" ? row.work_date : target.workDate,
        status: String(row.status),
        version,
        hasNewPunches: true,
        action: version === 1 ? "INSERTED" : "UPDATED",
        claimToken: row.claim_token ? String(row.claim_token) : null,
        claimedAt: row.claimed_at ? new Date(row.claimed_at) : null,
        leaseExpiresAt: row.lease_expires_at ? new Date(row.lease_expires_at) : null,
      });
    } else {
      // Duplicate-only unmapped replay: DO NOTHING on conflict
      const res = await client.query(
        `
        INSERT INTO public.attendance_processing_jobs (
          device_serial,
          employee_code,
          work_date,
          status,
          version,
          retry_count,
          created_at,
          updated_at
        )
        VALUES ($1, $2, $3, 'QUARANTINED', 1, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        ON CONFLICT (device_serial, employee_code, work_date) WHERE employee_id IS NULL
        DO NOTHING
        RETURNING
          id,
          employee_id,
          device_serial,
          employee_code,
          attendance_processing_jobs.work_date::text AS work_date,
          status,
          version,
          claim_token,
          claimed_at,
          lease_expires_at
        `,
        [target.deviceSerial, target.employeeCode, target.workDate]
      );

      if (res.rows.length > 0) {
        // Created missing unmapped queue row
        const row = res.rows[0];
        jobSummaries.push({
          id: Number(row.id),
          employeeId: null,
          deviceSerial: String(row.device_serial),
          employeeCode: String(row.employee_code),
          workDate: typeof row.work_date === "string" ? row.work_date : target.workDate,
          status: String(row.status),
          version: Number(row.version),
          hasNewPunches: false,
          action: "INSERTED",
          claimToken: row.claim_token ? String(row.claim_token) : null,
          claimedAt: row.claimed_at ? new Date(row.claimed_at) : null,
          leaseExpiresAt: row.lease_expires_at ? new Date(row.lease_expires_at) : null,
        });
      } else {
        // Row already existed: read current state without mutation
        const existingRes = await client.query(
          `
          SELECT
            id,
            employee_id,
            device_serial,
            employee_code,
            work_date::text AS work_date,
            status,
            version,
            claim_token,
            claimed_at,
            lease_expires_at
          FROM public.attendance_processing_jobs
          WHERE device_serial = $1
            AND employee_code = $2
            AND work_date = $3
            AND employee_id IS NULL
          `,
          [target.deviceSerial, target.employeeCode, target.workDate]
        );
        const row = existingRes.rows[0];
        jobSummaries.push({
          id: Number(row.id),
          employeeId: null,
          deviceSerial: String(row.device_serial),
          employeeCode: String(row.employee_code),
          workDate: typeof row.work_date === "string" ? row.work_date : target.workDate,
          status: String(row.status),
          version: Number(row.version),
          hasNewPunches: false,
          action: "UNCHANGED",
          claimToken: row.claim_token ? String(row.claim_token) : null,
          claimedAt: row.claimed_at ? new Date(row.claimed_at) : null,
          leaseExpiresAt: row.lease_expires_at ? new Date(row.lease_expires_at) : null,
        });
      }
    }
  }

  return {
    mappedTargetsCount: sortedMapped.length,
    unmappedTargetsCount: sortedUnmapped.length,
    jobs: jobSummaries,
  };
}

export interface RequeueQuarantinedParams {
  startDate: string;
  endDate: string;
  employeeId?: number;
  adminUserId: number;
}

export interface RequeueQuarantinedResult {
  requeued: number;
  skipped_finalized: number;
  skipped_unresolved_mapping: number;
  skipped_no_shift: number;
  requeued_job_ids: number[];
}

/**
 * Explicitly requeues eligible `QUARANTINED` attendance processing jobs in `[startDate, endDate]`.
 * - Resolves previously unmapped jobs (`employee_id IS NULL`) if a unique mapping now exists.
 * - Acquires canonical payroll advisory locks and skips any `FINALIZED` payroll month.
 * - Verifies shift resolution succeeds (`SHIFT_FOUND`) before resetting status to `PENDING`.
 * - Records an `ATTENDANCE_QUEUE` audit log entry inside the same transaction.
 */
export async function requeueQuarantinedAttendanceJobs(
  params: RequeueQuarantinedParams,
  poolOverride = defaultPool,
): Promise<RequeueQuarantinedResult> {
  const { startDate, endDate, employeeId, adminUserId } = params;
  const client = await poolOverride.connect();
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;

    let skippedUnresolvedMapping = 0;
    let skippedFinalized = 0;
    let skippedNoShift = 0;
    const requeuedJobIds: number[] = [];

    // 1. Attempt to resolve unmapped QUARANTINED jobs when not filtering by a specific employeeId
    if (employeeId === undefined) {
      const unmappedRes = await client.query(
        `
        SELECT id, device_serial, employee_code, work_date::text AS work_date
        FROM public.attendance_processing_jobs
        WHERE status = 'QUARANTINED'
          AND employee_id IS NULL
          AND work_date >= $1::date
          AND work_date <= $2::date
        ORDER BY work_date ASC, id ASC
        FOR UPDATE
        `,
        [startDate, endDate],
      );

      for (const row of unmappedRes.rows) {
        const jobId = Number(row.id);
        const deviceSerial = String(row.device_serial);
        const employeeCode = String(row.employee_code);
        const workDate = String(row.work_date).slice(0, 10);

        const mapping = await resolveMachineEmployeeWithClient(
          client,
          employeeCode,
          deviceSerial,
          workDate,
        );

        if (mapping.status !== "MAPPED" || !mapping.mapping) {
          skippedUnresolvedMapping++;
          continue;
        }

        const resolvedEmpId = mapping.mapping.employeeId;

        await client.query(
          `
          UPDATE public.attendance_machine_sqlserver_punches
          SET employee_id = $1
          WHERE device_serial = $2
            AND employee_code = $3
            AND employee_id IS NULL
          `,
          [resolvedEmpId, deviceSerial, employeeCode],
        );

        const existingMappedJob = await client.query(
          `
          SELECT id
          FROM public.attendance_processing_jobs
          WHERE employee_id = $1
            AND work_date = $2::date
          LIMIT 1
          `,
          [resolvedEmpId, workDate],
        );

        if (existingMappedJob.rows.length > 0) {
          await client.query(
            `DELETE FROM public.attendance_processing_jobs WHERE id = $1`,
            [jobId],
          );
        } else {
          await client.query(
            `
            UPDATE public.attendance_processing_jobs
            SET employee_id = $1,
                version = version + 1,
                updated_at = NOW()
            WHERE id = $2
            `,
            [resolvedEmpId, jobId],
          );
        }
      }
    }

    // 2. Load candidate mapped QUARANTINED jobs in deterministic order
    const mappedParams: unknown[] = [startDate, endDate];
    let empFilterSql = "";
    if (employeeId !== undefined) {
      mappedParams.push(employeeId);
      empFilterSql = `AND employee_id = $${mappedParams.length}`;
    }

    const mappedJobsRes = await client.query(
      `
      SELECT id, employee_id, work_date::text AS work_date
      FROM public.attendance_processing_jobs
      WHERE status = 'QUARANTINED'
        AND employee_id IS NOT NULL
        AND work_date >= $1::date
        AND work_date <= $2::date
        ${empFilterSql}
      ORDER BY employee_id ASC, work_date ASC, id ASC
      `,
      mappedParams,
    );

    const candidateJobs = mappedJobsRes.rows.map((r) => ({
      id: Number(r.id),
      employeeId: Number(r.employee_id),
      workDate: String(r.work_date).slice(0, 10),
    }));

    // 3. Acquire canonical advisory locks in ascending (employeeId, lockPeriod) order
    //    before locking job rows or reading payroll status.
    for (const job of candidateJobs) {
      const finalizedConflict = await lockAndCheckFinalizedPayroll(client, [
        { employeeId: job.employeeId, startDate: job.workDate },
      ]);

      const jobLockRes = await client.query(
        `
        SELECT id
        FROM public.attendance_processing_jobs
        WHERE id = $1
          AND status = 'QUARANTINED'
        FOR UPDATE
        `,
        [job.id],
      );

      if (jobLockRes.rows.length === 0) {
        continue;
      }

      if (finalizedConflict) {
        skippedFinalized++;
        continue;
      }

      const shiftRes = await resolveEmployeeShiftWithClient(
        client,
        job.employeeId,
        job.workDate,
      );

      if (shiftRes.status !== "SHIFT_FOUND" || !shiftRes.shift) {
        skippedNoShift++;
        continue;
      }

      await client.query(
        `
        UPDATE public.attendance_processing_jobs
        SET status = 'PENDING',
            retry_count = 0,
            claim_token = NULL,
            claimed_at = NULL,
            lease_expires_at = NULL,
            last_error = NULL,
            version = version + 1,
            updated_at = NOW()
        WHERE id = $1
        `,
        [job.id],
      );

      requeuedJobIds.push(job.id);
    }

    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "REQUEUE_QUARANTINED",
      module: "ATTENDANCE_QUEUE",
      recordId: null,
      details: {
        start_date: startDate,
        end_date: endDate,
        employee_id: employeeId ?? null,
        requeued_count: requeuedJobIds.length,
        requeued_job_ids: requeuedJobIds,
        skipped_finalized: skippedFinalized,
        skipped_unresolved_mapping: skippedUnresolvedMapping,
        skipped_no_shift: skippedNoShift,
      },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    return {
      requeued: requeuedJobIds.length,
      skipped_finalized: skippedFinalized,
      skipped_unresolved_mapping: skippedUnresolvedMapping,
      skipped_no_shift: skippedNoShift,
      requeued_job_ids: requeuedJobIds,
    };
  } catch (error) {
    if (transactionStarted) {
      await client.query("ROLLBACK").catch(() => {});
    }
    throw error;
  } finally {
    client.release();
  }
}
