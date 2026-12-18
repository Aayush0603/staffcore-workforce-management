import { Request, Response } from "express";
import pool from "../config/db";

import {
  syncSqlServerAttendance,
} from "../services/attendanceMachine/sqlServerAttendanceSync.service";
import {
  ingestRawAgentPunches,
} from "../services/attendanceMachine/agentRawIngestion.service";
import {
  requeueQuarantinedAttendanceJobs,
} from "../services/attendanceMachine/attendanceQueue.service";
import { AuthRequest } from "../middleware/auth.middleware";
import {
  isOdbcUnavailableError,
  loadOdbcModule,
} from "../services/attendanceMachine/essl/reader/odbcLoader";

export const syncSqlServerAttendanceController = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    /*
     * Verify optional ODBC support before checking SQL Server env config
     * or opening a PostgreSQL transaction / advisory lock.
     */
    loadOdbcModule();

    const deviceSerial =
      process.env.ESSL_SQLSERVER_DEVICE_SERIAL;

    const connectionString =
      process.env.ESSL_SQLSERVER_CONNECTION_STRING;

    /*
     * Never continue without the required
     * SQL Server configuration.
     */
    if (!deviceSerial?.trim()) {
      res.status(503).json({
        success: false,
        message:
          "eSSL SQL Server device serial is not configured.",
      });
      return;
    }

    if (!connectionString?.trim()) {
      res.status(503).json({
        success: false,
        message:
          "eSSL SQL Server connection string is not configured.",
      });
      return;
    }

    /*
     * Run the complete synchronization.
     *
     * SQL Server:
     *   read-only
     *
     * PostgreSQL:
     *   raw punches
     *   attendance
     *   cursor
     */
    const result =
      await syncSqlServerAttendance({
        deviceSerial,
        connectionString,
      });

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    if (isOdbcUnavailableError(error)) {
      console.error(
        "SQL Server attendance synchronization unavailable:",
        error.message
      );

      res.status(503).json({
        success: false,
        message: error.message,
      });
      return;
    }

    console.error(
      "SQL Server attendance synchronization failed:",
      error instanceof Error ? error.name : "UnknownError"
    );

    res.status(500).json({
      success: false,
      message: "SQL Server attendance synchronization failed.",
    });
  }
};

const MAX_PUNCH_BATCH_SIZE = 1000;

/**
 * Strict ISO-8601 regex requiring an explicit timezone indicator:
 * Accepts:
 *   YYYY-MM-DDTHH:mm:ssZ
 *   YYYY-MM-DDTHH:mm:ss.sssZ
 *   YYYY-MM-DDTHH:mm:ss+HH:mm / -HH:mm
 *   YYYY-MM-DDTHH:mm:ss.sss+HH:mm / -HH:mm
 * Rejects timezone-naive strings (e.g. "2026-10-19 08:30:00" or "2026-10-19T08:30:00").
 */
const CANONICAL_TIMESTAMP_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Validate calendar date components strictly to avoid JavaScript date rollover
 * (e.g., rejecting February 30th or invalid hour/minute).
 */
function parseAndValidateTimestamp(raw: string): Date | null {
  if (typeof raw !== "string") return null;

  const match = CANONICAL_TIMESTAMP_REGEX.exec(raw);
  if (!match) return null;

  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  const hour = parseInt(match[4], 10);
  const minute = parseInt(match[5], 10);
  const second = parseInt(match[6], 10);

  if (month < 1 || month > 12) return null;
  if (day < 1 || day > 31) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;

  // Validate exact days per month (including leap year for February)
  const daysInMonth = [
    31,
    (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];

  if (day > daysInMonth[month - 1]) {
    return null;
  }

  const parsedDate = new Date(raw);
  if (Number.isNaN(parsedDate.getTime())) {
    return null;
  }

  return parsedDate;
}

/**
 * Controller for raw-punch ingestion endpoint:
 * POST /api/attendance-machine/agent-sync
 *
 * Authenticated via X-Agent-Key header (authenticateAgentKey middleware).
 * Strictly persists raw punches into staging table without calculating attendance.
 */
export const agentSyncController = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const body = req.body;

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      res.status(400).json({
        success: false,
        message: "Request body must be a JSON object.",
      });
      return;
    }

    const { deviceSerial, sourceTable, punches } = body;

    if (
      typeof deviceSerial !== "string" ||
      !deviceSerial.trim() ||
      deviceSerial.trim().length > 100
    ) {
      res.status(400).json({
        success: false,
        message: "deviceSerial is required and must be a string up to 100 characters.",
      });
      return;
    }

    if (
      sourceTable !== undefined &&
      (typeof sourceTable !== "string" ||
        !sourceTable.trim() ||
        sourceTable.trim().length > 200)
    ) {
      res.status(400).json({
        success: false,
        message: "sourceTable must be a string up to 200 characters.",
      });
      return;
    }

    if (!Array.isArray(punches)) {
      res.status(400).json({
        success: false,
        message: "punches must be an array.",
      });
      return;
    }

    if (punches.length > MAX_PUNCH_BATCH_SIZE) {
      res.status(400).json({
        success: false,
        message: `Batch size exceeds maximum limit of ${MAX_PUNCH_BATCH_SIZE} punches.`,
      });
      return;
    }

    const validatedPunches = [];

    for (let i = 0; i < punches.length; i++) {
      const punch = punches[i];

      if (!punch || typeof punch !== "object" || Array.isArray(punch)) {
        res.status(400).json({
          success: false,
          message: `Invalid punch at index ${i}: punch must be an object.`,
        });
        return;
      }

      if (
        typeof punch.employeeCode !== "string" ||
        !punch.employeeCode.trim() ||
        punch.employeeCode.trim().length > 100
      ) {
        res.status(400).json({
          success: false,
          message: `Invalid punch at index ${i}: employeeCode must be a non-empty string up to 100 characters.`,
        });
        return;
      }

      if (!punch.punchTime) {
        res.status(400).json({
          success: false,
          message: `Invalid punch at index ${i}: punchTime is required.`,
        });
        return;
      }

      const punchDate = parseAndValidateTimestamp(punch.punchTime);
      if (!punchDate) {
        res.status(400).json({
          success: false,
          message: `Invalid punch at index ${i}: punchTime must be a valid ISO-8601 timestamp with explicit timezone offset (e.g. YYYY-MM-DDTHH:mm:ssZ or +05:30).`,
        });
        return;
      }

      if (
        punch.direction !== undefined &&
        punch.direction !== null &&
        (typeof punch.direction !== "string" || punch.direction.trim().length > 50)
      ) {
        res.status(400).json({
          success: false,
          message: `Invalid punch at index ${i}: direction must be a string up to 50 characters or null.`,
        });
        return;
      }

      validatedPunches.push({
        employeeCode: punch.employeeCode.trim(),
        punchTime: punchDate,
        direction: punch.direction ? punch.direction.trim() : null,
      });
    }

    const result = await ingestRawAgentPunches({
      deviceSerial: deviceSerial.trim(),
      sourceTable: sourceTable?.trim() || "dbo.Atten",
      punches: validatedPunches,
    });

    res.status(200).json({
      success: true,
      message: "Raw punches ingested successfully.",
      data: result,
    });
  } catch (error) {
    console.error(
      "Failed to persist raw attendance punches:",
      error instanceof Error ? error.message : "Database error"
    );

    res.status(500).json({
      success: false,
      message: "Failed to persist raw attendance punches.",
    });
  }
};

const isValidIsoDateOnly = (value: unknown): value is string => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

/**
 * GET /api/attendance-machine/quarantined-jobs
 *
 * Lists QUARANTINED attendance processing jobs for ADMIN review.
 */
export const getQuarantinedJobsController = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const authUser = (req as AuthRequest).user;
    if (!authUser?.id || authUser.role !== "ADMIN") {
      res.status(authUser?.id ? 403 : 401).json({
        success: false,
        message: authUser?.id ? "Forbidden: Insufficient privileges" : "Authentication required",
      });
      return;
    }

    const rawPage = req.query.page;
    const rawLimit = req.query.limit;
    const page = rawPage !== undefined ? Number(rawPage) : 1;
    const limit = rawLimit !== undefined ? Number(rawLimit) : 20;

    if (!Number.isInteger(page) || page < 1) {
      res.status(400).json({ success: false, message: "page must be a positive integer" });
      return;
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      res.status(400).json({ success: false, message: "limit must be an integer between 1 and 100" });
      return;
    }

    const startDate = typeof req.query.start_date === "string" && req.query.start_date.trim() !== ""
      ? req.query.start_date.trim()
      : undefined;
    const endDate = typeof req.query.end_date === "string" && req.query.end_date.trim() !== ""
      ? req.query.end_date.trim()
      : undefined;

    if (startDate !== undefined && !isValidIsoDateOnly(startDate)) {
      res.status(400).json({ success: false, message: "start_date must be a valid YYYY-MM-DD date" });
      return;
    }
    if (endDate !== undefined && !isValidIsoDateOnly(endDate)) {
      res.status(400).json({ success: false, message: "end_date must be a valid YYYY-MM-DD date" });
      return;
    }
    if (startDate && endDate && startDate > endDate) {
      res.status(400).json({ success: false, message: "start_date cannot be after end_date" });
      return;
    }

    let employeeId: number | undefined;
    if (req.query.employee_id !== undefined && String(req.query.employee_id).trim() !== "") {
      const parsedEmpId = Number(req.query.employee_id);
      if (!Number.isInteger(parsedEmpId) || parsedEmpId <= 0) {
        res.status(400).json({ success: false, message: "employee_id must be a positive integer" });
        return;
      }
      employeeId = parsedEmpId;
    }

    const conditions: string[] = ["j.status = 'QUARANTINED'"];
    const params: unknown[] = [];

    if (startDate) {
      params.push(startDate);
      conditions.push(`j.work_date >= $${params.length}::date`);
    }
    if (endDate) {
      params.push(endDate);
      conditions.push(`j.work_date <= $${params.length}::date`);
    }
    if (employeeId !== undefined) {
      params.push(employeeId);
      conditions.push(`j.employee_id = $${params.length}`);
    }

    const whereClause = `WHERE ${conditions.join(" AND ")}`;
    const countResult = await pool.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM public.attendance_processing_jobs j ${whereClause}`,
      params
    );
    const total = Number(countResult.rows[0]?.total ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const offset = (page - 1) * limit;

    const dataParams = [...params, limit, offset];
    const dataResult = await pool.query(
      `
      SELECT
        j.id,
        j.employee_id,
        e.full_name AS employee_name,
        e.employee_code AS employee_code,
        j.device_serial,
        j.employee_code AS machine_employee_code,
        j.work_date::text AS work_date,
        j.status,
        j.retry_count,
        j.last_error,
        j.created_at,
        j.updated_at
      FROM public.attendance_processing_jobs j
      LEFT JOIN public.employees e
        ON e.id = j.employee_id
      ${whereClause}
      ORDER BY j.work_date DESC, j.id DESC
      LIMIT $${dataParams.length - 1}
      OFFSET $${dataParams.length}
      `,
      dataParams
    );

    res.status(200).json({
      success: true,
      data: dataResult.rows,
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
    });
  } catch (error) {
    console.error("Failed to list quarantined attendance jobs:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch quarantined attendance jobs",
    });
  }
};

/**
 * POST /api/attendance-machine/requeue-quarantined
 *
 * Explicitly requeues eligible QUARANTINED attendance processing jobs.
 * ADMIN-only and auditable.
 */
export const requeueQuarantinedController = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const authUser = (req as AuthRequest).user;
    if (!authUser?.id || authUser.role !== "ADMIN") {
      res.status(authUser?.id ? 403 : 401).json({
        success: false,
        message: authUser?.id ? "Forbidden: Insufficient privileges" : "Authentication required",
      });
      return;
    }

    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
      res.status(400).json({
        success: false,
        message: "Invalid request body.",
      });
      return;
    }

    const { start_date, end_date, employee_id } = req.body as {
      start_date?: unknown;
      end_date?: unknown;
      employee_id?: unknown;
    };

    if (!isValidIsoDateOnly(start_date) || !isValidIsoDateOnly(end_date)) {
      res.status(400).json({
        success: false,
        message: "start_date and end_date must be valid YYYY-MM-DD dates.",
      });
      return;
    }

    if (start_date > end_date) {
      res.status(400).json({
        success: false,
        message: "start_date cannot be after end_date.",
      });
      return;
    }

    const rangeDays =
      (Date.parse(`${end_date}T00:00:00Z`) - Date.parse(`${start_date}T00:00:00Z`)) / 86400000 + 1;
    if (rangeDays > 31) {
      res.status(400).json({
        success: false,
        message: "Requeue date range cannot exceed 31 days.",
      });
      return;
    }

    let parsedEmployeeId: number | undefined;
    if (employee_id !== undefined && employee_id !== null) {
      if (
        typeof employee_id !== "number" ||
        !Number.isInteger(employee_id) ||
        !Number.isSafeInteger(employee_id) ||
        employee_id <= 0
      ) {
        res.status(400).json({
          success: false,
          message: "employee_id must be a positive integer.",
        });
        return;
      }
      parsedEmployeeId = employee_id;
    }

    const result = await requeueQuarantinedAttendanceJobs({
      startDate: start_date,
      endDate: end_date,
      employeeId: parsedEmployeeId,
      adminUserId: Number(authUser.id),
    });

    res.status(200).json({
      success: true,
      message: "Quarantined attendance jobs evaluated for requeue.",
      data: result,
    });
  } catch (error) {
    console.error("Failed to requeue quarantined attendance jobs:", error);
    res.status(500).json({
      success: false,
      message: "Failed to requeue quarantined attendance jobs.",
    });
  }
};