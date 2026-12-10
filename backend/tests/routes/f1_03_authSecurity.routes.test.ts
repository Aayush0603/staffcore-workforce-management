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

interface MockUserRow {
  id: number;
  username: string;
  password_hash: string;
  role: string;
  employee_id: number | null;
  is_active: boolean;
  token_version: number;
  full_name?: string | null;
  email?: string | null;
  phone?: string | null;
}

const { mockQuery, mockCompare, mockIngestRawAgentPunches } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockCompare: vi.fn(),
  mockIngestRawAgentPunches: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: { query: mockQuery },
}));

vi.mock("bcryptjs", () => ({
  default: {
    compare: mockCompare,
    hash: vi.fn(),
  },
}));

vi.mock(
  "../../src/services/attendanceMachine/agentRawIngestion.service",
  () => ({
    ingestRawAgentPunches: mockIngestRawAgentPunches,
  }),
);

const TEST_JWT_SECRET = "vitest-f1-03-auth-security-secret";
const TEST_AGENT_SECRET = "vitest-f1-03-agent-secret-32chars";

vi.stubEnv("JWT_SECRET", TEST_JWT_SECRET);
vi.stubEnv("ATTENDANCE_AGENT_SECRET", TEST_AGENT_SECRET);

let usersStore: Map<number, MockUserRow>;

function setupMockDb() {
  usersStore = new Map<number, MockUserRow>([
    [
      1,
      {
        id: 1,
        username: "admin1",
        password_hash: "hash1",
        role: "ADMIN",
        employee_id: null,
        is_active: true,
        token_version: 0,
        full_name: "Admin One",
        email: "admin1@hospital.local",
        phone: "1111111111",
      },
    ],
    [
      2,
      {
        id: 2,
        username: "admin2",
        password_hash: "hash2",
        role: "ADMIN",
        employee_id: null,
        is_active: true,
        token_version: 0,
        full_name: "Admin Two",
        email: "admin2@hospital.local",
        phone: "2222222222",
      },
    ],
    [
      3,
      {
        id: 3,
        username: "emp1",
        password_hash: "hash3",
        role: "EMPLOYEE",
        employee_id: 101,
        is_active: true,
        token_version: 0,
      },
    ],
  ]);

  mockQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
    const normalized = sql.replace(/\s+/g, " ").trim();

    if (normalized.includes("FROM users WHERE username = $1")) {
      const uname = String(params[0]);
      const found = Array.from(usersStore.values()).find((u) => u.username === uname);
      return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
    }

    if (normalized.includes("FROM users WHERE id = $1")) {
      const id = Number(params[0]);
      const found = usersStore.get(id);
      return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
    }

    if (normalized.includes("FROM users u LEFT JOIN employees e")) {
      const id = Number(params[0]);
      const found = usersStore.get(id);
      return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
    }

    if (normalized.includes("UPDATE users SET token_version = token_version + 1")) {
      const id = Number(params[0]);
      const found = usersStore.get(id);
      if (found && found.role === "ADMIN") {
        found.token_version += 1;
        return { rows: [{ id: found.id, token_version: found.token_version }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }

    return { rows: [], rowCount: 0 };
  });
}

describe("F1-03 Authentication Security", () => {
  afterAll(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("JWT_SECRET", TEST_JWT_SECRET);
    vi.stubEnv("ATTENDANCE_AGENT_SECRET", TEST_AGENT_SECRET);
    setupMockDb();
  });

  describe("Login rate limiting", () => {
    let limiterApp: express.Express;

    beforeAll(async () => {
      const [{ createLoginRateLimiter }, { loginUser, getCurrentUser }, { authenticateToken }, { authorizeRoles }, agentRoutes] =
        await Promise.all([
          import("../../src/middleware/rateLimit.middleware"),
          import("../../src/controllers/auth.controller"),
          import("../../src/middleware/auth.middleware"),
          import("../../src/middleware/role.middleware"),
          import("../../src/routes/attendanceMachine.routes"),
        ]);

      limiterApp = express();
      limiterApp.use(express.json());
      limiterApp.post("/api/auth/login", createLoginRateLimiter({ limit: 3, windowMs: 60_000 }), loginUser);
      limiterApp.get("/api/auth/me", authenticateToken, authorizeRoles("ADMIN"), getCurrentUser);
      limiterApp.use("/api/attendance-machine", agentRoutes.default);
    });

    it("returns 429 after exceeding failed login attempts and does not count successful logins", async () => {
      // 2 successful logins must not consume the failure budget
      mockCompare.mockResolvedValue(true);
      for (let i = 0; i < 2; i++) {
        const okRes = await request(limiterApp)
          .post("/api/auth/login")
          .send({ username: "admin1", password: "correct" });
        expect(okRes.status).toBe(200);
      }

      // 3 failed logins reach the limit (3)
      mockCompare.mockResolvedValue(false);
      for (let i = 0; i < 3; i++) {
        const failRes = await request(limiterApp)
          .post("/api/auth/login")
          .send({ username: "admin1", password: "wrong" });
        expect(failRes.status).toBe(401);
        expect(failRes.headers["ratelimit"]).toBeDefined();
      }

      // 4th failed login is blocked with 429
      const blockedRes = await request(limiterApp)
        .post("/api/auth/login")
        .send({ username: "admin1", password: "wrong" });
      expect(blockedRes.status).toBe(429);
      expect(blockedRes.body).toEqual({
        success: false,
        message: "Too many failed login attempts. Please try again later.",
      });

      // Other routes (e.g. /api/auth/me and agent-sync) are NOT rate-limited by login limiter
      const adminToken = jwt.sign(
        { id: 1, username: "admin1", role: "ADMIN", token_version: 0 },
        TEST_JWT_SECRET,
        { expiresIn: "1h" },
      );
      const meRes = await request(limiterApp)
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${adminToken}`);
      expect(meRes.status).toBe(200);

      mockIngestRawAgentPunches.mockResolvedValueOnce({
        totalReceived: 1,
        inserted: 1,
        duplicates: 0,
        mapped: 1,
        unmapped: 0,
        queueEnqueued: 1,
      });
      const agentRes = await request(limiterApp)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", TEST_AGENT_SECRET)
        .send({
          deviceSerial: "DEV1",
          sourceTable: "dbo.Atten",
          punches: [{ employeeCode: "41", punchTime: "2026-10-19T08:30:00.000Z", direction: "in" }],
        });
      expect(agentRes.status).toBe(200);
    });
  });

  describe("Server-side ADMIN logout & token_version invalidation", () => {
    let authApp: express.Express;

    beforeAll(async () => {
      const authRoutes = await import("../../src/routes/auth.routes");
      authApp = express();
      authApp.use(express.json());
      authApp.use("/api/auth", authRoutes.default);
    });

    it("rejects unauthenticated logout with 401 and non-ADMIN logout with 403", async () => {
      const unauth = await request(authApp).post("/api/auth/logout");
      expect(unauth.status).toBe(401);

      const empToken = jwt.sign(
        { id: 3, username: "emp1", role: "EMPLOYEE", token_version: 0 },
        TEST_JWT_SECRET,
        { expiresIn: "1h" },
      );
      const empRes = await request(authApp)
        .post("/api/auth/logout")
        .set("Authorization", `Bearer ${empToken}`);
      expect(empRes.status).toBe(403);
    });

    it("invalidates all sessions for logged-out ADMIN without affecting other ADMINs, and allows fresh login", async () => {
      mockCompare.mockResolvedValue(true);

      // Admin 1 logs in twice (two browser sessions)
      const login1a = await request(authApp)
        .post("/api/auth/login")
        .send({ username: "admin1", password: "correct" });
      const login1b = await request(authApp)
        .post("/api/auth/login")
        .send({ username: "admin1", password: "correct" });

      // Admin 2 logs in
      const login2 = await request(authApp)
        .post("/api/auth/login")
        .send({ username: "admin2", password: "correct" });

      expect(login1a.status).toBe(200);
      expect(login1b.status).toBe(200);
      expect(login2.status).toBe(200);

      // Admin 1 logs out using session A
      const logoutRes = await request(authApp)
        .post("/api/auth/logout")
        .set("Authorization", `Bearer ${login1a.body.token}`);
      expect(logoutRes.status).toBe(200);
      expect(usersStore.get(1)?.token_version).toBe(1);
      expect(usersStore.get(2)?.token_version).toBe(0);

      // Both Admin 1 session A and session B are now rejected with 401
      const me1a = await request(authApp)
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${login1a.body.token}`);
      const me1b = await request(authApp)
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${login1b.body.token}`);
      expect(me1a.status).toBe(401);
      expect(me1b.status).toBe(401);

      // Repeated/stale logout using invalidated token returns 401 safely
      const staleLogout = await request(authApp)
        .post("/api/auth/logout")
        .set("Authorization", `Bearer ${login1a.body.token}`);
      expect(staleLogout.status).toBe(401);

      // Admin 2 session remains valid
      const me2 = await request(authApp)
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${login2.body.token}`);
      expect(me2.status).toBe(200);

      // Admin 1 logs in again and gets new token_version = 1
      const login1New = await request(authApp)
        .post("/api/auth/login")
        .send({ username: "admin1", password: "correct" });
      expect(login1New.status).toBe(200);
      const decodedNew = jwt.verify(login1New.body.token, TEST_JWT_SECRET) as jwt.JwtPayload;
      expect(decodedNew.token_version).toBe(1);

      const me1New = await request(authApp)
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${login1New.body.token}`);
      expect(me1New.status).toBe(200);
    });
  });
});
