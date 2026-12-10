import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import jwt from "jsonwebtoken";

const { mockQuery } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    query: mockQuery,
  },
}));

vi.stubEnv("JWT_SECRET", "vitest-only-test-secret-not-for-production");

let app: express.Express;

function makeToken(role: "ADMIN" | "EMPLOYEE" = "ADMIN", id = 1): string {
  return jwt.sign(
    {
      id,
      username: role === "ADMIN" ? "admin-user" : "employee-user",
      role,
      token_version: 1,
    },
    process.env.JWT_SECRET as string,
    { expiresIn: "1h" },
  );
}

beforeAll(async () => {
  const routes = (await import("../../src/routes/notification.routes")).default;
  app = express();
  app.use(express.json());
  app.use("/api/notifications", routes);
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/notifications authorization", () => {
  it("returns 401 when unauthenticated", async () => {
    const response = await request(app).get("/api/notifications");

    expect(response.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("returns 403 when authenticated as EMPLOYEE", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 2,
          username: "employee-user",
          role: "EMPLOYEE",
          employee_id: 10,
          is_active: true,
          token_version: 1,
        },
      ],
    });

    const response = await request(app)
      .get("/api/notifications")
      .set("Authorization", `Bearer ${makeToken("EMPLOYEE", 2)}`);

    expect(response.status).toBe(403);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("returns 200 with notifications when authenticated as ADMIN", async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          {
            id: 1,
            username: "admin-user",
            role: "ADMIN",
            employee_id: null,
            is_active: true,
            token_version: 1,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: 42,
            employee_id: 7,
            employee_code: "EMP007",
            full_name: "Dr. Meera Nair",
            attendance_date: "2026-12-01",
            check_in: "2026-12-01T08:00:00Z",
            check_out: null,
            status: "MISSING_CHECKOUT",
            shift_name: "Morning",
            start_time: "08:00:00",
            end_time: "16:00:00",
            required_hours: 8,
            expected_checkout: "2026-12-01T16:00:00Z",
          },
        ],
      });

    const response = await request(app)
      .get("/api/notifications")
      .set("Authorization", `Bearer ${makeToken("ADMIN", 1)}`);

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.count).toBe(1);
    expect(response.body.data[0].employeeCode).toBe("EMP007");
  });
});
