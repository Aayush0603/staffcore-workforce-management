import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { PoolClient } from "pg";

import {
  storeSqlServerPunch,
  formatUtcNaiveTimestamp,
  AttendanceMappingConflictError,
} from "../../src/services/attendanceMachine/sqlServerMachinePunch.service";

import type {
  SqlServerPunch,
} from "../../src/services/attendanceMachine/essl/reader/esslSqlServerReader";

const mockQuery = vi.fn();

const fakeClient = {
  query: mockQuery,
} as unknown as PoolClient;

const validPunch: SqlServerPunch = {
  employeeCode: "EMP010",
  punchTime: new Date("2026-10-12T01:30:00.000Z"),
  direction: "IN",
};

const validRow = {
  id: 101,
  device_serial: "UDR3261000320",
  source_table: "dbo.Atten",
  employee_code: "EMP010",
  punch_time: new Date("2026-10-12T01:30:00.000Z"),
  direction: "IN",
  source_record_key: "EMP010|2026-10-12T01:30:00.000Z",
  employee_id: 10,
  created_at: new Date("2026-10-12T01:31:00.000Z"),
};

describe("SQL Server raw-punch persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mockQuery.mockResolvedValue({
      rows: [{ ...validRow }],
      rowCount: 1,
    });
  });

  it("stores a punch and maps the returned database row with isInserted: true on initial insert", async () => {
    const result = await storeSqlServerPunch(
      fakeClient,
      validPunch,
      "UDR3261000320",
      "dbo.Atten",
      10,
    );

    expect(result).toEqual({
      id: 101,
      deviceSerial: "UDR3261000320",
      sourceTable: "dbo.Atten",
      employeeCode: "EMP010",
      punchTime: new Date("2026-10-12T01:30:00.000Z"),
      direction: "IN",
      sourceRecordKey: "EMP010|2026-10-12T01:30:00.000Z",
      employeeId: 10,
      createdAt: new Date("2026-10-12T01:31:00.000Z"),
      isInserted: true,
    });

    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("uses device serial, employee code and timestamp as the source record key", async () => {
    await storeSqlServerPunch(
      fakeClient,
      validPunch,
      "UDR3261000320",
      "dbo.Atten",
      10,
    );

    const parameters = mockQuery.mock.calls[0][1];

    expect(parameters[5]).toBe("UDR3261000320|EMP010|2026-10-12T01:30:00.000Z");
    expect(parameters[2]).toBe("EMP010");
    expect(parameters[3]).toBe("2026-10-12 01:30:00.000");
  });

  it("generates distinct source record keys for different devices with identical employeeCode and punchTime", async () => {
    await storeSqlServerPunch(fakeClient, validPunch, "DEVICE-A", "dbo.Atten", 10);
    await storeSqlServerPunch(fakeClient, validPunch, "DEVICE-B", "dbo.Atten", 10);

    const keyA = mockQuery.mock.calls[0][1][5];
    const keyB = mockQuery.mock.calls[1][1][5];

    expect(keyA).toBe("DEVICE-A|EMP010|2026-10-12T01:30:00.000Z");
    expect(keyB).toBe("DEVICE-B|EMP010|2026-10-12T01:30:00.000Z");
    expect(keyA).not.toBe(keyB);
  });

  it("produces identical source record key for repeated sync of the same device and punch", async () => {
    await storeSqlServerPunch(fakeClient, validPunch, "DEVICE-A", "dbo.Atten", 10);
    await storeSqlServerPunch(fakeClient, validPunch, "DEVICE-A", "dbo.Atten", 10);

    expect(mockQuery.mock.calls[0][1][5]).toBe(mockQuery.mock.calls[1][1][5]);
  });

  it("uses Step 1A INSERT ... ON CONFLICT DO NOTHING RETURNING for clean insert", async () => {
    await storeSqlServerPunch(
      fakeClient,
      validPunch,
      "UDR3261000320",
      "dbo.Atten",
      10,
    );

    const sql = String(mockQuery.mock.calls[0][0]);
    const normalizedSql = sql.replace(/\s+/g, " ");

    expect(normalizedSql).toContain("INSERT INTO attendance_machine_sqlserver_punches");
    expect(normalizedSql).toContain("ON CONFLICT ( source_table, source_record_key ) DO NOTHING");
    expect(normalizedSql).toContain("RETURNING");
  });

  it("resolves conflict via Step 1B UPDATE ... RETURNING with isInserted: false when punch already exists", async () => {
    // Step 1A returns 0 rows (conflict)
    // Step 1B returns the existing row
    mockQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({
        rows: [{ ...validRow, employee_id: 10 }],
        rowCount: 1,
      });

    const result = await storeSqlServerPunch(
      fakeClient,
      validPunch,
      "UDR3261000320",
      "dbo.Atten",
      10,
    );

    expect(result.isInserted).toBe(false);
    expect(result.employeeId).toBe(10);
    expect(mockQuery).toHaveBeenCalledTimes(2);

    const updateSql = String(mockQuery.mock.calls[1][0]).replace(/\s+/g, " ");
    expect(updateSql).toContain("UPDATE attendance_machine_sqlserver_punches");
    expect(updateSql).toContain("SET employee_id = COALESCE(");
    expect(updateSql).toContain("WHERE source_table = $2 AND source_record_key = $3");
  });

  it("preserves an existing non-NULL employee mapping without overwriting it on duplicate replay", async () => {
    // Existing row in DB has employee_id = 10; incoming punch has employeeId = null
    mockQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({
        rows: [{ ...validRow, employee_id: 10 }],
        rowCount: 1,
      });

    const result = await storeSqlServerPunch(
      fakeClient,
      validPunch,
      "UDR3261000320",
      "dbo.Atten",
      null,
    );

    expect(result.employeeId).toBe(10);
    expect(result.isInserted).toBe(false);
  });

  it("fills a missing employee mapping when existing employee_id is NULL", async () => {
    // Existing row had employee_id = null, COALESCE updates it to 10
    mockQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({
        rows: [{ ...validRow, employee_id: 10 }],
        rowCount: 1,
      });

    const result = await storeSqlServerPunch(
      fakeClient,
      validPunch,
      "UDR3261000320",
      "dbo.Atten",
      10,
    );

    expect(result.employeeId).toBe(10);
    expect(result.isInserted).toBe(false);
  });

  it("throws AttendanceMappingConflictError when existing employee_id conflicts with resolved employeeId", async () => {
    // Existing row in DB has employee_id = 10, but incoming resolved employeeId is 99
    mockQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({
        rows: [{ ...validRow, employee_id: 10 }],
        rowCount: 1,
      });

    await expect(
      storeSqlServerPunch(
        fakeClient,
        validPunch,
        "UDR3261000320",
        "dbo.Atten",
        99,
      ),
    ).rejects.toThrow(AttendanceMappingConflictError);
  });

  it("supports a null employee mapping on initial insert", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          ...validRow,
          employee_id: null,
        },
      ],
      rowCount: 1,
    });

    const result = await storeSqlServerPunch(
      fakeClient,
      validPunch,
      "UDR3261000320",
      "dbo.Atten",
      null,
    );

    expect(result.employeeId).toBeNull();
    expect(result.isInserted).toBe(true);
    expect(mockQuery.mock.calls[0][1][6]).toBeNull();
  });

  it("supports a null punch direction", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          ...validRow,
          direction: null,
        },
      ],
      rowCount: 1,
    });

    const result = await storeSqlServerPunch(
      fakeClient,
      {
        ...validPunch,
        direction: null,
      },
      "UDR3261000320",
      "dbo.Atten",
      10,
    );

    expect(result.direction).toBeNull();
    expect(result.isInserted).toBe(true);
    expect(mockQuery.mock.calls[0][1][4]).toBeNull();
  });

  it("retries Step 1A if conflicting row disappeared concurrently between Step 1A and Step 1B", async () => {
    // Attempt 1: Step 1A returns 0 rows (conflict), Step 1B returns 0 rows (concurrent deletion)
    // Attempt 2: Step 1A succeeds and inserts
    mockQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [{ ...validRow }], rowCount: 1 });

    const result = await storeSqlServerPunch(
      fakeClient,
      validPunch,
      "UDR3261000320",
      "dbo.Atten",
      10,
    );

    expect(result.isInserted).toBe(true);
    expect(mockQuery).toHaveBeenCalledTimes(3);
  });

  it.each([
    {
      description: "an empty device serial",
      deviceSerial: "   ",
      sourceTable: "dbo.Atten",
      punch: validPunch,
      message: "Attendance machine device serial is required.",
    },
    {
      description: "an empty source table",
      deviceSerial: "UDR3261000320",
      sourceTable: "   ",
      punch: validPunch,
      message: "SQL Server source table is required.",
    },
    {
      description: "an empty employee code",
      deviceSerial: "UDR3261000320",
      sourceTable: "dbo.Atten",
      punch: {
        ...validPunch,
        employeeCode: "   ",
      },
      message: "SQL Server punch EmployeeCode is required.",
    },
    {
      description: "an invalid punch timestamp",
      deviceSerial: "UDR3261000320",
      sourceTable: "dbo.Atten",
      punch: {
        ...validPunch,
        punchTime: new Date(Number.NaN),
      },
      message: "SQL Server punch contains an invalid punch time.",
    },
  ])(
    "rejects $description before querying the database",
    async ({
      deviceSerial,
      sourceTable,
      punch,
      message,
    }) => {
      await expect(
        storeSqlServerPunch(
          fakeClient,
          punch,
          deviceSerial,
          sourceTable,
          10,
        ),
      ).rejects.toThrow(message);

      expect(mockQuery).not.toHaveBeenCalled();
    },
  );

  it("passes the supplied device, source, punch, key and employee ID to PostgreSQL", async () => {
    await storeSqlServerPunch(
      fakeClient,
      validPunch,
      "UDR3261000320",
      "dbo.Atten",
      10,
    );

    expect(mockQuery.mock.calls[0][1]).toEqual([
      "UDR3261000320",
      "dbo.Atten",
      "EMP010",
      "2026-10-12 01:30:00.000",
      "IN",
      "UDR3261000320|EMP010|2026-10-12T01:30:00.000Z",
      10,
    ]);
  });

  describe("UTC-naive parameter contract for TIMESTAMP WITHOUT TIME ZONE", () => {
    it("formats Date as a UTC-naive string without any timezone designator or offset", () => {
      const punchDate = new Date("2026-10-19T08:30:00+05:30");
      const utcNaive = formatUtcNaiveTimestamp(punchDate);

      // Must be YYYY-MM-DD HH:mm:ss.sss with NO Z, NO +HH:mm, NO trailing offset
      expect(utcNaive).toBe("2026-10-19 03:00:00.000");
      expect(utcNaive).not.toMatch(/(Z|[+-]\d{2}(?::\d{2})?)$/);
    });

    it("produces identical UTC components regardless of ambient process timezone", () => {
      const punchDate = new Date("2026-10-19T08:30:00+05:30");
      const initial = formatUtcNaiveTimestamp(punchDate);

      const originalTz = process.env.TZ;
      try {
        process.env.TZ = "UTC";
        const inUtc = formatUtcNaiveTimestamp(punchDate);
        process.env.TZ = "Asia/Kolkata";
        const inKolkata = formatUtcNaiveTimestamp(punchDate);
        process.env.TZ = "America/New_York";
        const inNewYork = formatUtcNaiveTimestamp(punchDate);

        expect(inUtc).toBe("2026-10-19 03:00:00.000");
        expect(inKolkata).toBe("2026-10-19 03:00:00.000");
        expect(inNewYork).toBe("2026-10-19 03:00:00.000");
        expect(inKolkata).toBe(initial);
      } finally {
        process.env.TZ = originalTz;
      }
    });

    it("verifies downstream + INTERVAL '5 hours 30 minutes' reconstructs exact hospital IST time", () => {
      const punchDate = new Date("2026-10-19T08:30:00+05:30");
      const storedUtcStr = formatUtcNaiveTimestamp(punchDate);

      const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(storedUtcStr)!;
      const hours = parseInt(match[4], 10);
      const minutes = parseInt(match[5], 10);

      const totalMinutes = hours * 60 + minutes + (5 * 60 + 30);
      const reconHours = Math.floor(totalMinutes / 60);
      const reconMinutes = totalMinutes % 60;

      expect(reconHours).toBe(8);
      expect(reconMinutes).toBe(30);
    });

    it("verifies overnight shift punch crossing midnight reconstructs to correct IST date and time", () => {
      const overnightPunch = new Date("2026-10-20T02:15:00+05:30");
      const storedUtcStr = formatUtcNaiveTimestamp(overnightPunch);

      expect(storedUtcStr).toBe("2026-10-19 20:45:00.000");

      const parsedUtc = new Date("2026-10-19T20:45:00.000Z");
      const reconstructedIstMs = parsedUtc.getTime() + (5 * 3600 + 30 * 60) * 1000;
      const reconstructedDate = new Date(reconstructedIstMs);

      expect(reconstructedDate.getUTCDate()).toBe(20);
      expect(reconstructedDate.getUTCHours()).toBe(2);
      expect(reconstructedDate.getUTCMinutes()).toBe(15);
    });
  });
});
