import { loadOdbcModule } from "./odbcLoader";

const MDB_PATH =
  "C:\\Users\\aayus\\Downloads\\eTimeTrackLite1_backup.mdb";

const CONNECTION_STRING =
  `Driver={Microsoft Access Driver (*.mdb, *.accdb)};Dbq=${MDB_PATH};`;

async function main() {
  console.log("========================================");
  console.log("eSSL ODBC CURSOR QUERY TEST");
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
        d.WorkCode
      FROM [DeviceLogs_8_2026] AS d
      WHERE d.DeviceLogId > 800
      ORDER BY d.DeviceLogId ASC
    `;

    console.log("Executing cursor query:");
    console.log(query);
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
    console.log("CURSOR QUERY TEST COMPLETE");
    console.log("========================================");
  } catch (error) {
    console.error("");
    console.error("CURSOR QUERY TEST: FAILED");
    console.error(error);
  } finally {
    if (connection) {
      await connection.close();
    }
  }
}

main();