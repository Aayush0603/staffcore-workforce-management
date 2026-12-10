import { PoolClient } from "pg";

import {
  AttendanceStatus,
  ProcessedAttendance,
  MachineTransaction,
  ProcessingStatus,
  PunchPair,
} from "./types";

import {
  resolveMachineEmployeeWithClient,
} from "./machineMapping.service";

import {
  resolveEmployeeShiftWithClient,
} from "./shiftResolution.service";

import {
  calculateWorkedHours,
  calculateAttendanceFromHours,
} from "../attendance/attendanceCalculation.service";

/*
 * Parse an ISO timestamp into milliseconds.
 */
function getTimestamp(
  transactionTime: string
): number {
  return new Date(
    transactionTime
  ).getTime();
}

/*
 * Extract the calendar date directly
 * from the transaction timestamp.
 *
 * Example:
 *
 * 2026-08-19T07:00:00+05:30
 * ↓
 * 2026-08-19
 */
function getDatePart(
  transactionTime: string
): string {
  return transactionTime.substring(
    0,
    10
  );
}

/*
 * Remove exact duplicate transactions.
 */
function removeDuplicates(
  transactions: MachineTransaction[]
): MachineTransaction[] {
  const unique = new Map<
    string,
    MachineTransaction
  >();

  for (
    const transaction of transactions
  ) {
    const key = [
      transaction.machineUserId,
      transaction.transactionTime,
      transaction.verificationType,
      transaction.deviceSerial,
    ].join("|");

    if (!unique.has(key)) {
      unique.set(
        key,
        transaction
      );
    }
  }

  return Array.from(
    unique.values()
  );
}

/*
 * Create a completed attendance record
 * from an aggregated work period.
 */
function createAttendanceRecord(
  employeeId: number,
  employeeCode: string,
  employeeName: string,
  machineUserId: string,
  workDate: string,
  checkIn: string,
  checkOut: string | null,
  totalHours: number,
  requiredHours: number,
  processingStatus: ProcessingStatus = "PROCESSED",
  message = "Attendance processed successfully.",
  pairs: PunchPair[] = [],
  unmatchedPunch: string | null = null
): ProcessedAttendance {
  const calculation =
  calculateAttendanceFromHours(
    totalHours,
    requiredHours
  );

  return {
    employeeId,

    employeeCode,

    employeeName,

    machineUserId,

    workDate,

    checkIn,

    checkOut,

    totalHours:
      calculation.totalHours,

    requiredHours:
      calculation.requiredHours,

    overtimeHours:
      calculation.overtimeHours,

    attendanceStatus:
      calculation.status,

    processingStatus,

    message,

    pairs,

    unmatchedPunch,
  };
}

/*
 * Create a processing result when
 * no shift assignment exists.
 */
function createNoShiftResult(
  employeeId: number,
  employeeCode: string,
  employeeName: string,
  machineUserId: string,
  workDate: string,
  checkIn: string
): ProcessedAttendance {
  return {
    employeeId,

    employeeCode,

    employeeName,

    machineUserId,

    workDate,

    checkIn,

    checkOut: null,

    totalHours: 0,

    requiredHours: null,

    overtimeHours: 0,

    attendanceStatus:
      "UNMARKED",

    processingStatus:
      "NO_SHIFT_ASSIGNMENT",

    message:
      "No shift assignment found for this employee and date.",
  };
}

/*
 * Create a processing result when
 * multiple active shifts exist.
 */
function createAmbiguousShiftResult(
  employeeId: number,
  employeeCode: string,
  employeeName: string,
  machineUserId: string,
  workDate: string,
  checkIn: string
): ProcessedAttendance {
  return {
    employeeId,

    employeeCode,

    employeeName,

    machineUserId,

    workDate,

    checkIn,

    checkOut: null,

    totalHours: 0,

    requiredHours: null,

    overtimeHours: 0,

    attendanceStatus:
      "UNMARKED",

    processingStatus:
      "AMBIGUOUS_SHIFT_ASSIGNMENT",

    message:
      "Multiple active shift assignments found for this employee and date.",
  };
}

/*
 * Create a processing result when
 * machine mapping is unknown or ambiguous.
 */
function createMachineMappingResult(
  machineUserId: string,
  workDate: string,
  checkIn: string,
  status:
    | "UNKNOWN_MACHINE_USER"
    | "AMBIGUOUS_MACHINE_MAPPING",
  message: string
): ProcessedAttendance {
  return {
    employeeId: null,

    employeeCode: null,

    employeeName: null,

    machineUserId,

    workDate,

    checkIn,

    checkOut: null,

    totalHours: 0,

    requiredHours: null,

    overtimeHours: 0,

    attendanceStatus:
      "UNMARKED",

    processingStatus:
      status,

    message,
  };
}

/*
 * Process transactions belonging to
 * one machine identity.
 *
 * IMPORTANT:
 *
 * This function uses the supplied
 * PostgreSQL transaction client.
 *
 * It does NOT:
 *
 * - BEGIN
 * - COMMIT
 * - ROLLBACK
 *
 * The caller owns the transaction.
 *
 * IMPORTANT BUSINESS RULE:
 *
 * Multiple completed punch pairs for the
 * same employee/work date are aggregated
 * into ONE ProcessedAttendance record.
 *
 * Example:
 *
 * 07:00 -> 12:00 = 5 hours
 * 13:00 -> 16:00 = 3 hours
 *
 * Final result:
 *
 * 07:00 -> 16:00 = 8 hours
 */
async function processEmployeeTransactions(
  client: PoolClient,
  machineUserId: string,
  deviceSerial: string,
  transactions: MachineTransaction[]
): Promise<ProcessedAttendance[]> {
  const sortedTransactions = [...transactions].sort(
    (a, b) =>
      getTimestamp(a.transactionTime) -
      getTimestamp(b.transactionTime)
  );

  if (sortedTransactions.length === 0) {
    return [];
  }

  /*
   * Pair punches chronologically first.
   *
   * Each completed pair belongs to the calendar date
   * of its check-in. This preserves overnight shifts:
   * 22:00 on Oct 12 -> 06:00 on Oct 13 belongs to Oct 12.
   */
  type WorkdayPunches = {
    pairs: PunchPair[];
    unmatchedCheckIn: string | null;
    firstPunch: string;
  };

  const workdays = new Map<string, WorkdayPunches>();

  const getWorkday = (workDate: string): WorkdayPunches => {
    let workday = workdays.get(workDate);

    if (!workday) {
      workday = {
        pairs: [],
        unmatchedCheckIn: null,
        firstPunch: "",
      };

      workdays.set(workDate, workday);
    }

    return workday;
  };

  let index = 0;

  while (index < sortedTransactions.length) {
    const checkIn = sortedTransactions[index];
    const checkOut = sortedTransactions[index + 1];

    const workDate = getDatePart(checkIn.transactionTime);
    const workday = getWorkday(workDate);

    if (!workday.firstPunch) {
      workday.firstPunch = checkIn.transactionTime;
    }

    if (!checkOut) {
      workday.unmatchedCheckIn = checkIn.transactionTime;
      break;
    }

    const pairHours = calculateWorkedHours(
      new Date(checkIn.transactionTime),
      new Date(checkOut.transactionTime)
    );

    if (pairHours > 0) {
      workday.pairs.push({
        checkIn: checkIn.transactionTime,
        checkOut: checkOut.transactionTime,
        hours: pairHours,
      });
    }

    index += 2;
  }

  /*
   * Resolve mapping and shift separately for each workday.
   * Completed pairs from different dates are never combined.
   */
  const results: ProcessedAttendance[] = [];

  for (const [workDate, workday] of workdays.entries()) {
    const mapping = await resolveMachineEmployeeWithClient(
      client,
      machineUserId,
      deviceSerial,
      workDate
    );

    if (mapping.status !== "MAPPED") {
      results.push(
        createMachineMappingResult(
          machineUserId,
          workDate,
          workday.firstPunch,
          mapping.status === "AMBIGUOUS_MACHINE_MAPPING"
            ? "AMBIGUOUS_MACHINE_MAPPING"
            : "UNKNOWN_MACHINE_USER",
          mapping.message
        )
      );

      continue;
    }

    const employeeId = mapping.mapping!.employeeId;
    const employeeCode = mapping.mapping!.employeeCode;
    const employeeName = mapping.mapping!.employeeName;

    const shift = await resolveEmployeeShiftWithClient(
      client,
      employeeId,
      workDate
    );

    if (shift.status === "NO_SHIFT_ASSIGNMENT") {
      results.push(
        createNoShiftResult(
          employeeId,
          employeeCode,
          employeeName,
          machineUserId,
          workDate,
          workday.firstPunch
        )
      );

      continue;
    }

    if (shift.status === "AMBIGUOUS_SHIFT_ASSIGNMENT") {
      results.push(
        createAmbiguousShiftResult(
          employeeId,
          employeeCode,
          employeeName,
          machineUserId,
          workDate,
          workday.firstPunch
        )
      );

      continue;
    }

    const requiredHours = shift.shift!.requiredHours;

    /*
     * If no valid completed punch pairs exist for this workday
     * (e.g. only one punch, or all pairs had zero/invalid duration).
     */
    if (workday.pairs.length === 0) {
      results.push({
        employeeId,
        employeeCode,
        employeeName,
        machineUserId,
        workDate,
        checkIn: workday.unmatchedCheckIn || workday.firstPunch || null,
        checkOut: null,
        totalHours: 0,
        requiredHours,
        overtimeHours: 0,
        attendanceStatus: "UNMARKED",
        processingStatus: "MISSING_CHECKOUT",
        message: workday.unmatchedCheckIn
          ? "Check-in found but checkout is missing."
          : "No valid completed punch pair was found for this workday.",
        pairs: [],
        unmatchedPunch: workday.unmatchedCheckIn || workday.firstPunch || null,
      });

      continue;
    }

    /*
     * Aggregate completed periods belonging to this workday.
     * Example: 4 hours + 4 hours = 8 hours.
     */
    const totalHours = workday.pairs.reduce(
      (total, pair) => total + pair.hours,
      0
    );

    const aggregatedCheckIn = workday.pairs[0].checkIn;

    const aggregatedCheckOut =
      workday.pairs[workday.pairs.length - 1].checkOut;

    /*
     * If an unmatched final check-in punch exists (e.g. 3 punches: 08:00, 12:00, 13:00),
     * retain all completed pairs and hours, preserve the unmatched punch separately,
     * and flag the processing status as MISSING_CHECKOUT for HR review.
     */
    if (workday.unmatchedCheckIn) {
      results.push(
        createAttendanceRecord(
          employeeId,
          employeeCode,
          employeeName,
          machineUserId,
          workDate,
          aggregatedCheckIn,
          null,
          totalHours,
          requiredHours,
          "MISSING_CHECKOUT",
          "Completed punch pairs processed, but final checkout is missing.",
          workday.pairs,
          workday.unmatchedCheckIn
        )
      );

      continue;
    }

    /*
     * All punches paired cleanly (e.g. 2 or 4 punches).
     */
    results.push(
      createAttendanceRecord(
        employeeId,
        employeeCode,
        employeeName,
        machineUserId,
        workDate,
        aggregatedCheckIn,
        aggregatedCheckOut,
        totalHours,
        requiredHours,
        "PROCESSED",
        "Attendance processed successfully.",
        workday.pairs,
        null
      )
    );
  }

  return results.sort((a, b) =>
    a.workDate.localeCompare(b.workDate)
  );
}

/*
 * Production transaction-aware attendance processor.
 *
 * The caller MUST provide an existing
 * PostgreSQL PoolClient.
 *
 * The caller owns:
 *
 * BEGIN
 * COMMIT
 * ROLLBACK
 */
export async function processTransactionsWithClient(
  client: PoolClient,
  transactions: MachineTransaction[]
): Promise<ProcessedAttendance[]> {
  /*
   * Remove exact duplicate machine transactions.
   */
  const uniqueTransactions =
    removeDuplicates(
      transactions
    );

  /*
   * Group transactions by machine identity.
   *
   * Device serial is included because
   * the same machine user ID can potentially
   * exist on different devices.
   */
  const grouped =
    new Map<
      string,
      MachineTransaction[]
    >();

  for (
    const transaction of
      uniqueTransactions
  ) {
    const key = [
      transaction.deviceSerial,
      transaction.machineUserId,
    ].join("|");

    const existing =
      grouped.get(key) ?? [];

    existing.push(
      transaction
    );

    grouped.set(
      key,
      existing
    );
  }

  const results:
    ProcessedAttendance[] = [];

  /*
   * Process each machine identity.
   */
  for (
    const [
      key,
      employeeTransactions,
    ] of grouped.entries()
  ) {
    const separatorIndex =
      key.indexOf("|");

    const deviceSerial =
      key.substring(
        0,
        separatorIndex
      );

    const machineUserId =
      key.substring(
        separatorIndex + 1
      );

    const processed =
      await processEmployeeTransactions(
        client,
        machineUserId,
        deviceSerial,
        employeeTransactions
      );

    results.push(
      ...processed
    );
  }

  /*
   * Keep output predictable.
   */
  return results.sort(
    (a, b) =>
      a.workDate.localeCompare(
        b.workDate
      )
  );
}