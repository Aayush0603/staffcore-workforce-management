import { loadOdbcModule, OdbcConnectionLike } from "./odbcLoader";

const MDB_PATH =
  "C:\\Users\\aayus\\Downloads\\eTimeTrackLite1_backup.mdb";

const connectionString =
  `Driver={Microsoft Access Driver (*.mdb, *.accdb)};` +
  `Dbq=${MDB_PATH};`;

interface EmployeeMapping {
  machineUserId: string;
  employeeId: number;
  employeeCode: string;
  employeeName: string;
  employeeCodeInDevice: string;
}

async function main(): Promise<void> {
  console.log("========================================");
  console.log("eSSL EMPLOYEE MAPPING TEST");
  console.log("========================================");
  console.log("");

  console.log(`MDB: ${MDB_PATH}`);
  console.log("");

  let connection: OdbcConnectionLike | null = null;

  try {
    console.log("Connecting to eTimeTrackLite MDB...");

    const odbc = loadOdbcModule();
    connection = await odbc.connect(connectionString);

    console.log("Connection: SUCCESS");
    console.log("");

    const rows = await connection.query(`
      SELECT TOP 20
        d.UserId,
        e.EmployeeId,
        e.EmployeeCode,
        e.EmployeeName,
        e.EmployeeCodeInDevice
      FROM DeviceLogs_8_2026 AS d
      INNER JOIN Employees AS e
        ON CStr(d.UserId) = CStr(e.EmployeeCodeInDevice)
      ORDER BY d.LogDate DESC
    `);

    const mappings: EmployeeMapping[] = rows.map((row: any) => ({
      machineUserId: String(row.UserId),
      employeeId: Number(row.EmployeeId),
      employeeCode: String(row.EmployeeCode),
      employeeName: String(row.EmployeeName),
      employeeCodeInDevice: String(row.EmployeeCodeInDevice),
    }));

    console.log("========================================");
    console.log("EMPLOYEE MAPPINGS");
    console.log("========================================");

    for (const mapping of mappings) {
      console.log(mapping);
    }

    console.log("");
    console.log("========================================");
    console.log(`TOTAL MAPPINGS READ: ${mappings.length}`);
    console.log("========================================");

    await connection.close();
  } catch (error: unknown) {
    console.error("");
    console.error("eSSL EMPLOYEE MAPPING TEST: FAILED");
    console.error("");

    console.dir(error, {
      depth: null,
    });

    if (connection) {
      try {
        await connection.close();
      } catch {
        // Ignore close errors after a failed test.
      }
    }
  }
}

main().catch((error: unknown) => {
  console.error("Unexpected error:");
  console.dir(error, {
    depth: null,
  });
});