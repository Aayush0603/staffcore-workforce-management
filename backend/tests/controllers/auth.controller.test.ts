
import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Request, Response } from "express";
import jwt from "jsonwebtoken";

const { mockQuery, mockCompare, mockHash } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockCompare: vi.fn(),
  mockHash: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    query: mockQuery,
  },
}));

vi.mock("bcryptjs", () => ({
  default: {
    compare: mockCompare,
    hash: mockHash,
  },
}));

vi.stubEnv(
  "JWT_SECRET",
  "vitest-only-test-secret-not-for-production",
);

let loginUser: typeof import("../../src/controllers/auth.controller").loginUser;
let logoutUser: typeof import("../../src/controllers/auth.controller").logoutUser;

function createMocks(body: unknown) {
  const req = { body } as Request;

  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  } as unknown as Response;

  return { req, res };
}

beforeAll(async () => {
  const controller = await import(
    "../../src/controllers/auth.controller"
  );

  loginUser = controller.loginUser;
  logoutUser = controller.logoutUser;
});

describe("loginUser", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects missing credentials", async () => {
    const { req, res } = createMocks({});

    await loginUser(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects an empty username or password", async () => {
    const { req, res } = createMocks({
      username: "   ",
      password: "password123",
    });

    await loginUser(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("returns a generic error when the user does not exist", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const { req, res } = createMocks({
      username: "unknown-user",
      password: "password123",
    });

    await loginUser(req, res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Invalid username or password",
    });
    expect(mockCompare).not.toHaveBeenCalled();
  });

  it("rejects an inactive account", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{
        id: 1,
        username: "test-admin",
        password_hash: "fake-hash",
        role: "ADMIN",
        is_active: false,
        token_version: 0,
      }],
    });

    const { req, res } = createMocks({
      username: "test-admin",
      password: "password123",
    });

    await loginUser(req, res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Invalid username or password",
    });
    expect(mockCompare).not.toHaveBeenCalled();
  });

  it("rejects an incorrect password", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{
        id: 1,
        username: "test-admin",
        password_hash: "fake-hash",
        role: "ADMIN",
        is_active: true,
        token_version: 0,
      }],
    });
    mockCompare.mockResolvedValueOnce(false);

    const { req, res } = createMocks({
      username: "test-admin",
      password: "wrong-password",
    });

    await loginUser(req, res);

    expect(mockCompare).toHaveBeenCalledWith(
      "wrong-password",
      "fake-hash",
    );
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Invalid username or password",
    });
  });

  it("logs in successfully and returns a valid JWT", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{
        id: 1,
        username: "test-admin",
        password_hash: "fake-hash",
        role: "ADMIN",
        is_active: true,
        token_version: 2,
      }],
    });
    mockCompare.mockResolvedValueOnce(true);

    const { req, res } = createMocks({
      username: " test-admin ",
      password: "correct-password",
    });

    await loginUser(req, res);

    expect(mockQuery).toHaveBeenCalledWith(
      expect.any(String),
      ["test-admin"],
    );
    expect(res.status).toHaveBeenCalledWith(200);

    const response = vi.mocked(res.json).mock.calls[0][0] as {
      success: boolean;
      token: string;
      user: {
        id: number;
        username: string;
        role: string;
      };
    };

    expect(response.success).toBe(true);
    expect(response.user).toEqual({
      id: 1,
      username: "test-admin",
      role: "ADMIN",
    });

    const decoded = jwt.verify(
      response.token,
      process.env.JWT_SECRET!,
    ) as jwt.JwtPayload;

    expect(decoded.id).toBe(1);
    expect(decoded.token_version).toBe(2);
    expect(decoded.exp).toBeTypeOf("number");
  });

  it("rejects valid legacy EMPLOYEE credentials without issuing a JWT", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{
        id: 5,
        username: "legacy-employee",
        password_hash: "fake-hash",
        role: "EMPLOYEE",
        is_active: true,
        token_version: 0,
      }],
    });
    mockCompare.mockResolvedValueOnce(true);

    const { req, res } = createMocks({
      username: "legacy-employee",
      password: "correct-password",
    });

    await loginUser(req, res);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Administrator access is required",
    });
    const payload = vi.mocked(res.json).mock.calls[0][0] as Record<string, unknown>;
    expect(payload.token).toBeUndefined();
  });

  it.each(["STAFF", "SUPER_ADMIN", "DOCTOR"])(
    "rejects unsupported role (%s) without issuing a JWT",
    async (role) => {
      mockQuery.mockResolvedValueOnce({
        rows: [{
          id: 9,
          username: "non-admin",
          password_hash: "fake-hash",
          role,
          is_active: true,
          token_version: 0,
        }],
      });
      mockCompare.mockResolvedValueOnce(true);

      const { req, res } = createMocks({
        username: "non-admin",
        password: "correct-password",
      });

      await loginUser(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Administrator access is required",
      });
      const payload = vi.mocked(res.json).mock.calls[0][0] as Record<string, unknown>;
      expect(payload.token).toBeUndefined();
    },
  );

  it("returns 500 when the database query fails", async () => {
    mockQuery.mockRejectedValueOnce(
      new Error("Simulated database failure"),
    );

    const { req, res } = createMocks({
      username: "test-admin",
      password: "password123",
    });

    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    try {
      await loginUser(req, res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Login failed",
      });
    } finally {
      consoleError.mockRestore();
    }
  });
});

describe("logoutUser", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects unauthenticated requests with 401", async () => {
    const req = {} as Request;
    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    } as unknown as Response;

    await logoutUser(req, res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("increments token_version exclusively for the authenticated ADMIN", async () => {
    mockQuery.mockResolvedValueOnce({
      rowCount: 1,
      rows: [{ id: 1, token_version: 3 }],
    });

    const req = { user: { id: 1, role: "ADMIN" } } as unknown as Request;
    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    } as unknown as Response;

    await logoutUser(req, res);

    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("token_version = token_version + 1"),
      [1],
    );
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("role = 'ADMIN'"),
      [1],
    );
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      message: "Logged out successfully",
    });
  });

  it("returns 401 when no matching ADMIN row is updated", async () => {
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] });

    const req = { user: { id: 99, role: "ADMIN" } } as unknown as Request;
    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    } as unknown as Response;

    await logoutUser(req, res);

    expect(res.status).toHaveBeenCalledWith(401);
  });
});
