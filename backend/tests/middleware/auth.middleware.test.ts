
import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";

const { mockQuery } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    query: mockQuery,
  },
}));

vi.stubEnv(
  "JWT_SECRET",
  "vitest-only-test-secret-not-for-production",
);

let authenticateToken: typeof import("../../src/middleware/auth.middleware").authenticateToken;

function createMocks(authorization?: string) {
  const req = {
    headers: authorization ? { authorization } : {},
  } as Request;

  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  } as unknown as Response;

  const next = vi.fn() as unknown as NextFunction;

  return { req, res, next };
}

beforeAll(async () => {
  const middleware = await import(
    "../../src/middleware/auth.middleware"
  );

  authenticateToken = middleware.authenticateToken;
});

describe("authenticateToken", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects a missing authorization header", async () => {
    const { req, res, next } = createMocks();

    await authenticateToken(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Access token required",
    });
    expect(mockQuery).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects a malformed authorization header", async () => {
    const { req, res, next } = createMocks("Basic some-token");

    await authenticateToken(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Invalid authorization header format",
    });
    expect(mockQuery).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects an invalid JWT without querying the database", async () => {
    const { req, res, next } = createMocks("Bearer invalid-token");

    await authenticateToken(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Invalid access token",
    });
    expect(mockQuery).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects an expired JWT without querying the database", async () => {
    const token = jwt.sign(
      { id: 1, token_version: 0 },
      process.env.JWT_SECRET!,
      { expiresIn: -1 },
    );

    const { req, res, next } = createMocks(`Bearer ${token}`);

    await authenticateToken(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Access token has expired",
    });
    expect(mockQuery).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });


  it("rejects a user that does not exist", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const token = jwt.sign(
      { id: 99, token_version: 0 },
      process.env.JWT_SECRET!,
    );

    const { req, res, next } = createMocks(`Bearer ${token}`);

    await authenticateToken(req, res, next);

    expect(mockQuery).toHaveBeenCalledOnce();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "User account not found",
    });
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects an inactive user", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{
        id: 1,
        username: "test-admin",
        role: "ADMIN",
        employee_id: null,
        is_active: false,
        token_version: 0,
      }],
    });

    const token = jwt.sign(
      { id: 1, token_version: 0 },
      process.env.JWT_SECRET!,
    );

    const { req, res, next } = createMocks(`Bearer ${token}`);

    await authenticateToken(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "This account has been deactivated",
    });
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects a token with a mismatched token version", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{
        id: 1,
        username: "test-admin",
        role: "ADMIN",
        employee_id: null,
        is_active: true,
        token_version: 1,
      }],
    });

    const token = jwt.sign(
      { id: 1, token_version: 0 },
      process.env.JWT_SECRET!,
    );

    const { req, res, next } = createMocks(`Bearer ${token}`);

    await authenticateToken(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Session expired. Please log in again.",
    });
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects a token without a valid token version", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{
        id: 1,
        username: "test-admin",
        role: "ADMIN",
        employee_id: null,
        is_active: true,
        token_version: 0,
      }],
    });

    const token = jwt.sign(
      { id: 1 },
      process.env.JWT_SECRET!,
    );

    const { req, res, next } = createMocks(`Bearer ${token}`);

    await authenticateToken(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Session expired. Please log in again.",
    });
    expect(next).not.toHaveBeenCalled();
  });

  it("accepts a valid token for an active user", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{
        id: 1,
        username: "test-admin",
        role: "ADMIN",
        employee_id: 12,
        is_active: true,
        token_version: 0,
      }],
    });

    const token = jwt.sign(
      { id: 1, token_version: 0 },
      process.env.JWT_SECRET!,
    );

    const { req, res, next } = createMocks(`Bearer ${token}`);

    await authenticateToken(req, res, next);

    expect(mockQuery).toHaveBeenCalledOnce();
    expect((req as any).user).toEqual({
      id: 1,
      username: "test-admin",
      role: "ADMIN",
      employee_id: 12,
    });
    expect(next).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
  });

  it("returns 500 when the database query fails", async () => {
    mockQuery.mockRejectedValueOnce(
      new Error("Simulated database failure"),
    );

    const token = jwt.sign(
      { id: 1, token_version: 0 },
      process.env.JWT_SECRET!,
    );

    const { req, res, next } = createMocks(`Bearer ${token}`);
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    try {
      await authenticateToken(req, res, next);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Authentication service temporarily unavailable",
      });
      expect(next).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

});
