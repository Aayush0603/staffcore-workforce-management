import { loadOdbcModule, OdbcConnectionLike } from "./odbcLoader";

const MDB_PATH =
  "C:\\Users\\aayus\\Downloads\\eTimeTrackLite1_backup.mdb";

const connectionString =
  `Driver={Microsoft Access Driver (*.mdb, *.accdb)};` +
  `Dbq=${MDB_PATH};`;

interface NormalizedPunch {
  deviceLogId: number;
  deviceId: number;
  machineUserId: string;
  employeeId: number;
  employeeCode: string;
  employeeName: string;
  punchTime: Date;
  workCode: number | null;
  downloadDate: Date | null;
  createdDate: Date | null;
}

async function main(): Promise<void> {
  console.log("========================================");
  console.log("eSSL NORMALIZED PUNCH TEST");
  console.log("========================================");
  console.log("");

  console.log(`MDB: ${MDB_PATH}`);
  console.log(`Table: DeviceLogs_8_2026`);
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
        d.DeviceLogId,
        d.DeviceId,
        d.UserId,
        d.LogDate,
        d.WorkCode,
        d.DownloadDate,
        d.CreatedDate,
        e.EmployeeId,
        e.EmployeeCode,
        e.EmployeeName,
        e.EmployeeCodeInDevice
      FROM DeviceLogs_8_2026 AS d
      INNER JOIN Employees AS e
        ON CStr(d.UserId) = CStr(e.EmployeeCodeInDevice)
      ORDER BY d.LogDate DESC
    `);

    const punches: NormalizedPunch[] = rows.map((row: any) => ({
      deviceLogId: Number(row.DeviceLogId),
      deviceId: Number(row.DeviceId),
      machineUserId: String(row.UserId),

      employeeId: Number(row.EmployeeId),
      employeeCode: String(row.EmployeeCode),
      employeeName: String(row.EmployeeName),

      punchTime: new Date(row.LogDate),

      workCode:
        row.WorkCode === null || row.WorkCode === undefined
          ? null
          : Number(row.WorkCode),

      downloadDate:
        row.DownloadDate === null || row.DownloadDate === undefined
          ? null
          : new Date(row.DownloadDate),

      createdDate:
        row.CreatedDate === null || row.CreatedDate === undefined
          ? null
          : new Date(row.CreatedDate),
    }));

    console.log("========================================");
    console.log("NORMALIZED PUNCHES");
    console.log("========================================");

    for (const punch of punches) {
      console.log({
        deviceLogId: punch.deviceLogId,
        deviceId: punch.deviceId,
        machineUserId: punch.machineUserId,
        employeeId: punch.employeeId,
        employeeCode: punch.employeeCode,
        employeeName: punch.employeeName,
        punchTime: punch.punchTime,
        workCode: punch.workCode,
      });
    }

    console.log("");
    console.log("========================================");
    console.log(`TOTAL NORMALIZED PUNCHES: ${punches.length}`);
    console.log("========================================");

    await connection.close();
  } catch (error: unknown) {
    console.error("");
    console.error("eSSL NORMALIZED PUNCH TEST: FAILED");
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