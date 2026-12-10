
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import jwt from "jsonwebtoken";

const {
  mockQuery,
  mockConnect,
  mockClientQuery,
  mockRelease,
  mockHash,
} = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockConnect: vi.fn(),
  mockClientQuery: vi.fn(),
  mockRelease: vi.fn(),
  mockHash: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    query: mockQuery,
    connect: mockConnect,
  },
}));

vi.mock("bcryptjs", () => ({
  default: { hash: mockHash },
}));

vi.stubEnv("JWT_SECRET", "vitest-only-test-secret-not-for-production");

let app: express.Express;

beforeAll(async () => {
  // Import after mocks and the test-only JWT secret are configured.
  const userRoutes = (await import("../../src/routes/user.routes")).default;

  app = express();
  app.use(express.json());
  app.use("/api/users", userRoutes);
});


beforeEach(() => {
  vi.clearAllMocks();

  mockQuery.mockImplementation(async (sql: string) => {
    if (sql.includes("SELECT") && sql.includes("FROM users")) {
      if (sql.includes("token_version")) {
        // Authentication middleware lookup.
        return {
          rows: [{
            id: 1,
            username: "test-user",
            role: process.env.TEST_AUTH_ROLE || "ADMIN",
            employee_id: null,
            is_active: true,
            token_version: 0,
          }],
        };
      }
    }

    throw new Error("Unexpected pool query in route test");
  });

  mockClientQuery.mockImplementation(async (sql: string) => {
    if (sql.includes("SELECT id, username")) {
      // Password-reset target-user lookup.
      return {
        rows: [{
          id: 7,
          username: "test-target",
        }],
      };
    }

    if (sql.includes("UPDATE users")) {
      return { rows: [], rowCount: 1 };
    }

    // BEGIN, audit INSERT, COMMIT and ROLLBACK.
    return { rows: [] };
  });

  mockConnect.mockResolvedValue({
    query: mockClientQuery,
    release: mockRelease,
  });

  mockHash.mockResolvedValue("mocked-password-hash");
});


afterAll(() => {
  vi.unstubAllEnvs();
});

function makeToken(role: string, id = 1): string {
  return jwt.sign(
    { id, token_version: 0 },
    process.env.JWT_SECRET!,
    { expiresIn: "5m" },
  );
}

describe("PATCH /api/users/:id/password authorization", () => {
  it("rejects a missing token with 401", async () => {
    const response = await request(app)
      .patch("/api/users/7/password")
      .send({
        newPassword: "NewPassword123",
        confirmPassword: "NewPassword123",
      });

    expect(response.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockHash).not.toHaveBeenCalled();
  });

  it("rejects an invalid token with 401", async () => {
    const response = await request(app)
      .patch("/api/users/7/password")
      .set("Authorization", "Bearer invalid-token")
      .send({
        newPassword: "NewPassword123",
        confirmPassword: "NewPassword123",
      });

    expect(response.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockHash).not.toHaveBeenCalled();
  });

it("rejects an authenticated non-ADMIN user with 403", async () => {
  vi.stubEnv("TEST_AUTH_ROLE", "STAFF");

  try {
    const response = await request(app)
      .patch("/api/users/7/password")
      .set("Authorization", `Bearer ${makeToken("STAFF")}`)
      .send({
        newPassword: "NewPassword123",
        confirmPassword: "NewPassword123",
      });

    expect(response.status).toBe(403);
    expect(mockQuery).toHaveBeenCalledOnce();
    expect(mockHash).not.toHaveBeenCalled();
  } finally {
    vi.stubEnv("TEST_AUTH_ROLE", "ADMIN");
  }
});

  it("allows an ADMIN through to the password-reset controller", async () => {
    const response = await request(app)
      .patch("/api/users/7/password")
      .set("Authorization", `Bearer ${makeToken("ADMIN")}`)
      .send({
        newPassword: "NewPassword123",
        confirmPassword: "NewPassword123",
      });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      success: true,
      message: "Password reset successfully",
    });

// Authentication uses pool.query; password reset uses the transaction client.
expect(mockQuery).toHaveBeenCalledTimes(1);
expect(mockConnect).toHaveBeenCalledTimes(1);
expect(mockHash).toHaveBeenCalledWith("NewPassword123", 10);

const statements = mockClientQuery.mock.calls.map(
  ([sql]) => String(sql).trim(),
);

expect(statements).toContain("BEGIN");
expect(
  statements.some((sql) => sql.includes("UPDATE users")),
).toBe(true);
expect(
  statements.some((sql) => sql.includes("INSERT INTO audit_logs")),
).toBe(true);
expect(statements).toContain("COMMIT");
expect(statements).not.toContain("ROLLBACK");
expect(mockRelease).toHaveBeenCalledTimes(1);
  });
});
