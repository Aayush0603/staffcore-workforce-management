import { loadOdbcModule } from "./odbcLoader";

const MDB_PATH =
  "C:\\Users\\aayus\\Downloads\\eTimeTrackLite1_backup.mdb";

const connectionString =
  `Driver={Microsoft Access Driver (*.mdb, *.accdb)};Dbq=${MDB_PATH};`;

async function main() {
  console.log("========================================");
  console.log("eSSL MONTHLY TABLE TEST");
  console.log("========================================");
  console.log("");
  console.log(`MDB: ${MDB_PATH}`);
  console.log("");

  let connection: any = null;

  try {
    console.log("Connecting to eTimeTrackLite MDB...");

    const odbc = loadOdbcModule();
    connection = await odbc.connect(connectionString);

    console.log("Connection: SUCCESS");
    console.log("");

    const candidateTables = [
      "DeviceLogs_7_2026",
      "DeviceLogs_8_2026",
      "DeviceLogs_9_2026",
    ];

    for (const tableName of candidateTables) {
      console.log("----------------------------------------");
      console.log(`Checking: ${tableName}`);

      try {
        const result = await connection.query(`
          SELECT
            COUNT(*) AS TotalRecords,
            MIN(DeviceLogId) AS MinDeviceLogId,
            MAX(DeviceLogId) AS MaxDeviceLogId,
            MIN(LogDate) AS FirstLogDate,
            MAX(LogDate) AS LastLogDate
          FROM [${tableName}]
        `);

        const row = result[0];

        console.log(`Exists       : YES`);
        console.log(`Total records: ${row.TotalRecords}`);
        console.log(`Min ID       : ${row.MinDeviceLogId ?? "-"}`);
        console.log(`Max ID       : ${row.MaxDeviceLogId ?? "-"}`);
        console.log(`First date   : ${row.FirstLogDate ?? "-"}`);
        console.log(`Last date    : ${row.LastLogDate ?? "-"}`);
      } catch (error) {
        console.log(`Exists       : NO / NOT READABLE`);
      }
    }

    console.log("");
    console.log("========================================");
    console.log("MONTHLY TABLE TEST COMPLETE");
    console.log("========================================");
  } catch (error) {
    console.error("");
    console.error("eSSL MONTHLY TABLE TEST: FAILED");
    console.error(error);
    throw error;
  } finally {
    if (connection) {
      await connection.close();
    }
  }
}

main();