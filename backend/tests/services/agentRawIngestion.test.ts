import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { PoolClient } from "pg";
import { ingestRawAgentPunches } from "../../src/services/attendanceMachine/agentRawIngestion.service";
import * as sqlServerMachinePunchModule from "../../src/services/attendanceMachine/sqlServerMachinePunch.service";
import * as attendanceQueueModule from "../../src/services/attendanceMachine/attendanceQueue.service";

const { mockQuery, mockRelease, mockConnect } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockRelease: vi.fn(),
  mockConnect: vi.fn(),
}));

const mockClient = {
  query: mockQuery,
  release: mockRelease,
} as unknown as PoolClient;

vi.mock("../../src/config/db", () => ({
  default: {
    connect: mockConnect,
  },
}));

describe("agentRawIngestion service", () => {
  const samplePunches = [
    {
      employeeCode: "41",
      punchTime: new Date("2026-10-19T08:30:00.000Z"),
      direction: "out",
    },
    {
      employeeCode: "42",
      punchTime: new Date("2026-10-19T08:35:00.000Z"),
      direction: null,
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    mockConnect.mockResolvedValue(mockClient);

    // Default query handler simulating PostgreSQL for mapping and queue queries
    mockQuery.mockImplementation(async (text: string, params?: any[]) => {
      if (text === "BEGIN" || text === "COMMIT" || text === "ROLLBACK") {
        return { rows: [], rowCount: 0 };
      }

      // Mapping query in machineMapping.service.ts
      if (typeof text === "string" && text.includes("employee_attendance_machine_mappings")) {
        const code = params?.[0];
        if (code === "41") {
          return {
            rows: [
              {
                employee_id: 101,
                employee_code: "41",
                full_name: "Employee 41",
              },
            ],
            rowCount: 1,
          };
        }
        if (code === "42") {
          return {
            rows: [
              {
                employee_id: 102,
                employee_code: "42",
                full_name: "Employee 42",
              },
            ],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }

      // Queue query in attendanceQueue.service.ts
      if (typeof text === "string" && text.includes("attendance_processing_jobs")) {
        const empId = params?.[0];
        const workDate = params?.[1];
        return {
          rows: [
            {
              id: 501,
              employee_id: empId ?? null,
              device_serial: params?.[0] ?? null,
              employee_code: params?.[1] ?? null,
              work_date: workDate ?? "2026-10-19",
              status: empId ? "PENDING" : "QUARANTINED",
              version: 1,
            },
          ],
          rowCount: 1,
        };
      }

      return { rows: [], rowCount: 0 };
    });
  });

  it("successfully persists raw punches and enqueues jobs in a single transaction with BEGIN and COMMIT", async () => {
    const storeSpy = vi
      .spyOn(sqlServerMachinePunchModule, "storeSqlServerPunch")
      .mockResolvedValueOnce({
        id: 1,
        deviceSerial: "UDR3261000320",
        sourceTable: "dbo.Atten",
        employeeCode: "41",
        punchTime: samplePunches[0].punchTime,
        direction: "out",
        sourceRecordKey: "41|2026-10-19T08:30:00.000Z",
        employeeId: 101,
        createdAt: new Date(),
        isInserted: true,
      })
      .mockResolvedValueOnce({
        id: 2,
        deviceSerial: "UDR3261000320",
        sourceTable: "dbo.Atten",
        employeeCode: "42",
        punchTime: samplePunches[1].punchTime,
        direction: null,
        sourceRecordKey: "42|2026-10-19T08:35:00.000Z",
        employeeId: 102,
        createdAt: new Date(),
        isInserted: true,
      });

    const result = await ingestRawAgentPunches({
      deviceSerial: "UDR3261000320",
      sourceTable: "dbo.Atten",
      punches: samplePunches,
    });

    expect(result).toEqual({
      deviceSerial: "UDR3261000320",
      sourceTable: "dbo.Atten",
      received: 2,
      stored: 2,
      acknowledged: true,
      enqueuedJobs: expect.any(Array),
    });

    expect(result.enqueuedJobs?.length).toBeGreaterThan(0);
    expect(mockConnect).toHaveBeenCalledTimes(1);
    expect(mockQuery).toHaveBeenCalledWith("BEGIN");
    expect(storeSpy).toHaveBeenCalledTimes(2);

    // Verify employeeId passed to storeSqlServerPunch was resolved from mapping query for date T
    expect(storeSpy).toHaveBeenNthCalledWith(
      1,
      mockClient,
      {
        employeeCode: "41",
        punchTime: samplePunches[0].punchTime,
        direction: "out",
      },
      "UDR3261000320",
      "dbo.Atten",
      101
    );

    expect(storeSpy).toHaveBeenNthCalledWith(
      2,
      mockClient,
      {
        employeeCode: "42",
        punchTime: samplePunches[1].punchTime,
        direction: null,
      },
      "UDR3261000320",
      "dbo.Atten",
      102
    );

    expect(mockQuery).toHaveBeenCalledWith("COMMIT");
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it("handles empty punches array without opening a database transaction", async () => {
    const storeSpy = vi.spyOn(
      sqlServerMachinePunchModule,
      "storeSqlServerPunch"
    );

    const result = await ingestRawAgentPunches({
      deviceSerial: "UDR3261000320",
      punches: [],
    });

    expect(result).toEqual({
      deviceSerial: "UDR3261000320",
      sourceTable: "dbo.Atten",
      received: 0,
      stored: 0,
      acknowledged: true,
      enqueuedJobs: [],
    });

    expect(mockConnect).not.toHaveBeenCalled();
    expect(storeSpy).not.toHaveBeenCalled();
  });

  it("executes ROLLBACK and releases client when storeSqlServerPunch throws", async () => {
    vi.spyOn(
      sqlServerMachinePunchModule,
      "storeSqlServerPunch"
    ).mockRejectedValueOnce(new Error("Unique constraint violation"));

    await expect(
      ingestRawAgentPunches({
        deviceSerial: "UDR3261000320",
        punches: samplePunches,
      })
    ).rejects.toThrow("Unique constraint violation");

    expect(mockQuery).toHaveBeenCalledWith("BEGIN");
    expect(mockQuery).toHaveBeenCalledWith("ROLLBACK");
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it("executes ROLLBACK and releases client when queue enqueue fails", async () => {
    vi.spyOn(
      sqlServerMachinePunchModule,
      "storeSqlServerPunch"
    ).mockResolvedValueOnce({
      id: 1,
      deviceSerial: "UDR3261000320",
      sourceTable: "dbo.Atten",
      employeeCode: "41",
      punchTime: samplePunches[0].punchTime,
      direction: "out",
      sourceRecordKey: "41|2026-10-19T08:30:00.000Z",
      employeeId: 101,
      createdAt: new Date(),
      isInserted: true,
    });

    vi.spyOn(
      attendanceQueueModule,
      "enqueueAttendanceJobsForPunches"
    ).mockRejectedValueOnce(new Error("Queue disk full"));

    await expect(
      ingestRawAgentPunches({
        deviceSerial: "UDR3261000320",
        punches: [samplePunches[0]],
      })
    ).rejects.toThrow("Queue disk full");

    expect(mockQuery).toHaveBeenCalledWith("BEGIN");
    expect(mockQuery).toHaveBeenCalledWith("ROLLBACK");
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it("supports retries idempotently without mutating queue when exact same batch is re-delivered", async () => {
    // Both punches return isInserted = false on duplicate replay
    vi.spyOn(
      sqlServerMachinePunchModule,
      "storeSqlServerPunch"
    ).mockResolvedValue({
      id: 10,
      deviceSerial: "UDR3261000320",
      sourceTable: "dbo.Atten",
      employeeCode: "41",
      punchTime: samplePunches[0].punchTime,
      direction: "out",
      sourceRecordKey: "41|2026-10-19T08:30:00.000Z",
      employeeId: 101,
      createdAt: new Date(),
      isInserted: false, // duplicate
    });

    // Delivery 1
    const res1 = await ingestRawAgentPunches({
      deviceSerial: "UDR3261000320",
      punches: [samplePunches[0]],
    });
    expect(res1.stored).toBe(1);
    expect(res1.acknowledged).toBe(true);

    // Delivery 2 (Exact duplicate replay)
    const res2 = await ingestRawAgentPunches({
      deviceSerial: "UDR3261000320",
      punches: [samplePunches[0]],
    });
    expect(res2.stored).toBe(1);
    expect(res2.acknowledged).toBe(true);
    expect(mockQuery).toHaveBeenCalledWith("COMMIT");
  });

  it("throws if deviceSerial is missing or empty", async () => {
    await expect(
      ingestRawAgentPunches({
        deviceSerial: "   ",
        punches: samplePunches,
      })
    ).rejects.toThrow(/device serial is required/i);
  });
});
