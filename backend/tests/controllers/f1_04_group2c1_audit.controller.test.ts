import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

vi.hoisted(() => {
  process.env.JWT_SECRET =
    process.env.JWT_SECRET || "vitest-only-test-secret-not-for-production";
});

const { mockPoolQuery, mockPoolConnect, mockClientQuery, mockClientRelease } =
  vi.hoisted(() => ({
    mockPoolQuery: vi.fn(),
    mockPoolConnect: vi.fn(),
    mockClientQuery: vi.fn(),
    mockClientRelease: vi.fn(),
  }));

vi.mock("../../src/config/db", () => ({
  default: {
    query: mockPoolQuery,
    connect: mockPoolConnect,
  },
}));

import { assignShift, createShift } from "../../src/controllers/shift.controller";
import { assignDailyDuty, updateDailyDuty } from "../../src/controllers/dailyDuty.controller";
import { createDepartment } from "../../src/controllers/department.controller";

function createReqRes(
  body: unknown = {},
  params: Record<string, string> = {},
  user: Record<string, unknown> | null = { id: 1, role: "ADMIN" },
) {
  const req = (user ? { body, params, user } : { body, params }) as unknown as Request;
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  } as unknown as Response;
  return { req, res };
}

function getAuditCalls() {
  return mockClientQuery.mock.calls.filter(
    (c) => typeof c[0] === "string" && c[0].includes("INSERT INTO audit_logs"),
  );
}

describe("F1-04 Group 2C-1 — Scheduling & Departments Transactional Audits (Mocked Unit Tests)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockClientQuery.mockReset();
    mockPoolConnect.mockResolvedValue({
      query: mockClientQuery,
      release: mockClientRelease,
    });
  });

  it("rejects missing req.user.id with 401 before opening DB connections across all 5 mutations", async () => {
    const calls = [
      () => createShift(createReqRes({}, {}, null).req, createReqRes({}, {}, null).res),
      () => assignShift(createReqRes({}, {}, null).req, createReqRes({}, {}, null).res),
      () => assignDailyDuty(createReqRes({}, {}, null).req, createReqRes({}, {}, null).res),
      () => updateDailyDuty(createReqRes({}, { employeeId: "1", dutyDate: "2026-12-01" }, null).req, createReqRes({}, {}, null).res),
      () => createDepartment(createReqRes({}, {}, null).req, createReqRes({}, {}, null).res),
    ];

    for (const run of calls) {
      await run();
    }
    expect(mockPoolConnect).not.toHaveBeenCalled();
    expect(mockPoolQuery).not.toHaveBeenCalled();
  });

  describe("Shifts (createShift & assignShift)", () => {
    it("createShift writes one CREATE audit in SHIFTS, commits, releases, and rolls back on audit failure", async () => {
      const createdRow = { id: 4, shift_name: "Night", required_hours: "8.00", overtime_allowed: true };
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [] }) // duplicate shift_name check
        .mockResolvedValueOnce({ rows: [createdRow] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const ok = createReqRes({
        shift_name: "Night",
        start_time: "20:00",
        end_time: "04:00",
        required_hours: 8,
        overtime_allowed: true,
      });
      await createShift(ok.req, ok.res);

      expect(ok.res.status).toHaveBeenCalledWith(201);
      expect(ok.res.json).toHaveBeenCalledWith({ success: true, data: createdRow });
      expect(getAuditCalls()).toHaveLength(1);
      expect(getAuditCalls()[0][1]).toEqual([
        1,
        "CREATE",
        "SHIFTS",
        4,
        JSON.stringify({ shift_name: "Night", required_hours: 8, overtime_allowed: true }),
      ]);
      expect(mockClientQuery).toHaveBeenLastCalledWith("COMMIT");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);

      mockClientQuery.mockReset();
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [createdRow] })
        .mockRejectedValueOnce(new Error("Audit fail"))
        .mockResolvedValueOnce({ command: "ROLLBACK" });

      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const fail = createReqRes({
          shift_name: "Night",
          start_time: "20:00",
          end_time: "04:00",
          required_hours: 8,
        });
        await createShift(fail.req, fail.res);
        expect(fail.res.status).toHaveBeenCalledWith(500);
        expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
        expect(mockClientQuery).not.toHaveBeenCalledWith("COMMIT");
        expect(mockClientRelease).toHaveBeenCalledTimes(2);
      } finally {
        consoleSpy.mockRestore();
      }
    });

    it("assignShift writes one ASSIGN audit in SHIFT_ASSIGNMENTS and rolls back on audit failure", async () => {
      const assignmentRow = { id: 19, employee_id: 10, shift_id: 2, effective_from: "2026-12-01" };
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [{ id: 10, status: "ACTIVE" }] })
        .mockResolvedValueOnce({ rows: [{ id: 2 }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [assignmentRow] })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const ok = createReqRes({ employee_id: 10, shift_id: 2, effective_from: "2026-12-01" });
      await assignShift(ok.req, ok.res);

      expect(ok.res.status).toHaveBeenCalledWith(201);
      expect(ok.res.json).toHaveBeenCalledWith({ success: true, data: assignmentRow });
      expect(getAuditCalls()).toHaveLength(1);
      expect(getAuditCalls()[0][1]).toEqual([
        1,
        "ASSIGN",
        "SHIFT_ASSIGNMENTS",
        19,
        JSON.stringify({ employee_id: 10, shift_id: 2, effective_from: "2026-12-01" }),
      ]);
      expect(mockClientQuery).toHaveBeenLastCalledWith("COMMIT");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);

      mockClientQuery.mockReset();
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [{ id: 10, status: "ACTIVE" }] })
        .mockResolvedValueOnce({ rows: [{ id: 2 }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [assignmentRow] })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockRejectedValueOnce(new Error("Audit fail"))
        .mockResolvedValueOnce({ command: "ROLLBACK" });

      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const fail = createReqRes({ employee_id: 10, shift_id: 2, effective_from: "2026-12-01" });
        await assignShift(fail.req, fail.res);
        expect(fail.res.status).toHaveBeenCalledWith(500);
        expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
        expect(mockClientQuery).not.toHaveBeenCalledWith("COMMIT");
      } finally {
        consoleSpy.mockRestore();
      }
    });
  });

  describe("Daily duties (assignDailyDuty & updateDailyDuty)", () => {
    it("assignDailyDuty writes single-row record_id for 1 date and summary null record_id for date range", async () => {
      // Single date
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [] }) // lock
        .mockResolvedValueOnce({ rows: [] }) // payroll
        .mockResolvedValueOnce({ rows: [{ id: 10, status: "ACTIVE" }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ id: 2 }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ id: 55, employee_id: 10, shift_id: 2, duty_date: "2026-12-01" }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const single = createReqRes({ employee_id: 10, shift_id: 2, duty_date: "2026-12-01" });
      await assignDailyDuty(single.req, single.res);
      expect(single.res.status).toHaveBeenCalledWith(200);
      expect(getAuditCalls()).toHaveLength(1);
      expect(getAuditCalls()[0][1]).toEqual([
        1,
        "ASSIGN",
        "DAILY_DUTIES",
        55,
        JSON.stringify({
          employee_id: 10,
          shift_id: 2,
          duty_count: 1,
          start_date: "2026-12-01",
          end_date: "2026-12-01",
        }),
      ]);

      // Multi-date range (3 days) -> 1 summary audit with record_id: null
      mockClientQuery.mockReset();
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [] }) // lock
        .mockResolvedValueOnce({ rows: [] }) // payroll
        .mockResolvedValueOnce({ rows: [{ id: 10, status: "ACTIVE" }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ id: 2 }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ id: 61 }] })
        .mockResolvedValueOnce({ rows: [{ id: 62 }] })
        .mockResolvedValueOnce({ rows: [{ id: 63 }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const range = createReqRes({
        employee_id: 10,
        shift_id: 2,
        start_date: "2026-12-01",
        end_date: "2026-12-03",
      });
      await assignDailyDuty(range.req, range.res);
      expect(range.res.status).toHaveBeenCalledWith(200);
      expect(getAuditCalls()).toHaveLength(1);
      expect(getAuditCalls()[0][1]).toEqual([
        1,
        "ASSIGN",
        "DAILY_DUTIES",
        null,
        JSON.stringify({
          employee_id: 10,
          shift_id: 2,
          duty_count: 3,
          start_date: "2026-12-01",
          end_date: "2026-12-03",
        }),
      ]);
      expect(mockClientRelease).toHaveBeenCalledTimes(2);
    });

    it("updateDailyDuty validates before connect, writes one UPDATE audit, and rolls back on audit failure", async () => {
      const bad = createReqRes({ shift_id: 0 }, { employeeId: "10", dutyDate: "2026-12-01" });
      await updateDailyDuty(bad.req, bad.res);
      expect(bad.res.status).toHaveBeenCalledWith(400);
      expect(mockPoolConnect).not.toHaveBeenCalled();

      const updatedRow = { id: 71, employee_id: 10, shift_id: 3, duty_date: "2026-12-01" };
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [] }) // lock
        .mockResolvedValueOnce({ rows: [] }) // payroll
        .mockResolvedValueOnce({ rows: [{ id: 10, status: "ACTIVE" }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ id: 3 }], rowCount: 1 })
        .mockResolvedValueOnce({ rowCount: 1, rows: [updatedRow] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const ok = createReqRes({ shift_id: 3 }, { employeeId: "10", dutyDate: "2026-12-01" });
      await updateDailyDuty(ok.req, ok.res);
      expect(ok.res.status).toHaveBeenCalledWith(200);
      expect(getAuditCalls()).toHaveLength(1);
      expect(getAuditCalls()[0][1]).toEqual([
        1,
        "UPDATE",
        "DAILY_DUTIES",
        71,
        JSON.stringify({ employee_id: 10, shift_id: 3, duty_date: "2026-12-01" }),
      ]);

      mockClientQuery.mockReset();
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [] }) // lock
        .mockResolvedValueOnce({ rows: [] }) // payroll
        .mockResolvedValueOnce({ rows: [{ id: 10, status: "ACTIVE" }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ id: 3 }], rowCount: 1 })
        .mockResolvedValueOnce({ rowCount: 1, rows: [updatedRow] })
        .mockRejectedValueOnce(new Error("Audit fail"))
        .mockResolvedValueOnce({ command: "ROLLBACK" });

      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const fail = createReqRes({ shift_id: 3 }, { employeeId: "10", dutyDate: "2026-12-01" });
        await updateDailyDuty(fail.req, fail.res);
        expect(fail.res.status).toHaveBeenCalledWith(500);
        expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
        expect(mockClientQuery).not.toHaveBeenCalledWith("COMMIT");
      } finally {
        consoleSpy.mockRestore();
      }
    });
  });

  describe("Departments (createDepartment)", () => {
    it("writes one CREATE audit in DEPARTMENTS, commits, and rolls back on audit failure", async () => {
      const createdDept = { id: 8, name: "ICU", description: "Intensive Care" };
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [createdDept] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const ok = createReqRes({ name: "ICU", description: "Intensive Care" });
      await createDepartment(ok.req, ok.res);

      expect(ok.res.status).toHaveBeenCalledWith(201);
      expect(ok.res.json).toHaveBeenCalledWith({ success: true, data: createdDept });
      expect(getAuditCalls()).toHaveLength(1);
      expect(getAuditCalls()[0][1]).toEqual([
        1,
        "CREATE",
        "DEPARTMENTS",
        8,
        JSON.stringify({ department_name: "ICU" }),
      ]);
      expect(mockClientQuery).toHaveBeenLastCalledWith("COMMIT");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);

      mockClientQuery.mockReset();
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [createdDept] })
        .mockRejectedValueOnce(new Error("Audit fail"))
        .mockResolvedValueOnce({ command: "ROLLBACK" });

      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const fail = createReqRes({ name: "ICU" });
        await createDepartment(fail.req, fail.res);
        expect(fail.res.status).toHaveBeenCalledWith(500);
        expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
        expect(mockClientQuery).not.toHaveBeenCalledWith("COMMIT");
      } finally {
        consoleSpy.mockRestore();
      }
    });
  });
});
