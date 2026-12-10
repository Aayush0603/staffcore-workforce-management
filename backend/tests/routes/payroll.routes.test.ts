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
  mockGeneratePayroll,
  mockGetPayrolls,
  mockUpdatePayrollForEmployee,
  mockFinalizePayroll,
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
    mockGeneratePayroll: handler("generatePayroll"),
    mockGetPayrolls: handler("getPayrolls"),
    mockUpdatePayrollForEmployee: handler("updatePayrollForEmployee"),
    mockFinalizePayroll: handler("finalizePayroll"),
  };
});

vi.mock("../../src/config/db", () => ({
  default: { query: mockQuery },
}));

vi.mock("../../src/controllers/payroll.controller", () => ({
  generatePayroll: mockGeneratePayroll,
  getPayrolls: mockGetPayrolls,
  updatePayrollForEmployee: mockUpdatePayrollForEmployee,
  finalizePayroll: mockFinalizePayroll,
}));

vi.stubEnv(
  "JWT_SECRET",
  "vitest-only-test-secret-not-for-production"
);

let app: express.Express;

beforeAll(async () => {
  const payrollRoutes = await import("../../src/routes/payroll.routes");
  app = express();
  app.use(express.json());
  app.use("/api/payroll", payrollRoutes.default);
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

describe("Payroll finalization route authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 401 for unauthenticated POST /api/payroll/finalize", async () => {
    const response = await request(app)
      .post("/api/payroll/finalize")
      .send({ employee_id: 101, month: 4, year: 2026 });

    expect(response.status).toBe(401);
    expect(mockFinalizePayroll).not.toHaveBeenCalled();
  });

  it("denies EMPLOYEE on POST /api/payroll/finalize with 403", async () => {
    mockAuthenticatedUser("EMPLOYEE", 101, 5);
    const token = signToken(5, "EMPLOYEE");

    const response = await request(app)
      .post("/api/payroll/finalize")
      .set("Authorization", `Bearer ${token}`)
      .send({ employee_id: 101, month: 4, year: 2026 });

    expect(response.status).toBe(403);
    expect(mockFinalizePayroll).not.toHaveBeenCalled();
  });

  it("permits ADMIN on POST /api/payroll/finalize", async () => {
    mockAuthenticatedUser("ADMIN", null, 1);
    const token = signToken(1, "ADMIN");

    const response = await request(app)
      .post("/api/payroll/finalize")
      .set("Authorization", `Bearer ${token}`)
      .send({ employee_id: 101, month: 4, year: 2026 });

    expect(response.status).toBe(200);
    expect(mockFinalizePayroll).toHaveBeenCalledTimes(1);
  });
});
