import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Response, NextFunction } from "express";
import type { AuthRequest } from "../../src/middleware/auth.middleware";

const {
  mockPoolQuery,
  mockPoolConnect,
  mockClientQuery,
  mockClientRelease,
} = vi.hoisted(() => ({
  mockPoolQuery: vi.fn(),
  mockPoolConnect: vi.fn(),
  mockClientQuery: vi.fn(),
  mockClientRelease: vi.fn(),
}));

const mockClient = {
  query: mockClientQuery,
  release: mockClientRelease,
};

vi.mock("../../src/config/db", () => ({
  default: {
    query: mockPoolQuery,
    connect: mockPoolConnect,
  },
}));

vi.stubEnv("JWT_SECRET", "vitest-only-test-secret-not-for-production");

let getDailyDuties: typeof import("../../src/controllers/dailyDuty.controller").getDailyDuties;
let assignDailyDuty: typeof import("../../src/controllers/dailyDuty.controller").assignDailyDuty;
let updateDailyDuty: typeof import("../../src/controllers/dailyDuty.controller").updateDailyDuty;
let deleteDailyDuty: typeof import("../../src/controllers/dailyDuty.controller").deleteDailyDuty;
let bulkAssignDailyDuty: typeof import("../../src/controllers/dailyDuty.controller").bulkAssignDailyDuty;

function createMockReqRes(
  query: Record<string, unknown> = {},
  user?: { id?: number; username?: string; role?: string; employee_id?: any },
) {
  const req = {
    body: {},
    user,
    query,
    params: {},
  } as unknown as AuthRequest;

  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  } as unknown as Response;

  const next = vi.fn() as unknown as NextFunction;

  return { req, res, next };
}

beforeAll(async () => {
  const controller = await import("../../src/controllers/dailyDuty.controller");
  getDailyDuties = controller.getDailyDuties;
  assignDailyDuty = controller.assignDailyDuty;
  updateDailyDuty = controller.updateDailyDuty;
  deleteDailyDuty = controller.deleteDailyDuty;
  bulkAssignDailyDuty = controller.bulkAssignDailyDuty;
});

describe("Task 3.4.3.3: GET /api/daily-duties Authorization & Scoping", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPoolConnect.mockResolvedValue(mockClient);
  });

  it("allows ADMIN to access hospital-wide daily duties", async () => {
    const { req, res } = createMockReqRes({}, { id: 1, username: "admin", role: "ADMIN", employee_id: null });

    mockPoolQuery.mockResolvedValueOnce({
      rows: [
        { id: 1, employee_id: 101, employee_code: "EMP101", full_name: "Alice", shift_name: "Morning" },
        { id: 2, employee_id: 102, employee_code: "EMP102", full_name: "Bob", shift_name: "Evening" },
      ],
    });

    await getDailyDuties(req, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      count: 2,
      data: expect.arrayContaining([
        expect.objectContaining({ employee_id: 101 }),
        expect.objectContaining({ employee_id: 102 }),
      ]),
    });

    const queryCall = mockPoolQuery.mock.calls[0];
    expect(queryCall[0]).not.toContain("WHERE edd.employee_id = $1");
    expect(queryCall[1]).toEqual([]);
  });

  it("allows ADMIN to filter daily duties by employee_id query param", async () => {
    const { req, res } = createMockReqRes({ employee_id: "200" }, { id: 1, username: "admin", role: "ADMIN", employee_id: null });

    mockPoolQuery.mockResolvedValueOnce({
      rows: [
        { id: 3, employee_id: 200, employee_code: "EMP200", full_name: "Zoe", shift_name: "Night" },
      ],
    });

    await getDailyDuties(req, res);

    expect(res.status).toHaveBeenCalledWith(200);
    const queryCall = mockPoolQuery.mock.calls[0];
    expect(queryCall[0]).toContain("edd.employee_id = $1");
    expect(queryCall[1]).toEqual([200]);
  });

  it("rejects EMPLOYEE role with HTTP 403 and zero DB queries", async () => {
    const { req, res } = createMockReqRes({}, { id: 5, username: "emp1", role: "EMPLOYEE", employee_id: 100 });

    await getDailyDuties(req, res);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Forbidden: Insufficient privileges",
    });
    expect(mockPoolQuery).not.toHaveBeenCalled();
  });

  it("rejects EMPLOYEE with query parameter with HTTP 403 and zero DB queries", async () => {
    const { req, res } = createMockReqRes(
      { employee_id: "999" },
      { id: 5, username: "emp1", role: "EMPLOYEE", employee_id: 100 },
    );

    await getDailyDuties(req, res);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Forbidden: Insufficient privileges",
    });
    expect(mockPoolQuery).not.toHaveBeenCalled();
  });

  it("rejects EMPLOYEE with null/missing employee_id with HTTP 403 and zero DB queries", async () => {
    const { req, res } = createMockReqRes({}, { id: 6, username: "orphan", role: "EMPLOYEE", employee_id: null });

    await getDailyDuties(req, res);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Forbidden: Insufficient privileges",
    });
    expect(mockPoolQuery).not.toHaveBeenCalled();
  });

  it.each([0, -1, -50, 2.5, NaN, Infinity, "bad", "", "0", "-5", Number.MAX_SAFE_INTEGER + 10])(
    "rejects EMPLOYEE with invalid/unsafe employee_id (%s) with HTTP 403",
    async (invalidId) => {
      const { req, res } = createMockReqRes({}, { id: 6, username: "bad_id", role: "EMPLOYEE", employee_id: invalidId });

      await getDailyDuties(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    },
  );

  it("rejects unsupported role such as DOCTOR with HTTP 403 and zero DB queries", async () => {
    const { req, res } = createMockReqRes({}, { id: 7, username: "doc", role: "DOCTOR", employee_id: 100 });

    await getDailyDuties(req, res);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Forbidden: Insufficient privileges",
    });
    expect(mockPoolQuery).not.toHaveBeenCalled();
  });

  it("rejects missing role with HTTP 403 and zero DB queries", async () => {
    const { req, res } = createMockReqRes({}, { id: 8, username: "norole", role: undefined, employee_id: 100 });

    await getDailyDuties(req, res);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Forbidden: Missing role",
    });
    expect(mockPoolQuery).not.toHaveBeenCalled();
  });

  it("preserves date range filters for authorized ADMIN users", async () => {
    const { req, res } = createMockReqRes(
      { start_date: "2026-11-01", end_date: "2026-11-30" },
      { id: 1, username: "admin1", role: "ADMIN", employee_id: null },
    );

    mockPoolQuery.mockResolvedValueOnce({ rows: [] });

    await getDailyDuties(req, res);

    expect(res.status).toHaveBeenCalledWith(200);
    const queryCall = mockPoolQuery.mock.calls[0];
    expect(queryCall[0]).toContain("edd.duty_date >= $1::date");
    expect(queryCall[0]).toContain("edd.duty_date <= $2::date");
    expect(queryCall[1]).toEqual(["2026-11-01", "2026-11-30"]);
  });

  describe("Task 3.4.5.5.2: Shared Employee-Row Locking Protocol in Daily Duties", () => {
    it("assignDailyDuty acquires employee row lock with FOR UPDATE inside transaction", async () => {
      const req = {
        body: {
          employee_id: 10,
          shift_id: 2,
          duty_date: "2026-11-20",
        },
        user: { id: 1, role: "ADMIN" },
        params: {},
        query: {},
      } as unknown as AuthRequest;

      const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
      } as unknown as Response;

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // pg_advisory_xact_lock
        .mockResolvedValueOnce({ rows: [] }) // SELECT id, payroll_month, payroll_year FROM payroll
        .mockResolvedValueOnce({ rows: [{ id: 10, status: "ACTIVE" }], rowCount: 1 }) // SELECT id, status FROM employees WHERE id = $1 FOR UPDATE
        .mockResolvedValueOnce({ rows: [{ id: 2 }], rowCount: 1 }) // SELECT id FROM shifts WHERE id = $1
        .mockResolvedValueOnce({ rows: [{ id: 1, employee_id: 10, shift_id: 2, duty_date: "2026-11-20" }], rowCount: 1 }) // INSERT
        .mockResolvedValueOnce({}) // INSERT INTO audit_logs
        .mockResolvedValueOnce({}); // COMMIT

      await assignDailyDuty(req, res);

      expect(res.status).toHaveBeenCalledWith(200);

      const calls = mockClientQuery.mock.calls;
      expect(calls[0][0]).toBe("BEGIN");
      expect(calls[1][0]).toBe("SELECT pg_advisory_xact_lock($1, $2)");
      expect(calls[3][0]).toBe("SELECT id, status FROM employees WHERE id = $1 FOR UPDATE");
      expect(calls[3][1]).toEqual([10]);
      expect(calls[4][0]).toBe("SELECT id FROM shifts WHERE id = $1");
      expect(calls[calls.length - 1][0]).toBe("COMMIT");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("updateDailyDuty acquires employee row lock with FOR UPDATE inside transaction", async () => {
      const req = {
        body: {
          shift_id: 3,
        },
        user: { id: 1, role: "ADMIN" },
        params: {
          employeeId: "10",
          dutyDate: "2026-11-20",
        },
        query: {},
      } as unknown as AuthRequest;

      const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
      } as unknown as Response;

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // pg_advisory_xact_lock
        .mockResolvedValueOnce({ rows: [] }) // SELECT id, payroll_month, payroll_year FROM payroll
        .mockResolvedValueOnce({ rows: [{ id: 10, status: "ACTIVE" }], rowCount: 1 }) // SELECT id, status FROM employees WHERE id = $1 FOR UPDATE
        .mockResolvedValueOnce({ rows: [{ id: 3 }], rowCount: 1 }) // SELECT id FROM shifts WHERE id = $1
        .mockResolvedValueOnce({ rows: [{ id: 1, employee_id: 10, shift_id: 3, duty_date: "2026-11-20" }], rowCount: 1 }) // UPDATE
        .mockResolvedValueOnce({}) // INSERT INTO audit_logs
        .mockResolvedValueOnce({}); // COMMIT

      await updateDailyDuty(req, res);

      expect(res.status).toHaveBeenCalledWith(200);

      const calls = mockClientQuery.mock.calls;
      expect(calls[0][0]).toBe("BEGIN");
      expect(calls[1][0]).toBe("SELECT pg_advisory_xact_lock($1, $2)");
      expect(calls[3][0]).toBe("SELECT id, status FROM employees WHERE id = $1 FOR UPDATE");
      expect(calls[3][1]).toEqual([10]);
      expect(calls[4][0]).toBe("SELECT id FROM shifts WHERE id = $1");
      expect(calls[calls.length - 1][0]).toBe("COMMIT");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });
  });

  describe("Phase 1C: Daily Duty Hardening, DELETE & Bulk Assignment", () => {
    it("rejects non-object req.body with 400", async () => {
      const req = { body: null, user: { id: 1, role: "ADMIN" }, params: {}, query: {} } as unknown as AuthRequest;
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() } as unknown as Response;

      await assignDailyDuty(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
    });

    it("rejects INACTIVE employee on assignDailyDuty with 409", async () => {
      const req = {
        body: { employee_id: 10, shift_id: 2, duty_date: "2026-12-16" },
        user: { id: 1, role: "ADMIN" },
        params: {},
        query: {},
      } as unknown as AuthRequest;
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() } as unknown as Response;

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // lock
        .mockResolvedValueOnce({ rows: [] }) // payroll
        .mockResolvedValueOnce({ rows: [{ id: 10, status: "INACTIVE" }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ id: 2 }], rowCount: 1 })
        .mockResolvedValueOnce({}); // ROLLBACK

      await assignDailyDuty(req, res);
      expect(res.status).toHaveBeenCalledWith(409);
    });

    it("rejects FINALIZED payroll month on deleteDailyDuty with 409", async () => {
      const req = {
        user: { id: 1, role: "ADMIN" },
        params: { employeeId: "10", dutyDate: "2026-11-20" },
        query: {},
      } as unknown as AuthRequest;
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() } as unknown as Response;

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // lock
        .mockResolvedValueOnce({ rows: [{ id: 88, payroll_month: 11, payroll_year: 2026 }] })
        .mockResolvedValueOnce({}); // ROLLBACK

      await deleteDailyDuty(req, res);
      expect(res.status).toHaveBeenCalledWith(409);
    });

    it("deletes daily duty cleanly and writes audit log", async () => {
      const req = {
        user: { id: 1, role: "ADMIN" },
        params: { employeeId: "10", dutyDate: "2026-12-16" },
        query: {},
      } as unknown as AuthRequest;
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() } as unknown as Response;

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // lock
        .mockResolvedValueOnce({ rows: [] }) // payroll
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 }) // emp FOR UPDATE
        .mockResolvedValueOnce({ rows: [{ id: 44, employee_id: 10, shift_id: 2, duty_date: "2026-12-16" }], rowCount: 1 })
        .mockResolvedValueOnce({}) // audit
        .mockResolvedValueOnce({}); // COMMIT

      await deleteDailyDuty(req, res);
      expect(res.status).toHaveBeenCalledWith(200);
    });

    it("bulkAssignDailyDuty acquires locks in sorted employee_id order and rolls back atomically on failure", async () => {
      const req = {
        user: { id: 1, role: "ADMIN" },
        body: {
          duty_date: "2026-12-16",
          assignments: [
            { employee_id: 25, shift_id: 2 },
            { employee_id: 10, shift_id: 3 },
          ],
        },
        params: {},
        query: {},
      } as unknown as AuthRequest;
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() } as unknown as Response;

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // lock emp 10
        .mockResolvedValueOnce({ rows: [] }) // lock emp 25
        .mockResolvedValueOnce({ rows: [] }) // payroll 10
        .mockResolvedValueOnce({ rows: [] }) // payroll 25
        .mockResolvedValueOnce({ rows: [{ id: 10, status: "ACTIVE" }, { id: 25, status: "INACTIVE" }], rowCount: 2 })
        .mockResolvedValueOnce({}); // ROLLBACK

      await bulkAssignDailyDuty(req, res);
      expect(res.status).toHaveBeenCalledWith(409);
      expect(mockClientQuery.mock.calls[1]).toEqual(["SELECT pg_advisory_xact_lock($1, $2)", [10, 202612]]);
      expect(mockClientQuery.mock.calls[2]).toEqual(["SELECT pg_advisory_xact_lock($1, $2)", [25, 202612]]);
      expect(mockClientQuery.mock.calls[mockClientQuery.mock.calls.length - 1][0]).toBe("ROLLBACK");
    });
  });
});
