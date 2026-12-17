import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import jwt from "jsonwebtoken";

const { mockPoolQuery, mockPoolConnect, mockClientQuery, mockClientRelease } = vi.hoisted(() => ({
  mockPoolQuery: vi.fn(),
  mockPoolConnect: vi.fn(),
  mockClientQuery: vi.fn(),
  mockClientRelease: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    query: mockPoolQuery,
    connect: mockPoolConnect,
  },
}));

vi.stubEnv("JWT_SECRET", "vitest-only-test-secret-not-for-production");

let app: express.Express;
let currentAuthRole = "ADMIN";

const signToken = (role: string) =>
  jwt.sign(
    {
      id: role === "ADMIN" ? 1 : 2,
      username: role === "ADMIN" ? "admin" : "staff",
      role,
      employee_id: role === "ADMIN" ? null : 10,
      token_version: 0,
    },
    "vitest-only-test-secret-not-for-production",
    { expiresIn: "1h" },
  );

beforeAll(async () => {
  const dailyDutyRoutes = (await import("../../src/routes/dailyDuty.routes")).default;
  app = express();
  app.use(express.json());
  app.use("/api/daily-duties", dailyDutyRoutes);
});

beforeEach(() => {
  vi.clearAllMocks();
  currentAuthRole = "ADMIN";

  mockPoolQuery.mockImplementation(async (sql: string) => {
    if (sql.includes("FROM users") && sql.includes("token_version")) {
      return {
        rows: [
          {
            id: currentAuthRole === "ADMIN" ? 1 : 2,
            username: currentAuthRole === "ADMIN" ? "admin" : "staff",
            role: currentAuthRole,
            employee_id: currentAuthRole === "ADMIN" ? null : 10,
            is_active: true,
            token_version: 0,
          },
        ],
      };
    }
    return { rows: [] };
  });

  mockClientQuery.mockImplementation(async (sql: string) => {
    if (sql.includes("FROM payroll")) return { rows: [] };
    if (sql.includes("FROM employees")) return { rows: [{ id: 10, status: "ACTIVE" }], rowCount: 1 };
    if (sql.includes("FROM shifts")) return { rows: [{ id: 2 }], rowCount: 1 };
    if (sql.includes("INSERT INTO employee_daily_duties") || sql.includes("UPDATE employee_daily_duties") || sql.includes("DELETE FROM employee_daily_duties")) {
      return { rows: [{ id: 1, employee_id: 10, shift_id: 2, duty_date: "2026-12-16" }], rowCount: 1 };
    }
    return { rows: [] };
  });

  mockPoolConnect.mockResolvedValue({
    query: mockClientQuery,
    release: mockClientRelease,
  });
});

afterAll(() => {
  vi.unstubAllEnvs();
});

describe("dailyDuty routes authorization", () => {
  it("returns 401 when unauthenticated", async () => {
    const res = await request(app).get("/api/daily-duties");
    expect(res.status).toBe(401);
  });

  it.each([
    ["get", "/api/daily-duties", undefined],
    ["post", "/api/daily-duties", { employee_id: 10, shift_id: 2, duty_date: "2026-12-16" }],
    ["post", "/api/daily-duties/bulk", { duty_date: "2026-12-16", assignments: [{ employee_id: 10, shift_id: 2 }] }],
    ["put", "/api/daily-duties/10/2026-12-16", { shift_id: 2 }],
    ["delete", "/api/daily-duties/10/2026-12-16", undefined],
  ] as const)("returns 403 for non-ADMIN on %s %s", async (method, path, body) => {
    currentAuthRole = "EMPLOYEE";
    const token = signToken("EMPLOYEE");
    const req = request(app)[method](path).set("Authorization", `Bearer ${token}`);
    const res = body ? await req.send(body) : await req;
    expect(res.status).toBe(403);
  });

  it("allows ADMIN on GET, POST, POST /bulk, PUT, DELETE", async () => {
    const token = signToken("ADMIN");
    expect((await request(app).get("/api/daily-duties").set("Authorization", `Bearer ${token}`)).status).toBe(200);
    expect((await request(app).post("/api/daily-duties").set("Authorization", `Bearer ${token}`).send({ employee_id: 10, shift_id: 2, duty_date: "2026-12-16" })).status).toBe(200);
    expect((await request(app).post("/api/daily-duties/bulk").set("Authorization", `Bearer ${token}`).send({ duty_date: "2026-12-16", assignments: [{ employee_id: 10, shift_id: 2 }] })).status).toBe(200);
    expect((await request(app).put("/api/daily-duties/10/2026-12-16").set("Authorization", `Bearer ${token}`).send({ shift_id: 2 })).status).toBe(200);
    expect((await request(app).delete("/api/daily-duties/10/2026-12-16").set("Authorization", `Bearer ${token}`)).status).toBe(200);
  });
});
