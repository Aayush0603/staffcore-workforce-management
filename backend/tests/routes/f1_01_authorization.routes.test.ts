import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import express from "express";
import request from "supertest";
import jwt from "jsonwebtoken";

const {
  mockQuery,
  mockIngestRawAgentPunches,
  mockHandler,
} = vi.hoisted(() => {
  const mkHandler = (name: string) =>
    vi.fn((_req: unknown, res: express.Response) => {
      res.status(200).json({ success: true, handler: name });
    });

  return {
    mockQuery: vi.fn(),
    mockIngestRawAgentPunches: vi.fn(),
    mockHandler: mkHandler,
  };
});

vi.mock("../../src/config/db", () => ({
  default: { query: mockQuery },
}));

vi.mock("../../src/controllers/auth.controller", () => ({
  loginUser: mockHandler("loginUser"),
  logoutUser: mockHandler("logoutUser"),
  getCurrentUser: mockHandler("getCurrentUser"),
  changePassword: mockHandler("changePassword"),
}));

vi.mock("../../src/controllers/attendance.controller", () => ({
  checkIn: mockHandler("checkIn"),
  checkOut: mockHandler("checkOut"),
  getAttendance: mockHandler("getAttendance"),
  getMonthlyAttendance: mockHandler("getMonthlyAttendance"),
  getAttendanceDashboard: mockHandler("getAttendanceDashboard"),
  updateAttendance: mockHandler("updateAttendance"),
  clearAttendanceOverride: mockHandler("clearAttendanceOverride"),
  bulkMarkAttendance: mockHandler("bulkMarkAttendance"),
  deleteAttendance: mockHandler("deleteAttendance"),
}));

vi.mock("../../src/controllers/salarySlip.controller", () => ({
  downloadSalarySlip: mockHandler("downloadSalarySlip"),
  getSalarySlips: mockHandler("getSalarySlips"),
}));

vi.mock("../../src/controllers/employee.controller", () => ({
  createEmployee: mockHandler("createEmployee"),
  getEmployees: mockHandler("getEmployees"),
  getEmployeeById: mockHandler("getEmployeeById"),
  updateEmployee: mockHandler("updateEmployee"),
  deleteEmployee: mockHandler("deleteEmployee"),
}));

vi.mock("../../src/controllers/shift.controller", () => ({
  getShifts: mockHandler("getShifts"),
  createShift: mockHandler("createShift"),
  assignShift: mockHandler("assignShift"),
  getCurrentShift: mockHandler("getCurrentShift"),
  getShiftHistory: mockHandler("getShiftHistory"),
}));

vi.mock("../../src/controllers/department.controller", () => ({
  getDepartments: mockHandler("getDepartments"),
  createDepartment: mockHandler("createDepartment"),
}));

vi.mock("../../src/controllers/dailyDuty.controller", () => ({
  assignDailyDuty: mockHandler("assignDailyDuty"),
  bulkAssignDailyDuty: mockHandler("bulkAssignDailyDuty"),
  getDailyDuties: mockHandler("getDailyDuties"),
  updateDailyDuty: mockHandler("updateDailyDuty"),
  deleteDailyDuty: mockHandler("deleteDailyDuty"),
}));

vi.mock("../../src/controllers/organization.controller", () => ({
  getOrganization: mockHandler("getOrganization"),
  updateOrganization: mockHandler("updateOrganization"),
}));

vi.mock("../../src/controllers/auditLog.controller", () => ({
  getAuditLogs: mockHandler("getAuditLogs"),
}));

vi.mock(
  "../../src/services/attendanceMachine/agentRawIngestion.service",
  () => ({
    ingestRawAgentPunches: mockIngestRawAgentPunches,
  }),
);

const TEST_JWT_SECRET = "vitest-f1-01-authorization-secret";
const TEST_AGENT_SECRET = "vitest-f1-01-agent-secret-32chars";

vi.stubEnv("JWT_SECRET", TEST_JWT_SECRET);
vi.stubEnv("ATTENDANCE_AGENT_SECRET", TEST_AGENT_SECRET);

let app: express.Express;

beforeAll(async () => {
  const [
    authRoutes,
    attendanceRoutes,
    salarySlipRoutes,
    employeeRoutes,
    shiftRoutes,
    departmentRoutes,
    dailyDutyRoutes,
    organizationRoutes,
    auditLogRoutes,
    attendanceMachineRoutes,
  ] = await Promise.all([
    import("../../src/routes/auth.routes"),
    import("../../src/routes/attendance.routes"),
    import("../../src/routes/salarySlip.routes"),
    import("../../src/routes/employee.routes"),
    import("../../src/routes/shift.routes"),
    import("../../src/routes/department.routes"),
    import("../../src/routes/dailyDuty.routes"),
    import("../../src/routes/organization.routes"),
    import("../../src/routes/auditLog.routes"),
    import("../../src/routes/attendanceMachine.routes"),
  ]);

  app = express();
  app.use(express.json());
  app.use("/api/auth", authRoutes.default);
  app.use("/api/attendance", attendanceRoutes.default);
  app.use("/api/salary-slip", salarySlipRoutes.default);
  app.use("/api/employees", employeeRoutes.default);
  app.use("/api/shifts", shiftRoutes.default);
  app.use("/api/departments", departmentRoutes.default);
  app.use("/api/daily-duties", dailyDutyRoutes.default);
  app.use("/api/organization", organizationRoutes.default);
  app.use("/api/audit-logs", auditLogRoutes.default);
  app.use("/api/attendance-machine", attendanceMachineRoutes.default);
});

afterAll(() => {
  vi.unstubAllEnvs();
});

function signToken(id: number, role: string, expiresIn: string | number = "1h"): string {
  return jwt.sign({ id, username: `user_${id}`, role, token_version: 1 }, TEST_JWT_SECRET, {
    expiresIn: expiresIn as jwt.SignOptions["expiresIn"],
  });
}

function mockDbUser(role: string, id = 1) {
  mockQuery.mockResolvedValueOnce({
    rows: [
      {
        id,
        username: `user_${id}`,
        role,
        employee_id: role === "EMPLOYEE" ? 101 : null,
        is_active: true,
        token_version: 1,
      },
    ],
  });
}

describe("Stage F1-01 ADMIN-only route authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("JWT_SECRET", TEST_JWT_SECRET);
    vi.stubEnv("ATTENDANCE_AGENT_SECRET", TEST_AGENT_SECRET);
  });

  const adminProtectedRoutes: Array<{ method: "get" | "post"; path: string }> = [
    { method: "get", path: "/api/auth/me" },
    { method: "post", path: "/api/auth/change-password" },
    { method: "post", path: "/api/attendance/check-in" },
    { method: "post", path: "/api/attendance/check-out" },
    { method: "get", path: "/api/attendance/" },
    { method: "get", path: "/api/attendance/monthly" },
    { method: "get", path: "/api/salary-slip/download/1" },
    { method: "get", path: "/api/salary-slip/" },
    { method: "get", path: "/api/employees/101" },
    { method: "get", path: "/api/shifts/" },
    { method: "get", path: "/api/shifts/current/101" },
    { method: "get", path: "/api/shifts/history/101" },
    { method: "get", path: "/api/departments/" },
    { method: "get", path: "/api/daily-duties/" },
    { method: "get", path: "/api/organization/" },
    { method: "get", path: "/api/audit-logs/" },
  ];

  it.each(adminProtectedRoutes)(
    "$method $path rejects missing token with 401",
    async ({ method, path }) => {
      const res = await request(app)[method](path);
      expect(res.status).toBe(401);
    },
  );

  it.each(adminProtectedRoutes)(
    "$method $path rejects invalid or expired JWT with 401",
    async ({ method, path }) => {
      const expiredToken = jwt.sign(
        { id: 1, username: "admin", role: "ADMIN", token_version: 1 },
        TEST_JWT_SECRET,
        { expiresIn: -10 },
      );

      const invalidRes = await request(app)
        [method](path)
        .set("Authorization", "Bearer invalid.jwt.token");
      expect(invalidRes.status).toBe(401);

      const expiredRes = await request(app)
        [method](path)
        .set("Authorization", `Bearer ${expiredToken}`);
      expect(expiredRes.status).toBe(401);
    },
  );

  it.each(adminProtectedRoutes)(
    "$method $path rejects non-ADMIN token with 403",
    async ({ method, path }) => {
      mockDbUser("EMPLOYEE", 5);
      const token = signToken(5, "EMPLOYEE");

      const res = await request(app)
        [method](path)
        .set("Authorization", `Bearer ${token}`);

      expect(res.status).toBe(403);
    },
  );

  it.each(adminProtectedRoutes)(
    "$method $path allows ADMIN token with 200",
    async ({ method, path }) => {
      mockDbUser("ADMIN", 1);
      const token = signToken(1, "ADMIN");

      const res = await request(app)
        [method](path)
        .set("Authorization", `Bearer ${token}`);

      expect(res.status).toBe(200);
    },
  );

  it("retires GET /api/salary-slip/my-slips (returns 404 even for ADMIN)", async () => {
    const token = signToken(1, "ADMIN");
    const res = await request(app)
      .get("/api/salary-slip/my-slips")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(404);
  });

  describe("Attendance agent-sync remains independent of ADMIN JWT", () => {
    const payload = {
      deviceSerial: "UDR3261000320",
      sourceTable: "dbo.Atten",
      punches: [
        {
          employeeCode: "41",
          punchTime: "2026-10-19T08:30:00.000Z",
          direction: "in",
        },
      ],
    };

    it("rejects missing or invalid X-Agent-Key with 401", async () => {
      const missingRes = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .send(payload);
      expect(missingRes.status).toBe(401);

      const invalidRes = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", "wrong-key")
        .send(payload);
      expect(invalidRes.status).toBe(401);
    });

    it("accepts valid X-Agent-Key without any user JWT", async () => {
      mockIngestRawAgentPunches.mockResolvedValueOnce({
        totalReceived: 1,
        inserted: 1,
        duplicates: 0,
        mapped: 1,
        unmapped: 0,
        queueEnqueued: 1,
      });

      const res = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", TEST_AGENT_SECRET)
        .send(payload);

      expect(res.status).toBe(200);
      expect(mockIngestRawAgentPunches).toHaveBeenCalledTimes(1);
    });
  });
});
