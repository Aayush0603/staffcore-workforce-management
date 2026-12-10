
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

const { mockQuery } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    query: mockQuery,
    connect: vi.fn(),
  },
}));

vi.stubEnv(
  "JWT_SECRET",
  "vitest-only-test-secret-not-for-production",
);

let app: express.Express;

beforeAll(async () => {
  const auditLogRoutes = (
    await import("../../src/routes/auditLog.routes")
  ).default;

  app = express();
  app.use(express.json());
  app.use("/api/audit-logs", auditLogRoutes);
});


beforeEach(() => {
  vi.clearAllMocks();

  mockQuery.mockImplementation(async (sql: string) => {
    // First query: authenticate the user from the database.
    if (
      sql.includes("FROM users") &&
      sql.includes("token_version")
    ) {
      return {
        rows: [
          {
            id: 1,
            username: "test-admin",
            role: "ADMIN",
            employee_id: null,
            is_active: true,
            token_version: 0,
          },
        ],
      };
    }

    if (sql.includes("SELECT COUNT(*)::int AS total")) {
      return {
        rows: [{ total: 1 }],
      };
    }

    // Data query: retrieve audit logs.
    if (sql.includes("FROM audit_logs al")) {
      return {
        rows: [
          {
            id: 12,
            created_at: new Date("2026-10-15T10:30:00.000Z"),
            performed_by: "test-admin",
            action: "UPDATE",
            module: "Employee",
            record_id: 42,
            details: "Updated employee details",
          },
        ],
      };
    }

    throw new Error(
      `Unexpected database query in audit-log route test: ${sql}`,
    );
  });
});


afterAll(() => {
  vi.unstubAllEnvs();
});

function makeToken(id: number, tokenVersion = 0): string {
  return jwt.sign(
    { id, token_version: tokenVersion },
    process.env.JWT_SECRET!,
    { expiresIn: "5m" },
  );
}

describe("GET /api/audit-logs", () => {
  it("returns audit logs for an authenticated ADMIN", async () => {
    const response = await request(app)
      .get("/api/audit-logs")
      .set("Authorization", `Bearer ${makeToken(1)}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      success: true,
      count: 1,
      data: [
        {
          id: 12,
          created_at: "2026-10-15T10:30:00.000Z",
          performed_by: "test-admin",
          action: "UPDATE",
          module: "Employee",
          record_id: 42,
          details: "Updated employee details",
        },
      ],
      pagination: {
        page: 1,
        limit: 50,
        total: 1,
        totalPages: 1,
      },
    });

expect(mockQuery).toHaveBeenCalledTimes(3);

const sql = String(mockQuery.mock.calls[2][0]);

    expect(sql).toContain("FROM audit_logs al");
    expect(sql).toContain("LEFT JOIN users u");
    expect(sql).toContain("ORDER BY al.created_at DESC, al.id DESC");
  });

  it("rejects a request without a token", async () => {
    const response = await request(app)
      .get("/api/audit-logs");

    expect(response.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects an authenticated non-ADMIN user", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (
        sql.includes("FROM users") &&
        sql.includes("token_version")
      ) {
        return {
          rows: [
            {
              id: 2,
              username: "test-staff",
              role: "STAFF",
              employee_id: null,
              is_active: true,
              token_version: 0,
            },
          ],
        };
      }

      throw new Error("Audit query should not run for non-ADMIN");
    });

    const response = await request(app)
      .get("/api/audit-logs")
      .set("Authorization", `Bearer ${makeToken(2)}`);

    expect(response.status).toBe(403);
    expect(mockQuery).toHaveBeenCalledOnce();
  });


it("returns 500 when the audit-log query fails", async () => {
  mockQuery.mockImplementation(async (sql: string) => {
    if (
      sql.includes("FROM users") &&
      sql.includes("token_version")
    ) {
      return {
        rows: [
          {
            id: 1,
            username: "test-admin",
            role: "ADMIN",
            employee_id: null,
            is_active: true,
            token_version: 0,
          },
        ],
      };
    }

    if (sql.includes("FROM audit_logs al")) {
      throw new Error("Simulated audit-log database failure");
    }

    throw new Error("Unexpected database query in audit-log route test");
  });

  const consoleError = vi
    .spyOn(console, "error")
    .mockImplementation(() => {});

  try {
    const response = await request(app)
      .get("/api/audit-logs")
      .set("Authorization", `Bearer ${makeToken(1)}`);

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      success: false,
      message: "Failed to fetch audit logs",
    });
  } finally {
    consoleError.mockRestore();
  }
});
});
