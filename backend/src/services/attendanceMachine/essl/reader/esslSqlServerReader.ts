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

/**
 * Read attendance punches from the eTimeTrackLite
 * SQL Server database.
 *
 * Source:
 *
 *   TimeTrack.dbo.Atten
 *
 * The reader is intentionally read-only.
 *
 * Cursor:
 *
 *   LogDateTime + EmployeeCode
 *
 * Records are returned in chronological order.
 */
export async function readSqlServerPunches(
  config: SqlServerReaderConfig,
  cursor?: SqlServerCursor,
): Promise<SqlServerPunch[]> {
  let connection: any = null;

  const odbc =
    require("odbc") as typeof import("odbc");

  if (!config.connectionString.trim()) {
    throw new Error(
      "SQL Server connection string is required.",
    );
  }

  if (cursor) {
    if (
      !(cursor.lastLogDateTime instanceof Date) ||
      Number.isNaN(
        cursor.lastLogDateTime.getTime(),
      )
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

  try {
    console.log("");
    console.log(
      "========================================",
    );
    console.log(
      "CONNECTING TO ESSL SQL SERVER",
    );
    console.log(
      "========================================",
    );

    connection = await odbc.connect(
      config.connectionString,
    );

    console.log(
      "SQL Server connection successful.",
    );

    let whereClause = "";

    const parameters: any[] = [];

    if (cursor) {
      whereClause = `
        WHERE
          LogDateTime > ?
          OR (
            LogDateTime = ?
            AND EmployeeCode > ?
          )
      `;

      parameters.push(
        cursor.lastLogDateTime,
        cursor.lastLogDateTime,
        cursor.lastEmployeeCode,
      );

      console.log("");
      console.log("SQL Server cursor:");
      console.log(
        `Last LogDateTime: ${cursor.lastLogDateTime.toISOString()}`,
      );
      console.log(
        `Last EmployeeCode: ${cursor.lastEmployeeCode}`,
      );
    } else {
      console.log("");
      console.log(
        "SQL Server cursor: NONE",
      );
      console.log(
        "Reading all available records.",
      );
    }

    const query = `
      SELECT
        EmployeeCode,
        LogDateTime,
        Direction
      FROM dbo.Atten
      ${whereClause}
      ORDER BY
        LogDateTime ASC,
        EmployeeCode ASC
    `;

    console.log("");
    console.log(
      "========================================",
    );
    console.log(
      "READING SQL SERVER ATTENDANCE",
    );
    console.log(
      "========================================",
    );
    console.log("");
    console.log("Table: dbo.Atten");
    console.log("");
    console.log("SQL:");
    console.log(query);
    console.log("");

    const rows =
      await connection.query(
        query,
        parameters,
      );

    console.log(
      `Rows returned: ${rows.length}`,
    );

    return rows.map(
      (row: any) => {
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

        const punchTime =
          new Date(row.LogDateTime);

        if (
          Number.isNaN(
            punchTime.getTime(),
          )
        ) {
          throw new Error(
            `Invalid LogDateTime received from dbo.Atten: ${row.LogDateTime}`,
          );
        }

        return {
          employeeCode:
            String(row.EmployeeCode),

          punchTime,

          direction:
            row.Direction === null ||
            row.Direction === undefined
              ? null
              : String(row.Direction),
        };
      },
    );
  } finally {
    if (connection) {
      await connection.close();
    }
  }
}