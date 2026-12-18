import { describe, expect, it, vi } from "vitest";

const { capturedPoolConfigs, setTypeParserMock } = vi.hoisted(() => {
  const configs: Record<string, unknown>[] = [];
  return {
    capturedPoolConfigs: configs,
    setTypeParserMock: vi.fn(),
  };
});

vi.mock("pg", () => ({
  Pool: vi.fn(function (cfg: Record<string, unknown>) {
    capturedPoolConfigs.push(cfg);
    return {};
  }),
  types: {
    setTypeParser: setTypeParserMock,
  },
}));

vi.mock("dotenv", () => ({
  default: { config: vi.fn() },
  config: vi.fn(),
}));

import { resolveDbPoolConfig, resolveDbSslConfig } from "../../src/config/db";

describe("resolveDbSslConfig", () => {
  it("returns false for local development with localhost", () => {
    expect(
      resolveDbSslConfig({ NODE_ENV: "development", DB_HOST: "localhost" } as NodeJS.ProcessEnv)
    ).toBe(false);
  });

  it("returns false for development with a remote host unless DB_SSL=true", () => {
    expect(
      resolveDbSslConfig({
        NODE_ENV: "development",
        DB_HOST: "aws-0-ap-northeast-2.pooler.supabase.com",
      } as NodeJS.ProcessEnv)
    ).toBe(false);
  });

  it("returns { rejectUnauthorized: true } when DB_SSL=true even in development", () => {
    expect(
      resolveDbSslConfig({
        NODE_ENV: "development",
        DB_HOST: "aws-0-ap-northeast-2.pooler.supabase.com",
        DB_SSL: "true",
      } as NodeJS.ProcessEnv)
    ).toEqual({ rejectUnauthorized: true });
  });

  it("returns { rejectUnauthorized: true } for production with a remote database", () => {
    const ssl = resolveDbSslConfig({
      NODE_ENV: "production",
      DB_HOST: "aws-0-ap-northeast-2.pooler.supabase.com",
    } as NodeJS.ProcessEnv);

    expect(ssl).toEqual({ rejectUnauthorized: true });
    expect(ssl).not.toEqual({ rejectUnauthorized: false });
  });

  it("returns false for production with localhost, 127.0.0.1, or ::1 when DB_SSL is unset", () => {
    for (const host of ["localhost", "127.0.0.1", "::1"]) {
      expect(
        resolveDbSslConfig({ NODE_ENV: "production", DB_HOST: host } as NodeJS.ProcessEnv)
      ).toBe(false);
    }
  });

  it("rejects DB_SSL=false in production with a remote host", () => {
    expect(() =>
      resolveDbSslConfig({
        NODE_ENV: "production",
        DB_HOST: "aws-0-ap-northeast-2.pooler.supabase.com",
        DB_SSL: "false",
      } as NodeJS.ProcessEnv)
    ).toThrow(/DB_SSL=false is not allowed/);
  });

  it("returns { rejectUnauthorized: true } when DB_SSL=true in production with a remote host", () => {
    expect(
      resolveDbSslConfig({
        NODE_ENV: "production",
        DB_HOST: "aws-0-ap-northeast-2.pooler.supabase.com",
        DB_SSL: "true",
      } as NodeJS.ProcessEnv)
    ).toEqual({ rejectUnauthorized: true });
  });

  it("instantiates pg.Pool with resolved ssl config and never rejectUnauthorized: false", () => {
    expect(capturedPoolConfigs).toHaveLength(1);
    const poolConfig = capturedPoolConfigs[0];
    expect(poolConfig).toHaveProperty("ssl");
    expect(poolConfig).not.toHaveProperty("connectionString");
    expect(poolConfig.ssl).not.toEqual({ rejectUnauthorized: false });
  });
});

describe("resolveDbPoolConfig", () => {
  const validProdEnv = {
    NODE_ENV: "production",
    DB_HOST: "aws-0-ap-northeast-2.pooler.supabase.com",
    DB_PORT: "6543",
    DB_NAME: "postgres",
    DB_USER: "hospital_web_app",
    DB_PASSWORD: "super-secret-db-password",
  } as NodeJS.ProcessEnv;

  it("accepts a valid production database configuration and enforces verified TLS", () => {
    const cfg = resolveDbPoolConfig(validProdEnv);
    expect(cfg).toEqual({
      host: "aws-0-ap-northeast-2.pooler.supabase.com",
      port: 6543,
      database: "postgres",
      user: "hospital_web_app",
      password: "super-secret-db-password",
      ssl: { rejectUnauthorized: true },
    });
  });

  it("rejects missing, empty, or whitespace-only required production DB variables without leaking values", () => {
    for (const key of ["DB_HOST", "DB_PORT", "DB_NAME", "DB_USER", "DB_PASSWORD"] as const) {
      for (const badVal of [undefined, "", "   "]) {
        const env = { ...validProdEnv, [key]: badVal };
        let caught: Error | undefined;
        try {
          resolveDbPoolConfig(env);
        } catch (err) {
          caught = err as Error;
        }
        expect(caught).toBeInstanceOf(Error);
        expect(caught?.message).toContain(key);
        expect(caught?.message).not.toContain("super-secret-db-password");
      }
    }
  });

  it("rejects invalid DB_PORT values in production (non-numeric, decimal, < 1, > 65535)", () => {
    for (const badPort of ["abc", "5432.5", "0", "-1", "65536"]) {
      expect(() =>
        resolveDbPoolConfig({ ...validProdEnv, DB_PORT: badPort })
      ).toThrow(/DB_PORT/);
    }
  });

  it("preserves development/test compatibility without requiring all DB vars", () => {
    const cfg = resolveDbPoolConfig({
      NODE_ENV: "development",
      DB_HOST: "localhost",
      DB_PORT: "5432",
    } as NodeJS.ProcessEnv);
    expect(cfg.host).toBe("localhost");
    expect(cfg.port).toBe(5432);
    expect(cfg.ssl).toBe(false);
  });
});
