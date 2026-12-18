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

let getCurrentShift: typeof import("../../src/controllers/shift.controller").getCurrentShift;
let getShiftHistory: typeof import("../../src/controllers/shift.controller").getShiftHistory;
let assignShift: typeof import("../../src/controllers/shift.controller").assignShift;

function createMockReqRes(
  params: Record<string, string> = {},
  user?: { id?: number; username?: string; role?: string; employee_id?: any },
) {
  const req = {
    body: {},
    user,
    query: {},
    params,
  } as unknown as AuthRequest;

  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  } as unknown as Response;

  const next = vi.fn() as unknown as NextFunction;

  return { req, res, next };
}

beforeAll(async () => {
  const shiftController = await import("../../src/controllers/shift.controller");
  getCurrentShift = shiftController.getCurrentShift;
  getShiftHistory = shiftController.getShiftHistory;
  assignShift = shiftController.assignShift;
});

describe("Task 3.4.3.3: Shifts Access Control", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPoolConnect.mockResolvedValue(mockClient);
  });

  describe("GET /api/shifts/current/:employeeId", () => {
    it("allows ADMIN to inspect any employee current shift", async () => {
      const { req, res } = createMockReqRes({ employeeId: "205" }, { id: 1, role: "ADMIN", employee_id: null });

      mockPoolQuery.mockResolvedValueOnce({
        rows: [{ id: 1, employee_id: 205, shift_name: "Night" }],
      });

      await getCurrentShift(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: expect.objectContaining({ employee_id: 205 }),
      });
      expect(mockPoolQuery).toHaveBeenCalledWith(expect.any(String), [
        205,
        expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      ]);
    });

    it("rejects EMPLOYEE inspecting their own current shift with HTTP 403", async () => {
      const { req, res } = createMockReqRes({ employeeId: "100" }, { id: 5, role: "EMPLOYEE", employee_id: 100 });

      await getCurrentShift(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects EMPLOYEE trying to inspect coworker current shift with HTTP 403", async () => {
      const { req, res } = createMockReqRes({ employeeId: "205" }, { id: 5, role: "EMPLOYEE", employee_id: 100 });

      await getCurrentShift(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects EMPLOYEE with null/missing employee_id with HTTP 403 and zero DB queries", async () => {
      const { req, res } = createMockReqRes({ employeeId: "100" }, { id: 6, role: "EMPLOYEE", employee_id: null });

      await getCurrentShift(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it.each(["0", "-1", "abc", "NaN", "Infinity", ""])("rejects invalid URL employeeId (%s) with HTTP 400", async (badId) => {
      const { req, res } = createMockReqRes({ employeeId: badId }, { id: 1, role: "ADMIN", employee_id: null });

      await getCurrentShift(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects unsupported role with HTTP 403 and zero DB queries", async () => {
      const { req, res } = createMockReqRes({ employeeId: "100" }, { id: 7, role: "DOCTOR", employee_id: 100 });

      await getCurrentShift(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects missing role with HTTP 403 and zero DB queries", async () => {
      const { req, res } = createMockReqRes({ employeeId: "100" }, { id: 8, role: undefined, employee_id: 100 });

      await getCurrentShift(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });
  });

  describe("GET /api/shifts/history/:employeeId", () => {
    it("allows ADMIN to inspect any employee shift history", async () => {
      const { req, res } = createMockReqRes({ employeeId: "205" }, { id: 1, role: "ADMIN", employee_id: null });

      mockPoolQuery.mockResolvedValueOnce({
        rows: [{ id: 1, employee_id: 205, shift_name: "Night" }],
      });

      await getShiftHistory(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: expect.arrayContaining([expect.objectContaining({ employee_id: 205 })]),
      });
      expect(mockPoolQuery).toHaveBeenCalledWith(expect.any(String), [205]);
    });

    it("rejects EMPLOYEE inspecting their own shift history with HTTP 403", async () => {
      const { req, res } = createMockReqRes({ employeeId: "100" }, { id: 5, role: "EMPLOYEE", employee_id: 100 });

      await getShiftHistory(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects EMPLOYEE trying to inspect coworker shift history with HTTP 403", async () => {
      const { req, res } = createMockReqRes({ employeeId: "205" }, { id: 5, role: "EMPLOYEE", employee_id: 100 });

      await getShiftHistory(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects unsupported role with HTTP 403 and zero DB queries", async () => {
      const { req, res } = createMockReqRes({ employeeId: "100" }, { id: 7, role: "DOCTOR", employee_id: 100 });

      await getShiftHistory(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });
  });

  describe("Task 3.4.5.5.2: Shared Employee-Row Locking Protocol in Shift Assignments", () => {
    it("assignShift acquires employee row lock with FOR UPDATE inside transaction", async () => {
      const req = {
        body: {
          employee_id: 10,
          shift_id: 2,
          effective_from: "2026-11-20",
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
        .mockResolvedValueOnce({ rows: [{ id: 10, status: "ACTIVE" }], rowCount: 1 }) // SELECT id, status FROM employees WHERE id = $1 FOR UPDATE
        .mockResolvedValueOnce({ rows: [{ id: 2 }], rowCount: 1 }) // SELECT id FROM shifts WHERE id = $1
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // SELECT existing assignments FOR UPDATE
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // SELECT affected payroll lock_periods
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // SELECT finalized payroll check
        .mockResolvedValueOnce({ rows: [{ id: 1, employee_id: 10, shift_id: 2, effective_from: "2026-11-20", effective_to: null }], rowCount: 1 }) // INSERT
        .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE employees SET shift_id
        .mockResolvedValueOnce({}) // INSERT INTO audit_logs
        .mockResolvedValueOnce({}); // COMMIT

      await assignShift(req, res);

      expect(res.status).toHaveBeenCalledWith(201);

      const calls = mockClientQuery.mock.calls;
      expect(calls[0][0]).toBe("BEGIN");
      expect(calls[1][0]).toContain("SELECT id, status\n        FROM employees\n        WHERE id = $1\n        FOR UPDATE");
      expect(calls[1][1]).toEqual([10]);
      expect(calls[calls.length - 1][0]).toBe("COMMIT");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });
  });
});
