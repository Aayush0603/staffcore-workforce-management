import { Request, Response } from "express";

import {
  syncSqlServerAttendance,
} from "../services/attendanceMachine/sqlServerAttendanceSync.service";

export const syncSqlServerAttendanceController = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const deviceSerial =
      process.env.ESSL_SQLSERVER_DEVICE_SERIAL;

    const connectionString =
      process.env.ESSL_SQLSERVER_CONNECTION_STRING;

    /*
     * Never continue without the required
     * SQL Server configuration.
     */
    if (!deviceSerial?.trim()) {
      res.status(500).json({
        success: false,
        message:
          "eSSL SQL Server device serial is not configured.",
      });
      return;
    }

    if (!connectionString?.trim()) {
      res.status(500).json({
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
    console.error(
      "SQL Server attendance synchronization failed:",
      error
    );

    res.status(500).json({
      success: false,
      message:
        error instanceof Error
          ? error.message
          : "SQL Server attendance synchronization failed.",
    });
  }
};