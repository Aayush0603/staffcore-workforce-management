import { Pool, types } from "pg";
import dotenv from "dotenv";
import { getPerfContext, isPerfLoggingEnabled, recordDbQueryMs } from "../utils/perfLogger";

dotenv.config();

/*
  Fix PostgreSQL DATE timezone issue
  OID 1082 = DATE
*/
types.setTypeParser(
  1082,
  (value) => value
);

const LOCALHOST_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/**
 * Resolves PostgreSQL TLS settings for the application pool without modifying
 * local development behavior while enforcing verified TLS in production.
 */
export function resolveDbSslConfig(
  env: NodeJS.ProcessEnv = process.env
): false | { rejectUnauthorized: true } {
  const dbSsl = env.DB_SSL?.trim().toLowerCase();
  const nodeEnv = env.NODE_ENV?.trim().toLowerCase();
  const host = (env.DB_HOST ?? "").trim().toLowerCase();
  const isProduction = nodeEnv === "production";
  const isLocalhost = LOCALHOST_HOSTS.has(host);

  if (dbSsl === "true") {
    return { rejectUnauthorized: true };
  }
  if (dbSsl === "false") {
    if (isProduction && !isLocalhost) {
      throw new Error(
        "Unsafe PostgreSQL configuration: DB_SSL=false is not allowed for remote databases in production. Verified TLS is required."
      );
    }
    return false;
  }

  if (!isProduction || isLocalhost) {
    return false;
  }

  return { rejectUnauthorized: true };
}

export interface DbPoolConfig {
  host: string | undefined;
  port: number;
  user: string | undefined;
  password: string | undefined;
  database: string | undefined;
  ssl: false | { rejectUnauthorized: true };
}

const REQUIRED_PROD_DB_VARS = [
  "DB_HOST",
  "DB_PORT",
  "DB_NAME",
  "DB_USER",
  "DB_PASSWORD",
] as const;

/**
 * Validates required production database environment variables before pool
 * construction while preserving development/test defaults.
 */
export function resolveDbPoolConfig(
  env: NodeJS.ProcessEnv = process.env
): DbPoolConfig {
  const isProduction = env.NODE_ENV?.trim().toLowerCase() === "production";

  if (!isProduction) {
    return {
      host: env.DB_HOST,
      port: Number(env.DB_PORT),
      user: env.DB_USER,
      password: env.DB_PASSWORD,
      database: env.DB_NAME,
      ssl: resolveDbSslConfig(env),
    };
  }

  for (const key of REQUIRED_PROD_DB_VARS) {
    const val = env[key];
    if (val === undefined || val.trim().length === 0) {
      throw new Error(
        `Missing or empty required production database environment variable: ${key}.`
      );
    }
  }

  const rawPort = env.DB_PORT!.trim();
  if (!/^\d+$/.test(rawPort)) {
    throw new Error(
      "Invalid production database environment variable DB_PORT: must be an integer between 1 and 65535."
    );
  }

  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      "Invalid production database environment variable DB_PORT: must be an integer between 1 and 65535."
    );
  }

  return {
    host: env.DB_HOST!.trim(),
    port,
    user: env.DB_USER!.trim(),
    password: env.DB_PASSWORD!,
    database: env.DB_NAME!.trim(),
    ssl: resolveDbSslConfig(env),
  };
}

const pool = new Pool(resolveDbPoolConfig(process.env));

if (typeof pool.query === "function") {
  const originalPoolQuery = pool.query.bind(pool) as (...args: unknown[]) => unknown;
  pool.query = ((...args: unknown[]) => {
    if (!isPerfLoggingEnabled() || !getPerfContext()) {
      return originalPoolQuery(...args);
    }
    const startNs = process.hrtime.bigint();
    const result = originalPoolQuery(...args);
    if (result && typeof (result as Promise<unknown>).finally === "function") {
      return (result as Promise<unknown>).finally(() => {
        recordDbQueryMs(Number(process.hrtime.bigint() - startNs) / 1_000_000);
      });
    }
    return result;
  }) as typeof pool.query;
}

export default pool;