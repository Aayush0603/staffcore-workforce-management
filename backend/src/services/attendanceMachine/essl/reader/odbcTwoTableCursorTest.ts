import { loadOdbcModule } from "./odbcLoader";

const MDB_PATH =
  "C:\\Users\\aayus\\Downloads\\eTimeTrackLite1_backup.mdb";

const CONNECTION_STRING =
  `Driver={Microsoft Access Driver (*.mdb, *.accdb)};Dbq=${MDB_PATH};`;

async function main() {
  console.log("========================================");
  console.log("eSSL TWO-TABLE CURSOR TEST");
  console.log("========================================");
  console.log("");

  let connection: any = null;

  try {
    const odbc = loadOdbcModule();
    connection = await odbc.connect(CONNECTION_STRING);

    console.log("Connection: SUCCESS");
    console.log("");

    const tables = [
      {
        name: "DeviceLogs_7_2026",
        cursor: null,
      },
      {
        name: "DeviceLogs_8_2026",
        cursor: 800,
      },
    ];

    let total = 0;

    for (const table of tables) {
      console.log("----------------------------------------");
      console.log(`TABLE: ${table.name}`);

      let whereClause = "";

      if (table.cursor !== null) {
        whereClause =
          `WHERE d.DeviceLogId > ${table.cursor}`;
      }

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

        FROM [${table.name}] AS d

        LEFT JOIN Employees AS e
          ON CStr(d.UserId) = CStr(e.EmployeeCodeInDevice)

        ${whereClause}

        ORDER BY d.DeviceLogId ASC
      `;

      const rows = await connection.query(query);

      console.log(`Rows returned: ${rows.length}`);

      total += rows.length;

      if (rows.length > 0) {
        console.log("First row:");
        console.log(rows[0]);

        console.log("Last row:");
        console.log(rows[rows.length - 1]);
      }
    }

    console.log("");
    console.log("========================================");
    console.log(`TOTAL ROWS: ${total}`);
    console.log("========================================");
  } catch (error) {
    console.error("");
    console.error("TWO-TABLE TEST: FAILED");
    console.error(error);
  } finally {
    if (connection) {
      await connection.close();
    }
  }
}

main();