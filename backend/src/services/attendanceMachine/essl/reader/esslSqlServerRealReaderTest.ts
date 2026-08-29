import dotenv from "dotenv";

import {
  readSqlServerPunches,
} from "./esslSqlServerReader";

dotenv.config();

async function main(): Promise<void> {
  console.log("========================================");
  console.log("REAL ESSL SQL SERVER READER TEST");
  console.log("========================================");

  const connectionString =
    process.env.ESSL_SQLSERVER_CONNECTION_STRING;

  if (!connectionString) {
    throw new Error(
      "ESSL_SQLSERVER_CONNECTION_STRING is not configured."
    );
  }

  console.log("");
  console.log(
    "This test is READ-ONLY."
  );

  console.log("");
  console.log(
    "Reading latest SQL Server punches..."
  );

  /*
   * No cursor:
   *
   * The current reader will read all available
   * records. We will only print a small sample.
   *
   * IMPORTANT:
   * This does NOT write anything.
   */
  const punches =
    await readSqlServerPunches({
      connectionString,
    });

  console.log("");
  console.log(
    `Total punches returned: ${punches.length}`
  );

  console.log("");
  console.log(
    "FIRST 10 PUNCHES:"
  );

  console.table(
    punches.slice(0, 10).map(
      (punch) => ({
        employeeCode:
          punch.employeeCode,

        punchTime:
          punch.punchTime
            .toISOString(),

        direction:
          punch.direction,
      })
    )
  );

  console.log("");
  console.log(
    "LAST 10 PUNCHES:"
  );

  console.table(
    punches.slice(-10).map(
      (punch) => ({
        employeeCode:
          punch.employeeCode,

        punchTime:
          punch.punchTime
            .toISOString(),

        direction:
          punch.direction,
      })
    )
  );

  console.log("");
  console.log(
    "========================================"
  );

  console.log(
    "REAL SQL SERVER READER TEST PASSED"
  );

  console.log(
    "========================================"
  );
}

main().catch(
  (error) => {
    console.error("");
    console.error(
      "REAL SQL SERVER READER TEST FAILED"
    );

    console.error(error);

    process.exitCode = 1;
  }
);