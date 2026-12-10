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
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 }) // SELECT id FROM employees WHERE id = $1 FOR UPDATE
        .mockResolvedValueOnce({ rows: [{ id: 2 }], rowCount: 1 }) // SELECT id FROM shifts WHERE id = $1
        .mockResolvedValueOnce({ rows: [{ id: 1, employee_id: 10, shift_id: 2, duty_date: "2026-11-20" }], rowCount: 1 }) // INSERT
        .mockResolvedValueOnce({}) // INSERT INTO audit_logs
        .mockResolvedValueOnce({}); // COMMIT

      await assignDailyDuty(req, res);

      expect(res.status).toHaveBeenCalledWith(200);

      const calls = mockClientQuery.mock.calls;
      expect(calls[0][0]).toBe("BEGIN");
      expect(calls[1][0]).toBe("SELECT id FROM employees WHERE id = $1 FOR UPDATE");
      expect(calls[1][1]).toEqual([10]);
      expect(calls[2][0]).toBe("SELECT id FROM shifts WHERE id = $1");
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
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 }) // SELECT id FROM employees WHERE id = $1 FOR UPDATE
        .mockResolvedValueOnce({ rows: [{ id: 3 }], rowCount: 1 }) // SELECT id FROM shifts WHERE id = $1
        .mockResolvedValueOnce({ rows: [{ id: 1, employee_id: 10, shift_id: 3, duty_date: "2026-11-20" }], rowCount: 1 }) // UPDATE
        .mockResolvedValueOnce({}) // INSERT INTO audit_logs
        .mockResolvedValueOnce({}); // COMMIT

      await updateDailyDuty(req, res);

      expect(res.status).toHaveBeenCalledWith(200);

      const calls = mockClientQuery.mock.calls;
      expect(calls[0][0]).toBe("BEGIN");
      expect(calls[1][0]).toBe("SELECT id FROM employees WHERE id = $1 FOR UPDATE");
      expect(calls[1][1]).toEqual([10]);
      expect(calls[2][0]).toBe("SELECT id FROM shifts WHERE id = $1");
      expect(calls[calls.length - 1][0]).toBe("COMMIT");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });
  });
});
