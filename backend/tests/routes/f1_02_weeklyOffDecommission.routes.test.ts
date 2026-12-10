import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import type express from "express";

const TEST_JWT_SECRET = "vitest-f1-02-weekly-off-decommission";

vi.stubEnv("JWT_SECRET", TEST_JWT_SECRET);

let app: express.Express;

beforeAll(async () => {
  const mod = await import("../../src/app");
  app = mod.default;
});

afterAll(() => {
  vi.unstubAllEnvs();
});

describe("F1-02 Weekly-off routes decommissioned", () => {
  const adminToken = jwt.sign(
    { id: 1, username: "admin", role: "ADMIN", token_version: 1 },
    TEST_JWT_SECRET,
    { expiresIn: "1h" },
  );

  it("returns 404 for GET /api/employees/:id/weekly-off", async () => {
    const res = await request(app)
      .get("/api/employees/101/weekly-off")
      .set("Authorization", `Bearer ${adminToken}`);

    expect(res.status).toBe(404);
  });

  it("returns 404 for POST /api/employees/:id/weekly-off", async () => {
    const res = await request(app)
      .post("/api/employees/101/weekly-off")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ day_of_week: "Sunday" });

    expect(res.status).toBe(404);
  });

  it("returns 404 for PUT /api/employees/:id/weekly-off", async () => {
    const res = await request(app)
      .put("/api/employees/101/weekly-off")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ day_of_week: "Monday" });

    expect(res.status).toBe(404);
  });
});
