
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

const { mockQuery, mockGetOrganization, mockUpdateOrganization } =
  vi.hoisted(() => ({
    mockQuery: vi.fn(),
    mockGetOrganization: vi.fn(
      (_req: unknown, res: express.Response) => {
        res.status(200).json({ success: true, handler: "get" });
      },
    ),
    mockUpdateOrganization: vi.fn(
      (_req: unknown, res: express.Response) => {
        res.status(200).json({ success: true, handler: "update" });
      },
    ),
  }));

vi.mock("../../src/config/db", () => ({
  default: { query: mockQuery },
}));

vi.mock("../../src/controllers/organization.controller", () => ({
  getOrganization: mockGetOrganization,
  updateOrganization: mockUpdateOrganization,
}));

vi.stubEnv("JWT_SECRET", "vitest-only-test-secret-not-for-production");

let app: express.Express;

beforeAll(async () => {
  const routes = (await import("../../src/routes/organization.routes")).default;
  app = express();
  app.use(express.json());
  app.use("/api/organization", routes);
});

beforeEach(() => {
  vi.clearAllMocks();
  mockQuery.mockResolvedValue({
    rows: [{
      id: 1,
      username: "test-user",
      role: "ADMIN",
      employee_id: null,
      is_active: true,
      token_version: 0,
    }],
  });
});

afterAll(() => {
  vi.unstubAllEnvs();
});

function makeToken(): string {
  return jwt.sign(
    { id: 1, token_version: 0 },
    process.env.JWT_SECRET!,
    { expiresIn: "5m" },
  );
}

describe("Organization route authorization", () => {
  it("rejects unauthenticated settings reads", async () => {
    const response = await request(app).get("/api/organization");

    expect(response.status).toBe(401);
    expect(mockGetOrganization).not.toHaveBeenCalled();
  });

  it("rejects authenticated non-ADMIN users reading settings with 403", async () => {
    mockQuery.mockResolvedValue({
      rows: [{
        id: 1,
        username: "staff-user",
        role: "STAFF",
        employee_id: 7,
        is_active: true,
        token_version: 0,
      }],
    });

    const response = await request(app)
      .get("/api/organization")
      .set("Authorization", `Bearer ${makeToken()}`);

    expect(response.status).toBe(403);
    expect(mockGetOrganization).not.toHaveBeenCalled();
  });

  it("allows ADMIN users to read settings", async () => {
    mockQuery.mockResolvedValue({
      rows: [{
        id: 1,
        username: "admin-user",
        role: "ADMIN",
        employee_id: null,
        is_active: true,
        token_version: 0,
      }],
    });

    const response = await request(app)
      .get("/api/organization")
      .set("Authorization", `Bearer ${makeToken("ADMIN")}`);

    expect(response.status).toBe(200);
    expect(mockGetOrganization).toHaveBeenCalledOnce();
  });

  it("rejects unauthenticated settings updates", async () => {
    const response = await request(app)
      .put("/api/organization")
      .send({ organization_name: "Unauthorized change" });

    expect(response.status).toBe(401);
    expect(mockUpdateOrganization).not.toHaveBeenCalled();
  });

  it("rejects STAFF settings updates", async () => {
    mockQuery.mockResolvedValue({
      rows: [{
        id: 1,
        username: "staff-user",
        role: "STAFF",
        employee_id: 7,
        is_active: true,
        token_version: 0,
      }],
    });

    const response = await request(app)
      .put("/api/organization")
      .set("Authorization", `Bearer ${makeToken()}`)
      .send({ organization_name: "Unauthorized change" });

    expect(response.status).toBe(403);
    expect(mockUpdateOrganization).not.toHaveBeenCalled();
  });

  it("allows ADMIN settings updates", async () => {
    const response = await request(app)
      .put("/api/organization")
      .set("Authorization", `Bearer ${makeToken()}`)
      .send({ organization_name: "Test organization" });

    expect(response.status).toBe(200);
    expect(mockUpdateOrganization).toHaveBeenCalledOnce();
  });
});
