import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-for-proxy-tests";
});

vi.mock("../../src/config/db", () => ({
  default: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

import { resolveTrustProxy } from "../../src/app";
import { createLoginRateLimiter } from "../../src/middleware/rateLimit.middleware";

describe("resolveTrustProxy", () => {
  it("returns false for undefined, empty, whitespace, and 'false'", () => {
    expect(resolveTrustProxy(undefined)).toBe(false);
    expect(resolveTrustProxy("")).toBe(false);
    expect(resolveTrustProxy("   ")).toBe(false);
    expect(resolveTrustProxy("false")).toBe(false);
    expect(resolveTrustProxy(" FALSE ")).toBe(false);
  });

  it("parses non-negative safe integer hop counts", () => {
    expect(resolveTrustProxy("0")).toBe(0);
    expect(resolveTrustProxy("1")).toBe(1);
    expect(resolveTrustProxy(" 2 ")).toBe(2);
  });

  it("rejects boolean 'true', negative, decimal, non-numeric, and unsafe integers", () => {
    for (const invalid of ["true", "TRUE", "-1", "1.5", "abc", "loopback", "9007199254740992"]) {
      expect(() => resolveTrustProxy(invalid)).toThrow(/Invalid TRUST_PROXY/);
    }
  });
});

describe("Express trust proxy & loginRateLimiter", () => {
  function buildTestApp(trustProxyEnv: string | undefined) {
    const testApp = express();
    testApp.set("trust proxy", resolveTrustProxy(trustProxyEnv));
    const limiter = createLoginRateLimiter({ limit: 2, windowMs: 60_000 });
    testApp.post("/api/auth/login", limiter, (req, res) => {
      res.status(401).json({ success: false, resolvedIp: req.ip });
    });
    return testApp;
  }

  it("isolates login rate-limit buckets per client IP when TRUST_PROXY=1 without ERR_ERL_UNEXPECTED_X_FORWARDED_FOR", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const testApp = buildTestApp("1");

      const r1 = await request(testApp).post("/api/auth/login").set("X-Forwarded-For", "198.51.100.10");
      expect(r1.status).toBe(401);
      expect(r1.body.resolvedIp).toBe("198.51.100.10");

      const r2 = await request(testApp).post("/api/auth/login").set("X-Forwarded-For", "198.51.100.10");
      expect(r2.status).toBe(401);

      const r3 = await request(testApp).post("/api/auth/login").set("X-Forwarded-For", "198.51.100.10");
      expect(r3.status).toBe(429);

      // Different client IP still has its own independent bucket
      const otherClient = await request(testApp).post("/api/auth/login").set("X-Forwarded-For", "198.51.100.20");
      expect(otherClient.status).toBe(401);
      expect(otherClient.body.resolvedIp).toBe("198.51.100.20");

      const loggedErrors = errorSpy.mock.calls.flat().join(" ");
      expect(loggedErrors).not.toContain("ERR_ERL_UNEXPECTED_X_FORWARDED_FOR");
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("ignores a forged leftmost X-Forwarded-For entry when TRUST_PROXY=1", async () => {
    const testApp = buildTestApp("1");

    await request(testApp).post("/api/auth/login").set("X-Forwarded-For", "198.51.100.55");
    await request(testApp).post("/api/auth/login").set("X-Forwarded-For", "198.51.100.55");

    // Attacker prepends a spoofed IP, but 1 trusted hop selects rightmost 198.51.100.55
    const spoofed = await request(testApp)
      .post("/api/auth/login")
      .set("X-Forwarded-For", "203.0.113.99, 198.51.100.55");
    expect(spoofed.status).toBe(429);
  });

  it("does not trust X-Forwarded-For when TRUST_PROXY is unset (false)", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const testApp = buildTestApp(undefined);
      const res = await request(testApp).post("/api/auth/login").set("X-Forwarded-For", "198.51.100.10");
      expect(res.body.resolvedIp).not.toBe("198.51.100.10");
    } finally {
      errorSpy.mockRestore();
    }
  });
});
