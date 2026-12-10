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
  mockCreateEmployee,
  mockGetEmployees,
  mockGetEmployeeById,
  mockUpdateEmployee,
  mockDeleteEmployee,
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
    mockCreateEmployee: handler("createEmployee"),
    mockGetEmployees: handler("getEmployees"),
    mockGetEmployeeById: handler("getEmployeeById"),
    mockUpdateEmployee: handler("updateEmployee"),
    mockDeleteEmployee: handler("deleteEmployee"),
  };
});

vi.mock("../../src/config/db", () => ({
  default: { query: mockQuery },
}));

vi.mock("../../src/controllers/employee.controller", () => ({
  createEmployee: mockCreateEmployee,
  getEmployees: mockGetEmployees,
  getEmployeeById: mockGetEmployeeById,
  updateEmployee: mockUpdateEmployee,
  deleteEmployee: mockDeleteEmployee,
}));

vi.stubEnv(
  "JWT_SECRET",
  "vitest-only-test-secret-not-for-production"
);

let app: express.Express;

beforeAll(async () => {
  const employeeRoutes = await import("../../src/routes/employee.routes");
  app = express();
  app.use(express.json());
  app.use("/api/employees", employeeRoutes.default);
});

afterAll(() => {
  vi.unstubAllEnvs();
});

function signToken(id: number, role: string): string {
  return jwt.sign(
    { id, role, token_version: 1 },
    "vitest-only-test-secret-not-for-production",
    { expiresIn: "1h" }
  );
}

describe("employee.routes authorization security", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("GET /api/employees", () => {
    it("rejects unauthenticated request with 401 and does not call controller", async () => {
      const res = await request(app).get("/api/employees");
      expect(res.status).toBe(401);
      expect(mockGetEmployees).not.toHaveBeenCalled();
    });

    it("rejects EMPLOYEE request with 403 and does not call controller", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: 10,
            username: "emp1",
            role: "EMPLOYEE",
            employee_id: 101,
            is_active: true,
            token_version: 1,
          },
        ],
      });

      const res = await request(app)
        .get("/api/employees")
        .set("Authorization", `Bearer ${signToken(10, "EMPLOYEE")}`);

      expect(res.status).toBe(403);
      expect(mockGetEmployees).not.toHaveBeenCalled();
    });

    it("allows ADMIN request and invokes getEmployees", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: 1,
            username: "admin",
            role: "ADMIN",
            employee_id: null,
            is_active: true,
            token_version: 1,
          },
        ],
      });

      const res = await request(app)
        .get("/api/employees")
        .set("Authorization", `Bearer ${signToken(1, "ADMIN")}`);

      expect(res.status).toBe(200);
      expect(mockGetEmployees).toHaveBeenCalledTimes(1);
    });

    it("rejects SUPER_ADMIN request with 403 under current ADMIN-only route policy", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: 2,
            username: "superadmin",
            role: "SUPER_ADMIN",
            employee_id: null,
            is_active: true,
            token_version: 1,
          },
        ],
      });

      const res = await request(app)
        .get("/api/employees")
        .set("Authorization", `Bearer ${signToken(2, "SUPER_ADMIN")}`);

      expect(res.status).toBe(403);
      expect(mockGetEmployees).not.toHaveBeenCalled();
    });
  });

  describe("GET /api/employees/:id", () => {
    it("rejects unauthenticated request with 401 and does not call controller", async () => {
      const res = await request(app).get("/api/employees/101");
      expect(res.status).toBe(401);
      expect(mockGetEmployeeById).not.toHaveBeenCalled();
    });

    it("rejects EMPLOYEE requesting their own employee record with 403", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: 10,
            username: "emp1",
            role: "EMPLOYEE",
            employee_id: 101,
            is_active: true,
            token_version: 1,
          },
        ],
      });

      const res = await request(app)
        .get("/api/employees/101")
        .set("Authorization", `Bearer ${signToken(10, "EMPLOYEE")}`);

      expect(res.status).toBe(403);
      expect(mockGetEmployeeById).not.toHaveBeenCalled();
    });

    it("rejects EMPLOYEE requesting another employee's record with 403", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: 10,
            username: "emp1",
            role: "EMPLOYEE",
            employee_id: 101,
            is_active: true,
            token_version: 1,
          },
        ],
      });

      const res = await request(app)
        .get("/api/employees/102")
        .set("Authorization", `Bearer ${signToken(10, "EMPLOYEE")}`);

      expect(res.status).toBe(403);
      expect(mockGetEmployeeById).not.toHaveBeenCalled();
    });

    it("rejects EMPLOYEE with missing employee_id (null) with 403", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: 11,
            username: "emp_nolink",
            role: "EMPLOYEE",
            employee_id: null,
            is_active: true,
            token_version: 1,
          },
        ],
      });

      const res = await request(app)
        .get("/api/employees/101")
        .set("Authorization", `Bearer ${signToken(11, "EMPLOYEE")}`);

      expect(res.status).toBe(403);
      expect(mockGetEmployeeById).not.toHaveBeenCalled();
    });

    it("allows ADMIN to request any employee record", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: 1,
            username: "admin",
            role: "ADMIN",
            employee_id: null,
            is_active: true,
            token_version: 1,
          },
        ],
      });

      const res = await request(app)
        .get("/api/employees/102")
        .set("Authorization", `Bearer ${signToken(1, "ADMIN")}`);

      expect(res.status).toBe(200);
      expect(mockGetEmployeeById).toHaveBeenCalledTimes(1);
    });

    it("rejects SUPER_ADMIN requesting an employee record with 403 under current ADMIN-only route policy", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: 2,
            username: "superadmin",
            role: "SUPER_ADMIN",
            employee_id: null,
            is_active: true,
            token_version: 1,
          },
        ],
      });

      const res = await request(app)
        .get("/api/employees/102")
        .set("Authorization", `Bearer ${signToken(2, "SUPER_ADMIN")}`);

      expect(res.status).toBe(403);
      expect(mockGetEmployeeById).not.toHaveBeenCalled();
    });
  });
});
