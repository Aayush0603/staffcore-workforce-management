import { loadOdbcModule } from "./odbcLoader";

export interface NormalizedPunch {
  sourceTable: string;
  deviceLogId: number;
  deviceId: number;
  machineUserId: string;
  punchTime: Date;
  workCode: number;
}

export interface SyncCursor {
  deviceId: number;
  sourceTable: string;
  deviceLogId: number;
}

interface MonthlyTableInfo {
  name: string;
  month: number;
  year: number;
}

const MDB_PATH =
  "C:\\Users\\aayus\\Downloads\\eTimeTrackLite1_backup.mdb";

const CONNECTION_STRING =
  `Driver={Microsoft Access Driver (*.mdb, *.accdb)};Dbq=${MDB_PATH};`;

const DEVICE_LOG_TABLE_REGEX =
  /^DeviceLogs_(\d{1,2})_(\d{4})$/;

/**
 * Parse an eSSL monthly DeviceLogs table name.
 *
 * Example:
 *
 * DeviceLogs_8_2026
 *       ↓
 * {
 *   name: "DeviceLogs_8_2026",
 *   month: 8,
 *   year: 2026
 * }
 */
function parseMonthlyTable(
  tableName: string,
): MonthlyTableInfo | null {
  const match =
    DEVICE_LOG_TABLE_REGEX.exec(tableName);

  if (!match) {
    return null;
  }

  const month = Number(match[1]);
  const year = Number(match[2]);

  if (
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12
  ) {
    return null;
  }

  if (
    !Number.isInteger(year) ||
    year < 2000
  ) {
    return null;
  }

  return {
    name: tableName,
    month,
    year,
  };
}

/**
 * Compare monthly tables chronologically.
 *
 * DeviceLogs_8_2026
 * comes before
 * DeviceLogs_9_2026
 *
 * This intentionally does NOT use localeCompare().
 */
function compareMonthlyTables(
  a: MonthlyTableInfo,
  b: MonthlyTableInfo,
): number {
  if (a.year !== b.year) {
    return a.year - b.year;
  }

  return a.month - b.month;
}

/**
 * Return the current month and previous month.
 *
 * These are the only two tables we currently need
 * for incremental synchronization.
 */
function getCandidateTableNames(): string[] {
  const now = new Date();

  const currentMonth =
    now.getMonth() + 1;

  const currentYear =
    now.getFullYear();

  const previousMonth =
    currentMonth === 1
      ? 12
      : currentMonth - 1;

  const previousMonthYear =
    currentMonth === 1
      ? currentYear - 1
      : currentYear;

  return [
    `DeviceLogs_${previousMonth}_${previousMonthYear}`,
    `DeviceLogs_${currentMonth}_${currentYear}`,
  ];
}

function isMonthlyDeviceLogTable(
  tableName: string,
): boolean {
  return (
    DEVICE_LOG_TABLE_REGEX.test(tableName)
  );
}

async function tableExists(
  connection: any,
  tableName: string,
): Promise<boolean> {
  if (
    !isMonthlyDeviceLogTable(tableName)
  ) {
    return false;
  }

  try {
    await connection.query(`
      SELECT TOP 1 DeviceLogId
      FROM [${tableName}]
    `);

    return true;
  } catch {
    return false;
  }
}

/**
 * Determine whether a table is before,
 * equal to, or after the cursor table.
 */
function compareTableToCursor(
  table: MonthlyTableInfo,
  cursorTable: MonthlyTableInfo,
): number {
  return compareMonthlyTables(
    table,
    cursorTable,
  );
}

async function readTable(
  connection: any,
  tableInfo: MonthlyTableInfo,
  cursor?: SyncCursor,
): Promise<NormalizedPunch[]> {
  let whereClause = "";

  if (cursor) {
    const cursorTable =
      parseMonthlyTable(
        cursor.sourceTable,
      );

    if (!cursorTable) {
      throw new Error(
        `Invalid cursor sourceTable: ${cursor.sourceTable}`,
      );
    }

    const deviceLogId =
      Number(cursor.deviceLogId);

    if (
      !Number.isInteger(deviceLogId) ||
      deviceLogId < 0
    ) {
      throw new Error(
        "Invalid DeviceLogId cursor",
      );
    }

    const tableComparison =
      compareTableToCursor(
        tableInfo,
        cursorTable,
      );

    /*
     * Table is older than the cursor table.
     *
     * Everything in this table has already
     * been passed by the cursor.
     */
    if (tableComparison < 0) {
      console.log(
        `Skipping ${tableInfo.name} because it is before cursor table ${cursor.sourceTable}`,
      );

      return [];
    }

    /*
     * Same table as the cursor.
     *
     * Only read records after the last
     * successfully processed DeviceLogId.
     */
    if (tableComparison === 0) {
      whereClause =
        `WHERE d.DeviceLogId > ${deviceLogId}`;
    }

    /*
     * Table is newer than the cursor table.
     *
     * Read all records from this table.
     */
  }

  const query = `
    SELECT
  d.DeviceLogId,
  d.DeviceId,
  d.UserId,
  d.LogDate,
  d.WorkCode

FROM [${tableInfo.name}] AS d

    ${whereClause}

    ORDER BY d.DeviceLogId ASC
  `;

  console.log("");
  console.log("========================================");
  console.log("READING TABLE");
  console.log("========================================");
  console.log(`Table: ${tableInfo.name}`);

  if (cursor) {
    console.log(
      `Cursor: ${cursor.sourceTable} / ${cursor.deviceLogId}`,
    );
  } else {
    console.log("Cursor: NONE");
  }

  console.log("SQL:");
  console.log(query);
  console.log("");

  const rows =
    await connection.query(query);

  console.log(
    `Rows returned from ${tableInfo.name}: ${rows.length}`,
  );

  return rows.map((row: any) => ({
  sourceTable:
    tableInfo.name,

  deviceLogId:
    Number(row.DeviceLogId),

  deviceId:
    Number(row.DeviceId),

  machineUserId:
    String(row.UserId),

  punchTime:
    new Date(row.LogDate),

  workCode:
    Number(row.WorkCode ?? 0),
}));
}

export async function readIncrementalPunches(
  cursor?: SyncCursor,
): Promise<NormalizedPunch[]> {
  let connection: any = null;

  try {
    const odbc = loadOdbcModule();
    connection =
      await odbc.connect(
        CONNECTION_STRING,
      );

    /*
     * Get the current + previous month.
     */
    const candidateTableNames =
      getCandidateTableNames();

    /*
     * Check which tables actually exist.
     */
    const existingTables: MonthlyTableInfo[] =
      [];

    for (
      const tableName of candidateTableNames
    ) {
      if (
        await tableExists(
          connection,
          tableName,
        )
      ) {
        const tableInfo =
          parseMonthlyTable(
            tableName,
          );

        if (tableInfo) {
          existingTables.push(
            tableInfo,
          );
        }
      }
    }

    /*
     * Always process monthly tables
     * chronologically.
     */
    existingTables.sort(
      compareMonthlyTables,
    );

    console.log("");
    console.log(
      "Available monthly tables:",
    );

    for (
      const table of existingTables
    ) {
      console.log(
        `- ${table.name}`,
      );
    }

    const punches: NormalizedPunch[] =
      [];

    /*
     * Read tables in chronological order.
     *
     * The cursor determines which records
     * inside the cursor table are new,
     * while newer tables are read completely.
     */
    for (
      const tableInfo of existingTables
    ) {
      const tablePunches =
        await readTable(
          connection,
          tableInfo,
          cursor,
        );

      punches.push(
        ...tablePunches,
      );
    }

    /*
     * Final chronological ordering.
     *
     * DeviceLogId is only the tie-breaker
     * within the same source table.
     */
    punches.sort(
      (a, b) => {
        const timeDifference =
          a.punchTime.getTime() -
          b.punchTime.getTime();

        if (timeDifference !== 0) {
          return timeDifference;
        }

        if (
          a.sourceTable !==
          b.sourceTable
        ) {
          const aTable =
            parseMonthlyTable(
              a.sourceTable,
            );

          const bTable =
            parseMonthlyTable(
              b.sourceTable,
            );

          if (aTable && bTable) {
            return compareMonthlyTables(
              aTable,
              bTable,
            );
          }

          return a.sourceTable.localeCompare(
            b.sourceTable,
          );
        }

        return (
          a.deviceLogId -
          b.deviceLogId
        );
      },
    );

    console.log("");
    console.log(
      "========================================",
    );
    console.log(
      `TOTAL NEW PUNCHES: ${punches.length}`,
    );
    console.log(
      "========================================",
    );

    return punches;
  } finally {
    if (connection) {
      await connection.close();
    }
  }
}