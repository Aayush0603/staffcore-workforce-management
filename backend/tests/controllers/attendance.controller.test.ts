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
  mockResolveEmployeeShift,
  mockResolveEmployeeShiftWithClient,
  mockCalculateAttendance,
} = vi.hoisted(() => ({
  mockPoolQuery: vi.fn(),
  mockPoolConnect: vi.fn(),
  mockClientQuery: vi.fn(),
  mockClientRelease: vi.fn(),
  mockResolveEmployeeShift: vi.fn(),
  mockResolveEmployeeShiftWithClient: vi.fn(),
  mockCalculateAttendance: vi.fn(),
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

vi.mock("../../src/services/attendanceMachine/shiftResolution.service", () => ({
  resolveEmployeeShift: mockResolveEmployeeShift,
  resolveEmployeeShiftWithClient: mockResolveEmployeeShiftWithClient,
}));

vi.mock("../../src/services/payrollLock.service", () => ({
  lockAndCheckFinalizedPayroll: vi.fn().mockResolvedValue(null),
  parseBusinessDatePeriod: vi.fn(() => ({ year: 2026, month: 12, lockPeriod: 202612 })),
}));

vi.mock("../../src/services/attendance/attendanceCalculation.service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/services/attendance/attendanceCalculation.service")>();
  return {
    ...actual,
    calculateAttendance: mockCalculateAttendance,
  };
});

vi.stubEnv("JWT_SECRET", "vitest-only-test-secret-not-for-production");

let checkIn: typeof import("../../src/controllers/attendance.controller").checkIn;
let checkOut: typeof import("../../src/controllers/attendance.controller").checkOut;
let getAttendance: typeof import("../../src/controllers/attendance.controller").getAttendance;
let getMonthlyAttendance: typeof import("../../src/controllers/attendance.controller").getMonthlyAttendance;
let getAttendanceDashboard: typeof import("../../src/controllers/attendance.controller").getAttendanceDashboard;
let updateAttendance: typeof import("../../src/controllers/attendance.controller").updateAttendance;
let clearAttendanceOverride: typeof import("../../src/controllers/attendance.controller").clearAttendanceOverride;
let attendanceRoutes: typeof import("../../src/routes/attendance.routes").default;
let authorizeRoles: typeof import("../../src/middleware/role.middleware").authorizeRoles;

function createMockReqRes(
  body: Record<string, unknown> = {},
  user?: { id?: number; username?: string; role?: string; employee_id?: any },
  query: Record<string, unknown> = {},
  params: Record<string, unknown> = {},
) {
  const req = {
    body,
    user,
    query,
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
  const controller = await import("../../src/controllers/attendance.controller");
  checkIn = controller.checkIn;
  checkOut = controller.checkOut;
  getAttendance = controller.getAttendance;
  getMonthlyAttendance = controller.getMonthlyAttendance;
  getAttendanceDashboard = controller.getAttendanceDashboard;
  updateAttendance = controller.updateAttendance;
  clearAttendanceOverride = controller.clearAttendanceOverride;

  const routes = await import("../../src/routes/attendance.routes");
  attendanceRoutes = routes.default;

  const roleMiddleware = await import("../../src/middleware/role.middleware");
  authorizeRoles = roleMiddleware.authorizeRoles;
});

describe("Task 3.4.2: Attendance Authorization & Ownership Security", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("PUT /api/attendance/:id Route Protection", () => {
    it("configures authorizeRoles('ADMIN') on the PUT /:id route", () => {
      const putRoute = attendanceRoutes.stack.find(
        (layer: any) => layer.route && layer.route.path === "/:id" && layer.route.methods.put,
      );

      expect(putRoute).toBeDefined();
      const routeHandlers = putRoute?.route?.stack || [];
      // Handlers: authenticateToken, authorizeRoles("ADMIN"), updateAttendance
      expect(routeHandlers.length).toBe(3);
      expect(routeHandlers[0].handle.name).toBe("authenticateToken");
      expect(routeHandlers[2].handle.name).toBe("updateAttendance");

      // Verify routeHandlers[1] is indeed the authorizeRoles guard
      const routeGuard = routeHandlers[1].handle;
      const { req: empReq, res: empRes, next: empNext } = createMockReqRes({}, {
        id: 10,
        username: "emp1",
        role: "EMPLOYEE",
        employee_id: 100,
      });
      routeGuard(empReq, empRes, empNext);
      expect(empRes.status).toHaveBeenCalledWith(403);
      expect(empNext).not.toHaveBeenCalled();

      const { req: adminReq, res: adminRes, next: adminNext } = createMockReqRes({}, {
        id: 1,
        username: "admin1",
        role: "ADMIN",
        employee_id: null,
      });
      routeGuard(adminReq, adminRes, adminNext);
      expect(adminNext).toHaveBeenCalledTimes(1);
    });

    it("rejects EMPLOYEE role with HTTP 403 on admin-only route", () => {
      const adminGuard = authorizeRoles("ADMIN");
      const { req, res, next } = createMockReqRes({}, {
        id: 10,
        username: "emp1",
        role: "EMPLOYEE",
        employee_id: 100,
      });

      adminGuard(req, res, next);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden",
      });
      expect(next).not.toHaveBeenCalled();
    });

    it("rejects unauthenticated request with HTTP 401 on admin-only route", () => {
      const adminGuard = authorizeRoles("ADMIN");
      const { req, res, next } = createMockReqRes({});

      adminGuard(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Unauthorized",
      });
      expect(next).not.toHaveBeenCalled();
    });

    it("allows ADMIN role to pass through to the next handler", () => {
      const adminGuard = authorizeRoles("ADMIN");
      const { req, res, next } = createMockReqRes({}, {
        id: 1,
        username: "admin1",
        role: "ADMIN",
        employee_id: null,
      });

      adminGuard(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(res.status).not.toHaveBeenCalled();
    });
  });

  describe("POST /api/attendance/check-in ADMIN-Only Authorization", () => {
    it("rejects EMPLOYEE attempting to check in for another employee with HTTP 403", async () => {
      const { req, res } = createMockReqRes(
        { employee_id: 200 },
        { id: 5, username: "emp1", role: "EMPLOYEE", employee_id: 100 },
      );

      await checkIn(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects EMPLOYEE with null employee_id (orphan user) with HTTP 403", async () => {
      const { req, res } = createMockReqRes(
        { employee_id: 100 },
        { id: 6, username: "orphan_user", role: "EMPLOYEE", employee_id: null },
      );

      await checkIn(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects EMPLOYEE attempting to check in for their own employee_id with HTTP 403", async () => {
      const { req, res } = createMockReqRes(
        { employee_id: 100 },
        { id: 5, username: "emp1", role: "EMPLOYEE", employee_id: 100 },
      );

      await checkIn(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("allows ADMIN to check in for any employee_id", async () => {
      const { req, res } = createMockReqRes(
        { employee_id: 200 },
        { id: 1, username: "admin", role: "ADMIN", employee_id: null },
      );

      mockPoolQuery
        .mockResolvedValueOnce({ rows: [{ attendance_date: "2026-11-20" }] }) // CURRENT_DATE
        .mockResolvedValueOnce({ rows: [{ id: 200 }] }) // employee lookup
        .mockResolvedValueOnce({ rows: [] }) // existing attendance lookup
        .mockResolvedValueOnce({ rows: [] }) // finalized payroll check
        .mockResolvedValueOnce({
          rows: [{ id: 2, employee_id: 200, attendance_date: "2026-11-20", check_in: "2026-11-20T09:00:00Z" }],
        }); // INSERT RETURNING

      await checkIn(req, res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: expect.objectContaining({ id: 2, employee_id: 200 }),
      });
    });

    it("rejects unsupported role such as DOCTOR with HTTP 403 on check-in", async () => {
      const { req, res } = createMockReqRes(
        { employee_id: 100 },
        { id: 7, username: "doc1", role: "DOCTOR", employee_id: 100 },
      );

      await checkIn(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects missing or undefined role with HTTP 403 on check-in", async () => {
      const { req, res } = createMockReqRes(
        { employee_id: 100 },
        { id: 8, username: "norole", role: undefined as any, employee_id: 100 },
      );

      await checkIn(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects malformed employee_id for EMPLOYEE with HTTP 403 on check-in", async () => {
      const { req, res } = createMockReqRes(
        { employee_id: "invalid-id" },
        { id: 5, username: "emp1", role: "EMPLOYEE", employee_id: 100 },
      );

      await checkIn(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });
  });

  describe("POST /api/attendance/check-out ADMIN-Only Authorization", () => {
    it("rejects EMPLOYEE attempting to check out for another employee with HTTP 403", async () => {
      const { req, res } = createMockReqRes(
        { employee_id: 200 },
        { id: 5, username: "emp1", role: "EMPLOYEE", employee_id: 100 },
      );

      await checkOut(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects EMPLOYEE with null employee_id (orphan user) with HTTP 403", async () => {
      const { req, res } = createMockReqRes(
        { employee_id: 100 },
        { id: 6, username: "orphan_user", role: "EMPLOYEE", employee_id: null },
      );

      await checkOut(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects EMPLOYEE attempting to check out for their own employee_id with HTTP 403", async () => {
      const { req, res } = createMockReqRes(
        { employee_id: 100 },
        { id: 5, username: "emp1", role: "EMPLOYEE", employee_id: 100 },
      );

      await checkOut(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("allows ADMIN to check out for any employee_id", async () => {
      const { req, res } = createMockReqRes(
        { employee_id: 200 },
        { id: 1, username: "admin", role: "ADMIN", employee_id: null },
      );

      mockPoolQuery
        .mockResolvedValueOnce({ rows: [{ attendance_date: "2026-11-20" }] }) // CURRENT_DATE
        .mockResolvedValueOnce({
          rows: [{
            id: 2,
            employee_id: 200,
            attendance_date: "2026-11-20",
            check_in: "2026-11-20T09:00:00Z",
            check_out: null,
          }],
        });

      mockResolveEmployeeShift.mockResolvedValueOnce({
        status: "RESOLVED",
        shift: {
          id: 1,
          start_time: "09:00:00",
          end_time: "17:00:00",
          work_hours: 8,
          half_day_hours: 4,
          grace_period: 15,
        },
      });

      mockCalculateAttendance.mockReturnValueOnce({
        status: "PRESENT",
        total_hours: 8,
        overtime_hours: 0,
        late_by: 0,
        early_leaving_by: 0,
        check_out_time: "2026-11-20T17:00:00Z",
      });

      mockPoolQuery
        .mockResolvedValueOnce({ rows: [] }) // finalized payroll check
        .mockResolvedValueOnce({
          rows: [{
            id: 2,
            employee_id: 200,
            attendance_date: "2026-11-20",
            check_in: "2026-11-20T09:00:00Z",
            check_out: "2026-11-20T17:00:00Z",
            status: "PRESENT",
          }],
        });

      await checkOut(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: expect.objectContaining({ id: 2, status: "PRESENT" }),
      });
    });

    it("rejects unsupported role such as DOCTOR with HTTP 403 on check-out", async () => {
      const { req, res } = createMockReqRes(
        { employee_id: 100 },
        { id: 7, username: "doc1", role: "DOCTOR", employee_id: 100 },
      );

      await checkOut(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects missing or undefined role with HTTP 403 on check-out", async () => {
      const { req, res } = createMockReqRes(
        { employee_id: 100 },
        { id: 8, username: "norole", role: undefined as any, employee_id: 100 },
      );

      await checkOut(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects malformed employee_id for EMPLOYEE with HTTP 403 on check-out", async () => {
      const { req, res } = createMockReqRes(
        { employee_id: "invalid-id" },
        { id: 5, username: "emp1", role: "EMPLOYEE", employee_id: 100 },
      );

      await checkOut(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });
  });

  describe("Mutation Query Guard on Rejections", () => {
    it("ensures neither INSERT nor UPDATE query is ever executed when check-in is rejected", async () => {
      const { req, res } = createMockReqRes(
        { employee_id: 999 },
        { id: 5, username: "emp1", role: "EMPLOYEE", employee_id: 100 },
      );

      await checkIn(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      for (const call of mockPoolQuery.mock.calls) {
        const queryText = String(call[0]).toUpperCase();
        expect(queryText).not.toContain("INSERT INTO ATTENDANCE");
        expect(queryText).not.toContain("UPDATE ATTENDANCE");
      }
    });

    it("ensures neither INSERT nor UPDATE query is ever executed when check-out is rejected", async () => {
      const { req, res } = createMockReqRes(
        { employee_id: 999 },
        { id: 5, username: "emp1", role: "EMPLOYEE", employee_id: 100 },
      );

      await checkOut(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      for (const call of mockPoolQuery.mock.calls) {
        const queryText = String(call[0]).toUpperCase();
        expect(queryText).not.toContain("INSERT INTO ATTENDANCE");
        expect(queryText).not.toContain("UPDATE ATTENDANCE");
      }
    });

    it("ensures zero database queries when unsupported role is rejected on check-in", async () => {
      const { req, res } = createMockReqRes(
        { employee_id: 100 },
        { id: 9, username: "nurse1", role: "NURSE", employee_id: 100 },
      );

      await checkIn(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("ensures zero database queries when missing role is rejected on check-in", async () => {
      const { req, res } = createMockReqRes(
        { employee_id: 100 },
        { id: 9, username: "norole", role: "" as any, employee_id: 100 },
      );

      await checkIn(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("ensures zero database queries when unsupported role is rejected on check-out", async () => {
      const { req, res } = createMockReqRes(
        { employee_id: 100 },
        { id: 9, username: "nurse1", role: "NURSE", employee_id: 100 },
      );

      await checkOut(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("ensures zero database queries when missing role is rejected on check-out", async () => {
      const { req, res } = createMockReqRes(
        { employee_id: 100 },
        { id: 9, username: "norole", role: "" as any, employee_id: 100 },
      );

      await checkOut(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });
  });

  describe("Task 3.4.3.2: GET /api/attendance Data Scoping", () => {
    it("allows ADMIN to retrieve hospital-wide daily attendance", async () => {
      const { req, res } = createMockReqRes({}, { id: 1, username: "admin", role: "ADMIN", employee_id: null });

      mockPoolQuery.mockResolvedValueOnce({
        rows: [
          { id: 1, attendance_date: "2026-11-20", employee_code: "EMP001", full_name: "Alice" },
          { id: 2, attendance_date: "2026-11-20", employee_code: "EMP002", full_name: "Bob" },
        ],
      });

      await getAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        count: 2,
        data: expect.arrayContaining([
          expect.objectContaining({ employee_code: "EMP001" }),
          expect.objectContaining({ employee_code: "EMP002" }),
        ]),
      });

      // Verify the query did not scope to a single employee
      const queryCall = mockPoolQuery.mock.calls[0];
      expect(queryCall[0]).not.toContain("WHERE a.employee_id = $1");
      expect(queryCall[1]).toBeUndefined();

      // Verify ADMIN query includes override metadata, shadow columns, and conflict diagnostics
      expect(queryCall[0]).toContain("a.is_manual_override");
      expect(queryCall[0]).toContain("a.override_reason");
      expect(queryCall[0]).toContain("a.has_machine_conflict");
      expect(queryCall[0]).toContain("a.conflict_details");
      expect(queryCall[0]).toContain("a.machine_status");
      expect(queryCall[0]).toContain("a.machine_total_hours");
      expect(queryCall[0]).toContain("a.machine_check_in::text AS machine_check_in");
      expect(queryCall[0]).toContain("a.machine_check_out::text AS machine_check_out");
    });

    it("rejects EMPLOYEE role on daily attendance with HTTP 403 and zero DB queries", async () => {
      const { req, res } = createMockReqRes({}, { id: 5, username: "emp1", role: "EMPLOYEE", employee_id: 100 });

      await getAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects EMPLOYEE with query parameters on daily attendance with HTTP 403", async () => {
      const { req, res } = createMockReqRes(
        {},
        { id: 5, username: "emp1", role: "EMPLOYEE", employee_id: 100 },
        { employee_id: "999" },
      );

      await getAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects EMPLOYEE with null or missing employee_id with HTTP 403 and zero DB queries", async () => {
      const { req, res } = createMockReqRes({}, { id: 6, username: "orphan", role: "EMPLOYEE", employee_id: null });

      await getAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it.each([0, -1, -100, 1.5, NaN, Infinity, "invalid", "", "0", "-5", Number.MAX_SAFE_INTEGER + 10])(
      "rejects EMPLOYEE with invalid/unsafe employee_id (%s) with HTTP 403",
      async (invalidId) => {
        const { req, res } = createMockReqRes({}, { id: 6, username: "bad_id", role: "EMPLOYEE", employee_id: invalidId });

        await getAttendance(req, res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json).toHaveBeenCalledWith({
          success: false,
          message: "Forbidden: Insufficient privileges",
        });
        expect(mockPoolQuery).not.toHaveBeenCalled();
      },
    );

    it("rejects unsupported role such as DOCTOR on daily attendance with HTTP 403", async () => {
      const { req, res } = createMockReqRes({}, { id: 7, username: "doc", role: "DOCTOR", employee_id: 100 });

      await getAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects missing or undefined role on daily attendance with HTTP 403", async () => {
      const { req, res } = createMockReqRes({}, { id: 8, username: "norole", role: undefined, employee_id: 100 });

      await getAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Missing role",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });
  });

  describe("Task 3.4.3.2: GET /api/attendance/monthly Data Scoping", () => {
    it("allows ADMIN to retrieve hospital-wide monthly attendance matrix", async () => {
      const { req, res } = createMockReqRes(
        {},
        { id: 1, username: "admin", role: "ADMIN", employee_id: null },
        { month: "11", year: "2026" },
      );

      mockPoolQuery.mockResolvedValueOnce({
        rows: [
          {
            id: 1,
            employee_id: 101,
            employee_code: "EMP101",
            full_name: "Alice",
            designation: "Nurse",
            attendance_date: "2026-11-01",
            status: "PRESENT",
          },
          {
            id: 2,
            employee_id: 102,
            employee_code: "EMP102",
            full_name: "Bob",
            designation: "Technician",
            attendance_date: "2026-11-01",
            status: "PRESENT",
          },
        ],
      });

      await getMonthlyAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: expect.arrayContaining([
          expect.objectContaining({ employee_id: 101, employee_code: "EMP101" }),
          expect.objectContaining({ employee_id: 102, employee_code: "EMP102" }),
        ]),
      });

      const queryCall = mockPoolQuery.mock.calls[0];
      expect(queryCall[1]).toEqual([11, 2026]); // Month and year only; no employee restriction
      expect(queryCall[0]).not.toContain("e.id = $3");
    });

    it("rejects EMPLOYEE role on monthly attendance with HTTP 403 and zero DB queries", async () => {
      const { req, res } = createMockReqRes(
        {},
        { id: 5, username: "emp1", role: "EMPLOYEE", employee_id: 100 },
        { month: "11", year: "2026" },
      );

      await getMonthlyAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects EMPLOYEE with query parameters on monthly attendance with HTTP 403", async () => {
      const { req, res } = createMockReqRes(
        {},
        { id: 5, username: "emp1", role: "EMPLOYEE", employee_id: 100 },
        { month: "11", year: "2026", employee_id: "999" },
      );

      await getMonthlyAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects EMPLOYEE with missing/null employee_id on monthly attendance with HTTP 403 and zero DB queries", async () => {
      const { req, res } = createMockReqRes(
        {},
        { id: 6, username: "orphan", role: "EMPLOYEE", employee_id: null },
        { month: "11", year: "2026" },
      );

      await getMonthlyAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects unsupported role on monthly attendance with HTTP 403 and zero DB queries", async () => {
      const { req, res } = createMockReqRes(
        {},
        { id: 7, username: "doc", role: "DOCTOR", employee_id: 100 },
        { month: "11", year: "2026" },
      );

      await getMonthlyAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects missing role on monthly attendance with HTTP 403 and zero DB queries", async () => {
      const { req, res } = createMockReqRes(
        {},
        { id: 8, username: "norole", role: undefined, employee_id: 100 },
        { month: "11", year: "2026" },
      );

      await getMonthlyAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects invalid month or year for authenticated user with HTTP 400", async () => {
      const { req, res } = createMockReqRes(
        {},
        { id: 1, username: "admin", role: "ADMIN", employee_id: null },
        { month: "13", year: "2026" },
      );

      await getMonthlyAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Invalid month or year",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });
  });

  describe("Task 3.4.3.2: GET /api/attendance/dashboard Protection", () => {
    it("configures authorizeRoles('ADMIN') on GET /dashboard route stack", () => {
      const dashboardRoute = attendanceRoutes.stack.find(
        (layer: any) => layer.route && layer.route.path === "/dashboard" && layer.route.methods.get,
      );

      expect(dashboardRoute).toBeDefined();
      const routeHandlers = dashboardRoute?.route?.stack || [];
      // Handlers: authenticateToken, authorizeRoles("ADMIN"), getAttendanceDashboard
      expect(routeHandlers.length).toBe(3);
      expect(routeHandlers[0].handle.name).toBe("authenticateToken");
      expect(routeHandlers[2].handle.name).toBe("getAttendanceDashboard");

      // Verify routeHandlers[1] is authorizeRoles("ADMIN")
      const routeGuard = routeHandlers[1].handle;
      const { req: empReq, res: empRes, next: empNext } = createMockReqRes({}, {
        id: 10,
        username: "emp1",
        role: "EMPLOYEE",
        employee_id: 100,
      });
      routeGuard(empReq, empRes, empNext);
      expect(empRes.status).toHaveBeenCalledWith(403);
      expect(empNext).not.toHaveBeenCalled();

      const { req: adminReq, res: adminRes, next: adminNext } = createMockReqRes({}, {
        id: 1,
        username: "admin1",
        role: "ADMIN",
        employee_id: null,
      });
      routeGuard(adminReq, adminRes, adminNext);
      expect(adminNext).toHaveBeenCalledTimes(1);
    });

    it("rejects EMPLOYEE role with HTTP 403 and zero DB queries in dashboard controller", async () => {
      const { req, res } = createMockReqRes({}, { id: 5, username: "emp1", role: "EMPLOYEE", employee_id: 100 });

      await getAttendanceDashboard(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects unsupported role with HTTP 403 and zero DB queries in dashboard controller", async () => {
      const { req, res } = createMockReqRes({}, { id: 7, username: "doc", role: "DOCTOR", employee_id: 100 });

      await getAttendanceDashboard(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("allows ADMIN role to retrieve hospital-wide attendance dashboard metrics", async () => {
      const { req, res } = createMockReqRes({}, { id: 1, username: "admin", role: "ADMIN", employee_id: null });

      mockPoolQuery.mockResolvedValueOnce({
        rows: [
          { present: "12", absent: "3", half_day: "1", paid_leave: "0", unmarked: "2" },
        ],
      });

      await getAttendanceDashboard(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: expect.objectContaining({
          present: "12",
          absent: "3",
        }),
      });
      expect(mockPoolQuery).toHaveBeenCalledTimes(1);
    });
  });

  describe("Task 3.4.5.3: Transactional Manual Attendance Override", () => {
    const validBody = {
      status: "PRESENT",
      remarks: "Approved manual correction",
      overtime_hours: 2,
      fine_minutes: 0,
      override_reason: "Emergency shift coverage approved by HR director",
    };

    const adminUser = {
      id: 1,
      username: "admin1",
      role: "ADMIN",
      employee_id: null,
    };

    const sampleExistingRow = {
      id: 42,
      employee_id: 101,
      attendance_date: "2026-11-20",
      status: "ABSENT",
      remarks: "Unmarked originally",
      overtime_hours: "0.00",
      fine_minutes: 0,
      is_manual_override: false,
      override_user_id: null,
      override_at: null,
      override_reason: null,
      machine_status: "ABSENT",
      machine_total_hours: "0.00",
      machine_overtime_hours: "0.00",
      machine_check_in: null,
      machine_check_out: null,
      has_machine_conflict: false,
      conflict_details: null,
    };

    const sampleUpdatedRow = {
      ...sampleExistingRow,
      status: "PRESENT",
      remarks: "Approved manual correction",
      overtime_hours: "2.00",
      fine_minutes: 0,
      is_manual_override: true,
      override_user_id: 1,
      override_at: new Date(),
      override_reason: "Emergency shift coverage approved by HR director",
      updated_at: new Date(),
    };

    beforeEach(() => {
      mockPoolConnect.mockResolvedValue(mockClient);
      mockClientQuery.mockReset();
    });

    it("rejects EMPLOYEE role with HTTP 403 and zero DB queries", async () => {
      const { req, res } = createMockReqRes(
        validBody,
        { id: 10, username: "emp1", role: "EMPLOYEE", employee_id: 100 },
        {},
        { id: "42" }
      );

      await updateAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ success: false, message: expect.stringMatching(/admin/i) })
      );
      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it("rejects missing or invalid authenticated user ID with HTTP 401", async () => {
      const { req, res } = createMockReqRes(
        validBody,
        { username: "adminNoId", role: "ADMIN" },
        {},
        { id: "42" }
      );

      await updateAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it("rejects missing override_reason with HTTP 400", async () => {
      const { override_reason, ...noReasonBody } = validBody;
      const { req, res } = createMockReqRes(noReasonBody, adminUser, {}, { id: "42" });

      await updateAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ success: false, message: expect.stringMatching(/reason/i) })
      );
      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it("rejects whitespace-only override_reason with HTTP 400", async () => {
      const { req, res } = createMockReqRes(
        { ...validBody, override_reason: "    " },
        adminUser,
        {},
        { id: "42" }
      );

      await updateAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it("rejects override_reason exceeding 500 characters with HTTP 400", async () => {
      const { req, res } = createMockReqRes(
        { ...validBody, override_reason: "X".repeat(501) },
        adminUser,
        {},
        { id: "42" }
      );

      await updateAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ success: false, message: expect.stringMatching(/500/i) })
      );
      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it("ignores client-supplied user_id in body and strictly attributes override_user_id to req.user.id", async () => {
      const { req, res } = createMockReqRes(
        { ...validBody, user_id: 999, override_user_id: 888 },
        adminUser,
        {},
        { id: "42" }
      );

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [sampleExistingRow], rowCount: 1 }) // SELECT ... FOR UPDATE
        .mockResolvedValueOnce({ rows: [sampleUpdatedRow], rowCount: 1 }) // UPDATE
        .mockResolvedValueOnce({ rowCount: 1 }) // audit INSERT
        .mockResolvedValueOnce({}); // COMMIT

      await updateAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(200);

      const updateCall = mockClientQuery.mock.calls.find((call) =>
        call[0].includes("UPDATE attendance")
      );
      expect(updateCall).toBeDefined();
      expect(updateCall[0]).not.toContain("fine_minutes");
      expect(updateCall[1][3]).toBe(1); // req.user.id, not 999 or 888
    });

    it("locks the row using SELECT ... FOR UPDATE in the transaction", async () => {
      const { req, res } = createMockReqRes(validBody, adminUser, {}, { id: "42" });

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [sampleExistingRow], rowCount: 1 }) // SELECT FOR UPDATE
        .mockResolvedValueOnce({ rows: [sampleUpdatedRow], rowCount: 1 }) // UPDATE
        .mockResolvedValueOnce({ rowCount: 1 }) // audit INSERT
        .mockResolvedValueOnce({}); // COMMIT

      await updateAttendance(req, res);

      const selectCall = mockClientQuery.mock.calls.find((call) =>
        call[0].includes("SELECT") && call[0].includes("FOR UPDATE")
      );
      expect(selectCall).toBeDefined();
      expect(selectCall[1]).toEqual([42]);
    });

    it("sets is_manual_override = TRUE, override_user_id, override_at, override_reason, and updated_at", async () => {
      const { req, res } = createMockReqRes(
        { ...validBody, override_reason: "   Manual duty adjustment   " },
        adminUser,
        {},
        { id: "42" }
      );

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [sampleExistingRow], rowCount: 1 }) // SELECT FOR UPDATE
        .mockResolvedValueOnce({ rows: [sampleUpdatedRow], rowCount: 1 }) // UPDATE
        .mockResolvedValueOnce({ rowCount: 1 }) // audit INSERT
        .mockResolvedValueOnce({}); // COMMIT

      await updateAttendance(req, res);

      const updateCall = mockClientQuery.mock.calls.find((call) =>
        call[0].includes("UPDATE attendance")
      );
      const [sql, values] = updateCall;

      expect(sql).toContain("is_manual_override = TRUE");
      expect(sql).toContain("override_user_id = $4");
      expect(sql).toContain("override_at = NOW()");
      expect(sql).toContain("override_reason = $5");
      expect(sql).toContain("updated_at = NOW()");
      expect(sql).not.toContain("fine_minutes");

      expect(values[3]).toBe(adminUser.id);
      expect(values[4]).toBe("Manual duty adjustment");
      expect(values[5]).toBe(42);
    });

    it("does not overwrite machine_* shadow fields or clear machine conflict flags", async () => {
      const { req, res } = createMockReqRes(validBody, adminUser, {}, { id: "42" });

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [sampleExistingRow], rowCount: 1 }) // SELECT FOR UPDATE
        .mockResolvedValueOnce({ rows: [sampleUpdatedRow], rowCount: 1 }) // UPDATE
        .mockResolvedValueOnce({ rowCount: 1 }) // audit INSERT
        .mockResolvedValueOnce({}); // COMMIT

      await updateAttendance(req, res);

      const updateCall = mockClientQuery.mock.calls.find((call) =>
        call[0].includes("UPDATE attendance")
      );
      const [sql] = updateCall;

      expect(sql).not.toContain("machine_status =");
      expect(sql).not.toContain("machine_total_hours =");
      expect(sql).not.toContain("machine_check_in =");
      expect(sql).not.toContain("machine_check_out =");
      expect(sql).not.toContain("has_machine_conflict =");
      expect(sql).not.toContain("conflict_details =");
    });

    it("records audit log with ATTENDANCE_MANUAL_OVERRIDE on the same client", async () => {
      const { req, res } = createMockReqRes(validBody, adminUser, {}, { id: "42" });

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [sampleExistingRow], rowCount: 1 }) // SELECT FOR UPDATE
        .mockResolvedValueOnce({ rows: [sampleUpdatedRow], rowCount: 1 }) // UPDATE
        .mockResolvedValueOnce({ rowCount: 1 }) // audit INSERT
        .mockResolvedValueOnce({}); // COMMIT

      await updateAttendance(req, res);

      const auditCall = mockClientQuery.mock.calls.find((call) =>
        call[0].includes("INSERT INTO audit_logs")
      );
      expect(auditCall).toBeDefined();
      const [, values] = auditCall;
      expect(values[0]).toBe(adminUser.id);
      expect(values[1]).toBe("ATTENDANCE_MANUAL_OVERRIDE");
      expect(values[2]).toBe("ATTENDANCE");
      expect(values[3]).toBe(42);

      const parsedDetails = JSON.parse(values[4]);
      expect(parsedDetails.attendance_id).toBe(42);
      expect(parsedDetails.previous.status).toBe("ABSENT");
      expect(parsedDetails.updated.status).toBe("PRESENT");
      expect(parsedDetails.override_reason).toBe(validBody.override_reason);
    });

    it("rolls back the transaction and returns HTTP 500 when audit insertion fails", async () => {
      const { req, res } = createMockReqRes(validBody, adminUser, {}, { id: "42" });

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [sampleExistingRow], rowCount: 1 }) // SELECT FOR UPDATE
        .mockResolvedValueOnce({ rows: [sampleUpdatedRow], rowCount: 1 }) // UPDATE
        .mockRejectedValueOnce(new Error("Audit insertion simulated failure"));

      await updateAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ success: false, message: "Attendance update failed" })
      );

      const rollbackCall = mockClientQuery.mock.calls.find((call) =>
        call[0] === "ROLLBACK"
      );
      expect(rollbackCall).toBeDefined();

      const commitCall = mockClientQuery.mock.calls.find((call) =>
        call[0] === "COMMIT"
      );
      expect(commitCall).toBeUndefined();
    });

    it("rolls back the transaction and returns HTTP 500 when UPDATE fails", async () => {
      const { req, res } = createMockReqRes(validBody, adminUser, {}, { id: "42" });

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [sampleExistingRow], rowCount: 1 }) // SELECT FOR UPDATE
        .mockRejectedValueOnce(new Error("DB constraint violation"));

      await updateAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("rolls back and returns HTTP 404 when attendance record does not exist", async () => {
      const { req, res } = createMockReqRes(validBody, adminUser, {}, { id: "9999" });

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }); // SELECT returns empty

      await updateAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ success: false, message: "Attendance record not found" })
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("always releases client in finally block on success and failure", async () => {
      const { req, res } = createMockReqRes(validBody, adminUser, {}, { id: "42" });

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [sampleExistingRow], rowCount: 1 }) // SELECT FOR UPDATE
        .mockResolvedValueOnce({ rows: [sampleUpdatedRow], rowCount: 1 }) // UPDATE
        .mockResolvedValueOnce({ rowCount: 1 }) // audit INSERT
        .mockResolvedValueOnce({}); // COMMIT

      await updateAttendance(req, res);
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("only returns HTTP 200 after COMMIT resolves", async () => {
      const { req, res } = createMockReqRes(validBody, adminUser, {}, { id: "42" });

      let commitDone = false;
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [sampleExistingRow], rowCount: 1 }) // SELECT
        .mockResolvedValueOnce({ rows: [sampleUpdatedRow], rowCount: 1 }) // UPDATE
        .mockResolvedValueOnce({ rowCount: 1 }) // audit
        .mockImplementationOnce(async (sql: string) => {
          if (sql === "COMMIT") {
            commitDone = true;
            return {};
          }
          return {};
        });

      (res.status as any).mockImplementation((code: number) => {
        expect(commitDone).toBe(true);
        return res;
      });

      await updateAttendance(req, res);
      expect(res.status).toHaveBeenCalledWith(200);
    });

    it("preserves validation for invalid status, negative overtime, and invalid ID, while ignoring fine_minutes", async () => {
      const { req: req1, res: res1 } = createMockReqRes(
        { ...validBody, status: "INVALID_STATUS" },
        adminUser,
        {},
        { id: "42" }
      );
      await updateAttendance(req1, res1);
      expect(res1.status).toHaveBeenCalledWith(400);

      const { req: req2, res: res2 } = createMockReqRes(
        { ...validBody, overtime_hours: -1 },
        adminUser,
        {},
        { id: "42" }
      );
      await updateAttendance(req2, res2);
      expect(res2.status).toHaveBeenCalledWith(400);

      const { req: req4, res: res4 } = createMockReqRes(
        validBody,
        adminUser,
        {},
        { id: "not-a-number" }
      );
      await updateAttendance(req4, res4);
      expect(res4.status).toHaveBeenCalledWith(400);

      expect(mockPoolConnect).not.toHaveBeenCalled();

      // Passing fine_minutes in body does not fail or modify fine_minutes in DB
      const { req: req5, res: res5 } = createMockReqRes(
        { ...validBody, fine_minutes: 45 },
        adminUser,
        {},
        { id: "42" }
      );
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [{ ...sampleExistingRow, fine_minutes: 15 }], rowCount: 1 }) // SELECT FOR UPDATE
        .mockResolvedValueOnce({ rows: [{ ...sampleUpdatedRow, fine_minutes: 15 }], rowCount: 1 }) // UPDATE
        .mockResolvedValueOnce({ rowCount: 1 }) // audit
        .mockResolvedValueOnce({}); // COMMIT
      await updateAttendance(req5, res5);
      expect(res5.status).toHaveBeenCalledWith(200);
      const updateCall = mockClientQuery.mock.calls.find((call) => call[0].includes("UPDATE attendance"));
      expect(updateCall[0]).not.toContain("fine_minutes");
    });

    it("successfully applies correction when optional remarks is omitted (treated as null)", async () => {
      const { remarks, ...bodyWithoutRemarks } = validBody;
      const { req, res } = createMockReqRes(bodyWithoutRemarks, adminUser, {}, { id: "42" });

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [sampleExistingRow], rowCount: 1 }) // SELECT
        .mockResolvedValueOnce({ rows: [sampleUpdatedRow], rowCount: 1 }) // UPDATE
        .mockResolvedValueOnce({ rowCount: 1 }) // audit
        .mockResolvedValueOnce({}); // COMMIT

      await updateAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      const updateCall = mockClientQuery.mock.calls.find((call) =>
        call[0].includes("UPDATE attendance")
      );
      expect(updateCall[1][1]).toBeNull();
    });
  });

  describe("Task 3.4.5.5.2: POST /api/attendance/:id/clear-override", () => {
    const adminUser = { id: 1, username: "admin", role: "ADMIN" };
    const employeeUser = { id: 2, username: "emp", role: "EMPLOYEE", employee_id: 10 };

    const validClearBody = {
      clear_reason: "Biometric device log audit confirms physical punch attendance.",
    };

    const validShiftResult = {
      status: "SHIFT_FOUND" as const,
      shift: {
        employeeId: 10,
        shiftId: 1,
        shiftName: "General Shift",
        startTime: "09:00:00",
        endTime: "17:00:00",
        requiredHours: 8,
      },
      message: "Shift resolved successfully.",
    };

    const sampleOverriddenRow = {
      id: 42,
      employee_id: 10,
      attendance_date: "2026-11-20",
      check_in: "2026-11-20 10:00:00",
      check_out: "2026-11-20 14:00:00",
      total_hours: "4.00",
      overtime_hours: "0.00",
      fine_minutes: 30,
      status: "HALF_DAY",
      remarks: "Prior manual HR note",
      is_manual_override: true,
      override_user_id: 1,
      override_at: "2026-11-20T09:00:00Z",
      override_reason: "Manual correction",
      machine_status: "PRESENT",
      machine_total_hours: "8.00",
      machine_overtime_hours: "0.00",
      machine_check_in: "2026-11-20 09:00:00",
      machine_check_out: "2026-11-20 17:00:00",
      has_machine_conflict: true,
      conflict_details: "Status mismatch",
    };

    const sampleRestoredRow = {
      id: 42,
      employee_id: 10,
      attendance_date: "2026-11-20",
      check_in: "2026-11-20 09:00:00",
      check_out: "2026-11-20 17:00:00",
      total_hours: "8.00",
      overtime_hours: "0.00",
      fine_minutes: 0,
      status: "PRESENT",
      remarks: "Prior manual HR note [Manual override cleared on 2026-11-20]",
      is_manual_override: false,
      override_user_id: null,
      override_at: null,
      override_reason: null,
      machine_status: "PRESENT",
      machine_total_hours: "8.00",
      machine_overtime_hours: "0.00",
      machine_check_in: "2026-11-20 09:00:00",
      machine_check_out: "2026-11-20 17:00:00",
      has_machine_conflict: false,
      conflict_details: null,
    };

    beforeEach(() => {
      mockResolveEmployeeShiftWithClient.mockResolvedValue(validShiftResult);
    });

    it("rejects unauthenticated or non-ADMIN users with HTTP 403", async () => {
      const { req, res } = createMockReqRes(validClearBody, employeeUser, {}, { id: "42" });
      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it("rejects missing or invalid administrator ID with HTTP 401", async () => {
      const { req, res } = createMockReqRes(validClearBody, { role: "ADMIN", id: undefined }, {}, { id: "42" });
      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(401);
      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it("rejects invalid attendance ID with HTTP 400", async () => {
      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "bad-id" });
      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it.each([
      ["missing", undefined],
      ["empty", ""],
      ["too short", "abc"],
      ["whitespace only", "    "],
      ["too long", "a".repeat(501)],
    ])("rejects %s clear_reason with HTTP 400", async (_, reason) => {
      const { req, res } = createMockReqRes({ clear_reason: reason }, adminUser, {}, { id: "42" });
      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it("returns HTTP 404 when attendance record does not exist", async () => {
      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }); // SELECT FOR UPDATE returns empty

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("returns HTTP 409 when attendance record does not have an active manual override", async () => {
      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [{ ...sampleOverriddenRow, is_manual_override: false }], rowCount: 1 });

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(409);
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("returns HTTP 422 when attendance record references an invalid employee ID", async () => {
      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [{ ...sampleOverriddenRow, employee_id: null }], rowCount: 1 });

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(422);
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("returns HTTP 422 when parent employee row does not exist", async () => {
      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [sampleOverriddenRow], rowCount: 1 }) // SELECT attendance FOR UPDATE
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }); // SELECT employees FOR SHARE (empty)

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(422);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining("Referenced employee record does not exist") })
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("returns HTTP 422 when shift resolution returns NO_SHIFT_ASSIGNMENT", async () => {
      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [sampleOverriddenRow], rowCount: 1 }) // SELECT attendance FOR UPDATE
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 }); // SELECT employees FOR SHARE

      mockResolveEmployeeShiftWithClient.mockResolvedValueOnce({
        status: "NO_SHIFT_ASSIGNMENT",
        shift: null,
        message: "No shift found",
      });

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(422);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining("Employee has no assigned daily duty or shift") })
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
    });

    it("returns HTTP 422 when shift resolution returns AMBIGUOUS_SHIFT_ASSIGNMENT", async () => {
      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [sampleOverriddenRow], rowCount: 1 }) // SELECT attendance FOR UPDATE
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 }); // SELECT employees FOR SHARE

      mockResolveEmployeeShiftWithClient.mockResolvedValueOnce({
        status: "AMBIGUOUS_SHIFT_ASSIGNMENT",
        shift: null,
        message: "Multiple shifts",
      });

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(422);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining("Multiple conflicting shift assignments") })
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
    });

    it("returns HTTP 422 when shift has non-positive or non-finite required hours", async () => {
      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [sampleOverriddenRow], rowCount: 1 }) // SELECT attendance FOR UPDATE
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 }); // SELECT employees FOR SHARE

      mockResolveEmployeeShiftWithClient.mockResolvedValueOnce({
        status: "SHIFT_FOUND",
        shift: { ...validShiftResult.shift, requiredHours: 0 },
        message: "Shift resolved",
      });

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(422);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining("invalid required hours") })
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
    });

    it("returns HTTP 422 when machine check-in punch is missing", async () => {
      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [{ ...sampleOverriddenRow, machine_check_in: null }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 }) // employees FOR SHARE
        .mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 }); // shifts FOR SHARE

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(422);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining("No biometric machine check-in punch exists") })
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
    });

    it("returns HTTP 422 for impossible zero-hour snapshot (machine_total_hours <= 0)", async () => {
      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [{ ...sampleOverriddenRow, machine_total_hours: "0.00" }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 });

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(422);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining("must be greater than zero") })
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
    });

    it("returns HTTP 422 for invalid machine status (e.g. PAID_LEAVE)", async () => {
      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [{ ...sampleOverriddenRow, machine_status: "PAID_LEAVE" }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 });

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(422);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining("Invalid machine status") })
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
    });

    it("returns HTTP 422 when check-in is later than check-out", async () => {
      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({
          rows: [{
            ...sampleOverriddenRow,
            machine_check_in: "2026-11-20 18:00:00",
            machine_check_out: "2026-11-20 09:00:00",
          }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 });

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(422);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining("cannot be later than check-out") })
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
    });

    it("returns HTTP 422 when machine_total_hours exceeds elapsed punch span", async () => {
      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({
          rows: [{
            ...sampleOverriddenRow,
            machine_check_in: "2026-11-20 09:00:00",
            machine_check_out: "2026-11-20 11:00:00", // 2 hour span
            machine_total_hours: "8.00", // impossible 8 hours in 2 hour span
          }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 });

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(422);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining("cannot exceed total elapsed punch span") })
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
    });

    it("returns HTTP 422 when machine shadow status disagrees with authoritative shift calculation", async () => {
      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({
          rows: [{
            ...sampleOverriddenRow,
            machine_status: "HALF_DAY", // Inconsistent: 8.00 hours on 8.00h shift must be PRESENT
            machine_total_hours: "8.00",
            machine_overtime_hours: "0.00",
          }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 });

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(422);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining("inconsistent with shift") })
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
    });

    it("returns HTTP 422 when machine shadow overtime disagrees with authoritative shift calculation", async () => {
      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({
          rows: [{
            ...sampleOverriddenRow,
            machine_status: "PRESENT",
            machine_total_hours: "8.00",
            machine_overtime_hours: "2.00", // Inconsistent: 8.00h on 8.00h shift has 0 overtime, not 2
          }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 });

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(422);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining("inconsistent with shift") })
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
    });

    it("returns HTTP 422 when resulting remarks would exceed the 2,000 character defensive limit", async () => {
      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({
          rows: [{
            ...sampleOverriddenRow,
            remarks: "X".repeat(1959), // 1959 + 1 (separator space) + 41 (notice) = 2001 > 2000
          }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 });

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(422);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining("maximum length limit of 2,000 characters") })
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
    });

    it("permits clearing when remarks are at the maximum permitted length (1958 chars + 42 = 2000)", async () => {
      const maxPermittedRemarks = "X".repeat(1958);
      const restoredWithMaxRemarks = {
        ...sampleRestoredRow,
        remarks: `${maxPermittedRemarks} [Manual override cleared on 2026-11-20]`,
      };

      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({
          rows: [{
            ...sampleOverriddenRow,
            remarks: maxPermittedRemarks,
          }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 }) // employees FOR SHARE
        .mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 }) // shifts FOR SHARE
        .mockResolvedValueOnce({ rows: [restoredWithMaxRemarks], rowCount: 1 }) // UPDATE
        .mockResolvedValueOnce({ rowCount: 1 }) // audit
        .mockResolvedValueOnce({}); // COMMIT

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ success: true })
      );
    });

    it("preserves existing remarks with leading whitespace byte-for-byte and logs exact diff in audit", async () => {
      const leadingSpaceRemarks = "   Leading whitespace HR note";
      const restoredRemarks = `${leadingSpaceRemarks} [Manual override cleared on 2026-11-20]`;

      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({
          rows: [{
            ...sampleOverriddenRow,
            remarks: leadingSpaceRemarks,
          }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ ...sampleRestoredRow, remarks: restoredRemarks }], rowCount: 1 })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce({});

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(200);

      const calls = mockClientQuery.mock.calls;
      const updateCall = calls.find((c) => c[0].includes("UPDATE attendance"));
      expect(updateCall[0]).not.toContain("trim(remarks)");
      expect(updateCall[0]).toContain("WHEN remarks IS NOT NULL AND length(remarks) > 0");
      expect(updateCall[0]).toContain("THEN remarks || ' [Manual override cleared on '");

      const auditCall = calls.find((c) => c[0].includes("INSERT INTO audit_logs"));
      const auditPayload = JSON.parse(auditCall[1][4]);
      expect(auditPayload.remarks_diff).toEqual({
        previous: leadingSpaceRemarks,
        resulting: restoredRemarks,
      });
    });

    it("preserves existing remarks with trailing whitespace byte-for-byte and logs exact diff in audit", async () => {
      const trailingSpaceRemarks = "Trailing whitespace HR note   ";
      // Concatenation: original + ' ' + notice
      const restoredRemarks = `${trailingSpaceRemarks} [Manual override cleared on 2026-11-20]`;

      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({
          rows: [{
            ...sampleOverriddenRow,
            remarks: trailingSpaceRemarks,
          }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ ...sampleRestoredRow, remarks: restoredRemarks }], rowCount: 1 })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce({});

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(200);

      const calls = mockClientQuery.mock.calls;
      const auditCall = calls.find((c) => c[0].includes("INSERT INTO audit_logs"));
      const auditPayload = JSON.parse(auditCall[1][4]);
      expect(auditPayload.remarks_diff).toEqual({
        previous: trailingSpaceRemarks,
        resulting: restoredRemarks,
      });
    });

    it("preserves existing remarks with both leading and trailing whitespace byte-for-byte and logs exact diff in audit", async () => {
      const paddedRemarks = "  \t Padded whitespace note \t  ";
      const restoredRemarks = `${paddedRemarks} [Manual override cleared on 2026-11-20]`;

      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({
          rows: [{
            ...sampleOverriddenRow,
            remarks: paddedRemarks,
          }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ ...sampleRestoredRow, remarks: restoredRemarks }], rowCount: 1 })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce({});

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(200);

      const calls = mockClientQuery.mock.calls;
      const auditCall = calls.find((c) => c[0].includes("INSERT INTO audit_logs"));
      const auditPayload = JSON.parse(auditCall[1][4]);
      expect(auditPayload.remarks_diff).toEqual({
        previous: paddedRemarks,
        resulting: restoredRemarks,
      });
    });

    it("handles null remarks by storing only the notice without separator space and logs exact diff in audit", async () => {
      const restoredRemarks = "[Manual override cleared on 2026-11-20]";

      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({
          rows: [{
            ...sampleOverriddenRow,
            remarks: null,
          }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ ...sampleRestoredRow, remarks: restoredRemarks }], rowCount: 1 })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce({});

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(200);

      const calls = mockClientQuery.mock.calls;
      const updateCall = calls.find((c) => c[0].includes("UPDATE attendance"));
      expect(updateCall[0]).toContain("ELSE '[Manual override cleared on '");

      const auditCall = calls.find((c) => c[0].includes("INSERT INTO audit_logs"));
      const auditPayload = JSON.parse(auditCall[1][4]);
      expect(auditPayload.remarks_diff).toEqual({
        previous: null,
        resulting: restoredRemarks,
      });
    });

    it("handles empty string remarks by storing only the notice without separator space and logs exact diff in audit", async () => {
      const restoredRemarks = "[Manual override cleared on 2026-11-20]";

      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({
          rows: [{
            ...sampleOverriddenRow,
            remarks: "",
          }],
          rowCount: 1,
        })
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ ...sampleRestoredRow, remarks: restoredRemarks }], rowCount: 1 })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce({});

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(200);

      const calls = mockClientQuery.mock.calls;
      const auditCall = calls.find((c) => c[0].includes("INSERT INTO audit_logs"));
      const auditPayload = JSON.parse(auditCall[1][4]);
      expect(auditPayload.remarks_diff).toEqual({
        previous: "",
        resulting: restoredRemarks,
      });
    });

    it("rolls back and returns HTTP 500 when UPDATE fails", async () => {
      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [sampleOverriddenRow], rowCount: 1 }) // attendance FOR UPDATE
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 }) // employees FOR SHARE
        .mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 }) // shifts FOR SHARE
        .mockRejectedValueOnce(new Error("Simulated database update failure")); // UPDATE fails

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("rolls back and returns HTTP 500 when audit insertion fails", async () => {
      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [sampleOverriddenRow], rowCount: 1 }) // attendance FOR UPDATE
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 }) // employees FOR SHARE
        .mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 }) // shifts FOR SHARE
        .mockResolvedValueOnce({ rows: [sampleRestoredRow], rowCount: 1 }) // UPDATE succeeds
        .mockRejectedValueOnce(new Error("Simulated audit log insertion failure")); // Audit fails

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("successfully clears override, acquires employee FOR SHARE and shift FOR SHARE, preserves historical fine_minutes, appends neutral remarks, and logs audit record", async () => {
      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [sampleOverriddenRow], rowCount: 1 }) // attendance FOR UPDATE
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 }) // employees FOR SHARE
        .mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 }) // shifts FOR SHARE
        .mockResolvedValueOnce({ rows: [{ ...sampleRestoredRow, fine_minutes: 30 }], rowCount: 1 }) // UPDATE
        .mockResolvedValueOnce({ rowCount: 1 }) // audit
        .mockResolvedValueOnce({}); // COMMIT

      await clearAttendanceOverride(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          message: expect.stringContaining("restored successfully"),
          data: { ...sampleRestoredRow, fine_minutes: 30 },
        })
      );

      // Verify lock order in calls
      const calls = mockClientQuery.mock.calls;
      expect(calls[0][0]).toBe("BEGIN");
      expect(calls[1][0]).toContain("FOR UPDATE"); // attendance locked
      expect(calls[2][0]).toContain("SELECT id FROM employees WHERE id = $1 FOR SHARE"); // employee locked
      expect(calls[3][0]).toContain("SELECT id FROM shifts WHERE id = $1 FOR SHARE"); // shift locked

      // Verify UPDATE query preserves historical fine_minutes and clears override metadata
      const updateCall = calls.find((c) => c[0].includes("UPDATE attendance"));
      expect(updateCall).toBeDefined();
      expect(updateCall[0]).not.toContain("fine_minutes = 0");
      expect(updateCall[0]).toContain("is_manual_override = FALSE");
      expect(updateCall[0]).toContain("override_user_id = NULL");
      expect(updateCall[0]).toContain("override_at = NULL");
      expect(updateCall[0]).toContain("override_reason = NULL");
      expect(updateCall[0]).toContain("has_machine_conflict = FALSE");
      expect(updateCall[0]).toContain("conflict_details = NULL");

      // Verify neutral remarks append (no admin ID, no clear reason) and exact preservation without trim
      expect(updateCall[0]).toContain("[Manual override cleared on ");
      expect(updateCall[0]).not.toContain("trim(remarks)");
      expect(updateCall[0]).toContain("WHEN remarks IS NOT NULL AND length(remarks) > 0");
      expect(updateCall[0]).toContain("THEN remarks || ' [Manual override cleared on '");
      expect(updateCall[0]).not.toContain("clear_reason");
      expect(updateCall[0]).not.toContain(validClearBody.clear_reason);

      // Verify audit insertion
      const auditCall = calls.find((c) => c[0].includes("INSERT INTO audit_logs"));
      expect(auditCall).toBeDefined();
      expect(auditCall[1][0]).toBe(adminUser.id);
      expect(auditCall[1][1]).toBe("ATTENDANCE_OVERRIDE_CLEARED");
      expect(auditCall[1][2]).toBe("ATTENDANCE");
      expect(auditCall[1][3]).toBe(42);

      const auditPayload = JSON.parse(auditCall[1][4]);
      expect(auditPayload.clear_reason).toBe(validClearBody.clear_reason);
      expect(auditPayload.admin_user_id).toBe(adminUser.id);
      expect(auditPayload.previous_manual.status).toBe("HALF_DAY");
      expect(auditPayload.previous_manual.fine_minutes).toBe(30);
      expect(auditPayload.restored_machine.status).toBe("PRESENT");
      expect(auditPayload.restored_machine.fine_minutes).toBe(30);
      expect(auditPayload.remarks_diff).toEqual({
        previous: "Prior manual HR note",
        resulting: "Prior manual HR note [Manual override cleared on 2026-11-20]",
      });

      // Client release
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("successfully clears override when checkout is null (legitimate missing checkout with completed hours)", async () => {
      const missingCheckoutRow = {
        ...sampleOverriddenRow,
        machine_status: "HALF_DAY",
        machine_total_hours: "4.00",
        machine_overtime_hours: "0.00",
        machine_check_in: "2026-11-20 09:00:00",
        machine_check_out: null, // Legitimate missing checkout
      };

      const restoredMissingCheckoutRow = {
        ...sampleRestoredRow,
        status: "HALF_DAY",
        total_hours: "4.00",
        check_out: null,
      };

      const { req, res } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [missingCheckoutRow], rowCount: 1 }) // attendance FOR UPDATE
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 }) // employees FOR SHARE
        .mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 }) // shifts FOR SHARE
        .mockResolvedValueOnce({ rows: [restoredMissingCheckoutRow], rowCount: 1 }) // UPDATE
        .mockResolvedValueOnce({ rowCount: 1 }) // audit
        .mockResolvedValueOnce({}); // COMMIT

      await clearAttendanceOverride(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ success: true, data: restoredMissingCheckoutRow })
      );
    });

    it("preserves attendance date strictly from attendance_date::text without timezone drift", async () => {
      // 1. Normal execution: attendance_date is returned as string "2026-11-22" by attendance_date::text
      const stringDateRow = {
        ...sampleOverriddenRow,
        attendance_date: "2026-11-22",
      };

      const { req: req1, res: res1 } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [stringDateRow], rowCount: 1 }) // attendance FOR UPDATE
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 }) // employees FOR SHARE
        .mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 }) // shifts FOR SHARE
        .mockResolvedValueOnce({ rows: [{ ...sampleRestoredRow, attendance_date: "2026-11-22" }], rowCount: 1 })
        .mockResolvedValueOnce({ rowCount: 1 }) // audit log
        .mockResolvedValueOnce({}); // COMMIT

      await clearAttendanceOverride(req1, res1);
      expect(res1.status).toHaveBeenCalledWith(200);
      expect(mockResolveEmployeeShiftWithClient).toHaveBeenCalledWith(expect.anything(), 10, "2026-11-22");

      // Verify audit payload also received exact string date
      const calls = mockClientQuery.mock.calls;
      const auditCall = calls.find((c) => c[0].includes("INSERT INTO audit_logs"));
      expect(auditCall).toBeDefined();
      const auditPayload = JSON.parse(auditCall[1][4]);
      expect(auditPayload.attendance_date).toBe("2026-11-22");

      // 2. Defensive check: non-string / malformed attendance_date rejects with HTTP 422
      const invalidDateRow = {
        ...sampleOverriddenRow,
        attendance_date: null,
      };

      const { req: req2, res: res2 } = createMockReqRes(validClearBody, adminUser, {}, { id: "42" });
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [invalidDateRow], rowCount: 1 }) // attendance FOR UPDATE
        .mockResolvedValueOnce({ rows: [{ id: 10 }], rowCount: 1 }) // employees FOR SHARE
        .mockResolvedValueOnce({}); // ROLLBACK

      await clearAttendanceOverride(req2, res2);
      expect(res2.status).toHaveBeenCalledWith(422);
      expect(res2.json).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining("invalid or missing attendance date"),
        })
      );
    });
  });

  describe("Batch 2B-2: HR Manual Checkout Completion via updateAttendance", () => {
    const adminUser = { id: 1, role: "ADMIN" };
    beforeEach(() => {
      mockClientQuery.mockReset();
    });

    const missingCheckoutRow = {
      id: 77,
      employee_id: 10,
      attendance_date: "2026-11-22",
      check_in: "2026-11-22 08:00:00",
      check_out: null,
      total_hours: "0.00",
      status: "MISSING_CHECKOUT",
      remarks: null,
      overtime_hours: "0.00",
      fine_minutes: 0,
      is_manual_override: false,
      override_user_id: null,
      override_at: null,
      override_reason: null,
      machine_status: "MISSING_CHECKOUT",
      machine_total_hours: "0.00",
      machine_overtime_hours: "0.00",
      machine_check_in: "2026-11-22 08:00:00",
      machine_check_out: null,
      has_machine_conflict: false,
      conflict_details: null,
    };

    it("completes missing checkout for ADMIN, recalculates total_hours/status/overtime, marks manual override, and writes audit log", async () => {
      const { req, res } = createMockReqRes(
        {
          check_out: "2026-11-22T17:30",
          override_reason: "Employee forgot evening punch",
        },
        adminUser,
        {},
        { id: "77" }
      );

      mockResolveEmployeeShiftWithClient.mockResolvedValueOnce({
        status: "SHIFT_FOUND",
        shift: {
          employeeId: 10,
          shiftId: 1,
          shiftName: "Day",
          startTime: "08:00:00",
          endTime: "16:00:00",
          requiredHours: 8,
          overtimeAllowed: true,
        },
        message: "Shift resolved",
      });

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [missingCheckoutRow], rowCount: 1 }) // SELECT attendance FOR UPDATE
        .mockResolvedValueOnce({
          rows: [
            {
              ...missingCheckoutRow,
              check_out: "2026-11-22 17:30:00",
              total_hours: "9.50",
              overtime_hours: "1.50",
              status: "PRESENT",
              is_manual_override: true,
              override_reason: "Employee forgot evening punch",
            },
          ],
          rowCount: 1,
        }) // UPDATE attendance
        .mockResolvedValueOnce({ rowCount: 1 }) // INSERT audit_logs
        .mockResolvedValueOnce({}); // COMMIT

      await updateAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      const updateCall = mockClientQuery.mock.calls.find((c) =>
        String(c[0]).includes("UPDATE attendance")
      );
      expect(updateCall).toBeDefined();
      expect(updateCall![1]).toEqual([
        "2026-11-22 17:30:00",
        9.5,
        "PRESENT",
        null,
        1.5,
        1,
        "Employee forgot evening punch",
        77,
      ]);

      const auditCall = mockClientQuery.mock.calls.find((c) =>
        String(c[0]).includes("INSERT INTO audit_logs")
      );
      expect(auditCall).toBeDefined();
      const details = JSON.parse(auditCall![1][4]);
      expect(details.previous.status).toBe("MISSING_CHECKOUT");
      expect(details.previous.check_out).toBeNull();
      expect(details.updated.status).toBe("PRESENT");
      expect(details.updated.check_out).toBe("2026-11-22 17:30:00");
    });

    it("rejects checkout earlier than check-in with HTTP 400", async () => {
      const { req, res } = createMockReqRes(
        {
          check_out: "2026-11-22T07:30",
          override_reason: "Invalid earlier time",
        },
        adminUser,
        {},
        { id: "77" }
      );

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [missingCheckoutRow], rowCount: 1 }) // SELECT FOR UPDATE
        .mockResolvedValueOnce({}); // ROLLBACK

      await updateAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: "Check-out time must be later than check-in time",
        })
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
    });

    it("rejects invalid calendar date/time or date outside IST attendance window with HTTP 400", async () => {
      const { req, res } = createMockReqRes(
        {
          check_out: "2026-11-25T17:00",
          override_reason: "Wrong date",
        },
        adminUser,
        {},
        { id: "77" }
      );

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [missingCheckoutRow], rowCount: 1 }) // SELECT FOR UPDATE
        .mockResolvedValueOnce({}); // ROLLBACK

      await updateAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
    });

    it("rejects impossible worked duration exceeding 24 hours with HTTP 400", async () => {
      const { req, res } = createMockReqRes(
        {
          check_out: "2026-11-23T12:00",
          override_reason: "28 hours shift",
        },
        adminUser,
        {},
        { id: "77" }
      );

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [missingCheckoutRow], rowCount: 1 }) // SELECT FOR UPDATE
        .mockResolvedValueOnce({}); // ROLLBACK

      await updateAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: "Worked duration cannot exceed 24 hours",
        })
      );
    });

    it("rejects non-ADMIN user with HTTP 403", async () => {
      const { req, res } = createMockReqRes(
        {
          check_out: "2026-11-22T17:00",
          override_reason: "Unauthorized attempt",
        },
        { id: 9, role: "EMPLOYEE" },
        {},
        { id: "77" }
      );

      await updateAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(mockClientQuery).not.toHaveBeenCalled();
    });

    it("rejects checkout completion when payroll is FINALIZED with HTTP 409", async () => {
      const payrollLock = await import("../../src/services/payrollLock.service");
      vi.mocked(payrollLock.lockAndCheckFinalizedPayroll).mockResolvedValueOnce({
        id: 500,
        payroll_month: 11,
        payroll_year: 2026,
      });

      const { req, res } = createMockReqRes(
        {
          check_out: "2026-11-22T17:00",
          override_reason: "Late fix after payroll lock",
        },
        adminUser,
        {},
        { id: "77" }
      );

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [missingCheckoutRow], rowCount: 1 }) // SELECT FOR UPDATE
        .mockResolvedValueOnce({}); // ROLLBACK

      await updateAttendance(req, res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
    });
  });
});
