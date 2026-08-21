import {
  AttendanceStatus,
  ProcessingStatus,
  ProcessedAttendance,
  MachineTransaction,
} from "../types";

import {
  resolveMachineEmployee,
} from "../machineMapping.service";

import {
  resolveEmployeeShift,
} from "../shiftResolution.service";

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
 * Calculate actual elapsed hours.
 */
function calculateHours(
  checkIn: string,
  checkOut: string
): number {
  const start =
    getTimestamp(checkIn);

  const end =
    getTimestamp(checkOut);

  return (
    (end - start) /
    (1000 * 60 * 60)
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
 * Calculate attendance status.
 */
function calculateAttendanceStatus(
  totalHours: number,
  requiredHours: number
): AttendanceStatus {
  if (
    totalHours >= requiredHours
  ) {
    return "PRESENT";
  }

  if (totalHours >= 4) {
    return "HALF_DAY";
  }

  if (totalHours > 0) {
    return "ABSENT";
  }

  return "UNMARKED";
}

/*
 * Create a processed attendance record
 * using the required hours resolved from
 * PostgreSQL.
 */
function createAttendanceRecord(
  employeeId: number,
  employeeCode: string,
  employeeName: string,
  machineUserId: string,
  workDate: string,
  checkIn: string,
  checkOut: string,
  requiredHours: number
): ProcessedAttendance {
  const totalHours =
    calculateHours(
      checkIn,
      checkOut
    );

  const overtimeHours =
    Math.max(
      totalHours -
        requiredHours,
      0
    );

  const attendanceStatus =
    calculateAttendanceStatus(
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
      Number(
        totalHours.toFixed(2)
      ),

    requiredHours,

    overtimeHours:
      Number(
        overtimeHours.toFixed(2)
      ),

    attendanceStatus,

    processingStatus:
      "PROCESSED",

    message:
      "Attendance processed successfully.",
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
 * Process transactions belonging to
 * one machine identity.
 *
 * The employee is resolved through the
 * database machine mapping.
 */
async function processEmployeeTransactions(
  machineUserId: string,
  deviceSerial: string,
  transactions: MachineTransaction[]
): Promise<ProcessedAttendance[]> {
  const sortedTransactions =
    [...transactions].sort(
      (a, b) =>
        getTimestamp(
          a.transactionTime
        ) -
        getTimestamp(
          b.transactionTime
        )
    );

  const results:
    ProcessedAttendance[] = [];

  let index = 0;

  while (
    index <
    sortedTransactions.length
  ) {
    const checkIn =
      sortedTransactions[index];

    const workDate =
      getDatePart(
        checkIn.transactionTime
      );

    /*
     * Resolve machine user to employee.
     */
    const mapping =
      await resolveMachineEmployee(
        machineUserId,
        deviceSerial,
        workDate
      );

    /*
     * Unknown or ambiguous machine
     * mapping must never be guessed.
     */
    if (
      mapping.status !==
      "MAPPED"
    ) {
      results.push({
        employeeId: null,

        employeeCode: null,

        employeeName: null,

        machineUserId,

        workDate,

        checkIn:
          checkIn.transactionTime,

        checkOut: null,

        totalHours: 0,

        requiredHours: null,

        overtimeHours: 0,

        attendanceStatus:
          "UNMARKED",

        processingStatus:
  mapping.status ===
  "AMBIGUOUS_MACHINE_MAPPING"
    ? "AMBIGUOUS_MACHINE_MAPPING"
    : "UNKNOWN_MACHINE_USER",

        message:
          mapping.message,
      });

      break;
    }

    const employeeId =
      mapping.mapping!.employeeId;

    const employeeCode =
      mapping.mapping!.employeeCode;

    const employeeName =
      mapping.mapping!.employeeName;

    /*
     * Resolve the employee's shift
     * for this attendance date.
     */
    const shift =
      await resolveEmployeeShift(
        employeeId,
        workDate
      );

    /*
     * No shift assignment.
     */
    if (
      shift.status ===
      "NO_SHIFT_ASSIGNMENT"
    ) {
      results.push(
        createNoShiftResult(
          employeeId,
          employeeCode,
          employeeName,
          machineUserId,
          workDate,
          checkIn.transactionTime
        )
      );

      break;
    }

    /*
     * Ambiguous shift assignment.
     */
    if (
      shift.status ===
      "AMBIGUOUS_SHIFT_ASSIGNMENT"
    ) {
      results.push(
        createAmbiguousShiftResult(
          employeeId,
          employeeCode,
          employeeName,
          machineUserId,
          workDate,
          checkIn.transactionTime
        )
      );

      break;
    }

    const requiredHours =
      shift.shift!.requiredHours;

    const checkOut =
      sortedTransactions[
        index + 1
      ];

    /*
     * Missing checkout.
     */
    if (!checkOut) {
      results.push({
        employeeId,

        employeeCode,

        employeeName,

        machineUserId,

        workDate,

        checkIn:
          checkIn.transactionTime,

        checkOut: null,

        totalHours: 0,

        requiredHours,

        overtimeHours: 0,

        attendanceStatus:
          "UNMARKED",

        processingStatus:
          "MISSING_CHECKOUT",

        message:
          "Check-in found but checkout is missing.",
      });

      break;
    }

    /*
     * Complete attendance pair.
     */
    results.push(
      createAttendanceRecord(
        employeeId,
        employeeCode,
        employeeName,
        machineUserId,
        workDate,
        checkIn.transactionTime,
        checkOut.transactionTime,
        requiredHours
      )
    );

    index += 2;
  }

  return results;
}

/*
 * Main attendance processing function.
 *
 * IMPORTANT:
 * This function is now asynchronous because
 * employee mapping and shift resolution are
 * database operations.
 */
export async function processTransactions(
  transactions: MachineTransaction[]
): Promise<ProcessedAttendance[]> {
  /*
   * Remove duplicate machine transactions.
   */
  const uniqueTransactions =
    removeDuplicates(
      transactions
    );

  /*
   * Group transactions by machine identity.
   *
   * Device serial is included because the
   * same machine user ID can exist on
   * different devices.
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