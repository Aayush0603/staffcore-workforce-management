
import { formatSqlServerTimestampToIST } from "../../agent/agentTimestamp";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function formatIstSqlServerDatetime(date: Date): string {
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  const istDate = new Date(date.getTime() + IST_OFFSET_MS);

  const datePart = `${pad(istDate.getUTCFullYear(), 4)}-${pad(
    istDate.getUTCMonth() + 1,
  )}-${pad(istDate.getUTCDate())}`;
  const timePart = `${pad(istDate.getUTCHours())}:${pad(
    istDate.getUTCMinutes(),
  )}:${pad(istDate.getUTCSeconds())}.${pad(istDate.getUTCMilliseconds(), 3)}`;

  return `${datePart} ${timePart}`;
}

import { loadOdbcModule } from "./odbcLoader";

export interface SqlServerPunch {
  employeeCode: string;
  punchTime: Date;
  direction: string | null;
}

export interface SqlServerReaderConfig {
  connectionString: string;
}

export interface SqlServerCursor {
  lastLogDateTime: Date;
  lastEmployeeCode: string;
}

export interface SqlServerOdbcConnection {
  query(
    sql: string,
    parameters?: unknown[],
  ): Promise<any[]>;

  close(): Promise<void>;
}

export type SqlServerOdbcConnector = (
  connectionString: string,
) => Promise<SqlServerOdbcConnection>;

/**
 * Read attendance punches from the eTimeTrackLite
 * SQL Server database.
 *
 * Source: TimeTrack.dbo.Atten
 *
 * The reader is intentionally read-only.
 *
 * Cursor: LogDateTime + EmployeeCode
 *
 * Records are returned in chronological order.
 *
 * An optional connector is provided for unit tests.
 * Production calls continue to use the ODBC driver.
 */
export async function readSqlServerPunches(
  config: SqlServerReaderConfig,
  cursor?: SqlServerCursor,
  connectOverride?: SqlServerOdbcConnector,
): Promise<SqlServerPunch[]> {
  let connection: SqlServerOdbcConnection | null = null;

  if (!config.connectionString.trim()) {
    throw new Error(
      "SQL Server connection string is required.",
    );
  }

  if (cursor) {
    if (
      !(cursor.lastLogDateTime instanceof Date) ||
      Number.isNaN(cursor.lastLogDateTime.getTime())
    ) {
      throw new Error(
        "Invalid SQL Server cursor lastLogDateTime.",
      );
    }

    if (!cursor.lastEmployeeCode.trim()) {
      throw new Error(
        "SQL Server cursor lastEmployeeCode is required.",
      );
    }
  }

  const connect: SqlServerOdbcConnector =
    connectOverride ??
    (async (connectionString) => {
      const odbc = loadOdbcModule();

      return odbc.connect(
        connectionString,
      ) as Promise<SqlServerOdbcConnection>;
    });

  try {
    console.log("");
    console.log("========================================");
    console.log("CONNECTING TO ESSL SQL SERVER");
    console.log("========================================");

    connection = await connect(config.connectionString);

    console.log("SQL Server connection successful.");

    let whereClause = "";
    const parameters: unknown[] = [];

    if (cursor) {
      whereClause = `
        WHERE
          LogDateTime > ?
          OR (
            LogDateTime = ?
            AND EmployeeCode > ?
          )
      `;

      const cursorLogDateTimeIst = formatIstSqlServerDatetime(
        cursor.lastLogDateTime,
      );

      parameters.push(
        cursorLogDateTimeIst,
        cursorLogDateTimeIst,
        cursor.lastEmployeeCode,
      );

      console.log("");
      console.log("SQL Server cursor:");
      console.log(
        `Last LogDateTime (UTC): ${cursor.lastLogDateTime.toISOString()}`,
      );
      console.log(
        `Last LogDateTime (IST): ${cursorLogDateTimeIst}`,
      );
      console.log(
        `Last EmployeeCode: ${cursor.lastEmployeeCode}`,
      );
    } else {
      console.log("");
      console.log("SQL Server cursor: NONE");
      console.log("Reading all available records.");
    }

    const query = `
      SELECT
        EmployeeCode,
        CONVERT(VARCHAR(23), LogDateTime, 121) AS LogDateTime,
        Direction
      FROM dbo.Atten
      ${whereClause}
      ORDER BY
        LogDateTime ASC,
        EmployeeCode ASC
    `;

    console.log("");
    console.log("========================================");
    console.log("READING SQL SERVER ATTENDANCE");
    console.log("========================================");
    console.log("");
    console.log("Table: dbo.Atten");
    console.log("");
    console.log("SQL:");
    console.log(query);
    console.log("");

    const rows = await connection.query(
      query,
      parameters,
    );

    console.log(`Rows returned: ${rows.length}`);

    return rows.map((row: any) => {
      if (
        row.EmployeeCode === null ||
        row.EmployeeCode === undefined
      ) {
        throw new Error(
          "dbo.Atten contains a row with NULL EmployeeCode.",
        );
      }

      if (
        row.LogDateTime === null ||
        row.LogDateTime === undefined
      ) {
        throw new Error(
          "dbo.Atten contains a row with NULL LogDateTime.",
        );
      }

      let punchTime: Date;
      try {
        const istIsoString = formatSqlServerTimestampToIST(row.LogDateTime);
        punchTime = new Date(istIsoString);
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        throw new Error(
          `Invalid LogDateTime received from dbo.Atten: ${row.LogDateTime} (${detail})`,
        );
      }

      if (Number.isNaN(punchTime.getTime())) {
        throw new Error(
          `Invalid LogDateTime received from dbo.Atten: ${row.LogDateTime}`,
        );
      }

      return {
        employeeCode: String(row.EmployeeCode),
        punchTime,
        direction:
          row.Direction === null ||
          row.Direction === undefined
            ? null
            : String(row.Direction),
      };
    });
  } finally {
    if (connection) {
      await connection.close();
    }
  }
}
