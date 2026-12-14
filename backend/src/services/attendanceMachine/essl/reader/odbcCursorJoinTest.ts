import { loadOdbcModule } from "./odbcLoader";

const MDB_PATH =
  "C:\\Users\\aayus\\Downloads\\eTimeTrackLite1_backup.mdb";

const CONNECTION_STRING =
  `Driver={Microsoft Access Driver (*.mdb, *.accdb)};Dbq=${MDB_PATH};`;

async function main() {
  console.log("========================================");
  console.log("eSSL ODBC CURSOR + EMPLOYEE JOIN TEST");
  console.log("========================================");
  console.log("");

  let connection: any = null;

  try {
    console.log("Connecting...");

    const odbc = loadOdbcModule();
    connection = await odbc.connect(CONNECTION_STRING);

    console.log("Connection: SUCCESS");
    console.log("");

    const query = `
      SELECT
        d.DeviceLogId,
        d.DeviceId,
        d.UserId,
        d.LogDate,
        d.WorkCode,

        e.EmployeeId,
        e.EmployeeCode,
        e.EmployeeName,
        e.EmployeeCodeInDevice

      FROM [DeviceLogs_8_2026] AS d

      LEFT JOIN Employees AS e
        ON CStr(d.UserId) = CStr(e.EmployeeCodeInDevice)

      WHERE d.DeviceLogId > 800

      ORDER BY d.DeviceLogId ASC
    `;

    console.log("Executing cursor + employee JOIN query...");
    console.log("");

    const rows = await connection.query(query);

    console.log("QUERY: SUCCESS");
    console.log(`Rows returned: ${rows.length}`);
    console.log("");

    for (const row of rows) {
      console.log(row);
    }

    console.log("");
    console.log("========================================");
    console.log("CURSOR + JOIN TEST COMPLETE");
    console.log("========================================");
  } catch (error) {
    console.error("");
    console.error("CURSOR + JOIN TEST: FAILED");
    console.error(error);
  } finally {
    if (connection) {
      await connection.close();
    }
  }
}

main();