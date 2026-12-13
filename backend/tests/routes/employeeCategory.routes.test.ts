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
  mockGetEmployeeCategories,
  mockCreateEmployeeCategory,
  mockUpdateEmployeeCategory,
  mockGetUnassignedEmployees,
  mockGetEmployeeCategoryAssignments,
  mockAssignEmployeeCategory,
} = vi.hoisted(() => {
  const okHandler =
    (name: string) =>
    (
      _req: unknown,
      res: { status: (code: number) => { json: (body: unknown) => void } }
    ) => {
      res.status(200).json({ success: true, handler: name });
    };

  return {
    mockQuery: vi.fn(),
    mockGetEmployeeCategories: vi.fn(okHandler("list")),
    mockCreateEmployeeCategory: vi.fn(okHandler("create")),
    mockUpdateEmployeeCategory: vi.fn(okHandler("update")),
    mockGetUnassignedEmployees: vi.fn(okHandler("unassigned")),
    mockGetEmployeeCategoryAssignments: vi.fn(okHandler("assignments")),
    mockAssignEmployeeCategory: vi.fn(okHandler("assign")),
  };
});

vi.mock("../../src/config/db", () => ({
  default: { query: mockQuery },
}));

vi.mock("../../src/controllers/employeeCategory.controller", () => ({
  getEmployeeCategories: mockGetEmployeeCategories,
  createEmployeeCategory: mockCreateEmployeeCategory,
  updateEmployeeCategory: mockUpdateEmployeeCategory,
  getUnassignedEmployees: mockGetUnassignedEmployees,
  getEmployeeCategoryAssignments: mockGetEmployeeCategoryAssignments,
  assignEmployeeCategory: mockAssignEmployeeCategory,
}));

vi.stubEnv("JWT_SECRET", "vitest-only-test-secret-not-for-production");

let app: express.Express;

function signToken(role: string): string {
  return jwt.sign(
    { id: 1, username: "test-user", role, token_version: 1 },
    process.env.JWT_SECRET as string,
    { expiresIn: "1h" }
  );
}

describe("Employee Category routes — ADMIN-only authorization", () => {
  beforeAll(async () => {
    const routes = (await import("../../src/routes/employeeCategory.routes")).default;
    app = express();
    app.use(express.json());
    app.use("/api/employee-categories", routes);
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  const endpoints: Array<{
    method: "get" | "post" | "put";
    path: string;
    handler: ReturnType<typeof vi.fn>;
  }> = [
    { method: "get", path: "/api/employee-categories", handler: mockGetEmployeeCategories },
    { method: "post", path: "/api/employee-categories", handler: mockCreateEmployeeCategory },
    { method: "put", path: "/api/employee-categories/5", handler: mockUpdateEmployeeCategory },
    { method: "get", path: "/api/employee-categories/unassigned", handler: mockGetUnassignedEmployees },
    { method: "get", path: "/api/employee-categories/assignments/10", handler: mockGetEmployeeCategoryAssignments },
    { method: "post", path: "/api/employee-categories/assignments", handler: mockAssignEmployeeCategory },
  ];

  it("rejects unauthenticated requests with 401", async () => {
    for (const ep of endpoints) {
      const res = await request(app)[ep.method](ep.path).send({});
      expect(res.status).toBe(401);
      expect(ep.handler).not.toHaveBeenCalled();
    }
  });

  it("rejects EMPLOYEE and non-ADMIN roles with 403", async () => {
    for (const role of ["EMPLOYEE", "DOCTOR"]) {
      mockQuery.mockResolvedValue({
        rows: [{ id: 2, username: "staff", role, employee_id: 10, is_active: true, token_version: 1 }],
      });
      const token = signToken(role);

      for (const ep of endpoints) {
        const res = await request(app)
          [ep.method](ep.path)
          .set("Authorization", `Bearer ${token}`)
          .send({});
        expect(res.status).toBe(403);
        expect(ep.handler).not.toHaveBeenCalled();
      }
    }
  });

  it("allows authenticated ADMIN requests to all endpoints", async () => {
    mockQuery.mockResolvedValue({
      rows: [{ id: 1, username: "admin", role: "ADMIN", employee_id: null, is_active: true, token_version: 1 }],
    });
    const token = signToken("ADMIN");

    for (const ep of endpoints) {
      const res = await request(app)
        [ep.method](ep.path)
        .set("Authorization", `Bearer ${token}`)
        .send({});
      expect(res.status).toBe(200);
      expect(ep.handler).toHaveBeenCalledTimes(1);
    }
  });
});
