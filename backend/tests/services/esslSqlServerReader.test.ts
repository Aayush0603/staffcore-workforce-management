
import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  readSqlServerPunches,
} from "../../src/services/attendanceMachine/essl/reader/esslSqlServerReader";

import type {
  SqlServerCursor,
  SqlServerOdbcConnection,
  SqlServerPunch,
  SqlServerReaderConfig,
} from "../../src/services/attendanceMachine/essl/reader/esslSqlServerReader";

const mockConnect = vi.fn();
const mockQuery = vi.fn();
const mockClose = vi.fn();

const config: SqlServerReaderConfig = {
  connectionString: "mock-connection-string",
};

const cursor: SqlServerCursor = {
  lastLogDateTime: new Date(
    "2026-10-12T01:30:00.000Z",
  ),
  lastEmployeeCode: "EMP010",
};

const validRow = {
  EmployeeCode: "EMP011",
  LogDateTime: "2026-10-12 07:30:00.000",
  Direction: "IN",
};

const fakeConnection: SqlServerOdbcConnection = {
  query: mockQuery,
  close: mockClose,
};

async function readWithMocks(
  readerConfig: SqlServerReaderConfig = config,
  readerCursor?: SqlServerCursor,
): Promise<SqlServerPunch[]> {
  return readSqlServerPunches(
    readerConfig,
    readerCursor,
    async (connectionString) => {
      return mockConnect(connectionString);
    },
  );
}

describe("eSSL SQL Server reader", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mockQuery.mockResolvedValue([{ ...validRow }]);
    mockClose.mockResolvedValue(undefined);
    mockConnect.mockResolvedValue(fakeConnection);
  });

  it("reads punches without a cursor on the initial read", async () => {
    const result = await readWithMocks();

    expect(mockConnect).toHaveBeenCalledWith(
      config.connectionString,
    );

    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockQuery.mock.calls[0][1]).toEqual([]);

    const sql = String(mockQuery.mock.calls[0][0]);

    expect(sql).toContain("FROM dbo.Atten");
    expect(sql).toContain("CONVERT(VARCHAR(23), LogDateTime, 121) AS LogDateTime");
    expect(sql).not.toContain("WHERE");
    expect(sql).toContain("ORDER BY");
    expect(sql).toContain("LogDateTime ASC");
    expect(sql).toContain("EmployeeCode ASC");

    expect(result).toEqual([
      {
        employeeCode: "EMP011",
        punchTime: new Date(
          "2026-10-12T02:00:00.000Z",
        ),
        direction: "IN",
      },
    ]);

    expect(mockClose).toHaveBeenCalledTimes(1);
  });

  it("uses the saved cursor for incremental reads", async () => {
    await readWithMocks(config, cursor);

    const sql = String(mockQuery.mock.calls[0][0]);
    const parameters = mockQuery.mock.calls[0][1];

    expect(sql).toContain("LogDateTime > ?");
    expect(sql).toContain("LogDateTime = ?");
    expect(sql).toContain("EmployeeCode > ?");

    expect(parameters).toEqual([
      "2026-10-12 07:00:00.000",
      "2026-10-12 07:00:00.000",
      cursor.lastEmployeeCode,
    ]);
  });

  it("converts IST wall-clock string and ODBC component object to exact UTC instant", async () => {
    mockQuery.mockResolvedValueOnce([
      {
        EmployeeCode: "EMP011",
        LogDateTime: "2026-10-12 07:30:00",
        Direction: "IN",
      },
      {
        EmployeeCode: "EMP012",
        LogDateTime: {
          year: 2026,
          month: 10,
          day: 12,
          hour: 7,
          minute: 30,
          second: 0,
        },
        Direction: "OUT",
      },
    ]);

    const result = await readWithMocks();

    expect(result[0].punchTime.toISOString()).toBe("2026-10-12T02:00:00.000Z");
    expect(result[1].punchTime.toISOString()).toBe("2026-10-12T02:00:00.000Z");
  });

  it("rejects raw Date objects from ODBC to prevent host timezone distortion", async () => {
    mockQuery.mockResolvedValueOnce([
      {
        ...validRow,
        LogDateTime: new Date("2026-10-12T02:00:00.000Z"),
      },
    ]);

    await expect(readWithMocks()).rejects.toThrow(
      /Invalid LogDateTime received from dbo\.Atten/,
    );
    expect(mockClose).toHaveBeenCalledTimes(1);
  });

  it("rejects impossible calendar dates in LogDateTime", async () => {
    mockQuery.mockResolvedValueOnce([
      {
        ...validRow,
        LogDateTime: "2026-02-30 10:00:00",
      },
    ]);

    await expect(readWithMocks()).rejects.toThrow(
      /Invalid LogDateTime received from dbo\.Atten/,
    );
    expect(mockClose).toHaveBeenCalledTimes(1);
  });

  it("converts employee code, timestamp, and direction to expected types", async () => {
    mockQuery.mockResolvedValueOnce([
      {
        EmployeeCode: 123,
        LogDateTime: "2026-10-12T07:00:00",
        Direction: 1,
      },
    ]);

    const result = await readWithMocks();

    expect(result[0].employeeCode).toBe("123");
    expect(result[0].punchTime).toBeInstanceOf(Date);
    expect(Number.isNaN(result[0].punchTime.getTime())).toBe(false);
    expect(result[0].direction).toBe("1");
  });

  it("converts a null direction to null", async () => {
    mockQuery.mockResolvedValueOnce([
      {
        ...validRow,
        Direction: null,
      },
    ]);

    const result = await readWithMocks();

    expect(result[0].direction).toBeNull();
  });

  it("rejects a null employee code and closes the connection", async () => {
    mockQuery.mockResolvedValueOnce([
      {
        ...validRow,
        EmployeeCode: null,
      },
    ]);

    await expect(
      readWithMocks(),
    ).rejects.toThrow(
      "dbo.Atten contains a row with NULL EmployeeCode.",
    );

    expect(mockClose).toHaveBeenCalledTimes(1);
  });

  it("rejects a null timestamp and closes the connection", async () => {
    mockQuery.mockResolvedValueOnce([
      {
        ...validRow,
        LogDateTime: null,
      },
    ]);

    await expect(
      readWithMocks(),
    ).rejects.toThrow(
      "dbo.Atten contains a row with NULL LogDateTime.",
    );

    expect(mockClose).toHaveBeenCalledTimes(1);
  });

  it("rejects an invalid timestamp and closes the connection", async () => {
    mockQuery.mockResolvedValueOnce([
      {
        ...validRow,
        LogDateTime: "not-a-valid-date",
      },
    ]);

    await expect(
      readWithMocks(),
    ).rejects.toThrow(
      /Invalid LogDateTime received from dbo\.Atten/,
    );

    expect(mockClose).toHaveBeenCalledTimes(1);
  });

  it("rejects an invalid cursor timestamp before connecting", async () => {
    await expect(
      readWithMocks(config, {
        ...cursor,
        lastLogDateTime: new Date(Number.NaN),
      }),
    ).rejects.toThrow(
      "Invalid SQL Server cursor lastLogDateTime.",
    );

    expect(mockConnect).not.toHaveBeenCalled();
  });

  it("rejects an empty cursor employee code before connecting", async () => {
    await expect(
      readWithMocks(config, {
        ...cursor,
        lastEmployeeCode: "   ",
      }),
    ).rejects.toThrow(
      "SQL Server cursor lastEmployeeCode is required.",
    );

    expect(mockConnect).not.toHaveBeenCalled();
  });

  it("rejects an empty connection string before connecting", async () => {
    await expect(
      readWithMocks({
        connectionString: "   ",
      }),
    ).rejects.toThrow(
      "SQL Server connection string is required.",
    );

    expect(mockConnect).not.toHaveBeenCalled();
  });

  it("closes the connection when the SQL query fails", async () => {
    mockQuery.mockRejectedValueOnce(
      new Error("Mock SQL query failure."),
    );

    await expect(
      readWithMocks(),
    ).rejects.toThrow("Mock SQL query failure.");

    expect(mockClose).toHaveBeenCalledTimes(1);
  });

  it("propagates connection failures", async () => {
    mockConnect.mockRejectedValueOnce(
      new Error("Mock connection failure."),
    );

    await expect(
      readWithMocks(),
    ).rejects.toThrow("Mock connection failure.");

    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockClose).not.toHaveBeenCalled();
  });
});
