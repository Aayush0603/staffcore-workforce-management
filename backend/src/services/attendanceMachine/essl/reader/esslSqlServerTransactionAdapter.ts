import {
  SqlServerPunch,
} from "./esslSqlServerReader";

import {
  MachineTransaction,
} from "../../types";

/**
 * Convert a SQL Server eTimeTrackLite punch
 * into the existing attendance processor's
 * MachineTransaction format.
 *
 * SQL Server:
 *
 *   EmployeeCode
 *   LogDateTime
 *   Direction
 *
 * becomes:
 *
 *   machineUserId
 *   transactionTime
 *   verificationType
 *   deviceSerial
 */
export function convertSqlServerPunchToMachineTransaction(
  punch: SqlServerPunch,
  deviceSerial: string,
): MachineTransaction {
  if (!punch.employeeCode.trim()) {
    throw new Error(
      "SQL Server punch EmployeeCode is required.",
    );
  }

  if (
    !(punch.punchTime instanceof Date) ||
    Number.isNaN(
      punch.punchTime.getTime(),
    )
  ) {
    throw new Error(
      "SQL Server punch contains an invalid punch time.",
    );
  }

  if (!deviceSerial.trim()) {
    throw new Error(
      "Attendance machine device serial is required.",
    );
  }

  return {
    machineUserId:
      punch.employeeCode,

    transactionTime:
      punch.punchTime.toISOString(),

    verificationType:
      punch.direction ?? "UNKNOWN",

    deviceSerial,
  };
}

/**
 * Convert multiple SQL Server punches.
 */
export function convertSqlServerPunchesToMachineTransactions(
  punches: SqlServerPunch[],
  deviceSerial: string,
): MachineTransaction[] {
  return punches.map(
    (punch) =>
      convertSqlServerPunchToMachineTransaction(
        punch,
        deviceSerial,
      ),
  );
}