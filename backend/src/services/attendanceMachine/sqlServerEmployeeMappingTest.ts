import dotenv from "dotenv";

import {
  convertSqlServerPunchToMachineTransaction,
} from "./essl/reader/esslSqlServerTransactionAdapter";

import {
  resolveMachineEmployee,
} from "./machineMapping.service";

import {
  SqlServerPunch,
} from "./essl/reader/esslSqlServerReader";

dotenv.config();

async function main(): Promise<void> {
  console.log("========================================");
  console.log(
    "SQL SERVER EMPLOYEE MAPPING INTEGRATION TEST",
  );
  console.log("========================================");
  console.log("");

  /*
   * This is the existing TEST mapping:
   *
   * machine_user_id = "2"
   * device_serial   = "MOCK-X2008"
   * employee_id     = 2
   *
   * We deliberately use test/mock data here.
   */
  const deviceSerial =
    "MOCK-X2008";

  const sqlServerPunch: SqlServerPunch = {
    employeeCode: "2",

    punchTime:
      new Date(
        "2026-08-05T08:00:00",
      ),

    direction: "in",
  };

  try {
    console.log("TEST 1: SQL SERVER PUNCH");
    console.log("----------------------------------------");

    console.log(sqlServerPunch);

    console.log("");
    console.log(
      "TEST 2: CONVERT SQL SERVER PUNCH",
    );
    console.log("----------------------------------------");

    const transaction =
      convertSqlServerPunchToMachineTransaction(
        sqlServerPunch,
        deviceSerial,
      );

    console.log(transaction);

    if (
      transaction.machineUserId !==
      sqlServerPunch.employeeCode
    ) {
      throw new Error(
        "TEST FAILED: EmployeeCode was not converted to machineUserId correctly.",
      );
    }

    if (
      transaction.deviceSerial !==
      deviceSerial
    ) {
      throw new Error(
        "TEST FAILED: Device serial was not preserved.",
      );
    }

    console.log("");
    console.log(
      "TEST 3: RESOLVE MACHINE EMPLOYEE",
    );
    console.log("----------------------------------------");

    const mapping =
      await resolveMachineEmployee(
        transaction.machineUserId,
        transaction.deviceSerial,
        "2026-08-05",
      );

    console.log(mapping);

    if (
      mapping.status !==
      "MAPPED"
    ) {
      throw new Error(
        `TEST FAILED: Expected MAPPED, received ${mapping.status}.`,
      );
    }

    if (
      mapping.mapping === null
    ) {
      throw new Error(
        "TEST FAILED: Mapping result is null.",
      );
    }

    if (
      mapping.mapping.employeeId !==
      2
    ) {
      throw new Error(
        `TEST FAILED: Expected employee ID 2, received ${mapping.mapping.employeeId}.`,
      );
    }

    if (
      mapping.mapping.employeeCode !==
      "EMP001"
    ) {
      throw new Error(
        `TEST FAILED: Expected employee code EMP001, received ${mapping.mapping.employeeCode}.`,
      );
    }

    console.log("");
    console.log(
      "========================================",
    );
    console.log(
      "MAPPING CHAIN VERIFIED SUCCESSFULLY",
    );
    console.log(
      "========================================",
    );

    console.log("");
    console.log(
      "SQL Server EmployeeCode:",
      sqlServerPunch.employeeCode,
    );

    console.log(
      "Machine User ID:",
      transaction.machineUserId,
    );

    console.log(
      "Hospital Employee ID:",
      mapping.mapping.employeeId,
    );

    console.log(
      "Hospital Employee Code:",
      mapping.mapping.employeeCode,
    );

    console.log(
      "Hospital Employee Name:",
      mapping.mapping.employeeName,
    );
  } catch (error: unknown) {
    console.error("");
    console.error(
      "SQL SERVER EMPLOYEE MAPPING TEST FAILED",
    );
    console.error("");

    console.error(error);

    process.exitCode = 1;
  }
}

main();