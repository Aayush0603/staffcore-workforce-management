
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
  mockCreateSalaryStructure,
  mockGetSalaryStructures,
  mockGetSalaryHistory,
} = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockCreateSalaryStructure: vi.fn(
    (_req: unknown, res: { status: (code: number) => { json: (body: unknown) => void }; json: (body: unknown) => void }) => {
      res.status(200).json({ success: true, handler: "create" });
    },
  ),
  mockGetSalaryStructures: vi.fn(
    (_req: unknown, res: { status: (code: number) => { json: (body: unknown) => void }; json: (body: unknown) => void }) => {
      res.status(200).json({ success: true, handler: "list" });
    },
  ),
  mockGetSalaryHistory: vi.fn(
    (_req: unknown, res: { status: (code: number) => { json: (body: unknown) => void }; json: (body: unknown) => void }) => {
      res.status(200).json({ success: true, handler: "history" });
    },
  ),
}));

vi.mock("../../src/config/db", () => ({
  default: { query: mockQuery },
}));

vi.mock("../../src/controllers/salaryStructure.controller", () => ({
  createSalaryStructure: mockCreateSalaryStructure,
  getSalaryStructures: mockGetSalaryStructures,
  getSalaryHistory: mockGetSalaryHistory,
}));

vi.stubEnv("JWT_SECRET", "vitest-only-test-secret-not-for-production");

let app: express.Express;

beforeAll(async () => {
  const salaryStructureRoutes = (
    await import("../../src/routes/salaryStructure.routes")
  ).default;

  app = express();
  app.use(express.json());
  app.use("/api/salary-structures", salaryStructureRoutes);
});

beforeEach(() => {
  vi.clearAllMocks();

  mockQuery.mockResolvedValue({
    rows: [
      {
        id: 1,
        username: "test-user",
        role: process.env.TEST_AUTH_ROLE || "ADMIN",
        employee_id: null,
        is_active: true,
        token_version: 0,
      },
    ],
  });
});

afterAll(() => {
  vi.unstubAllEnvs();
});

function makeToken(id = 1): string {
  return jwt.sign(
    { id, token_version: 0 },
    process.env.JWT_SECRET!,
    { expiresIn: "5m" },
  );
}

const endpoints = [
  {
    name: "create salary structure",
    method: "post" as const,
    path: "/api/salary-structures",
    handler: mockCreateSalaryStructure,
  },
  {
    name: "list salary structures",
    method: "get" as const,
    path: "/api/salary-structures",
    handler: mockGetSalaryStructures,
  },
  {
    name: "get salary history",
    method: "get" as const,
    path: "/api/salary-structures/history/7",
    handler: mockGetSalaryHistory,
  },
];

describe("Salary structure route authorization", () => {
  it.each(endpoints)(
    "rejects unauthenticated requests to $name",
    async ({ method, path, handler }) => {
      const response = await request(app)[method](path);

      expect(response.status).toBe(401);
      expect(handler).not.toHaveBeenCalled();
    },
  );

  it.each(endpoints)(
    "rejects authenticated non-ADMIN requests to $name",
    async ({ method, path, handler }) => {
      mockQuery.mockResolvedValue({
        rows: [
          {
            id: 1,
            username: "staff-user",
            role: "STAFF",
            employee_id: null,
            is_active: true,
            token_version: 0,
          },
        ],
      });

      const response = await request(app)
        [method](path)
        .set("Authorization", `Bearer ${makeToken()}`);

      expect(response.status).toBe(403);
      expect(handler).not.toHaveBeenCalled();
    },
  );

  it.each(endpoints)(
    "allows an ADMIN through to the $name handler",
    async ({ method, path, handler }) => {
      const response = await request(app)
        [method](path)
        .set("Authorization", `Bearer ${makeToken()}`);

      expect(response.status).toBe(200);
      expect(handler).toHaveBeenCalledOnce();
    },
  );
});
