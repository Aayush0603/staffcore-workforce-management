
import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { PoolClient } from "pg";
import type { SqlServerPunch } from "../../src/services/attendanceMachine/essl/reader/esslSqlServerReader";
import type { ProcessedAttendance } from "../../src/services/attendanceMachine/types";

const {
  mockQuery,
  mockConnect,
  mockRelease,
  mockReadSqlServerPunches,
  mockConvertPunches,
  mockProcessTransactions,
  mockSyncAttendance,
  mockGetCursor,
  mockStorePunch,
} = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockConnect: vi.fn(),
  mockRelease: vi.fn(),
  mockReadSqlServerPunches: vi.fn(),
  mockConvertPunches: vi.fn(),
  mockProcessTransactions: vi.fn(),
  mockSyncAttendance: vi.fn(),
  mockGetCursor: vi.fn(),
  mockStorePunch: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    connect: mockConnect,
  },
}));

vi.mock(
  "../../src/services/attendanceMachine/essl/reader/esslSqlServerReader",
  () => ({
    readSqlServerPunches: mockReadSqlServerPunches,
  }),
);

vi.mock(
  "../../src/services/attendanceMachine/essl/reader/esslSqlServerTransactionAdapter",
  () => ({
    convertSqlServerPunchesToMachineTransactions:
      mockConvertPunches,
  }),
);

vi.mock(
  "../../src/services/attendanceMachine/attendanceMachineProcessor.service",
  () => ({
    processTransactionsWithClient: mockProcessTransactions,
  }),
);

vi.mock(
  "../../src/services/attendanceMachine/attendanceSync.service",
  () => ({
    syncAttendanceToDatabaseWithClient:
      mockSyncAttendance,
  }),
);

vi.mock(
  "../../src/services/attendanceMachine/attendanceMachineSqlServerCursor.service",
  () => ({
    getAttendanceMachineSqlServerCursor: mockGetCursor,
  }),
);

vi.mock(
  "../../src/services/attendanceMachine/sqlServerMachinePunch.service",
  () => ({
    storeSqlServerPunch: mockStorePunch,
  }),
);

import {
  syncSqlServerAttendance,
} from "../../src/services/attendanceMachine/sqlServerAttendanceSync.service";

const fakeClient = {
  query: mockQuery,
  release: mockRelease,
} as unknown as PoolClient;

const config = {
  deviceSerial: "UDR3261000320",
  connectionString: "mock-sql-server-connection",
};

const samplePunch: SqlServerPunch = {
  employeeCode: "EMP010",
  punchTime: new Date("2026-10-12T01:30:00.000Z"),
  direction: "IN",
};

const sampleAttendance: ProcessedAttendance = {
  employeeId: 10,
  employeeCode: "EMP010",
  employeeName: "Test Employee",
  machineUserId: "10",
  workDate: "2026-10-12",
  checkIn: "2026-10-12T07:00:00+05:30",
  checkOut: "2026-10-12T15:00:00+05:30",
  totalHours: 8,
  requiredHours: 8,
  overtimeHours: 0,
  attendanceStatus: "PRESENT",
  processingStatus: "PROCESSED",
  message: "Attendance processed successfully.",
};

const attendanceSyncResult = {
  processed: 1,
  inserted: 1,
  updated: 0,
  skipped: 0,
  errors: 0,
  details: [],
};

describe("SQL Server attendance synchronization coordinator", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mockConnect.mockResolvedValue(fakeClient);

    mockQuery.mockImplementation(async (sql: unknown) => {
      const query = String(sql);

      if (
        query.includes(
          "INSERT INTO attendance_machine_sqlserver_cursors",
        )
      ) {
        return {
          rows: [
            {
              device_serial: config.deviceSerial,
              source_table: "dbo.Atten",
              last_log_date_time: samplePunch.punchTime,
              last_employee_code: samplePunch.employeeCode,
            },
          ],
          rowCount: 1,
        };
      }

      return {
        rows: [],
        rowCount: 0,
      };
    });

    mockGetCursor.mockResolvedValue(null);
    mockReadSqlServerPunches.mockResolvedValue([samplePunch]);
    mockConvertPunches.mockReturnValue([{ transaction: "mock" }]);
    mockProcessTransactions.mockResolvedValue([sampleAttendance]);
    mockSyncAttendance.mockResolvedValue(attendanceSyncResult);
    mockStorePunch.mockResolvedValue({ id: 101 });
  });

  it("rejects an empty device serial before connecting", async () => {
    await expect(
      syncSqlServerAttendance({
        ...config,
        deviceSerial: "   ",
      }),
    ).rejects.toThrow(
      "SQL Server attendance device serial is required.",
    );

    expect(mockConnect).not.toHaveBeenCalled();
  });

  it("rejects an empty connection string before connecting", async () => {
    await expect(
      syncSqlServerAttendance({
        ...config,
        connectionString: "   ",
      }),
    ).rejects.toThrow(
      "SQL Server connection string is required.",
    );

    expect(mockConnect).not.toHaveBeenCalled();
  });

  it("commits and returns NO_NEW_PUNCHES when the reader returns no punches", async () => {
    mockReadSqlServerPunches.mockResolvedValueOnce([]);

    const result = await syncSqlServerAttendance(config);

    expect(result.status).toBe("NO_NEW_PUNCHES");
    expect(result.punchesRead).toBe(0);
    expect(result.punchesStored).toBe(0);
    expect(result.attendanceProcessed).toBe(0);

    expect(mockProcessTransactions).not.toHaveBeenCalled();
    expect(mockStorePunch).not.toHaveBeenCalled();

    expect(mockQuery).toHaveBeenCalledWith("COMMIT");
    expect(mockQuery).not.toHaveBeenCalledWith("ROLLBACK");
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it("stores punches, processes attendance, saves the cursor, and commits", async () => {
    const result = await syncSqlServerAttendance(config);

    expect(mockGetCursor).toHaveBeenCalledWith(
      config.deviceSerial,
      fakeClient,
    );

    expect(mockReadSqlServerPunches).toHaveBeenCalledWith(
      {
        connectionString: config.connectionString,
      },
      undefined,
    );

    expect(mockConvertPunches).toHaveBeenCalledWith(
      [samplePunch],
      config.deviceSerial,
    );

    expect(mockStorePunch).toHaveBeenCalledWith(
      fakeClient,
      samplePunch,
      config.deviceSerial,
      "dbo.Atten",
      null,
    );

    expect(mockProcessTransactions).toHaveBeenCalledWith(
      fakeClient,
      [{ transaction: "mock" }],
    );

    expect(mockSyncAttendance).toHaveBeenCalledWith(
      fakeClient,
      [sampleAttendance],
      { enforcePayrollLock: true },
    );

    expect(mockQuery).toHaveBeenCalledWith(
      "COMMIT",
    );

    expect(mockQuery).not.toHaveBeenCalledWith(
      "ROLLBACK",
    );

    expect(result.status).toBe("SYNCED");
    expect(result.punchesRead).toBe(1);
    expect(result.punchesStored).toBe(1);
    expect(result.attendanceProcessed).toBe(1);
    expect(result.attendanceInserted).toBe(1);
    expect(result.attendanceErrors).toBe(0);
    expect(result.newCursor?.lastEmployeeCode).toBe(
      samplePunch.employeeCode,
    );

    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it("rolls back when attendance synchronization reports errors", async () => {
    mockSyncAttendance.mockResolvedValueOnce({
      ...attendanceSyncResult,
      inserted: 0,
      errors: 1,
      details: [
        {
          action: "ERROR",
          message: "Mock attendance database error.",
        },
      ],
    });

    await expect(
      syncSqlServerAttendance(config),
    ).rejects.toThrow(
      "Attendance synchronization failed with 1 database error(s).",
    );

    expect(mockQuery).toHaveBeenCalledWith("ROLLBACK");

    expect(
      mockQuery.mock.calls.some(([sql]) =>
        String(sql).includes(
          "INSERT INTO attendance_machine_sqlserver_cursors",
        ),
      ),
    ).toBe(false);

    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it("rolls back and releases the client when reading punches fails", async () => {
    mockReadSqlServerPunches.mockRejectedValueOnce(
      new Error("Mock SQL Server reader failure."),
    );

    await expect(
      syncSqlServerAttendance(config),
    ).rejects.toThrow("Mock SQL Server reader failure.");

    expect(mockQuery).toHaveBeenCalledWith("ROLLBACK");
    expect(mockStorePunch).not.toHaveBeenCalled();
    expect(mockProcessTransactions).not.toHaveBeenCalled();
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it("rolls back when storing a raw punch fails", async () => {
    mockStorePunch.mockRejectedValueOnce(
      new Error("Mock raw-punch storage failure."),
    );

    await expect(
      syncSqlServerAttendance(config),
    ).rejects.toThrow("Mock raw-punch storage failure.");

    expect(mockQuery).toHaveBeenCalledWith("ROLLBACK");
    expect(mockProcessTransactions).not.toHaveBeenCalled();
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it("rolls back if saving the cursor fails", async () => {
    mockQuery.mockImplementation(async (sql: unknown) => {
      const query = String(sql);

      if (
        query.includes(
          "INSERT INTO attendance_machine_sqlserver_cursors",
        )
      ) {
        throw new Error("Mock cursor save failure.");
      }

      return {
        rows: [],
        rowCount: 0,
      };
    });

    await expect(
      syncSqlServerAttendance(config),
    ).rejects.toThrow("Mock cursor save failure.");

    expect(mockSyncAttendance).toHaveBeenCalled();
    expect(mockQuery).toHaveBeenCalledWith("ROLLBACK");
    expect(mockQuery).not.toHaveBeenCalledWith("COMMIT");
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it("passes the persisted cursor to the SQL Server reader", async () => {
    const persistedCursor = {
      lastLogDateTime: new Date(
        "2026-10-11T22:00:00.000Z",
      ),
      lastEmployeeCode: "EMP009",
    };

    mockGetCursor.mockResolvedValueOnce(persistedCursor);

    await syncSqlServerAttendance(config);

    expect(mockReadSqlServerPunches).toHaveBeenCalledWith(
      {
        connectionString: config.connectionString,
      },
      persistedCursor,
    );
  });
});
