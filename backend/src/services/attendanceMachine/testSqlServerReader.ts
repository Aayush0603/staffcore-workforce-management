import dotenv from "dotenv";

import {
  readSqlServerPunches,
} from "./essl/reader/esslSqlServerReader";

dotenv.config();

function getRequiredEnv(
  name: string,
): string {
  const value =
    process.env[name];

  if (
    value === undefined ||
    value.trim() === ""
  ) {
    throw new Error(
      `Missing required environment variable: ${name}`,
    );
  }

  return value;
}

async function main() {
  const server =
    getRequiredEnv(
      "ESSL_DB_SERVER",
    );

  const database =
    getRequiredEnv(
      "ESSL_DB_NAME",
    );

  const driver =
    getRequiredEnv(
      "ESSL_DB_DRIVER",
    );

  const trustedConnection =
    (
      process.env
        .ESSL_DB_TRUSTED_CONNECTION ??
      "true"
    ).toLowerCase() ===
    "true";

  let connectionString =
    `Driver={${driver}};` +
    `Server=${server};` +
    `Database=${database};`;

  if (
    trustedConnection
  ) {
    connectionString +=
      "Trusted_Connection=Yes;";
  } else {
    const user =
      getRequiredEnv(
        "ESSL_DB_USER",
      );

    const password =
      getRequiredEnv(
        "ESSL_DB_PASSWORD",
      );

    connectionString +=
      `UID=${user};` +
      `PWD=${password};`;
  }

  console.log(
    "SQL Server reader test starting...",
  );

  console.log(
    `Server: ${server}`,
  );

  console.log(
    `Database: ${database}`,
  );

  const punches =
    await readSqlServerPunches({
      connectionString,
    });

  console.log("");

  console.log(
    "========================================",
  );

  console.log(
    `TOTAL PUNCHES: ${punches.length}`,
  );

  console.log(
    "========================================",
  );

  console.table(
    punches
      .slice(0, 20)
      .map((punch) => ({
        employeeCode:
          punch.employeeCode,

        punchTime:
          punch.punchTime
            .toISOString(),

        direction:
          punch.direction,
      })),
  );
}

main().catch(
  (error) => {
    console.error("");

    console.error(
      "SQL SERVER READER TEST FAILED",
    );

    console.error(error);

    process.exitCode = 1;
  },
);