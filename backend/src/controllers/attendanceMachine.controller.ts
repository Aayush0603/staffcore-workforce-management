import { Request, Response } from "express";

import {
  syncSqlServerAttendance,
} from "../services/attendanceMachine/sqlServerAttendanceSync.service";
import {
  ingestRawAgentPunches,
} from "../services/attendanceMachine/agentRawIngestion.service";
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