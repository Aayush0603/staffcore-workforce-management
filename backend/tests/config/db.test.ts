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

import { resolveDbSslConfig } from "../../src/config/db";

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

  it("returns false when DB_SSL=false even in production with a remote host", () => {
    expect(
      resolveDbSslConfig({
        NODE_ENV: "production",
        DB_HOST: "aws-0-ap-northeast-2.pooler.supabase.com",
        DB_SSL: "false",
      } as NodeJS.ProcessEnv)
    ).toBe(false);
  });

  it("instantiates pg.Pool with resolved ssl config and never rejectUnauthorized: false", () => {
    expect(capturedPoolConfigs).toHaveLength(1);
    const poolConfig = capturedPoolConfigs[0];
    expect(poolConfig).toHaveProperty("ssl");
    expect(poolConfig).not.toHaveProperty("connectionString");
    expect(poolConfig.ssl).not.toEqual({ rejectUnauthorized: false });
  });
});
