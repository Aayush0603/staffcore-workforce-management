import "dotenv/config";

import {
  readSqlServerPunches,
  SqlServerCursor,
} from "./esslSqlServerReader";

function buildConnectionString(): string {
  const server =
    process.env.ESSL_DB_SERVER?.trim();

  const database =
    process.env.ESSL_DB_NAME?.trim();

  const trustedConnection =
    process.env.ESSL_DB_TRUSTED_CONNECTION
      ?.trim()
      .toLowerCase() === "true";

  if (!server) {
    throw new Error(
      "ESSL_DB_SERVER is required.",
    );
  }

  if (!database) {
    throw new Error(
      "ESSL_DB_NAME is required.",
    );
  }

  if (trustedConnection) {
    return (
      "Driver={ODBC Driver 18 for SQL Server};" +
      `Server=${server};` +
      `Database=${database};` +
      "Trusted_Connection=Yes;" +
      "TrustServerCertificate=Yes;"
    );
  }

  const user =
    process.env.ESSL_DB_USER?.trim();

  const password =
    process.env.ESSL_DB_PASSWORD ?? "";

  if (!user) {
    throw new Error(
      "ESSL_DB_USER is required when trusted connection is disabled.",
    );
  }

  return (
    "Driver={ODBC Driver 18 for SQL Server};" +
    `Server=${server};` +
    `Database=${database};` +
    `UID=${user};` +
    `PWD=${password};` +
    "TrustServerCertificate=Yes;"
  );
}

async function main(): Promise<void> {
  console.log("========================================");
  console.log(
    "eSSL SQL SERVER INCREMENTAL READER TEST",
  );
  console.log("========================================");
  console.log("");

  try {
    const connectionString =
      buildConnectionString();

    console.log(
      `Server: ${process.env.ESSL_DB_SERVER}`,
    );

    console.log(
      `Database: ${process.env.ESSL_DB_NAME}`,
    );

    console.log(
      "Driver: ODBC Driver 18 for SQL Server",
    );

    console.log("");

    console.log("TEST 1: FIRST READ");
    console.log("----------------------------------------");

    const firstRead =
      await readSqlServerPunches({
        connectionString,
      });

    console.log("");
    console.log(
      `First read returned: ${firstRead.length}`,
    );

    if (firstRead.length > 0) {
      console.log("");
      console.log("First punch:");
      console.log(firstRead[0]);

      console.log("");
      console.log("Last punch:");
      console.log(
        firstRead[firstRead.length - 1],
      );
    }

    if (firstRead.length === 0) {
      console.log("");
      console.log(
        "No punches available. Cursor test cannot continue.",
      );

      return;
    }

    /*
     * Create a temporary cursor from the final
     * punch returned by the first read.
     *
     * This cursor is NOT saved to PostgreSQL.
     */
    const lastPunch =
      firstRead[firstRead.length - 1];

    const cursor: SqlServerCursor = {
      lastLogDateTime:
        lastPunch.punchTime,

      lastEmployeeCode:
        lastPunch.employeeCode,
    };

    console.log("");
    console.log("========================================");
    console.log("TEST 2: CURSOR READ");
    console.log("========================================");
    console.log("");

    console.log("Temporary cursor:");
    console.log(
      `Last LogDateTime: ${cursor.lastLogDateTime.toISOString()}`,
    );
    console.log(
      `Last EmployeeCode: ${cursor.lastEmployeeCode}`,
    );

    const secondRead =
      await readSqlServerPunches(
        {
          connectionString,
        },
        cursor,
      );

    console.log("");
    console.log(
      `Cursor read returned: ${secondRead.length}`,
    );

    if (secondRead.length > 0) {
      console.log("");
      console.log(
        "First punch after cursor:",
      );
      console.log(secondRead[0]);

      console.log("");
      console.log(
        "Last punch after cursor:",
      );
      console.log(
        secondRead[secondRead.length - 1],
      );
    } else {
      console.log("");
      console.log(
        "No punches found after the cursor.",
      );
    }

    console.log("");
    console.log("========================================");
    console.log(
      "SQL SERVER READER TEST COMPLETED",
    );
    console.log("========================================");
  } catch (error: unknown) {
    console.error("");
    console.error(
      "SQL SERVER READER TEST FAILED",
    );
    console.error("");

    console.dir(error, {
      depth: null,
    });

    process.exitCode = 1;
  }
}

main();