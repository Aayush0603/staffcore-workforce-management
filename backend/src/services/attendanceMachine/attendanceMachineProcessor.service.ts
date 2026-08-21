import { PoolClient } from "pg";

import {
  AttendanceStatus,
  ProcessedAttendance,
  MachineTransaction,
} from "./types";

import {
  resolveMachineEmployeeWithClient,
} from "./machineMapping.service";

import {
  resolveEmployeeShiftWithClient,
} from "./shiftResolution.service";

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
  checkOut: string,
  totalHours: number,
  requiredHours: number
): ProcessedAttendance {
  const roundedTotalHours =
    Number(
      totalHours.toFixed(2)
    );

  const overtimeHours =
    Math.max(
      roundedTotalHours -
        requiredHours,
      0
    );

  const attendanceStatus =
    calculateAttendanceStatus(
      roundedTotalHours,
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
      roundedTotalHours,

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
  /*
   * Always process punches chronologically.
   */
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

  /*
   * Nothing to process.
   */
  if (
    sortedTransactions.length === 0
  ) {
    return [];
  }

  /*
   * The first punch determines the
   * logical work date used for this
   * machine transaction group.
   */
  const firstTransaction =
    sortedTransactions[0];

  const initialWorkDate =
    getDatePart(
      firstTransaction.transactionTime
    );

  /*
   * Resolve machine user to employee
   * using the SAME PostgreSQL transaction.
   */
  const mapping =
    await resolveMachineEmployeeWithClient(
      client,
      machineUserId,
      deviceSerial,
      initialWorkDate
    );

  /*
   * Unknown or ambiguous machine mapping.
   *
   * Never guess an employee.
   */
  if (
    mapping.status !==
    "MAPPED"
  ) {
    return [
      createMachineMappingResult(
        machineUserId,
        initialWorkDate,
        firstTransaction.transactionTime,
        mapping.status ===
          "AMBIGUOUS_MACHINE_MAPPING"
          ? "AMBIGUOUS_MACHINE_MAPPING"
          : "UNKNOWN_MACHINE_USER",
        mapping.message
      ),
    ];
  }

  const employeeId =
    mapping.mapping!.employeeId;

  const employeeCode =
    mapping.mapping!.employeeCode;

  const employeeName =
    mapping.mapping!.employeeName;

  /*
   * Resolve the employee's shift
   * using the SAME PostgreSQL transaction.
   */
  const shift =
    await resolveEmployeeShiftWithClient(
      client,
      employeeId,
      initialWorkDate
    );

  /*
   * No shift assignment.
   */
  if (
    shift.status ===
    "NO_SHIFT_ASSIGNMENT"
  ) {
    return [
      createNoShiftResult(
        employeeId,
        employeeCode,
        employeeName,
        machineUserId,
        initialWorkDate,
        firstTransaction.transactionTime
      ),
    ];
  }

  /*
   * Ambiguous shift assignment.
   *
   * Never guess the shift.
   */
  if (
    shift.status ===
    "AMBIGUOUS_SHIFT_ASSIGNMENT"
  ) {
    return [
      createAmbiguousShiftResult(
        employeeId,
        employeeCode,
        employeeName,
        machineUserId,
        initialWorkDate,
        firstTransaction.transactionTime
      ),
    ];
  }

  /*
   * Exactly one shift was resolved.
   */
  const requiredHours =
    shift.shift!.requiredHours;

  /*
   * We will collect completed punch
   * pairs here.
   */
  const completedPairs: Array<{
    checkIn: string;
    checkOut: string;
    hours: number;
  }> = [];

  let index = 0;

  while (
    index <
    sortedTransactions.length
  ) {
    const checkIn =
      sortedTransactions[index];

    const checkOut =
      sortedTransactions[
        index + 1
      ];

    /*
     * If there is no following punch,
     * the final check-in has no checkout.
     */
    if (!checkOut) {
      /*
       * If we already have completed pairs,
       * we still return a missing-checkout
       * result rather than pretending the day
       * is complete.
       */
      if (
        completedPairs.length > 0
      ) {
        return [
          {
            employeeId,

            employeeCode,

            employeeName,

            machineUserId,

            workDate:
              initialWorkDate,

            checkIn:
              completedPairs[0]
                .checkIn,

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
          },
        ];
      }

      return [
        {
          employeeId,

          employeeCode,

          employeeName,

          machineUserId,

          workDate:
            initialWorkDate,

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
        },
      ];
    }

    /*
     * Calculate the completed punch pair.
     */
    const pairHours =
      calculateHours(
        checkIn.transactionTime,
        checkOut.transactionTime
      );

    /*
     * Ignore invalid negative/zero
     * duration pairs rather than producing
     * corrupt attendance.
     */
    if (
      pairHours > 0
    ) {
      completedPairs.push({
        checkIn:
          checkIn.transactionTime,

        checkOut:
          checkOut.transactionTime,

        hours:
          pairHours,
      });
    }

    /*
     * Move to the next punch pair.
     */
    index += 2;
  }

  /*
   * No valid completed pairs.
   */
  if (
    completedPairs.length === 0
  ) {
    return [
      {
        employeeId,

        employeeCode,

        employeeName,

        machineUserId,

        workDate:
          initialWorkDate,

        checkIn:
          firstTransaction.transactionTime,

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
      },
    ];
  }

  /*
   * Aggregate all completed periods.
   *
   * Example:
   *
   * 5h + 3h = 8h
   */
  const totalHours =
    completedPairs.reduce(
      (
        total,
        pair
      ) =>
        total +
        pair.hours,
      0
    );

  /*
   * The attendance starts at the
   * first check-in and ends at the
   * final checkout.
   */
  const aggregatedCheckIn =
    completedPairs[0]
      .checkIn;

  const aggregatedCheckOut =
    completedPairs[
      completedPairs.length - 1
    ].checkOut;

  return [
    createAttendanceRecord(
      employeeId,
      employeeCode,
      employeeName,
      machineUserId,
      initialWorkDate,
      aggregatedCheckIn,
      aggregatedCheckOut,
      totalHours,
      requiredHours
    ),
  ];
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