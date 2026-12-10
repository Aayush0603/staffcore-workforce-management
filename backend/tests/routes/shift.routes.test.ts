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
  mockGetShifts,
  mockCreateShift,
  mockAssignShift,
  mockGetCurrentShift,
  mockGetShiftHistory,
} = vi.hoisted(() => {
  const handler = (name: string) =>
    vi.fn(
      (
        _req: unknown,
        res: {
          status: (code: number) => {
            json: (body: unknown) => void;
          };
        }
      ) => {
        res.status(200).json({
          success: true,
          handler: name,
        });
      }
    );

  return {
    mockQuery: vi.fn(),
    mockGetShifts: handler("getShifts"),
    mockCreateShift: handler("createShift"),
    mockAssignShift: handler("assignShift"),
    mockGetCurrentShift: handler("getCurrentShift"),
    mockGetShiftHistory: handler("getShiftHistory"),
  };
});

vi.mock("../../src/config/db", () => ({
  default: { query: mockQuery },
}));

vi.mock("../../src/controllers/shift.controller", () => ({
  getShifts: mockGetShifts,
  createShift: mockCreateShift,
  assignShift: mockAssignShift,
  getCurrentShift: mockGetCurrentShift,
  getShiftHistory: mockGetShiftHistory,
}));

vi.stubEnv(
  "JWT_SECRET",
  "vitest-only-test-secret-not-for-production"
);

let app: express.Express;

beforeAll(async () => {
  const shiftRoutes = await import("../../src/routes/shift.routes");
  app = express();
  app.use(express.json());
  app.use("/api/shifts", shiftRoutes.default);
});

afterAll(() => {
  vi.unstubAllEnvs();
});

function signToken(id: number, role: string): string {
  return jwt.sign(
    { id, username: `${role.toLowerCase()}-${id}`, role, token_version: 1 },
    "vitest-only-test-secret-not-for-production",
    { expiresIn: "1h" }
  );
}

function mockAuthenticatedUser(
  role: string,
  employeeId: number | null,
  id = 1
): void {
  mockQuery.mockResolvedValueOnce({
    rows: [
      {
        id,
        username: `${role.toLowerCase()}-${id}`,
        role,
        employee_id: employeeId,
        is_active: true,
        token_version: 1,
      },
    ],
  });
}

describe("Shift routes authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("GET /api/shifts/current/:employeeId", () => {
    it("returns 401 for unauthenticated requests", async () => {
      const response = await request(app).get("/api/shifts/current/101");

      expect(response.status).toBe(401);
      expect(mockGetCurrentShift).not.toHaveBeenCalled();
    });

    it("denies EMPLOYEE accessing their own current shift with 403", async () => {
      mockAuthenticatedUser("EMPLOYEE", 101, 5);
      const token = signToken(5, "EMPLOYEE");

      const response = await request(app)
        .get("/api/shifts/current/101")
        .set("Authorization", `Bearer ${token}`);

      expect(response.status).toBe(403);
      expect(mockGetCurrentShift).not.toHaveBeenCalled();
    });

    it("denies EMPLOYEE accessing another employee's current shift with 403", async () => {
      mockAuthenticatedUser("EMPLOYEE", 101, 5);
      const token = signToken(5, "EMPLOYEE");

      const response = await request(app)
        .get("/api/shifts/current/102")
        .set("Authorization", `Bearer ${token}`);

      expect(response.status).toBe(403);
      expect(mockGetCurrentShift).not.toHaveBeenCalled();
    });

    it("denies EMPLOYEE without a valid employee_id with 403", async () => {
      mockAuthenticatedUser("EMPLOYEE", null, 6);
      const token = signToken(6, "EMPLOYEE");

      const response = await request(app)
        .get("/api/shifts/current/101")
        .set("Authorization", `Bearer ${token}`);

      expect(response.status).toBe(403);
      expect(mockGetCurrentShift).not.toHaveBeenCalled();
    });

    it.each(["abc", "0", "-1"])(
      "denies EMPLOYEE with invalid employeeId (%s) with 403",
      async (badId) => {
        mockAuthenticatedUser("EMPLOYEE", 101, 5);
        const token = signToken(5, "EMPLOYEE");

        const response = await request(app)
          .get(`/api/shifts/current/${badId}`)
          .set("Authorization", `Bearer ${token}`);

        expect(response.status).toBe(403);
        expect(mockGetCurrentShift).not.toHaveBeenCalled();
      }
    );

    it("allows ADMIN to access any employee's current shift", async () => {
      mockAuthenticatedUser("ADMIN", null, 1);
      const token = signToken(1, "ADMIN");

      const response = await request(app)
        .get("/api/shifts/current/102")
        .set("Authorization", `Bearer ${token}`);

      expect(response.status).toBe(200);
      expect(mockGetCurrentShift).toHaveBeenCalledTimes(1);
    });
  });

  describe("GET /api/shifts/history/:employeeId", () => {
    it("returns 401 for unauthenticated requests", async () => {
      const response = await request(app).get("/api/shifts/history/101");

      expect(response.status).toBe(401);
      expect(mockGetShiftHistory).not.toHaveBeenCalled();
    });

    it("denies EMPLOYEE accessing their own shift history with 403", async () => {
      mockAuthenticatedUser("EMPLOYEE", 101, 5);
      const token = signToken(5, "EMPLOYEE");

      const response = await request(app)
        .get("/api/shifts/history/101")
        .set("Authorization", `Bearer ${token}`);

      expect(response.status).toBe(403);
      expect(mockGetShiftHistory).not.toHaveBeenCalled();
    });

    it("denies EMPLOYEE accessing another employee's shift history with 403", async () => {
      mockAuthenticatedUser("EMPLOYEE", 101, 5);
      const token = signToken(5, "EMPLOYEE");

      const response = await request(app)
        .get("/api/shifts/history/102")
        .set("Authorization", `Bearer ${token}`);

      expect(response.status).toBe(403);
      expect(mockGetShiftHistory).not.toHaveBeenCalled();
    });

    it("denies EMPLOYEE without a valid employee_id with 403", async () => {
      mockAuthenticatedUser("EMPLOYEE", null, 6);
      const token = signToken(6, "EMPLOYEE");

      const response = await request(app)
        .get("/api/shifts/history/101")
        .set("Authorization", `Bearer ${token}`);

      expect(response.status).toBe(403);
      expect(mockGetShiftHistory).not.toHaveBeenCalled();
    });

    it.each(["abc", "0", "-1"])(
      "denies EMPLOYEE with invalid employeeId (%s) with 403",
      async (badId) => {
        mockAuthenticatedUser("EMPLOYEE", 101, 5);
        const token = signToken(5, "EMPLOYEE");

        const response = await request(app)
          .get(`/api/shifts/history/${badId}`)
          .set("Authorization", `Bearer ${token}`);

        expect(response.status).toBe(403);
        expect(mockGetShiftHistory).not.toHaveBeenCalled();
      }
    );

    it("allows ADMIN to access any employee's shift history", async () => {
      mockAuthenticatedUser("ADMIN", null, 1);
      const token = signToken(1, "ADMIN");

      const response = await request(app)
        .get("/api/shifts/history/102")
        .set("Authorization", `Bearer ${token}`);

      expect(response.status).toBe(200);
      expect(mockGetShiftHistory).toHaveBeenCalledTimes(1);
    });
  });

  describe("Administrative and catalog shift endpoints", () => {
    it("retains ADMIN-only restriction on POST /api/shifts", async () => {
      const unauth = await request(app).post("/api/shifts").send({});
      expect(unauth.status).toBe(401);

      mockAuthenticatedUser("EMPLOYEE", 101, 5);
      const empToken = signToken(5, "EMPLOYEE");
      const empRes = await request(app)
        .post("/api/shifts")
        .set("Authorization", `Bearer ${empToken}`)
        .send({});
      expect(empRes.status).toBe(403);
      expect(mockCreateShift).not.toHaveBeenCalled();

      mockAuthenticatedUser("ADMIN", null, 1);
      const adminToken = signToken(1, "ADMIN");
      const adminRes = await request(app)
        .post("/api/shifts")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({});
      expect(adminRes.status).toBe(200);
      expect(mockCreateShift).toHaveBeenCalledTimes(1);
    });

    it("retains ADMIN-only restriction on POST /api/shifts/assign", async () => {
      const unauth = await request(app).post("/api/shifts/assign").send({});
      expect(unauth.status).toBe(401);

      mockAuthenticatedUser("EMPLOYEE", 101, 5);
      const empToken = signToken(5, "EMPLOYEE");
      const empRes = await request(app)
        .post("/api/shifts/assign")
        .set("Authorization", `Bearer ${empToken}`)
        .send({});
      expect(empRes.status).toBe(403);
      expect(mockAssignShift).not.toHaveBeenCalled();

      mockAuthenticatedUser("ADMIN", null, 1);
      const adminToken = signToken(1, "ADMIN");
      const adminRes = await request(app)
        .post("/api/shifts/assign")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({});
      expect(adminRes.status).toBe(200);
      expect(mockAssignShift).toHaveBeenCalledTimes(1);
    });

    it("requires ADMIN authentication on GET /api/shifts", async () => {
      const unauth = await request(app).get("/api/shifts");
      expect(unauth.status).toBe(401);
      expect(mockGetShifts).not.toHaveBeenCalled();

      mockAuthenticatedUser("EMPLOYEE", 101, 5);
      const empToken = signToken(5, "EMPLOYEE");
      const empRes = await request(app)
        .get("/api/shifts")
        .set("Authorization", `Bearer ${empToken}`);
      expect(empRes.status).toBe(403);
      expect(mockGetShifts).not.toHaveBeenCalled();

      mockAuthenticatedUser("ADMIN", null, 1);
      const adminToken = signToken(1, "ADMIN");
      const adminRes = await request(app)
        .get("/api/shifts")
        .set("Authorization", `Bearer ${adminToken}`);
      expect(adminRes.status).toBe(200);
      expect(mockGetShifts).toHaveBeenCalledTimes(1);
    });
  });
});
