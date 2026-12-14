import { loadOdbcModule, OdbcConnectionLike } from "./odbcLoader";

const MDB_PATH =
  "C:\\Users\\aayus\\Downloads\\eTimeTrackLite1_backup.mdb";

const connectionString =
  `Driver={Microsoft Access Driver (*.mdb, *.accdb)};` +
  `Dbq=${MDB_PATH};`;

interface RawPunch {
  deviceLogId: number;
  deviceId: number;
  machineUserId: string;
  punchTime: Date;
  workCode: number | null;
  downloadDate: Date | null;
  createdDate: Date | null;
}

async function main(): Promise<void> {
  console.log("========================================");
  console.log("eSSL MDB ATTENDANCE READER TEST");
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
        DeviceLogId,
        DeviceId,
        UserId,
        LogDate,
        WorkCode,
        DownloadDate,
        CreatedDate
      FROM DeviceLogs_8_2026
      ORDER BY LogDate DESC
    `);

    const punches: RawPunch[] = rows.map((row: any) => ({
      deviceLogId: Number(row.DeviceLogId),
      deviceId: Number(row.DeviceId),
      machineUserId: String(row.UserId),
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
    console.log("RAW PUNCHES");
    console.log("========================================");

    for (const punch of punches) {
      console.log(punch);
    }

    console.log("");
    console.log("========================================");
    console.log(`TOTAL PUNCHES READ: ${punches.length}`);
    console.log("========================================");

    await connection.close();
  } catch (error: unknown) {
    console.error("");
    console.error("eSSL MDB ATTENDANCE READER TEST: FAILED");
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

    throw error;
  }
}

main().catch(() => {
  // Error already printed above.
});