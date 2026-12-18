import { EventEmitter } from "events";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

import {
  createPerfRequestMiddleware,
  isPerfLoggingEnabled,
  recordAuthMs,
  recordBcryptMs,
  recordDbQueryMs,
} from "../../src/utils/perfLogger";

function createMockReqRes(method: string, path: string, statusCode = 200) {
  const req = { method, path } as unknown as Request;
  const res = new EventEmitter() as unknown as Response & EventEmitter;
  (res as unknown as { statusCode: number }).statusCode = statusCode;
  return { req, res };
}

describe("perfLogger", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("is disabled by default when ENABLE_PERF_LOGS is unset", () => {
    vi.stubEnv("ENABLE_PERF_LOGS", "");
    expect(isPerfLoggingEnabled()).toBe(false);

    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const mw = createPerfRequestMiddleware({ totalCount: 5, idleCount: 4, waitingCount: 0 });
    const { req, res } = createMockReqRes("GET", "/api/dashboard/stats");

    mw(req, res, () => {
      res.emit("finish");
    });

    expect(infoSpy).not.toHaveBeenCalled();
  });

  it("emits sanitized JSON log for target endpoints when ENABLE_PERF_LOGS=true", () => {
    vi.stubEnv("ENABLE_PERF_LOGS", "true");
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const mw = createPerfRequestMiddleware({ totalCount: 8, idleCount: 5, waitingCount: 1 });
    const { req, res } = createMockReqRes("GET", "/api/dashboard/stats", 200);

    mw(req, res, () => {
      recordAuthMs(3.45);
      recordDbQueryMs(12.5);
      recordDbQueryMs(4.25);
      res.emit("finish");
    });

    expect(infoSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String(infoSpy.mock.calls[0][0]));
    expect(logged).toMatchObject({
      type: "PERF",
      method: "GET",
      endpoint: "/api/dashboard/stats",
      statusCode: 200,
      auth_ms: 3.45,
      bcrypt_ms: null,
      db_query_ms: 16.75,
      db_query_count: 2,
      pool: { totalCount: 8, idleCount: 5, waitingCount: 1 },
    });
    expect(typeof logged.requestId).toBe("string");
    expect(typeof logged.total_ms).toBe("number");
  });

  it("records bcrypt_ms on POST /api/auth/login and excludes sensitive data", () => {
    vi.stubEnv("ENABLE_PERF_LOGS", "true");
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const mw = createPerfRequestMiddleware({ totalCount: 2, idleCount: 2, waitingCount: 0 });
    const { req, res } = createMockReqRes("POST", "/api/auth/login", 200);

    mw(req, res, () => {
      recordDbQueryMs(5.1);
      recordBcryptMs(85.2);
      res.emit("finish");
    });

    const raw = String(infoSpy.mock.calls[0][0]);
    const logged = JSON.parse(raw);
    expect(logged.bcrypt_ms).toBe(85.2);
    expect(logged.auth_ms).toBeNull();
    expect(raw).not.toContain("password");
    expect(raw).not.toContain("token");
  });

  it("logs failed requests with their statusCode and skips non-target endpoints", () => {
    vi.stubEnv("ENABLE_PERF_LOGS", "true");
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const mw = createPerfRequestMiddleware({ totalCount: 1, idleCount: 1, waitingCount: 0 });

    const { req: errReq, res: errRes } = createMockReqRes("GET", "/api/employees", 500);
    mw(errReq, errRes, () => errRes.emit("finish"));

    const { req: otherReq, res: otherRes } = createMockReqRes("GET", "/api/shifts", 200);
    mw(otherReq, otherRes, () => otherRes.emit("finish"));

    expect(infoSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(infoSpy.mock.calls[0][0])).statusCode).toBe(500);
  });
});
