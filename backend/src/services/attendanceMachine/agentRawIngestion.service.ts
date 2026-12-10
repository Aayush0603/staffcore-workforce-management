import { PoolClient } from "pg";
import pool from "../../config/db";
import {
  storeSqlServerPunch,
  StoredSqlServerPunch,
} from "./sqlServerMachinePunch.service";
import { resolveMachineEmployeeWithClient } from "./machineMapping.service";
import {
  getHospitalLocalWorkDate,
  sortRawPunchesForDeterministicLocking,
  enqueueAttendanceJobsForPunches,
  EnqueuedJobSummary,
  PunchWithInsertFlag,
} from "./attendanceQueue.service";

export interface ValidatedAgentPunch {
  employeeCode: string;
  punchTime: Date;
  direction: string | null;
}

export interface IngestRawPunchesParams {
  deviceSerial: string;
  sourceTable?: string;
  punches: ValidatedAgentPunch[];
}

export interface IngestRawPunchesResult {
  deviceSerial: string;
  sourceTable: string;
  received: number;
  stored: number;
  acknowledged: boolean;
  enqueuedJobs?: EnqueuedJobSummary[];
}

/**
 * Persist incoming raw punches into PostgreSQL staging table
 * `attendance_machine_sqlserver_punches` AND enqueue corresponding attendance-processing
 * jobs into `public.attendance_processing_jobs` within the SAME atomic transaction.
 *
 * Invariant Guarantees:
 * - A committed punch never exists without its durable processing job.
 * - Explicit insert vs conflict detection via Step 1A / Step 1B (no xmax).
 * - Preserves existing employee_id and detects mapping conflicts on duplicate replays.
 * - Duplicate replay idempotency: does not mutate existing queue version, status, or claim tokens.
 * - Deterministic raw punch and queue target ordering guarantees deadlock-free execution.
 * - Atomic: all punches and queue targets succeed or the entire transaction rolls back.
 * - Does NOT calculate attendance or payroll; does NOT advance machine cursors.
 */
export async function ingestRawAgentPunches(
  params: IngestRawPunchesParams,
  clientOverride?: PoolClient
): Promise<IngestRawPunchesResult> {
  const { deviceSerial, punches } = params;
  const sourceTable = params.sourceTable?.trim() || "dbo.Atten";

  if (!deviceSerial || !deviceSerial.trim()) {
    throw new Error("Attendance machine device serial is required.");
  }

  if (punches.length === 0) {
    return {
      deviceSerial: deviceSerial.trim(),
      sourceTable,
      received: 0,
      stored: 0,
      acknowledged: true,
      enqueuedJobs: [],
    };
  }

  // Deterministically sort raw punches by (source_table ASC, source_record_key ASC)
  const sortedPunches = sortRawPunchesForDeterministicLocking(
    punches,
    sourceTable
  );

  const client = clientOverride ?? (await pool.connect());
  const ownsClient = !clientOverride;

  try {
    if (ownsClient) {
      await client.query("BEGIN");
    }

    const storedResults: StoredSqlServerPunch[] = [];
    const punchesWithInsertFlag: PunchWithInsertFlag[] = [];

    for (const punch of sortedPunches) {
      // 1. Resolve employee mapping strictly for punch's actual hospital-local date T
      const workDateT = getHospitalLocalWorkDate(punch.punchTime);
      const mappingT = await resolveMachineEmployeeWithClient(
        client,
        punch.employeeCode,
        deviceSerial.trim(),
        workDateT
      );

      const resolvedEmployeeIdT =
        mappingT.status === "MAPPED" && mappingT.mapping
          ? mappingT.mapping.employeeId
          : null;

      // 2. Persist staging row (Step 1A insert / Step 1B update with conflict detection)
      const stored = await storeSqlServerPunch(
        client,
        {
          employeeCode: punch.employeeCode,
          punchTime: punch.punchTime,
          direction: punch.direction,
        },
        deviceSerial.trim(),
        sourceTable,
        resolvedEmployeeIdT
      );

      storedResults.push(stored);
      punchesWithInsertFlag.push({
        employeeCode: punch.employeeCode,
        punchTime: punch.punchTime,
        isInserted: stored.isInserted,
      });
    }

    // 3. Enqueue attendance processing jobs for dates T and T-1 independently
    const enqueueResult = await enqueueAttendanceJobsForPunches(
      client,
      deviceSerial.trim(),
      punchesWithInsertFlag
    );

    if (ownsClient) {
      await client.query("COMMIT");
    }

    return {
      deviceSerial: deviceSerial.trim(),
      sourceTable,
      received: punches.length,
      stored: storedResults.length,
      acknowledged: true,
      enqueuedJobs: enqueueResult.jobs,
    };
  } catch (error) {
    if (ownsClient) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        // Rollback error suppressed to preserve original error
      }
    }
    throw error;
  } finally {
    if (ownsClient) {
      client.release();
    }
  }
}
