import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import jwt from "jsonwebtoken";
import { PassThrough } from "stream";

const { mockQuery } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    query: mockQuery,
  },
}));

vi.mock("pdfkit", () => {
  return {
    default: class MockPDFDocument extends PassThrough {
      rect = vi.fn().mockReturnThis();
      fillAndStroke = vi.fn().mockReturnThis();
      stroke = vi.fn().mockReturnThis();
      fill = vi.fn().mockReturnThis();
      fontSize = vi.fn().mockReturnThis();
      font = vi.fn().mockReturnThis();
      text = vi.fn().mockReturnThis();
      moveTo = vi.fn().mockReturnThis();
      lineTo = vi.fn().mockReturnThis();
      lineWidth = vi.fn().mockReturnThis();
      fillColor = vi.fn().mockReturnThis();
      strokeColor = vi.fn().mockReturnThis();
      image = vi.fn().mockReturnThis();
      addPage = vi.fn().mockReturnThis();
      registerFont = vi.fn().mockReturnThis();
      moveDown = vi.fn().mockReturnThis();
      y = 100;
      x = 100;
      page = { width: 595.28, height: 841.89, margins: { top: 40, bottom: 40, left: 40, right: 40 } };

      override end(): this {
        this.push(Buffer.from("%PDF-1.4\n"));
        super.end();
        return this;
      }
    },
  };
});

vi.stubEnv("JWT_SECRET", "vitest-only-test-secret-not-for-production");

let app: express.Express;

const finalizedPayrollRow = {
  id: 10,
  employee_id: 101,
  payroll_month: 12,
  payroll_year: 2026,
  status: "FINALIZED",
  employee_code: "EMP101",
  full_name: "Alice Smith",
  gross_salary: "40000",
  payable_days: "31",
  basic: "25000",
  hra: "10000",
  other_allowance: "5000",
  overtime_hours: "0",
  system_overtime: "0",
  bonus: "0",
  electricity_bill: "0",
  advance_amount: "0",
  system_fine: "0",
  total_earnings: "40000",
  total_deductions: "0",
  net_salary: "40000",
  remarks: null,
};

const signToken = (role: string) =>
  jwt.sign(
    {
      id: role === "ADMIN" ? 1 : 2,
      username: role === "ADMIN" ? "admin" : "staff",
      role,
      employee_id: role === "ADMIN" ? null : 101,
      token_version: 0,
    },
    "vitest-only-test-secret-not-for-production",
    { expiresIn: "1h" },
  );

beforeAll(async () => {
  const payrollExportRoutes = (await import("../../src/routes/payrollExport.routes")).default;

  app = express();
  app.use(express.json());
  app.use("/api/payroll/export", payrollExportRoutes);
});

let currentAuthRole = "ADMIN";

beforeEach(() => {
  vi.clearAllMocks();
  currentAuthRole = "ADMIN";

  mockQuery.mockImplementation(async (sql: string) => {
    if (sql.includes("FROM users") && sql.includes("token_version")) {
      return {
        rows: [
          {
            id: currentAuthRole === "ADMIN" ? 1 : 2,
            username: currentAuthRole === "ADMIN" ? "admin" : "staff",
            role: currentAuthRole,
            employee_id: currentAuthRole === "ADMIN" ? null : 101,
            is_active: true,
            token_version: 0,
          },
        ],
      };
    }

    if (sql.includes("FROM payroll p") && sql.includes("p.status = 'FINALIZED'")) {
      return { rows: [finalizedPayrollRow] };
    }

    if (sql.includes("FROM organization_settings")) {
      return { rows: [{ organization_name: "StaffCore Hospital" }] };
    }

    throw new Error(`Unexpected SQL query in payrollExport.routes.test.ts: ${sql}`);
  });
});

afterAll(() => {
  vi.unstubAllEnvs();
});

describe("payrollExport routes authorization", () => {
  it("returns 403 for non-ADMIN on GET /api/payroll/export/pdf", async () => {
    currentAuthRole = "EMPLOYEE";
    const token = signToken("EMPLOYEE");

    const response = await request(app)
      .get("/api/payroll/export/pdf?month=12&year=2026")
      .set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(403);
    expect(response.body).toEqual(
      expect.objectContaining({
        success: false,
      }),
    );
  });

  it("returns 403 for non-ADMIN on GET /api/payroll/export/excel", async () => {
    currentAuthRole = "EMPLOYEE";
    const token = signToken("EMPLOYEE");

    const response = await request(app)
      .get("/api/payroll/export/excel?month=12&year=2026")
      .set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(403);
    expect(response.body).toEqual(
      expect.objectContaining({
        success: false,
      }),
    );
  });

  it("allows ADMIN on GET /api/payroll/export/pdf", async () => {
    currentAuthRole = "ADMIN";
    const token = signToken("ADMIN");

    const response = await request(app)
      .get("/api/payroll/export/pdf?month=12&year=2026")
      .set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("application/pdf");
  });

  it("allows ADMIN on GET /api/payroll/export/excel", async () => {
    currentAuthRole = "ADMIN";
    const token = signToken("ADMIN");

    const response = await request(app)
      .get("/api/payroll/export/excel?month=12&year=2026")
      .set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
  });
});
