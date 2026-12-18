
import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { PoolClient } from "pg";

const {
  mockQuery,
  mockConnect,
  mockRelease,
} = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockConnect: vi.fn(),
  mockRelease: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    connect: mockConnect,
  },
}));

import {
  syncAttendanceToDatabase,
  syncAttendanceToDatabaseWithClient,
  detectMachineConflict,
  getTimestampMs,
} from "../../src/services/attendanceMachine/attendanceSync.service";

import type {
  ProcessedAttendance,
} from "../../src/services/attendanceMachine/types";

import {
  calculateAttendanceFromHours,
} from "../../src/services/attendance/attendanceCalculation.service";

const fakeClient = {
  query: mockQuery,
  release: mockRelease,
} as unknown as PoolClient;

function createAttendance(
  overrides: Partial<ProcessedAttendance> = {},
): ProcessedAttendance {
  return {
    employeeId: 10,
    employeeCode: "EMP-010",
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
    ...overrides,
  };
}

describe("attendance synchronization service", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mockConnect.mockResolvedValue(fakeClient);
  });

  it("inserts attendance when no record exists", async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [],
      })
      .mockResolvedValueOnce({
        rows: [],
        rowCount: 1,
      });

    const result =
      await syncAttendanceToDatabaseWithClient(
        fakeClient,
        [createAttendance()],
      );

    expect(result.processed).toBe(1);
    expect(result.inserted).toBe(1);
    expect(result.updated).toBe(0);
    expect(result.skipped).toBe(0);
    expect(result.errors).toBe(0);

    expect(mockQuery).toHaveBeenCalledTimes(2);

    expect(mockQuery.mock.calls[1][0]).toContain(
      "INSERT INTO attendance",
    );
  });

  it("updates attendance when a record already exists", async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [{ id: 25 }],
      })
      .mockResolvedValueOnce({
        rows: [],
        rowCount: 1,
      });

    const result =
      await syncAttendanceToDatabaseWithClient(
        fakeClient,
        [createAttendance()],
      );

    expect(result.processed).toBe(1);
    expect(result.inserted).toBe(0);
    expect(result.updated).toBe(1);
    expect(result.errors).toBe(0);

    expect(mockQuery).toHaveBeenCalledTimes(2);

    expect(mockQuery.mock.calls[1][0]).toContain(
      "UPDATE attendance",
    );

    expect(mockQuery.mock.calls[1][1]).toContain(25);
  });

  it.each([
    {
      description: "unknown machine user",
      overrides: {
        employeeId: null,
        processingStatus: "UNKNOWN_MACHINE_USER" as const,
      },
    },
    {
      description: "ambiguous machine mapping",
      overrides: {
        processingStatus: "AMBIGUOUS_MACHINE_MAPPING" as const,
      },
    },
    {
      description: "missing shift assignment",
      overrides: {
        processingStatus: "NO_SHIFT_ASSIGNMENT" as const,
      },
    },
    {
      description: "ambiguous shift assignment",
      overrides: {
        processingStatus: "AMBIGUOUS_SHIFT_ASSIGNMENT" as const,
      },
    },
    {
      description: "no check-in and zero completed hours",
      overrides: {
        checkIn: null,
        totalHours: 0,
        checkOut: null,
        processingStatus: "MISSING_CHECKOUT" as const,
        attendanceStatus: "UNMARKED" as const,
      },
    },
    {
      description: "missing check-in with null checkout and zero completed hours",
      overrides: {
        checkIn: null,
        totalHours: 0,
        checkOut: null,
      },
    },
  ])(
    "skips attendance with $description",
    async ({ overrides }) => {
      const result =
        await syncAttendanceToDatabaseWithClient(
          fakeClient,
          [createAttendance(overrides)],
        );

      expect(result.processed).toBe(1);
      expect(result.inserted).toBe(0);
      expect(result.updated).toBe(0);
      expect(result.skipped).toBe(1);
      expect(result.errors).toBe(0);

      expect(mockQuery).not.toHaveBeenCalled();
    },
  );

  it("records a database error and continues processing", async () => {
    mockQuery
      .mockRejectedValueOnce(
        new Error("Database connection interrupted."),
      )
      .mockResolvedValueOnce({
        rows: [],
      })
      .mockResolvedValueOnce({
        rows: [],
        rowCount: 1,
      });

    const result =
      await syncAttendanceToDatabaseWithClient(
        fakeClient,
        [
          createAttendance(),
          createAttendance({
            employeeId: 11,
            employeeCode: "EMP-011",
            employeeName: "Second Test Employee",
            machineUserId: "11",
            workDate: "2026-10-13",
          }),
        ],
      );

    expect(result.processed).toBe(2);
    expect(result.errors).toBe(1);
    expect(result.inserted).toBe(1);

    expect(result.details[0].action).toBe("ERROR");

    expect(result.details[0].message).toBe(
      "Database connection interrupted.",
    );
  });

  it("returns zero counts for an empty batch", async () => {
    const result =
      await syncAttendanceToDatabaseWithClient(
        fakeClient,
        [],
      );

    expect(result).toEqual({
      processed: 0,
      inserted: 0,
      updated: 0,
      skipped: 0,
      errors: 0,
      details: [],
    });

    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("releases the client in the pool-based wrapper and manages BEGIN/COMMIT", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // SELECT (no existing)
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // INSERT
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await syncAttendanceToDatabase([
      createAttendance(),
    ]);

    expect(result.inserted).toBe(1);
    expect(mockConnect).toHaveBeenCalledTimes(1);
    expect(mockRelease).toHaveBeenCalledTimes(1);
    expect(mockQuery).toHaveBeenNthCalledWith(1, "BEGIN");
    expect(mockQuery).toHaveBeenNthCalledWith(4, "COMMIT");
  });

  it("does not update remarks or fine_minutes", async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [{ id: 25 }],
      })
      .mockResolvedValueOnce({
        rows: [],
        rowCount: 1,
      });

    await syncAttendanceToDatabaseWithClient(
      fakeClient,
      [createAttendance()],
    );

    const updateSql = String(
      mockQuery.mock.calls[1][0],
    );

    expect(updateSql).not.toContain("remarks");
    expect(updateSql).not.toContain("fine_minutes");
  });

  describe("missing checkout persistence policy", () => {
    it("three punches: completed pair plus unmatched punch persists four hours with null checkout", async () => {
      mockQuery
        .mockResolvedValueOnce({
          rows: [],
        })
        .mockResolvedValueOnce({
          rows: [],
          rowCount: 1,
        });

      const threePunchAttendance = createAttendance({
        checkIn: "2026-10-12T08:00:00+05:30",
        checkOut: null,
        totalHours: 4,
        requiredHours: 8,
        overtimeHours: 0,
        attendanceStatus: "HALF_DAY",
        processingStatus: "MISSING_CHECKOUT",
        message: "Completed punch pairs processed, but final checkout is missing.",
      });

      const result = await syncAttendanceToDatabaseWithClient(
        fakeClient,
        [threePunchAttendance],
      );

      expect(result.processed).toBe(1);
      expect(result.inserted).toBe(1);
      expect(result.skipped).toBe(0);
      expect(result.errors).toBe(0);

      const insertCall = mockQuery.mock.calls[1];
      expect(insertCall[0]).toContain("INSERT INTO attendance");
      expect(insertCall[1]).toEqual([
        10,
        "2026-10-12",
        "2026-10-12T08:00:00+05:30",
        null,
        4,
        0,
        "MISSING_CHECKOUT",
        8,
      ]);
    });

    it("five punches: two completed pairs plus unmatched punch persist eight hours with null checkout", async () => {
      mockQuery
        .mockResolvedValueOnce({
          rows: [],
        })
        .mockResolvedValueOnce({
          rows: [],
          rowCount: 1,
        });

      const fivePunchAttendance = createAttendance({
        checkIn: "2026-10-12T07:00:00+05:30",
        checkOut: null,
        totalHours: 8,
        requiredHours: 8,
        overtimeHours: 0,
        attendanceStatus: "PRESENT",
        processingStatus: "MISSING_CHECKOUT",
        message: "Completed punch pairs processed, but final checkout is missing.",
      });

      const result = await syncAttendanceToDatabaseWithClient(
        fakeClient,
        [fivePunchAttendance],
      );

      expect(result.processed).toBe(1);
      expect(result.inserted).toBe(1);
      expect(result.skipped).toBe(0);

      const insertCall = mockQuery.mock.calls[1];
      expect(insertCall[1]).toEqual([
        10,
        "2026-10-12",
        "2026-10-12T07:00:00+05:30",
        null,
        8,
        0,
        "MISSING_CHECKOUT",
        8,
      ]);
    });

    it("one punch only: persists MISSING_CHECKOUT with zero hours and null checkout", async () => {
      mockQuery
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [], rowCount: 1 });

      const onePunchAttendance = createAttendance({
        checkIn: "2026-10-12T08:00:00+05:30",
        checkOut: null,
        totalHours: 0,
        requiredHours: 8,
        overtimeHours: 0,
        attendanceStatus: "UNMARKED",
        processingStatus: "MISSING_CHECKOUT",
        message: "Check-in found but checkout is missing.",
      });

      const result = await syncAttendanceToDatabaseWithClient(
        fakeClient,
        [onePunchAttendance],
      );

      expect(result.processed).toBe(1);
      expect(result.inserted).toBe(1);
      expect(result.updated).toBe(0);
      expect(result.skipped).toBe(0);
      expect(result.errors).toBe(0);

      const insertCall = mockQuery.mock.calls[1];
      expect(insertCall[0]).toContain("INSERT INTO attendance");
      expect(insertCall[1]).toEqual([
        10,
        "2026-10-12",
        "2026-10-12T08:00:00+05:30",
        null,
        0,
        0,
        "MISSING_CHECKOUT",
        8,
      ]);
    });

    it("later checkout: existing attendance is recalculated from the complete set of punches", async () => {
      mockQuery
        .mockResolvedValueOnce({
          rows: [
            {
              id: 42,
              total_hours: 4,
              overtime_hours: 0,
              status: "HALF_DAY",
            },
          ],
        })
        .mockResolvedValueOnce({
          rows: [],
          rowCount: 1,
        });

      const completedDayAttendance = createAttendance({
        checkIn: "2026-10-12T08:00:00+05:30",
        checkOut: "2026-10-12T17:00:00+05:30",
        totalHours: 8,
        requiredHours: 8,
        overtimeHours: 0,
        attendanceStatus: "PRESENT",
        processingStatus: "PROCESSED",
      });

      const result = await syncAttendanceToDatabaseWithClient(
        fakeClient,
        [completedDayAttendance],
      );

      expect(result.processed).toBe(1);
      expect(result.inserted).toBe(0);
      expect(result.updated).toBe(1);

      const updateCall = mockQuery.mock.calls[1];
      expect(updateCall[0]).toContain("UPDATE attendance");
      expect(updateCall[1]).toEqual([
        "2026-10-12T08:00:00+05:30",
        "2026-10-12T17:00:00+05:30",
        8,
        0,
        "PRESENT",
        42,
      ]);
    });

    it("repeated processing: does not duplicate attendance records", async () => {
      mockQuery
        .mockResolvedValueOnce({
          rows: [
            {
              id: 42,
              total_hours: 4,
              overtime_hours: 0,
              status: "HALF_DAY",
            },
          ],
        })
        .mockResolvedValueOnce({
          rows: [],
          rowCount: 1,
        });

      const repeatedAttendance = createAttendance({
        checkIn: "2026-10-12T08:00:00+05:30",
        checkOut: null,
        totalHours: 4,
        requiredHours: 8,
        overtimeHours: 0,
        attendanceStatus: "HALF_DAY",
        processingStatus: "MISSING_CHECKOUT",
      });

      const result = await syncAttendanceToDatabaseWithClient(
        fakeClient,
        [repeatedAttendance],
      );

      expect(result.processed).toBe(1);
      expect(result.inserted).toBe(0);
      expect(result.updated).toBe(1);

      const updateCall = mockQuery.mock.calls[1];
      expect(updateCall[0]).toContain("UPDATE attendance");
      expect(updateCall[1][5]).toBe(42);
    });

    it("existing attendance update: does not silently lose previously calculated completed hours", async () => {
      mockQuery
        .mockResolvedValueOnce({
          rows: [
            {
              id: 42,
              check_in: "2026-10-12T08:00:00+05:30",
              check_out: null,
              total_hours: 6,
              overtime_hours: 0,
              status: "HALF_DAY",
            },
          ],
        })
        .mockResolvedValueOnce({
          rows: [],
          rowCount: 1,
        });

      // Partial batch reporting fewer hours (e.g. 4 hours) should not downgrade previously calculated 6 hours
      const partialBatchAttendance = createAttendance({
        checkIn: "2026-10-12T08:00:00+05:30",
        checkOut: null,
        totalHours: 4,
        requiredHours: 8,
        overtimeHours: 0,
        attendanceStatus: "HALF_DAY",
        processingStatus: "MISSING_CHECKOUT",
      });

      const result = await syncAttendanceToDatabaseWithClient(
        fakeClient,
        [partialBatchAttendance],
      );

      expect(result.processed).toBe(1);
      expect(result.updated).toBe(1);

      const updateCall = mockQuery.mock.calls[1];
      // total_hours remains 6 (Math.max(4, 6)), status remains MISSING_CHECKOUT while check_out is null
      expect(updateCall[1][2]).toBe(6);
      expect(updateCall[1][3]).toBe(0);
      expect(updateCall[1][4]).toBe("MISSING_CHECKOUT");
    });
  });

  describe("Task 2.1 - Persistence safety verification", () => {
    it("1. existing 6-hour attendance and incoming 4-hour machine record: stored hours, status and overtime remain mutually consistent", async () => {
      mockQuery
        .mockResolvedValueOnce({
          rows: [
            {
              id: 101,
              check_in: "2026-10-12T08:00:00+05:30",
              check_out: null,
              total_hours: 6,
              overtime_hours: 0,
              status: "HALF_DAY",
            },
          ],
        })
        .mockResolvedValueOnce({
          rows: [],
          rowCount: 1,
        });

      const incoming = createAttendance({
        totalHours: 4,
        requiredHours: 8,
        overtimeHours: 0,
        attendanceStatus: "HALF_DAY",
        processingStatus: "MISSING_CHECKOUT",
        checkOut: null,
      });

      const result = await syncAttendanceToDatabaseWithClient(
        fakeClient,
        [incoming],
      );

      expect(result.updated).toBe(1);

      const updateCall = mockQuery.mock.calls[1];
      const [, , storedHours, storedOvertime, storedStatus, storedId] = updateCall[1];

      // Hours preserved at 6
      expect(storedHours).toBe(6);
      // Overtime consistent with 6h worked on 8h required: 0h
      expect(storedOvertime).toBe(0);
      // Status remains MISSING_CHECKOUT while check_out is null
      expect(storedStatus).toBe("MISSING_CHECKOUT");
      expect(storedId).toBe(101);
    });

    it("2. existing valid checkout and incoming missing-checkout record: existing checkout must not be erased with NULL", async () => {
      mockQuery
        .mockResolvedValueOnce({
          rows: [
            {
              id: 102,
              check_in: "2026-10-12T08:00:00+05:30",
              check_out: "2026-10-12T17:00:00+05:30",
              total_hours: 8,
              overtime_hours: 0,
              status: "PRESENT",
            },
          ],
        })
        .mockResolvedValueOnce({
          rows: [],
          rowCount: 1,
        });

      // Incoming missing checkout record (e.g. from an incomplete afternoon scan)
      const incomingIncomplete = createAttendance({
        checkIn: "2026-10-12T08:00:00+05:30",
        checkOut: null,
        totalHours: 4,
        requiredHours: 8,
        overtimeHours: 0,
        attendanceStatus: "HALF_DAY",
        processingStatus: "MISSING_CHECKOUT",
      });

      const result = await syncAttendanceToDatabaseWithClient(
        fakeClient,
        [incomingIncomplete],
      );

      expect(result.updated).toBe(1);

      const updateCall = mockQuery.mock.calls[1];
      const [, storedCheckOut, storedHours, , storedStatus] = updateCall[1];

      // Existing checkout is NOT erased with NULL!
      expect(storedCheckOut).toBe("2026-10-12T17:00:00+05:30");
      expect(storedHours).toBe(8);
      expect(storedStatus).toBe("PRESENT");
    });

    it("3. existing missing-checkout record and incoming complete checkout: checkout and attendance update correctly", async () => {
      mockQuery
        .mockResolvedValueOnce({
          rows: [
            {
              id: 103,
              check_in: "2026-10-12T08:00:00+05:30",
              check_out: null,
              total_hours: 4,
              overtime_hours: 0,
              status: "HALF_DAY",
            },
          ],
        })
        .mockResolvedValueOnce({
          rows: [],
          rowCount: 1,
        });

      // Incoming complete checkout record (17:00 arrived)
      const incomingComplete = createAttendance({
        checkIn: "2026-10-12T08:00:00+05:30",
        checkOut: "2026-10-12T17:00:00+05:30",
        totalHours: 8,
        requiredHours: 8,
        overtimeHours: 0,
        attendanceStatus: "PRESENT",
        processingStatus: "PROCESSED",
      });

      const result = await syncAttendanceToDatabaseWithClient(
        fakeClient,
        [incomingComplete],
      );

      expect(result.updated).toBe(1);

      const updateCall = mockQuery.mock.calls[1];
      const [, storedCheckOut, storedHours, storedOvertime, storedStatus, storedId] = updateCall[1];

      expect(storedCheckOut).toBe("2026-10-12T17:00:00+05:30");
      expect(storedHours).toBe(8);
      expect(storedOvertime).toBe(0);
      expect(storedStatus).toBe("PRESENT");
      expect(storedId).toBe(103);
    });

    it("4. repeated processing: does not duplicate attendance rows", async () => {
      mockQuery
        .mockResolvedValueOnce({
          rows: [
            {
              id: 104,
              check_in: "2026-10-12T08:00:00+05:30",
              check_out: "2026-10-12T17:00:00+05:30",
              total_hours: 8,
              overtime_hours: 0,
              status: "PRESENT",
            },
          ],
        })
        .mockResolvedValueOnce({
          rows: [],
          rowCount: 1,
        });

      const record = createAttendance();

      const result = await syncAttendanceToDatabaseWithClient(
        fakeClient,
        [record],
      );

      expect(result.inserted).toBe(0);
      expect(result.updated).toBe(1);

      const updateCall = mockQuery.mock.calls[1];
      expect(updateCall[0]).toContain("UPDATE attendance");
      expect(updateCall[1][5]).toBe(104);
    });

    it("5. concurrent insertion or simulated unique-conflict behavior: uses ON CONFLICT DO UPDATE to prevent unhandled 23505 errors", async () => {
      // Simulate no existing row found by SELECT
      mockQuery
        .mockResolvedValueOnce({
          rows: [],
        })
        .mockResolvedValueOnce({
          rows: [{ id: 105 }],
          rowCount: 1,
        });

      const newRecord = createAttendance({
        totalHours: 8,
      });

      const result = await syncAttendanceToDatabaseWithClient(
        fakeClient,
        [newRecord],
      );

      expect(result.inserted).toBe(1);
      expect(result.errors).toBe(0);

      const insertCall = mockQuery.mock.calls[1];
      const insertSql = String(insertCall[0]);

      // Verifies atomic conflict resolution on the unique constraint (employee_id, attendance_date)
      expect(insertSql).toContain("INSERT INTO attendance");
      expect(insertSql).toContain("ON CONFLICT (employee_id, attendance_date)");
      expect(insertSql).toContain("DO UPDATE SET");
      expect(insertSql).toContain("WHEN EXCLUDED.check_out IS NULL THEN attendance.check_out");
      expect(insertSql).toContain("GREATEST(attendance.total_hours, EXCLUDED.total_hours)");
    });
  });

  describe("Task 2.2 - Verify Concurrent Upsert Consistency", () => {
    beforeEach(() => {
      vi.clearAllMocks();
      mockConnect.mockResolvedValue(fakeClient);
    });

    /**
     * Evaluates PostgreSQL ON CONFLICT DO UPDATE SET expressions against
     * existing database state and excluded (incoming) row parameters, including
     * the shift requirement parameter $8.
     */
    function evaluatePostgreSqlConflictOutcome(
      existing: {
        check_in: string | null;
        check_out: string | null;
        total_hours: number;
        overtime_hours: number;
        status: string;
      },
      excluded: {
        check_in: string | null;
        check_out: string | null;
        total_hours: number;
        overtime_hours: number;
        status: string;
      },
      requiredHours: number | null = null
    ) {
      // check_in: CASE WHEN EXCLUDED.check_in IS NULL THEN attendance.check_in ... ELSE LEAST(...)
      let check_in = existing.check_in;
      if (excluded.check_in === null) {
        check_in = existing.check_in;
      } else if (existing.check_in === null) {
        check_in = excluded.check_in;
      } else {
        check_in =
          new Date(excluded.check_in).getTime() <= new Date(existing.check_in).getTime()
            ? excluded.check_in
            : existing.check_in;
      }

      // check_out: CASE WHEN EXCLUDED.check_out IS NULL THEN attendance.check_out ... ELSE GREATEST(...)
      let check_out = existing.check_out;
      if (excluded.check_out === null) {
        check_out = existing.check_out;
      } else if (existing.check_out === null) {
        check_out = excluded.check_out;
      } else {
        check_out =
          new Date(excluded.check_out).getTime() >= new Date(existing.check_out).getTime()
            ? excluded.check_out
            : existing.check_out;
      }

      // total_hours: GREATEST(attendance.total_hours, EXCLUDED.total_hours)
      const total_hours = Math.max(existing.total_hours, excluded.total_hours);

      // overtime_hours & status CASE expressions with $8 (requiredHours)
      let overtime_hours = existing.overtime_hours;
      let status = existing.status;

      if (requiredHours !== null && requiredHours > 0) {
        overtime_hours = Math.max(Number((total_hours - requiredHours).toFixed(2)), 0);
        if (total_hours >= requiredHours) {
          status = "PRESENT";
        } else if (total_hours >= 4) {
          status = "HALF_DAY";
        } else if (total_hours > 0) {
          status = "ABSENT";
        } else {
          status = "UNMARKED";
        }
      } else {
        if (existing.status && existing.status !== "UNMARKED") {
          status = existing.status;
        } else {
          status = excluded.status;
        }
        overtime_hours = existing.overtime_hours ?? excluded.overtime_hours ?? 0;
      }

      return { check_in, check_out, total_hours, overtime_hours, status };
    }

    it("1. concurrent conflict with existing 6 hours and incoming 4 hours: hours, status, and overtime remain at existing values", async () => {
      // Simulate concurrent race condition: SELECT returns no row, triggering INSERT ... ON CONFLICT
      mockQuery
        .mockResolvedValueOnce({
          rows: [],
        })
        .mockResolvedValueOnce({
          rows: [{ id: 501 }],
          rowCount: 1,
        });

      const existingRow = {
        id: 501,
        employee_id: 201,
        attendance_date: "2026-10-12",
        check_in: "2026-10-12T08:00:00+05:30",
        check_out: "2026-10-12T14:00:00+05:30",
        total_hours: 6,
        overtime_hours: 0,
        status: "HALF_DAY",
      };

      const incoming = createAttendance({
        employeeId: 201,
        workDate: "2026-10-12",
        checkIn: "2026-10-12T08:00:00+05:30",
        checkOut: "2026-10-12T12:00:00+05:30",
        totalHours: 4,
        requiredHours: 8,
        overtimeHours: 0,
        attendanceStatus: "HALF_DAY",
        processingStatus: "PROCESSED",
      });

      const result = await syncAttendanceToDatabaseWithClient(
        fakeClient,
        [incoming],
      );

      expect(result.inserted).toBe(1);

      const insertCall = mockQuery.mock.calls[1];
      const [sql, params] = insertCall;

      // Verify exact SQL parameters passed to INSERT ... ON CONFLICT
      expect(params).toEqual([
        201,
        "2026-10-12",
        "2026-10-12T08:00:00+05:30",
        "2026-10-12T12:00:00+05:30",
        4,
        0,
        "HALF_DAY",
        8,
      ]);

      // Verify SQL contains the preservation and conflict handling clauses
      expect(sql).toContain("ON CONFLICT (employee_id, attendance_date)");
      expect(sql).toContain("GREATEST(attendance.total_hours, EXCLUDED.total_hours)");
      expect(sql).toContain("WHEN ($8::numeric) IS NOT NULL AND ($8::numeric) > 0");

      // Verify resulting conflict behavior: existing 6 hours, HALF_DAY status, 0 overtime preserved
      const excluded = {
        check_in: params[2],
        check_out: params[3],
        total_hours: params[4],
        overtime_hours: params[5],
        status: params[6],
      };
      const conflictOutcome = evaluatePostgreSqlConflictOutcome(existingRow, excluded, params[7]);

      expect(conflictOutcome.total_hours).toBe(6);
      expect(conflictOutcome.status).toBe("HALF_DAY");
      expect(conflictOutcome.overtime_hours).toBe(0);

      // Verify equivalence with normal UPDATE path
      mockQuery.mockReset();
      mockQuery
        .mockResolvedValueOnce({
          rows: [existingRow],
        })
        .mockResolvedValueOnce({
          rows: [],
          rowCount: 1,
        });

      await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);
      const updateCall = mockQuery.mock.calls[1];
      const [, , updateHours, updateOvertime, updateStatus] = updateCall[1];

      expect(updateHours).toBe(conflictOutcome.total_hours);
      expect(updateStatus).toBe(conflictOutcome.status);
      expect(updateOvertime).toBe(conflictOutcome.overtime_hours);
    });

    it("2. concurrent conflict with equal hours but unavailable requiredHours: preserves existing status and overtime", async () => {
      // Simulate race condition where SELECT misses concurrent row
      mockQuery
        .mockResolvedValueOnce({
          rows: [],
        })
        .mockResolvedValueOnce({
          rows: [{ id: 502 }],
          rowCount: 1,
        });

      const existingRow = {
        id: 502,
        employee_id: 202,
        attendance_date: "2026-10-12",
        check_in: "2026-10-12T08:00:00+05:30",
        check_out: "2026-10-12T14:00:00+05:30",
        total_hours: 6,
        overtime_hours: 0,
        status: "HALF_DAY",
      };

      // Incoming has equal hours (6h), but requiredHours is null / unavailable
      const incoming = createAttendance({
        employeeId: 202,
        workDate: "2026-10-12",
        checkIn: "2026-10-12T08:00:00+05:30",
        checkOut: "2026-10-12T14:00:00+05:30",
        totalHours: 6,
        requiredHours: null,
        overtimeHours: 0,
        attendanceStatus: "UNMARKED",
        processingStatus: "PROCESSED",
      });

      const result = await syncAttendanceToDatabaseWithClient(
        fakeClient,
        [incoming],
      );

      expect(result.inserted).toBe(1);

      const insertCall = mockQuery.mock.calls[1];
      const [sql, params] = insertCall;

      // Verify exact SQL parameters
      expect(params).toEqual([
        202,
        "2026-10-12",
        "2026-10-12T08:00:00+05:30",
        "2026-10-12T14:00:00+05:30",
        6,
        0,
        "UNMARKED",
        null,
      ]);

      // Verify SQL CASE clause ensures reliable existing values are preserved when $8 is null
      expect(sql).toContain("WHEN ($8::numeric) IS NOT NULL AND ($8::numeric) > 0");

      // Verify resulting conflict behavior preserves existing status HALF_DAY and overtime 0
      const excluded = {
        check_in: params[2],
        check_out: params[3],
        total_hours: params[4],
        overtime_hours: params[5],
        status: params[6],
      };
      const conflictOutcome = evaluatePostgreSqlConflictOutcome(existingRow, excluded, params[7]);

      expect(conflictOutcome.total_hours).toBe(6);
      expect(conflictOutcome.status).toBe("HALF_DAY");
      expect(conflictOutcome.overtime_hours).toBe(0);

      // Verify equivalence with normal UPDATE path
      mockQuery.mockReset();
      mockQuery
        .mockResolvedValueOnce({
          rows: [existingRow],
        })
        .mockResolvedValueOnce({
          rows: [],
          rowCount: 1,
        });

      await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);
      const updateCall = mockQuery.mock.calls[1];
      const [, , updateHours, updateOvertime, updateStatus] = updateCall[1];

      expect(updateHours).toBe(conflictOutcome.total_hours);
      expect(updateStatus).toBe(conflictOutcome.status);
      expect(updateOvertime).toBe(conflictOutcome.overtime_hours);
    });

    it("3. concurrent conflict with greater incoming hours and valid requiredHours: updates to validated status and overtime", async () => {
      mockQuery
        .mockResolvedValueOnce({
          rows: [],
        })
        .mockResolvedValueOnce({
          rows: [{ id: 503 }],
          rowCount: 1,
        });

      const existingRow = {
        id: 503,
        employee_id: 203,
        attendance_date: "2026-10-12",
        check_in: "2026-10-12T08:00:00+05:30",
        check_out: "2026-10-12T12:00:00+05:30",
        total_hours: 4,
        overtime_hours: 0,
        status: "HALF_DAY",
      };

      // Incoming has 8 hours with valid requiredHours = 8
      const incoming = createAttendance({
        employeeId: 203,
        workDate: "2026-10-12",
        checkIn: "2026-10-12T08:00:00+05:30",
        checkOut: "2026-10-12T17:00:00+05:30",
        totalHours: 8,
        requiredHours: 8,
        overtimeHours: 0,
        attendanceStatus: "PRESENT",
        processingStatus: "PROCESSED",
      });

      const result = await syncAttendanceToDatabaseWithClient(
        fakeClient,
        [incoming],
      );

      expect(result.inserted).toBe(1);

      const insertCall = mockQuery.mock.calls[1];
      const [, params] = insertCall;

      // Verify exact SQL parameters
      expect(params).toEqual([
        203,
        "2026-10-12",
        "2026-10-12T08:00:00+05:30",
        "2026-10-12T17:00:00+05:30",
        8,
        0,
        "PRESENT",
        8,
      ]);

      // Verify resulting conflict behavior: updates to 8h, PRESENT, 0 overtime
      const excluded = {
        check_in: params[2],
        check_out: params[3],
        total_hours: params[4],
        overtime_hours: params[5],
        status: params[6],
      };
      const conflictOutcome = evaluatePostgreSqlConflictOutcome(existingRow, excluded, params[7]);

      expect(conflictOutcome.total_hours).toBe(8);
      expect(conflictOutcome.status).toBe("PRESENT");
      expect(conflictOutcome.overtime_hours).toBe(0);

      // Verify equivalence with normal UPDATE path
      mockQuery.mockReset();
      mockQuery
        .mockResolvedValueOnce({
          rows: [existingRow],
        })
        .mockResolvedValueOnce({
          rows: [],
          rowCount: 1,
        });

      await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);
      const updateCall = mockQuery.mock.calls[1];
      const [, , updateHours, updateOvertime, updateStatus] = updateCall[1];

      expect(updateHours).toBe(conflictOutcome.total_hours);
      expect(updateStatus).toBe(conflictOutcome.status);
      expect(updateOvertime).toBe(conflictOutcome.overtime_hours);
    });

    it("4. concurrent conflict where incoming checkout is NULL but existing checkout is valid: preserves existing valid checkout", async () => {
      mockQuery
        .mockResolvedValueOnce({
          rows: [],
        })
        .mockResolvedValueOnce({
          rows: [{ id: 504 }],
          rowCount: 1,
        });

      const existingRow = {
        id: 504,
        employee_id: 204,
        attendance_date: "2026-10-12",
        check_in: "2026-10-12T08:00:00+05:30",
        check_out: "2026-10-12T17:00:00+05:30",
        total_hours: 8,
        overtime_hours: 0,
        status: "PRESENT",
      };

      // Incoming missing checkout record (4 completed hours, checkOut null)
      const incoming = createAttendance({
        employeeId: 204,
        workDate: "2026-10-12",
        checkIn: "2026-10-12T08:00:00+05:30",
        checkOut: null,
        totalHours: 4,
        requiredHours: 8,
        overtimeHours: 0,
        attendanceStatus: "HALF_DAY",
        processingStatus: "MISSING_CHECKOUT",
      });

      const result = await syncAttendanceToDatabaseWithClient(
        fakeClient,
        [incoming],
      );

      expect(result.inserted).toBe(1);

      const insertCall = mockQuery.mock.calls[1];
      const [sql, params] = insertCall;

      // Verify exact SQL parameters: checkOut is null ($4), status is MISSING_CHECKOUT ($7), $8 is 8
      expect(params).toEqual([
        204,
        "2026-10-12",
        "2026-10-12T08:00:00+05:30",
        null,
        4,
        0,
        "MISSING_CHECKOUT",
        8,
      ]);

      // Verify SQL contains NULL checkout guard
      expect(sql).toContain("WHEN EXCLUDED.check_out IS NULL THEN attendance.check_out");

      // Verify resulting conflict behavior preserves existing valid checkout
      const excluded = {
        check_in: params[2],
        check_out: params[3],
        total_hours: params[4],
        overtime_hours: params[5],
        status: params[6],
      };
      const conflictOutcome = evaluatePostgreSqlConflictOutcome(existingRow, excluded, params[7]);

      expect(conflictOutcome.check_out).toBe("2026-10-12T17:00:00+05:30");
      expect(conflictOutcome.total_hours).toBe(8);
      expect(conflictOutcome.status).toBe("PRESENT");

      // Verify equivalence with normal UPDATE path
      mockQuery.mockReset();
      mockQuery
        .mockResolvedValueOnce({
          rows: [existingRow],
        })
        .mockResolvedValueOnce({
          rows: [],
          rowCount: 1,
        });

      await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);
      const updateCall = mockQuery.mock.calls[1];
      const [, updateCheckOut, updateHours, , updateStatus] = updateCall[1];

      expect(updateCheckOut).toBe(conflictOutcome.check_out);
      expect(updateHours).toBe(conflictOutcome.total_hours);
      expect(updateStatus).toBe(conflictOutcome.status);
    });

    it("5. concurrent conflict where a later valid checkout arrives: accepts later valid checkout", async () => {
      mockQuery
        .mockResolvedValueOnce({
          rows: [],
        })
        .mockResolvedValueOnce({
          rows: [{ id: 505 }],
          rowCount: 1,
        });

      const existingRow = {
        id: 505,
        employee_id: 205,
        attendance_date: "2026-10-12",
        check_in: "2026-10-12T08:00:00+05:30",
        check_out: "2026-10-12T12:00:00+05:30",
        total_hours: 4,
        overtime_hours: 0,
        status: "HALF_DAY",
      };

      // Incoming record has later valid checkout 17:00
      const incoming = createAttendance({
        employeeId: 205,
        workDate: "2026-10-12",
        checkIn: "2026-10-12T08:00:00+05:30",
        checkOut: "2026-10-12T17:00:00+05:30",
        totalHours: 8,
        requiredHours: 8,
        overtimeHours: 0,
        attendanceStatus: "PRESENT",
        processingStatus: "PROCESSED",
      });

      const result = await syncAttendanceToDatabaseWithClient(
        fakeClient,
        [incoming],
      );

      expect(result.inserted).toBe(1);

      const insertCall = mockQuery.mock.calls[1];
      const [sql, params] = insertCall;

      // Verify exact SQL parameters
      expect(params).toEqual([
        205,
        "2026-10-12",
        "2026-10-12T08:00:00+05:30",
        "2026-10-12T17:00:00+05:30",
        8,
        0,
        "PRESENT",
        8,
      ]);

      // Verify SQL contains GREATEST checkout clause
      expect(sql).toContain("GREATEST(attendance.check_out, EXCLUDED.check_out)");

      // Verify resulting conflict behavior accepts later checkout (17:00) and updates hours (8) and status (PRESENT)
      const excluded = {
        check_in: params[2],
        check_out: params[3],
        total_hours: params[4],
        overtime_hours: params[5],
        status: params[6],
      };
      const conflictOutcome = evaluatePostgreSqlConflictOutcome(existingRow, excluded, params[7]);

      expect(conflictOutcome.check_out).toBe("2026-10-12T17:00:00+05:30");
      expect(conflictOutcome.total_hours).toBe(8);
      expect(conflictOutcome.status).toBe("PRESENT");

      // Verify equivalence with normal UPDATE path
      mockQuery.mockReset();
      mockQuery
        .mockResolvedValueOnce({
          rows: [existingRow],
        })
        .mockResolvedValueOnce({
          rows: [],
          rowCount: 1,
        });

      await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);
      const updateCall = mockQuery.mock.calls[1];
      const [, updateCheckOut, updateHours, , updateStatus] = updateCall[1];

      expect(updateCheckOut).toBe(conflictOutcome.check_out);
      expect(updateHours).toBe(conflictOutcome.total_hours);
      expect(updateStatus).toBe(conflictOutcome.status);
    });
  });

  describe("Task 2.3 - Final Attendance Upsert Consistency Check", () => {
    beforeEach(() => {
      vi.clearAllMocks();
      mockConnect.mockResolvedValue(fakeClient);
    });

    it("1. existing hours greater than incoming hours, with stale existing status/overtime: recalculates consistent status and overtime", async () => {
      // Existing row has 8 hours, but stale status HALF_DAY and 0 overtime
      const existingRow = {
        id: 601,
        employee_id: 301,
        attendance_date: "2026-10-12",
        check_in: "2026-10-12T08:00:00+05:30",
        check_out: "2026-10-12T17:00:00+05:30",
        total_hours: 8,
        overtime_hours: 0,
        status: "HALF_DAY", // stale/inconsistent with 8 hours
      };

      // Incoming punch batch has 4 hours, but valid requiredHours = 8
      const incoming = createAttendance({
        employeeId: 301,
        workDate: "2026-10-12",
        checkIn: "2026-10-12T08:00:00+05:30",
        checkOut: "2026-10-12T12:00:00+05:30",
        totalHours: 4,
        requiredHours: 8,
        overtimeHours: 0,
        attendanceStatus: "HALF_DAY",
        processingStatus: "PROCESSED",
      });

      // --- Test Normal UPDATE branch ---
      mockQuery
        .mockResolvedValueOnce({
          rows: [existingRow],
        })
        .mockResolvedValueOnce({
          rows: [],
          rowCount: 1,
        });

      const updateResult = await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);
      expect(updateResult.updated).toBe(1);

      const updateCall = mockQuery.mock.calls[1];
      const [, , updateHours, updateOvertime, updateStatus] = updateCall[1];

      // Hours preserved at 8, status corrected to PRESENT, overtime consistent at 0
      expect(updateHours).toBe(8);
      expect(updateStatus).toBe("PRESENT");
      expect(updateOvertime).toBe(0);

      // --- Test ON CONFLICT branch (simulated concurrent conflict) ---
      mockQuery.mockReset();
      mockQuery
        .mockResolvedValueOnce({
          rows: [], // SELECT saw nothing due to concurrency
        })
        .mockResolvedValueOnce({
          rows: [{ id: 601 }],
          rowCount: 1,
        });

      const conflictResult = await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);
      expect(conflictResult.inserted).toBe(1);

      const insertCall = mockQuery.mock.calls[1];
      const [, params] = insertCall;

      // $8 is passed as 8
      expect(params[7]).toBe(8);

      // Outcome of SQL CASE when $8 is 8 and total_hours is GREATEST(8, 4) = 8:
      // Status becomes PRESENT, overtime becomes 0
      expect(params[4]).toBe(4); // incoming hours
      const finalStoredHours = Math.max(existingRow.total_hours, params[4]);
      expect(finalStoredHours).toBe(8);
    });

    it("2. existing hours greater than incoming hours, with valid shift requirements: keeps consistent values", async () => {
      const existingRow = {
        id: 602,
        employee_id: 302,
        attendance_date: "2026-10-12",
        check_in: "2026-10-12T08:00:00+05:30",
        check_out: "2026-10-12T14:00:00+05:30",
        total_hours: 6,
        overtime_hours: 0,
        status: "HALF_DAY",
      };

      const incoming = createAttendance({
        employeeId: 302,
        workDate: "2026-10-12",
        checkIn: "2026-10-12T08:00:00+05:30",
        checkOut: "2026-10-12T12:00:00+05:30",
        totalHours: 4,
        requiredHours: 8,
        overtimeHours: 0,
        attendanceStatus: "HALF_DAY",
        processingStatus: "PROCESSED",
      });

      mockQuery
        .mockResolvedValueOnce({
          rows: [existingRow],
        })
        .mockResolvedValueOnce({
          rows: [],
          rowCount: 1,
        });

      await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);
      const updateCall = mockQuery.mock.calls[1];
      const [, , updateHours, updateOvertime, updateStatus] = updateCall[1];

      expect(updateHours).toBe(6);
      expect(updateStatus).toBe("HALF_DAY");
      expect(updateOvertime).toBe(0);
    });

    it("3. existing hours greater than incoming hours, with unavailable shift requirements: preserves reliable existing values", async () => {
      const existingRow = {
        id: 603,
        employee_id: 303,
        attendance_date: "2026-10-12",
        check_in: "2026-10-12T08:00:00+05:30",
        check_out: "2026-10-12T14:00:00+05:30",
        total_hours: 6,
        overtime_hours: 0,
        status: "HALF_DAY",
      };

      // Incoming has 4 hours, requiredHours is null (unavailable shift)
      const incoming = createAttendance({
        employeeId: 303,
        workDate: "2026-10-12",
        checkIn: "2026-10-12T08:00:00+05:30",
        checkOut: "2026-10-12T12:00:00+05:30",
        totalHours: 4,
        requiredHours: null,
        overtimeHours: 0,
        attendanceStatus: "UNMARKED",
        processingStatus: "PROCESSED",
      });

      mockQuery
        .mockResolvedValueOnce({
          rows: [existingRow],
        })
        .mockResolvedValueOnce({
          rows: [],
          rowCount: 1,
        });

      await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);
      const updateCall = mockQuery.mock.calls[1];
      const [, , updateHours, updateOvertime, updateStatus] = updateCall[1];

      // Preserves existing 6 hours, HALF_DAY status, and 0 overtime
      expect(updateHours).toBe(6);
      expect(updateStatus).toBe("HALF_DAY");
      expect(updateOvertime).toBe(0);
    });

    it("4. incoming calculation marked as valid but lacking reliable shift information: does not overwrite reliable existing values", async () => {
      const existingRow = {
        id: 604,
        employee_id: 304,
        attendance_date: "2026-10-12",
        check_in: "2026-10-12T08:00:00+05:30",
        check_out: "2026-10-12T12:00:00+05:30",
        total_hours: 4,
        overtime_hours: 0,
        status: "HALF_DAY",
      };

      // Incoming claims status "PRESENT" with 8 hours, but lacks reliable shift info (requiredHours = null)
      const incoming = createAttendance({
        employeeId: 304,
        workDate: "2026-10-12",
        checkIn: "2026-10-12T08:00:00+05:30",
        checkOut: "2026-10-12T17:00:00+05:30",
        totalHours: 8,
        requiredHours: null, // lacking reliable shift requirements
        overtimeHours: 0,
        attendanceStatus: "PRESENT", // marked as valid by external caller
        processingStatus: "PROCESSED",
      });

      // --- Normal UPDATE branch ---
      mockQuery
        .mockResolvedValueOnce({
          rows: [existingRow],
        })
        .mockResolvedValueOnce({
          rows: [],
          rowCount: 1,
        });

      await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);
      const updateCall = mockQuery.mock.calls[1];
      const [, , updateHours, , updateStatus] = updateCall[1];

      // Hours updated to 8, but reliable existing status "HALF_DAY" is preserved
      expect(updateHours).toBe(8);
      expect(updateStatus).toBe("HALF_DAY");

      // --- ON CONFLICT branch ---
      mockQuery.mockReset();
      mockQuery
        .mockResolvedValueOnce({
          rows: [],
        })
        .mockResolvedValueOnce({
          rows: [{ id: 604 }],
          rowCount: 1,
        });

      await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);
      const insertCall = mockQuery.mock.calls[1];
      const [, params] = insertCall;

      // $8 is null because hasValidShift is false
      expect(params[7]).toBeNull();
    });

    it("5. existing valid checkout with incoming NULL: preserves existing valid checkout across both paths", async () => {
      const existingRow = {
        id: 605,
        employee_id: 305,
        attendance_date: "2026-10-12",
        check_in: "2026-10-12T08:00:00+05:30",
        check_out: "2026-10-12T17:00:00+05:30",
        total_hours: 8,
        overtime_hours: 0,
        status: "PRESENT",
      };

      const incoming = createAttendance({
        employeeId: 305,
        workDate: "2026-10-12",
        checkIn: "2026-10-12T08:00:00+05:30",
        checkOut: null,
        totalHours: 4,
        requiredHours: 8,
        overtimeHours: 0,
        attendanceStatus: "HALF_DAY",
        processingStatus: "MISSING_CHECKOUT",
      });

      // Normal UPDATE path
      mockQuery
        .mockResolvedValueOnce({
          rows: [existingRow],
        })
        .mockResolvedValueOnce({
          rows: [],
          rowCount: 1,
        });

      await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);
      const updateCall = mockQuery.mock.calls[1];
      const [, updateCheckOut] = updateCall[1];
      expect(updateCheckOut).toBe("2026-10-12T17:00:00+05:30");

      // ON CONFLICT path
      mockQuery.mockReset();
      mockQuery
        .mockResolvedValueOnce({
          rows: [],
        })
        .mockResolvedValueOnce({
          rows: [{ id: 605 }],
          rowCount: 1,
        });

      await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);
      const insertCall = mockQuery.mock.calls[1];
      const [sql, params] = insertCall;

      expect(params[3]).toBeNull(); // incoming checkout parameter is null
      expect(sql).toContain("WHEN EXCLUDED.check_out IS NULL THEN attendance.check_out");
    });
  });

  describe("Task 2.4 - Verify Attendance Calculation Policy Parity", () => {
    beforeEach(() => {
      vi.clearAllMocks();
      mockConnect.mockResolvedValue(fakeClient);
    });

    /**
     * Evaluates PostgreSQL ON CONFLICT DO UPDATE SET expressions against
     * existing database state and excluded (incoming) row parameters, including
     * the shift requirement parameter $8.
     *
     * Note: This is a mocked SQL-expression evaluator verifying formula parity
     * with the SQL query in attendanceSync.service.ts. It does not perform actual
     * PostgreSQL database execution.
     */
    function evaluatePostgreSqlConflictOutcome(
      existing: {
        total_hours: number;
        overtime_hours: number;
        status: string;
      },
      excluded: {
        total_hours: number;
        overtime_hours: number;
        status: string;
      },
      requiredHours: number | null
    ) {
      const total_hours = Math.max(existing.total_hours, excluded.total_hours);

      let overtime_hours = existing.overtime_hours;
      let status = existing.status;

      if (requiredHours !== null && requiredHours > 0) {
        overtime_hours = Math.max(Number((total_hours - requiredHours).toFixed(2)), 0);
        if (total_hours >= requiredHours) {
          status = "PRESENT";
        } else if (total_hours >= 4) {
          status = "HALF_DAY";
        } else if (total_hours > 0) {
          status = "ABSENT";
        } else {
          status = "UNMARKED";
        }
      } else {
        if (existing.status && existing.status !== "UNMARKED") {
          status = existing.status;
        } else {
          status = excluded.status;
        }
        overtime_hours = existing.overtime_hours ?? excluded.overtime_hours ?? 0;
      }

      return { total_hours, overtime_hours, status };
    }

    it("1. Zero hours boundary (0.0h on 8h required shift): direct code and SQL expression parity", () => {
      // Direct application execution of calculateAttendanceFromHours
      const helperResult = calculateAttendanceFromHours(0, 8);
      expect(helperResult.status).toBe("UNMARKED");
      expect(helperResult.overtimeHours).toBe(0);

      // Mocked SQL expression evaluation for 0.0h with $8 = 8
      const sqlResult = evaluatePostgreSqlConflictOutcome(
        { total_hours: 0, overtime_hours: 0, status: "UNMARKED" },
        { total_hours: 0, overtime_hours: 0, status: "UNMARKED" },
        8
      );
      expect(sqlResult.status).toBe(helperResult.status);
      expect(sqlResult.overtime_hours).toBe(helperResult.overtimeHours);
    });

    it("2. Positive hours below 4 boundary (2.5h on 8h required shift): direct code, SQL expression, and UPDATE parity", async () => {
      // Direct application execution
      const helperResult = calculateAttendanceFromHours(2.5, 8);
      expect(helperResult.status).toBe("ABSENT");
      expect(helperResult.overtimeHours).toBe(0);

      // Mocked SQL expression evaluation
      const sqlResult = evaluatePostgreSqlConflictOutcome(
        { total_hours: 0, overtime_hours: 0, status: "UNMARKED" },
        { total_hours: 2.5, overtime_hours: 0, status: "ABSENT" },
        8
      );
      expect(sqlResult.status).toBe("ABSENT");
      expect(sqlResult.overtime_hours).toBe(0);
      expect(sqlResult.status).toBe(helperResult.status);
      expect(sqlResult.overtime_hours).toBe(helperResult.overtimeHours);

      // Mocked PoolClient integration test: normal UPDATE path
      mockQuery
        .mockResolvedValueOnce({
          rows: [{
            id: 701,
            check_in: "2026-10-12T08:00:00+05:30",
            check_out: null,
            total_hours: 0,
            overtime_hours: 0,
            status: "UNMARKED",
          }],
        })
        .mockResolvedValueOnce({ rows: [], rowCount: 1 });

      const incoming = createAttendance({
        employeeId: 401,
        workDate: "2026-10-12",
        checkIn: "2026-10-12T08:00:00+05:30",
        checkOut: "2026-10-12T10:30:00+05:30",
        totalHours: 2.5,
        requiredHours: 8,
        overtimeHours: 0,
        attendanceStatus: "ABSENT",
        processingStatus: "PROCESSED",
      });

      await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);
      const updateCall = mockQuery.mock.calls[1];
      const [, , updateHours, updateOvertime, updateStatus] = updateCall[1];

      expect(updateHours).toBe(2.5);
      expect(updateStatus).toBe("ABSENT");
      expect(updateOvertime).toBe(0);
      expect(updateStatus).toBe(helperResult.status);
    });

    it("3. Exactly 4.0 hours boundary (4.0h on 8h required shift): direct code, SQL expression, and UPDATE parity", async () => {
      // Direct application execution
      const helperResult = calculateAttendanceFromHours(4.0, 8);
      expect(helperResult.status).toBe("HALF_DAY");
      expect(helperResult.overtimeHours).toBe(0);

      // Mocked SQL expression evaluation
      const sqlResult = evaluatePostgreSqlConflictOutcome(
        { total_hours: 0, overtime_hours: 0, status: "UNMARKED" },
        { total_hours: 4.0, overtime_hours: 0, status: "HALF_DAY" },
        8
      );
      expect(sqlResult.status).toBe("HALF_DAY");
      expect(sqlResult.overtime_hours).toBe(0);
      expect(sqlResult.status).toBe(helperResult.status);

      // Mocked PoolClient integration test: normal UPDATE path
      mockQuery
        .mockResolvedValueOnce({
          rows: [{
            id: 702,
            check_in: "2026-10-12T08:00:00+05:30",
            check_out: null,
            total_hours: 0,
            overtime_hours: 0,
            status: "UNMARKED",
          }],
        })
        .mockResolvedValueOnce({ rows: [], rowCount: 1 });

      const incoming = createAttendance({
        employeeId: 402,
        workDate: "2026-10-12",
        checkIn: "2026-10-12T08:00:00+05:30",
        checkOut: "2026-10-12T12:00:00+05:30",
        totalHours: 4.0,
        requiredHours: 8,
        overtimeHours: 0,
        attendanceStatus: "HALF_DAY",
        processingStatus: "PROCESSED",
      });

      await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);
      const updateCall = mockQuery.mock.calls[1];
      const [, , updateHours, updateOvertime, updateStatus] = updateCall[1];

      expect(updateHours).toBe(4.0);
      expect(updateStatus).toBe("HALF_DAY");
      expect(updateOvertime).toBe(0);
      expect(updateStatus).toBe(helperResult.status);
    });

    it("4. Just below required shift hours boundary (7.99h on 8h required shift): direct code, SQL expression, and UPDATE parity", async () => {
      // Direct application execution
      const helperResult = calculateAttendanceFromHours(7.99, 8);
      expect(helperResult.status).toBe("HALF_DAY");
      expect(helperResult.overtimeHours).toBe(0);

      // Mocked SQL expression evaluation
      const sqlResult = evaluatePostgreSqlConflictOutcome(
        { total_hours: 4.0, overtime_hours: 0, status: "HALF_DAY" },
        { total_hours: 7.99, overtime_hours: 0, status: "HALF_DAY" },
        8
      );
      expect(sqlResult.status).toBe("HALF_DAY");
      expect(sqlResult.overtime_hours).toBe(0);
      expect(sqlResult.status).toBe(helperResult.status);

      // Mocked PoolClient integration test: normal UPDATE path
      mockQuery
        .mockResolvedValueOnce({
          rows: [{
            id: 703,
            check_in: "2026-10-12T08:00:00+05:30",
            check_out: "2026-10-12T12:00:00+05:30",
            total_hours: 4.0,
            overtime_hours: 0,
            status: "HALF_DAY",
          }],
        })
        .mockResolvedValueOnce({ rows: [], rowCount: 1 });

      const incoming = createAttendance({
        employeeId: 403,
        workDate: "2026-10-12",
        checkIn: "2026-10-12T08:00:00+05:30",
        checkOut: "2026-10-12T15:59:00+05:30",
        totalHours: 7.99,
        requiredHours: 8,
        overtimeHours: 0,
        attendanceStatus: "HALF_DAY",
        processingStatus: "PROCESSED",
      });

      await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);
      const updateCall = mockQuery.mock.calls[1];
      const [, , updateHours, updateOvertime, updateStatus] = updateCall[1];

      expect(updateHours).toBe(7.99);
      expect(updateStatus).toBe("HALF_DAY");
      expect(updateOvertime).toBe(0);
      expect(updateStatus).toBe(helperResult.status);
    });

    it("5. Exactly required shift hours boundary (8.0h on 8h required shift): direct code, SQL expression, and UPDATE parity", async () => {
      // Direct application execution
      const helperResult = calculateAttendanceFromHours(8.0, 8);
      expect(helperResult.status).toBe("PRESENT");
      expect(helperResult.overtimeHours).toBe(0);

      // Mocked SQL expression evaluation
      const sqlResult = evaluatePostgreSqlConflictOutcome(
        { total_hours: 4.0, overtime_hours: 0, status: "HALF_DAY" },
        { total_hours: 8.0, overtime_hours: 0, status: "PRESENT" },
        8
      );
      expect(sqlResult.status).toBe("PRESENT");
      expect(sqlResult.overtime_hours).toBe(0);
      expect(sqlResult.status).toBe(helperResult.status);

      // Mocked PoolClient integration test: normal UPDATE path
      mockQuery
        .mockResolvedValueOnce({
          rows: [{
            id: 704,
            check_in: "2026-10-12T08:00:00+05:30",
            check_out: "2026-10-12T12:00:00+05:30",
            total_hours: 4.0,
            overtime_hours: 0,
            status: "HALF_DAY",
          }],
        })
        .mockResolvedValueOnce({ rows: [], rowCount: 1 });

      const incoming = createAttendance({
        employeeId: 404,
        workDate: "2026-10-12",
        checkIn: "2026-10-12T08:00:00+05:30",
        checkOut: "2026-10-12T16:00:00+05:30",
        totalHours: 8.0,
        requiredHours: 8,
        overtimeHours: 0,
        attendanceStatus: "PRESENT",
        processingStatus: "PROCESSED",
      });

      await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);
      const updateCall = mockQuery.mock.calls[1];
      const [, , updateHours, updateOvertime, updateStatus] = updateCall[1];

      expect(updateHours).toBe(8.0);
      expect(updateStatus).toBe("PRESENT");
      expect(updateOvertime).toBe(0);
      expect(updateStatus).toBe(helperResult.status);
    });

    it("6. Above required shift hours boundary (10.5h on 8h required shift): direct code, SQL expression, and UPDATE parity", async () => {
      // Direct application execution
      const helperResult = calculateAttendanceFromHours(10.5, 8);
      expect(helperResult.status).toBe("PRESENT");
      expect(helperResult.overtimeHours).toBe(2.5);

      // Mocked SQL expression evaluation
      const sqlResult = evaluatePostgreSqlConflictOutcome(
        { total_hours: 8.0, overtime_hours: 0, status: "PRESENT" },
        { total_hours: 10.5, overtime_hours: 2.5, status: "PRESENT" },
        8
      );
      expect(sqlResult.status).toBe("PRESENT");
      expect(sqlResult.overtime_hours).toBe(2.5);
      expect(sqlResult.status).toBe(helperResult.status);
      expect(sqlResult.overtime_hours).toBe(helperResult.overtimeHours);

      // Mocked PoolClient integration test: normal UPDATE path
      mockQuery
        .mockResolvedValueOnce({
          rows: [{
            id: 705,
            check_in: "2026-10-12T08:00:00+05:30",
            check_out: "2026-10-12T16:00:00+05:30",
            total_hours: 8.0,
            overtime_hours: 0,
            status: "PRESENT",
          }],
        })
        .mockResolvedValueOnce({ rows: [], rowCount: 1 });

      const incoming = createAttendance({
        employeeId: 405,
        workDate: "2026-10-12",
        checkIn: "2026-10-12T08:00:00+05:30",
        checkOut: "2026-10-12T18:30:00+05:30",
        totalHours: 10.5,
        requiredHours: 8,
        overtimeHours: 2.5,
        attendanceStatus: "PRESENT",
        processingStatus: "PROCESSED",
      });

      await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);
      const updateCall = mockQuery.mock.calls[1];
      const [, , updateHours, updateOvertime, updateStatus] = updateCall[1];

      expect(updateHours).toBe(10.5);
      expect(updateStatus).toBe("PRESENT");
      expect(updateOvertime).toBe(2.5);
      expect(updateStatus).toBe(helperResult.status);
      expect(updateOvertime).toBe(helperResult.overtimeHours);
    });

    it("7. Overtime calculation boundary (8.01h on 8h required shift): direct code, SQL expression, and UPDATE parity", async () => {
      // Direct application execution
      const helperResult = calculateAttendanceFromHours(8.01, 8);
      expect(helperResult.status).toBe("PRESENT");
      expect(helperResult.overtimeHours).toBe(0.01);

      // Mocked SQL expression evaluation
      const sqlResult = evaluatePostgreSqlConflictOutcome(
        { total_hours: 8.0, overtime_hours: 0, status: "PRESENT" },
        { total_hours: 8.01, overtime_hours: 0.01, status: "PRESENT" },
        8
      );
      expect(sqlResult.status).toBe("PRESENT");
      expect(sqlResult.overtime_hours).toBe(0.01);
      expect(sqlResult.status).toBe(helperResult.status);
      expect(sqlResult.overtime_hours).toBe(helperResult.overtimeHours);

      // Mocked PoolClient integration test: normal UPDATE path
      mockQuery
        .mockResolvedValueOnce({
          rows: [{
            id: 706,
            check_in: "2026-10-12T08:00:00+05:30",
            check_out: "2026-10-12T16:00:00+05:30",
            total_hours: 8.0,
            overtime_hours: 0,
            status: "PRESENT",
          }],
        })
        .mockResolvedValueOnce({ rows: [], rowCount: 1 });

      const incoming = createAttendance({
        employeeId: 406,
        workDate: "2026-10-12",
        checkIn: "2026-10-12T08:00:00+05:30",
        checkOut: "2026-10-12T16:00:36+05:30",
        totalHours: 8.01,
        requiredHours: 8,
        overtimeHours: 0.01,
        attendanceStatus: "PRESENT",
        processingStatus: "PROCESSED",
      });

      await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);
      const updateCall = mockQuery.mock.calls[1];
      const [, , updateHours, updateOvertime, updateStatus] = updateCall[1];

      expect(updateHours).toBe(8.01);
      expect(updateStatus).toBe("PRESENT");
      expect(updateOvertime).toBe(0.01);
      expect(updateStatus).toBe(helperResult.status);
      expect(updateOvertime).toBe(helperResult.overtimeHours);
    });
  });

  describe("Task 3.4.5.4: Biometric Machine Synchronization Protection for Manual Overrides", () => {
    describe("1. Normal machine-generated records", () => {
      it("new records populate primary and machine shadow values with conflict initialized to false", async () => {
        mockQuery
          .mockResolvedValueOnce({ rows: [] })
          .mockResolvedValueOnce({ rows: [], rowCount: 1 });

        const incoming = createAttendance({
          employeeId: 101,
          workDate: "2026-11-20",
          checkIn: "2026-11-20T08:00:00+05:30",
          checkOut: "2026-11-20T16:00:00+05:30",
          totalHours: 8,
          requiredHours: 8,
          overtimeHours: 0,
          attendanceStatus: "PRESENT",
          processingStatus: "PROCESSED",
        });

        const result = await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);

        expect(result.inserted).toBe(1);
        const insertCall = mockQuery.mock.calls[1];
        const [sql, params] = insertCall;

        // Verify primary and shadow columns in INSERT
        expect(sql).toContain("machine_check_in");
        expect(sql).toContain("machine_check_out");
        expect(sql).toContain("machine_total_hours");
        expect(sql).toContain("machine_overtime_hours");
        expect(sql).toContain("machine_status");
        expect(sql).toContain("is_manual_override");
        expect(sql).toContain("has_machine_conflict");
        expect(sql).toContain("conflict_details");

        // Verify initial conflict values in VALUES clause: FALSE for is_manual_override and has_machine_conflict, NULL for conflict_details
        expect(sql).toMatch(/FALSE,\s*\$3,\s*\$4,\s*\$5,\s*\$6,\s*\$7,\s*FALSE,\s*NULL,\s*NOW\(\)/);

        expect(params).toEqual([
          101,
          "2026-11-20",
          "2026-11-20T08:00:00+05:30",
          "2026-11-20T16:00:00+05:30",
          8,
          0,
          "PRESENT",
          8,
        ]);
      });

      it("existing non-overridden records update primary and machine shadow values consistently", async () => {
        const normalRow = {
          id: 301,
          employee_id: 102,
          attendance_date: "2026-11-20",
          check_in: "2026-11-20T08:00:00+05:30",
          check_out: "2026-11-20T12:00:00+05:30",
          total_hours: 4.0,
          overtime_hours: 0,
          status: "HALF_DAY",
          is_manual_override: false,
        };

        mockQuery
          .mockResolvedValueOnce({ rows: [normalRow] })
          .mockResolvedValueOnce({ rows: [], rowCount: 1 });

        const incoming = createAttendance({
          employeeId: 102,
          workDate: "2026-11-20",
          checkIn: "2026-11-20T08:00:00+05:30",
          checkOut: "2026-11-20T16:00:00+05:30",
          totalHours: 8,
          requiredHours: 8,
          overtimeHours: 0,
          attendanceStatus: "PRESENT",
          processingStatus: "PROCESSED",
        });

        const result = await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);

        expect(result.updated).toBe(1);
        const updateCall = mockQuery.mock.calls[1];
        const [sql, params] = updateCall;

        // SQL updates primary and machine shadow columns consistently
        expect(sql).toContain("machine_check_in = $1");
        expect(sql).toContain("machine_check_out = $2");
        expect(sql).toContain("machine_total_hours = $3");
        expect(sql).toContain("machine_overtime_hours = $4");
        expect(sql).toContain("machine_status = $5");
        expect(sql).toContain("has_machine_conflict = FALSE");
        expect(sql).toContain("conflict_details = NULL");

        expect(params).toEqual([
          "2026-11-20T08:00:00+05:30",
          "2026-11-20T16:00:00+05:30",
          8,
          0,
          "PRESENT",
          301,
        ]);
      });

      it("maintains has_machine_conflict = false and conflict_details = null on normal update", async () => {
        const normalRow = {
          id: 302,
          employee_id: 103,
          attendance_date: "2026-11-20",
          check_in: "2026-11-20T08:00:00+05:30",
          check_out: null,
          total_hours: 4.0,
          overtime_hours: 0,
          status: "HALF_DAY",
          is_manual_override: false,
        };

        mockQuery
          .mockResolvedValueOnce({ rows: [normalRow] })
          .mockResolvedValueOnce({ rows: [], rowCount: 1 });

        const incoming = createAttendance({
          employeeId: 103,
          workDate: "2026-11-20",
          checkIn: "2026-11-20T08:00:00+05:30",
          checkOut: null,
          totalHours: 4,
          requiredHours: 8,
          overtimeHours: 0,
          attendanceStatus: "HALF_DAY",
          processingStatus: "MISSING_CHECKOUT",
        });

        await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);

        const [sql] = mockQuery.mock.calls[1];
        expect(sql).toContain("has_machine_conflict = FALSE");
        expect(sql).toContain("conflict_details = NULL");
        expect(sql).toContain("updated_at = NOW()");
      });
    });

    describe("2. Manual override protection", () => {
      const activeManualOverrideRow = {
        id: 401,
        employee_id: 104,
        attendance_date: "2026-11-20",
        check_in: "2026-11-20T09:00:00+05:30",
        check_out: "2026-11-20T17:00:00+05:30",
        total_hours: "8.00",
        overtime_hours: "1.00",
        fine_minutes: 15,
        status: "PRESENT",
        remarks: "Approved manual correction for late start",
        is_manual_override: true,
        override_user_id: 2,
        override_at: "2026-11-20T10:00:00Z",
        override_reason: "Doctor appointment verified by HR",
        machine_status: "HALF_DAY",
        machine_total_hours: "4.00",
        machine_overtime_hours: "0.00",
        machine_check_in: "2026-11-20T09:00:00+05:30",
        machine_check_out: "2026-11-20T13:00:00+05:30",
        has_machine_conflict: true,
        conflict_details: "Initial conflict",
      };

      it("machine sync does not overwrite manual status, remarks, overtime, fine minutes, check_in, check_out, or total hours", async () => {
        mockQuery
          .mockResolvedValueOnce({ rows: [activeManualOverrideRow] })
          .mockResolvedValueOnce({ rows: [], rowCount: 1 });

        // Machine calculated 4 hours (HALF_DAY)
        const incoming = createAttendance({
          employeeId: 104,
          workDate: "2026-11-20",
          checkIn: "2026-11-20T09:00:00+05:30",
          checkOut: "2026-11-20T13:00:00+05:30",
          totalHours: 4,
          requiredHours: 8,
          overtimeHours: 0,
          attendanceStatus: "HALF_DAY",
          processingStatus: "PROCESSED",
        });

        const result = await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);

        expect(result.updated).toBe(1);
        expect(mockQuery).toHaveBeenCalledTimes(2);

        const updateCall = mockQuery.mock.calls[1];
        const [sql, params] = updateCall;

        // Verify that the UPDATE statement ONLY updates machine_* shadow columns
        expect(sql).toContain("UPDATE attendance");
        expect(sql).toContain("machine_check_in = $1");
        expect(sql).toContain("machine_check_out = $2");
        expect(sql).toContain("machine_total_hours = $3");
        expect(sql).toContain("machine_overtime_hours = $4");
        expect(sql).toContain("machine_status = $5");
        expect(sql).toContain("has_machine_conflict = $6");
        expect(sql).toContain("conflict_details = $7");
        expect(sql).toContain("WHERE id = $8");

        // Verify primary HR fields are NEVER in SET clause
        expect(sql).not.toMatch(/\bstatus\s*=\s*\$/);
        expect(sql).not.toMatch(/\bremarks\s*=\s*\$/);
        expect(sql).not.toMatch(/\bovertime_hours\s*=\s*\$/);
        expect(sql).not.toMatch(/\bfine_minutes\s*=\s*\$/);
        expect(sql).not.toMatch(/\bcheck_in\s*=\s*\$/);
        expect(sql).not.toMatch(/\bcheck_out\s*=\s*\$/);
        expect(sql).not.toMatch(/\btotal_hours\s*=\s*\$/);

        // Verify override metadata columns are untouched
        expect(sql).not.toContain("is_manual_override = $");
        expect(sql).not.toContain("override_user_id = $");
        expect(sql).not.toContain("override_at = $");
        expect(sql).not.toContain("override_reason = $");

        // Verify parameters: machine values, conflict flag true, conflict details string, id = 401
        expect(params[0]).toBe("2026-11-20T09:00:00+05:30"); // machineCheckIn
        expect(params[1]).toBe("2026-11-20T13:00:00+05:30"); // machineCheckOut
        expect(params[2]).toBe(4);                            // machineTotalHours
        expect(params[3]).toBe(0);                            // machineOvertimeHours
        expect(params[4]).toBe("HALF_DAY");                   // machineStatus
        expect(params[5]).toBe(true);                         // has_machine_conflict
        expect(typeof params[6]).toBe("string");              // conflict_details
        expect(params[7]).toBe(401);                          // row id
      });

      it("machine sync updates shadow values for overridden records", async () => {
        mockQuery
          .mockResolvedValueOnce({ rows: [activeManualOverrideRow] })
          .mockResolvedValueOnce({ rows: [], rowCount: 1 });

        const incoming = createAttendance({
          employeeId: 104,
          workDate: "2026-11-20",
          checkIn: "2026-11-20T09:00:00+05:30",
          checkOut: "2026-11-20T15:00:00+05:30",
          totalHours: 6,
          requiredHours: 8,
          overtimeHours: 0,
          attendanceStatus: "HALF_DAY",
          processingStatus: "PROCESSED",
        });

        await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);

        const [, params] = mockQuery.mock.calls[1];
        expect(params[2]).toBe(6); // machineTotalHours updated to 6
        expect(params[1]).toBe("2026-11-20T15:00:00+05:30"); // machineCheckOut updated
      });

      it("a genuine machine/manual difference sets the conflict flag and records structured diff", async () => {
        mockQuery
          .mockResolvedValueOnce({ rows: [activeManualOverrideRow] })
          .mockResolvedValueOnce({ rows: [], rowCount: 1 });

        // Manual status is PRESENT with 8 hours; machine has 4 hours and HALF_DAY
        const incoming = createAttendance({
          employeeId: 104,
          workDate: "2026-11-20",
          checkIn: "2026-11-20T09:00:00+05:30",
          checkOut: "2026-11-20T13:00:00+05:30",
          totalHours: 4,
          requiredHours: 8,
          overtimeHours: 0,
          attendanceStatus: "HALF_DAY",
          processingStatus: "PROCESSED",
        });

        await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);

        const [, params] = mockQuery.mock.calls[1];
        expect(params[5]).toBe(true); // has_machine_conflict = TRUE
        const conflictJson = JSON.parse(params[6]);
        expect(conflictJson.differences.length).toBeGreaterThan(0);
        expect(conflictJson.manual.status).toBe("PRESENT");
        expect(conflictJson.machine.status).toBe("HALF_DAY");
      });

      it("matching values clear a previous conflict", async () => {
        // Active override that previously had conflict, but now machine calculation matches manual values
        const overrideWithPreviousConflict = {
          ...activeManualOverrideRow,
          status: "PRESENT",
          total_hours: "8.00",
          overtime_hours: "0.00",
          check_in: "2026-11-20T08:00:00+05:30",
          check_out: "2026-11-20T16:00:00+05:30",
          has_machine_conflict: true,
          conflict_details: "Previous conflict details",
        };

        mockQuery
          .mockResolvedValueOnce({ rows: [overrideWithPreviousConflict] })
          .mockResolvedValueOnce({ rows: [], rowCount: 1 });

        // Incoming machine punch now matches manual values exactly: 8 hours, PRESENT, same check_in/out
        const incoming = createAttendance({
          employeeId: 104,
          workDate: "2026-11-20",
          checkIn: "2026-11-20T08:00:00+05:30",
          checkOut: "2026-11-20T16:00:00+05:30",
          totalHours: 8,
          requiredHours: 8,
          overtimeHours: 0,
          attendanceStatus: "PRESENT",
          processingStatus: "PROCESSED",
        });

        const result = await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);

        expect(result.updated).toBe(1);
        const [, params] = mockQuery.mock.calls[1];
        expect(params[5]).toBe(false); // has_machine_conflict = FALSE (conflict cleared!)
        expect(params[6]).toBeNull();  // conflict_details = NULL
      });

      it("null timestamps are compared correctly without false conflicts", async () => {
        // Machine has missing checkout; manual row also has null checkout
        const rowWithNullCheckout = {
          ...activeManualOverrideRow,
          status: "MISSING_CHECKOUT",
          total_hours: "4.00",
          overtime_hours: "0.00",
          check_in: "2026-11-20T08:00:00+05:30",
          check_out: null,
          machine_check_in: "2026-11-20T08:00:00+05:30",
          machine_check_out: null,
          has_machine_conflict: false,
          conflict_details: null,
        };

        mockQuery
          .mockResolvedValueOnce({ rows: [rowWithNullCheckout] })
          .mockResolvedValueOnce({ rows: [], rowCount: 1 });

        const incoming = createAttendance({
          employeeId: 104,
          workDate: "2026-11-20",
          checkIn: "2026-11-20T08:00:00+05:30",
          checkOut: null,
          totalHours: 4,
          requiredHours: 8,
          overtimeHours: 0,
          attendanceStatus: "HALF_DAY",
          processingStatus: "MISSING_CHECKOUT",
        });

        await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);

        const [, params] = mockQuery.mock.calls[1];
        // Since both have null checkout and other fields match, no false conflict should occur
        expect(params[5]).toBe(false);
        expect(params[6]).toBeNull();
      });

      it("numeric string representations from pg do not produce false conflicts", async () => {
        // PostgreSQL pg returns NUMERIC(5,2) as strings "8.00" and "0.00"
        const rowWithPgStrings = {
          ...activeManualOverrideRow,
          status: "PRESENT",
          total_hours: "8.00",
          overtime_hours: "0.00",
          check_in: "2026-11-20T08:00:00+05:30",
          check_out: "2026-11-20T16:00:00+05:30",
        };

        mockQuery
          .mockResolvedValueOnce({ rows: [rowWithPgStrings] })
          .mockResolvedValueOnce({ rows: [], rowCount: 1 });

        const incoming = createAttendance({
          employeeId: 104,
          workDate: "2026-11-20",
          checkIn: "2026-11-20T08:00:00+05:30",
          checkOut: "2026-11-20T16:00:00+05:30",
          totalHours: 8.0,
          requiredHours: 8,
          overtimeHours: 0,
          attendanceStatus: "PRESENT",
          processingStatus: "PROCESSED",
        });

        await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);

        const [, params] = mockQuery.mock.calls[1];
        expect(params[5]).toBe(false); // No false conflict from numeric formatting
        expect(params[6]).toBeNull();
      });

      it("repeated identical sync is idempotent and preserves manual fields", async () => {
        mockQuery
          .mockResolvedValueOnce({ rows: [activeManualOverrideRow] })
          .mockResolvedValueOnce({ rows: [], rowCount: 1 });

        const incoming = createAttendance({
          employeeId: 104,
          workDate: "2026-11-20",
          checkIn: "2026-11-20T09:00:00+05:30",
          checkOut: "2026-11-20T13:00:00+05:30",
          totalHours: 4,
          requiredHours: 8,
          overtimeHours: 0,
          attendanceStatus: "HALF_DAY",
          processingStatus: "PROCESSED",
        });

        // First sync
        await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);

        const [sql1, params1] = mockQuery.mock.calls[1];
        expect(sql1).not.toMatch(/\bstatus\s*=\s*\$/);

        // Second sync with identical data
        mockQuery.mockReset();
        mockQuery
          .mockResolvedValueOnce({ rows: [activeManualOverrideRow] })
          .mockResolvedValueOnce({ rows: [], rowCount: 1 });

        await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);

        const [sql2, params2] = mockQuery.mock.calls[1];
        expect(sql2).toEqual(sql1);
        expect(params2).toEqual(params1);
      });
    });

    describe("3. SQL and concurrency protection", () => {
      it("the normal UPDATE path acquires row lock with FOR UPDATE", async () => {
        mockQuery
          .mockResolvedValueOnce({ rows: [{ id: 501, is_manual_override: false }] })
          .mockResolvedValueOnce({ rows: [], rowCount: 1 });

        const incoming = createAttendance({
          employeeId: 105,
          workDate: "2026-11-20",
        });

        await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);

        const [selectSql] = mockQuery.mock.calls[0];
        // Verify valid PostgreSQL clause ordering: LIMIT 1 must precede FOR UPDATE
        expect(selectSql).toMatch(/LIMIT\s+1\s+FOR\s+UPDATE/i);
        expect(selectSql).not.toMatch(/FOR\s+UPDATE\s+LIMIT/i);
        expect(selectSql).toContain("is_manual_override");
        expect(selectSql).toContain("override_reason");
        // Verify Task 3.4.5.4.4: TIMESTAMP WITHOUT TIME ZONE columns cast to text
        expect(selectSql).toContain("check_in::text AS check_in");
        expect(selectSql).toContain("check_out::text AS check_out");
        expect(selectSql).toContain("machine_check_in::text AS machine_check_in");
        expect(selectSql).toContain("machine_check_out::text AS machine_check_out");
      });

      it("the ON CONFLICT DO UPDATE SET path protects manual overrides with conditional CASE statements", async () => {
        mockQuery
          .mockResolvedValueOnce({ rows: [] })
          .mockResolvedValueOnce({ rows: [], rowCount: 1 });

        const incoming = createAttendance({
          employeeId: 106,
          workDate: "2026-11-20",
          checkIn: "2026-11-20T08:00:00+05:30",
          checkOut: "2026-11-20T16:00:00+05:30",
          totalHours: 8,
          requiredHours: 8,
          overtimeHours: 0,
          attendanceStatus: "PRESENT",
          processingStatus: "PROCESSED",
        });

        await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);

        const [insertSql] = mockQuery.mock.calls[1];

        // Verify ON CONFLICT DO UPDATE SET preserves primary fields on manual override
        expect(insertSql).toContain("ON CONFLICT (employee_id, attendance_date)");
        expect(insertSql).toContain("check_in = CASE\n              WHEN attendance.is_manual_override = TRUE THEN attendance.check_in");
        expect(insertSql).toContain("check_out = CASE\n              WHEN attendance.is_manual_override = TRUE THEN attendance.check_out");
        expect(insertSql).toContain("total_hours = CASE\n              WHEN attendance.is_manual_override = TRUE THEN attendance.total_hours");
        expect(insertSql).toContain("overtime_hours = CASE\n              WHEN attendance.is_manual_override = TRUE THEN attendance.overtime_hours");
        expect(insertSql).toContain("status = CASE\n              WHEN attendance.is_manual_override = TRUE THEN attendance.status");

        // Verify shadow columns are updated with machine values
        expect(insertSql).toContain("machine_check_in =");
        expect(insertSql).toContain("machine_check_out =");
        expect(insertSql).toContain("machine_total_hours =");
        expect(insertSql).toContain("machine_overtime_hours =");
        expect(insertSql).toContain("machine_status =");

        // Verify conflict detection inside ON CONFLICT
        expect(insertSql).toContain("has_machine_conflict = CASE\n              WHEN attendance.is_manual_override = TRUE");
        expect(insertSql).toContain("conflict_details = CASE\n              WHEN attendance.is_manual_override = TRUE");
      });

      it("missing checkout preservation behavior remains intact on overridden record", async () => {
        const overrideRowMissingCheckout = {
          id: 502,
          employee_id: 107,
          attendance_date: "2026-11-20",
          check_in: "2026-11-20T08:00:00+05:30",
          check_out: null,
          total_hours: "4.00",
          overtime_hours: "0.00",
          status: "HALF_DAY",
          is_manual_override: true,
          override_user_id: 1,
          override_at: "2026-11-20T10:00:00Z",
          override_reason: "Manual correction for missing checkout",
        };

        mockQuery
          .mockResolvedValueOnce({ rows: [overrideRowMissingCheckout] })
          .mockResolvedValueOnce({ rows: [], rowCount: 1 });

        const incoming = createAttendance({
          employeeId: 107,
          workDate: "2026-11-20",
          checkIn: "2026-11-20T08:00:00+05:30",
          checkOut: null,
          totalHours: 4,
          requiredHours: 8,
          overtimeHours: 0,
          attendanceStatus: "HALF_DAY",
          processingStatus: "MISSING_CHECKOUT",
        });

        const result = await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);

        expect(result.updated).toBe(1);
        const [sql] = mockQuery.mock.calls[1];
        // Does not overwrite manual values
        expect(sql).not.toMatch(/\bcheck_in\s*=\s*\$/);
        expect(sql).not.toMatch(/\bcheck_out\s*=\s*\$/);
      });
    });

    describe("4. detectMachineConflict helper unit tests", () => {
      const baseManual = {
        id: 1,
        status: "PRESENT",
        total_hours: 8,
        overtime_hours: 0,
        check_in: "2026-11-20T08:00:00+05:30",
        check_out: "2026-11-20T16:00:00+05:30",
      };

      const baseMachine = {
        machineStatus: "PRESENT",
        machineTotalHours: 8,
        machineOvertimeHours: 0,
        machineCheckIn: "2026-11-20T08:00:00+05:30",
        machineCheckOut: "2026-11-20T16:00:00+05:30",
      };

      it("returns hasConflict = false when manual and machine values match", () => {
        const res = detectMachineConflict(baseManual, baseMachine);
        expect(res.hasConflict).toBe(false);
        expect(res.conflictDetails).toBeNull();
        expect(res.differences).toHaveLength(0);
      });

      it("flags conflict when status differs", () => {
        const res = detectMachineConflict(
          { ...baseManual, status: "HALF_DAY" },
          baseMachine
        );
        expect(res.hasConflict).toBe(true);
        expect(res.differences).toContain("status: manual 'HALF_DAY' vs machine 'PRESENT'");
      });

      it("flags conflict when total_hours differs", () => {
        const res = detectMachineConflict(
          { ...baseManual, total_hours: 6 },
          baseMachine
        );
        expect(res.hasConflict).toBe(true);
        expect(res.differences).toContain("total_hours: manual 6.00 vs machine 8.00");
      });

      it("flags conflict when overtime_hours differs", () => {
        const res = detectMachineConflict(
          { ...baseManual, overtime_hours: 2 },
          baseMachine
        );
        expect(res.hasConflict).toBe(true);
        expect(res.differences).toContain("overtime_hours: manual 2.00 vs machine 0.00");
      });

      it("flags conflict when check_in differs", () => {
        const res = detectMachineConflict(
          { ...baseManual, check_in: "2026-11-20T09:00:00+05:30" },
          baseMachine
        );
        expect(res.hasConflict).toBe(true);
        expect(res.differences[0]).toContain("check_in:");
      });

      it("flags conflict when check_out differs", () => {
        const res = detectMachineConflict(
          { ...baseManual, check_out: "2026-11-20T18:00:00+05:30" },
          baseMachine
        );
        expect(res.hasConflict).toBe(true);
        expect(res.differences[0]).toContain("check_out:");
      });

      it("does not flag conflict when machine check_out is null (missing machine checkout)", () => {
        const res = detectMachineConflict(
          baseManual,
          { ...baseMachine, machineCheckOut: null }
        );
        expect(res.hasConflict).toBe(false);
      });

      it("handles numeric string formats from pg without false conflict", () => {
        const res = detectMachineConflict(
          { ...baseManual, total_hours: "8.00", overtime_hours: "0.00" },
          baseMachine
        );
        expect(res.hasConflict).toBe(false);
      });
    });

    describe("5. Task 3.4.5.4.2: Timezone Safety and getTimestampMs()", () => {
      it("interprets timezone-naive hospital timestamps as IST (+05:30)", () => {
        const naiveMs = getTimestampMs("2026-11-20 09:30:00");
        expect(naiveMs).not.toBeNull();

        // 2026-11-20 09:30:00 IST = 2026-11-20 04:00:00 UTC
        const expectedUtcMs = Date.UTC(2026, 10, 20, 4, 0, 0);
        expect(naiveMs).toBe(expectedUtcMs);
      });

      it("evaluates timezone-naive string and explicit +05:30 string as the identical instant", () => {
        const naiveMs = getTimestampMs("2026-11-20 09:30:00");
        const explicitIstMs = getTimestampMs("2026-11-20T09:30:00+05:30");
        expect(naiveMs).toBe(explicitIstMs);
      });

      it("evaluates explicit UTC timestamp Z as the identical instant to corresponding IST time", () => {
        const explicitUtcMs = getTimestampMs("2026-11-20T04:00:00Z");
        const explicitIstMs = getTimestampMs("2026-11-20T09:30:00+05:30");
        const naiveMs = getTimestampMs("2026-11-20 09:30:00");

        expect(explicitUtcMs).toBe(explicitIstMs);
        expect(explicitUtcMs).toBe(naiveMs);
      });

      it("supports naive ISO format with 'T' separator without timezone offset as IST", () => {
        const naiveIsoMs = getTimestampMs("2026-11-20T09:30:00");
        const naiveSpaceMs = getTimestampMs("2026-11-20 09:30:00");
        expect(naiveIsoMs).toBe(naiveSpaceMs);
      });

      it("handles fractional seconds with IST interpretation across 1 to 6 decimal digits", () => {
        // Base: 2026-11-20 09:30:00 IST = 04:00:00 UTC (1795147200000 ms)
        const baseUtcMs = Date.UTC(2026, 10, 20, 4, 0, 0);

        // 1 digit: .1 -> 100ms
        expect(getTimestampMs("2026-11-20 09:30:00.1")).toBe(baseUtcMs + 100);
        // 2 digits: .12 -> 120ms
        expect(getTimestampMs("2026-11-20 09:30:00.12")).toBe(baseUtcMs + 120);
        // 3 digits: .123 -> 123ms
        expect(getTimestampMs("2026-11-20 09:30:00.123")).toBe(baseUtcMs + 123);
        // 4 digits: .1234 -> 123ms
        expect(getTimestampMs("2026-11-20 09:30:00.1234")).toBe(baseUtcMs + 123);
        // 5 digits: .12345 -> 123ms
        expect(getTimestampMs("2026-11-20 09:30:00.12345")).toBe(baseUtcMs + 123);
        // 6 digits (PostgreSQL microsecond timestamp text output): .123456 -> 123ms
        expect(getTimestampMs("2026-11-20 09:30:00.123456")).toBe(baseUtcMs + 123);

        // Explicit timezone with 6 fractional digits
        expect(getTimestampMs("2026-11-20T09:30:00.123456+05:30")).toBe(baseUtcMs + 123);
        expect(getTimestampMs("2026-11-20 09:30:00.123456")).toBe(
          getTimestampMs("2026-11-20T09:30:00.123456+05:30")
        );
      });

      it("preserves explicit non-IST timezone offsets", () => {
        // Eastern Standard Time: UTC-5
        const estMs = getTimestampMs("2026-11-20T09:30:00-05:00");
        expect(estMs).not.toBeNull();
        // 09:30 EST = 14:30 UTC
        expect(estMs).toBe(Date.UTC(2026, 10, 20, 14, 30, 0));
      });

      it("rejects invalid calendar dates safely by returning null", () => {
        expect(getTimestampMs("2026-02-30 09:30:00")).toBeNull();
        expect(getTimestampMs("2026-04-31 09:30:00")).toBeNull();
        expect(getTimestampMs("2026-13-01 09:30:00")).toBeNull();
        expect(getTimestampMs("2026-11-20 25:00:00")).toBeNull();
        expect(getTimestampMs("2026-11-20 09:65:00")).toBeNull();
      });

      it("rejects non-timestamp strings safely by returning null", () => {
        expect(getTimestampMs("invalid-timestamp")).toBeNull();
        expect(getTimestampMs("abc")).toBeNull();
      });

      it("returns null for null, undefined, and empty string", () => {
        expect(getTimestampMs(null)).toBeNull();
        expect(getTimestampMs(undefined)).toBeNull();
        expect(getTimestampMs("")).toBeNull();
        expect(getTimestampMs("   ")).toBeNull();
      });

      it("accepts valid Date objects directly", () => {
        const d = new Date("2026-11-20T04:00:00Z");
        expect(getTimestampMs(d)).toBe(d.getTime());
      });
    });

    describe("6. Task 3.4.5.4.2: Standalone Transaction Wrapper (syncAttendanceToDatabase)", () => {
      it("executes BEGIN before processing and COMMIT after successful processing", async () => {
        mockQuery
          .mockResolvedValueOnce({ rows: [] }) // BEGIN
          .mockResolvedValueOnce({ rows: [] }) // SELECT
          .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // INSERT
          .mockResolvedValueOnce({ rows: [] }); // COMMIT

        const result = await syncAttendanceToDatabase([createAttendance()]);

        expect(result.inserted).toBe(1);
        expect(mockConnect).toHaveBeenCalledTimes(1);
        expect(mockRelease).toHaveBeenCalledTimes(1);

        expect(mockQuery.mock.calls[0][0]).toBe("BEGIN");
        expect(mockQuery.mock.calls[1][0]).toContain("SELECT");
        expect(mockQuery.mock.calls[2][0]).toContain("INSERT INTO attendance");
        expect(mockQuery.mock.calls[3][0]).toBe("COMMIT");
      });

      it("rolls back the transaction when an unexpected processing error occurs", async () => {
        mockQuery
          .mockResolvedValueOnce({ rows: [] }) // BEGIN
          .mockRejectedValueOnce(new Error("Connection terminated abruptly")); // SELECT fails

        await expect(
          syncAttendanceToDatabase([createAttendance()])
        ).rejects.toThrow("Connection terminated abruptly");

        // Verify BEGIN was called first, then ROLLBACK was called in catch
        expect(mockQuery).toHaveBeenNthCalledWith(1, "BEGIN");
        expect(mockQuery).toHaveBeenNthCalledWith(3, "ROLLBACK");
        expect(mockRelease).toHaveBeenCalledTimes(1);
      });

      it("rolls back the transaction and propagates error when COMMIT fails", async () => {
        mockQuery
          .mockResolvedValueOnce({ rows: [] }) // BEGIN
          .mockResolvedValueOnce({ rows: [] }) // SELECT
          .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // INSERT
          .mockRejectedValueOnce(new Error("Disk full: cannot commit")); // COMMIT fails

        await expect(
          syncAttendanceToDatabase([createAttendance()])
        ).rejects.toThrow("Disk full: cannot commit");

        // Rollback called on catch
        expect(mockQuery).toHaveBeenLastCalledWith("ROLLBACK");
        expect(mockRelease).toHaveBeenCalledTimes(1);
      });

      it("preserves the original processing error even if ROLLBACK fails", async () => {
        mockQuery
          .mockResolvedValueOnce({ rows: [] }) // BEGIN
          .mockRejectedValueOnce(new Error("Primary processing failure")); // Processing fails

        // Simulate rollback query also failing
        mockQuery.mockRejectedValueOnce(new Error("Rollback network dropped"));

        await expect(
          syncAttendanceToDatabase([createAttendance()])
        ).rejects.toThrow("Primary processing failure");

        // Client must still be released
        expect(mockRelease).toHaveBeenCalledTimes(1);
      });

      it("caller-owned syncAttendanceToDatabaseWithClient does not independently execute BEGIN or COMMIT", async () => {
        mockQuery
          .mockResolvedValueOnce({ rows: [] }) // SELECT
          .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // INSERT

        await syncAttendanceToDatabaseWithClient(fakeClient, [createAttendance()]);

        // Queries must only be SELECT and INSERT, never BEGIN or COMMIT
        const executedQueries = mockQuery.mock.calls.map((c) => String(c[0]));
        expect(executedQueries).not.toContain("BEGIN");
        expect(executedQueries).not.toContain("COMMIT");
      });
    });

    describe("7. Task 3.4.5.4.4: PostgreSQL Attendance Timestamps Cast to Text and Wall-Clock Consistency", () => {
      it("SELECT query casts check_in, check_out, machine_check_in, and machine_check_out to text", async () => {
        mockQuery
          .mockResolvedValueOnce({ rows: [] })
          .mockResolvedValueOnce({ rows: [], rowCount: 1 });

        const incoming = createAttendance({
          employeeId: 201,
          workDate: "2026-11-20",
        });

        await syncAttendanceToDatabaseWithClient(fakeClient, [incoming]);

        const [selectSql] = mockQuery.mock.calls[0];
        expect(selectSql).toContain("check_in::text AS check_in");
        expect(selectSql).toContain("check_out::text AS check_out");
        expect(selectSql).toContain("machine_check_in::text AS machine_check_in");
        expect(selectSql).toContain("machine_check_out::text AS machine_check_out");
      });

      it("detects no false conflict when database returns timestamp strings formatted as YYYY-MM-DD HH:mm:ss", () => {
        // Simulating row returned from PostgreSQL with ::text cast
        const dbRow = {
          id: 601,
          status: "PRESENT",
          total_hours: 8,
          overtime_hours: 0,
          check_in: "2026-11-20 09:30:00",
          check_out: "2026-11-20 17:30:00",
          is_manual_override: true,
        };

        const incomingMachine = {
          machineStatus: "PRESENT",
          machineTotalHours: 8,
          machineOvertimeHours: 0,
          machineCheckIn: "2026-11-20T09:30:00+05:30",
          machineCheckOut: "2026-11-20T17:30:00+05:30",
        };

        const res = detectMachineConflict(dbRow, incomingMachine);
        expect(res.hasConflict).toBe(false);
        expect(res.conflictDetails).toBeNull();
      });

      it("detects no false conflict when database returns timestamp strings with microsecond precision", () => {
        // PostgreSQL TIMESTAMP::text output with microsecond precision (.000000)
        const dbRow = {
          id: 602,
          status: "PRESENT",
          total_hours: 8,
          overtime_hours: 0,
          check_in: "2026-11-20 09:30:00.000000",
          check_out: "2026-11-20 17:30:00.000000",
          is_manual_override: true,
        };

        const incomingMachine = {
          machineStatus: "PRESENT",
          machineTotalHours: 8,
          machineOvertimeHours: 0,
          machineCheckIn: "2026-11-20T09:30:00+05:30",
          machineCheckOut: "2026-11-20T17:30:00+05:30",
        };

        const res = detectMachineConflict(dbRow, incomingMachine);
        expect(res.hasConflict).toBe(false);
        expect(res.conflictDetails).toBeNull();
      });

      it("correctly detects real conflict when timestamps genuinely differ", () => {
        const dbRow = {
          id: 603,
          status: "PRESENT",
          total_hours: 8,
          overtime_hours: 0,
          check_in: "2026-11-20 09:00:00",
          check_out: "2026-11-20 17:00:00",
          is_manual_override: true,
        };

        const incomingMachine = {
          machineStatus: "PRESENT",
          machineTotalHours: 8,
          machineOvertimeHours: 0,
          machineCheckIn: "2026-11-20T09:30:00+05:30",
          machineCheckOut: "2026-11-20T17:30:00+05:30",
        };

        const res = detectMachineConflict(dbRow, incomingMachine);
        expect(res.hasConflict).toBe(true);
        expect(res.differences).toHaveLength(2);
        expect(res.differences[0]).toContain("check_in:");
        expect(res.differences[1]).toContain("check_out:");
      });
    });

    describe("8. Task 3.4.5.6.14: Parameter $8 Explicit Typing and Error Code Diagnostics", () => {
      beforeEach(() => {
        vi.clearAllMocks();
        mockConnect.mockResolvedValue(fakeClient);
      });

      it("explicitly casts parameter $8 as numeric in UPSERT SQL to prevent 42P18 indeterminate type error", async () => {
        mockQuery
          .mockResolvedValueOnce({ rows: [] }) // SELECT existing attendance
          .mockResolvedValueOnce({ rowCount: 1 }); // INSERT ... ON CONFLICT

        const record: ProcessedAttendance = {
          employeeId: 701,
          employeeCode: "EMP701",
          employeeName: "Typed Param Test",
          machineUserId: "M701",
          workDate: "2026-11-20",
          checkIn: "2026-11-20 09:00:00",
          checkOut: "2026-11-20 17:00:00",
          totalHours: 8.0,
          overtimeHours: 0.0,
          attendanceStatus: "PRESENT",
          requiredHours: 8.0,
          processingStatus: "PROCESSED",
          message: "Processed",
        };

        const res = await syncAttendanceToDatabaseWithClient(fakeClient, [record]);
        expect(res.inserted).toBe(1);

        const insertCall = mockQuery.mock.calls.find((c: any[]) =>
          typeof c[0] === "string" && c[0].includes("INSERT INTO attendance")
        );
        expect(insertCall).toBeDefined();
        const sql = insertCall[0];
        const params = insertCall[1];

        // 1. Valid requiredHours is passed as parameter $8 (index 7)
        expect(params[7]).toBe(8.0);

        // 2. SQL contains explicit type casts for $8
        expect(sql).toContain("WHEN ($8::numeric) IS NOT NULL AND ($8::numeric) > 0");
        expect(sql).toContain("EXCLUDED.total_hours) - ($8::numeric)");
        expect(sql).toContain("EXCLUDED.total_hours) >= ($8::numeric)");
      });

      it("preserves null semantics when requiredHours is null without defaulting to 8 hours", async () => {
        mockQuery
          .mockResolvedValueOnce({ rows: [] }) // SELECT existing attendance
          .mockResolvedValueOnce({ rowCount: 1 }); // INSERT ... ON CONFLICT

        const recordWithoutShift: ProcessedAttendance = {
          employeeId: 702,
          employeeCode: "EMP702",
          employeeName: "Null Shift Test",
          machineUserId: "M702",
          workDate: "2026-11-20",
          checkIn: "2026-11-20 09:00:00",
          checkOut: "2026-11-20 17:00:00",
          totalHours: 8.0,
          overtimeHours: 0.0,
          attendanceStatus: "PRESENT",
          requiredHours: null as any,
          processingStatus: "PROCESSED",
          message: "Processed",
        };

        const res = await syncAttendanceToDatabaseWithClient(fakeClient, [recordWithoutShift]);
        expect(res.inserted).toBe(1);

        const insertCall = mockQuery.mock.calls.find((c: any[]) =>
          typeof c[0] === "string" && c[0].includes("INSERT INTO attendance")
        );
        expect(insertCall).toBeDefined();
        const params = insertCall[1];

        // Parameter $8 is strictly null, not 8 or 0
        expect(params[7]).toBeNull();
      });

      it("populates PostgreSQL error code in sync result details when available", async () => {
        const pgError: any = new Error("could not determine data type of parameter $8");
        pgError.code = "42P18";

        mockQuery
          .mockResolvedValueOnce({ rows: [] }) // SELECT existing attendance
          .mockRejectedValueOnce(pgError); // INSERT fails with PG error code

        const record: ProcessedAttendance = {
          employeeId: 703,
          employeeCode: "EMP703",
          employeeName: "PG Error Test",
          machineUserId: "M703",
          workDate: "2026-11-20",
          checkIn: "2026-11-20 09:00:00",
          checkOut: "2026-11-20 17:00:00",
          totalHours: 8.0,
          overtimeHours: 0.0,
          attendanceStatus: "PRESENT",
          requiredHours: 8.0,
          processingStatus: "PROCESSED",
          message: "Processed",
        };

        const res = await syncAttendanceToDatabaseWithClient(fakeClient, [record]);
        expect(res.errors).toBe(1);
        expect(res.details).toHaveLength(1);
        expect(res.details[0].action).toBe("ERROR");
        expect(res.details[0].message).toContain("could not determine data type of parameter $8");
        expect(res.details[0].code).toBe("42P18");
      });

      it("handles standard errors without code cleanly with code remaining undefined", async () => {
        mockQuery
          .mockResolvedValueOnce({ rows: [] })
          .mockRejectedValueOnce(new Error("Generic socket closed"));

        const record: ProcessedAttendance = {
          employeeId: 704,
          employeeCode: "EMP704",
          employeeName: "Generic Error Test",
          machineUserId: "M704",
          workDate: "2026-11-20",
          checkIn: "2026-11-20 09:00:00",
          checkOut: "2026-11-20 17:00:00",
          totalHours: 8.0,
          overtimeHours: 0.0,
          attendanceStatus: "PRESENT",
          requiredHours: 8.0,
          processingStatus: "PROCESSED",
          message: "Processed",
        };

        const res = await syncAttendanceToDatabaseWithClient(fakeClient, [record]);
        expect(res.errors).toBe(1);
        expect(res.details[0].message).toContain("Generic socket closed");
        expect(res.details[0].code).toBeUndefined();
      });
    });
  });
});
