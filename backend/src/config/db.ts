import { Pool, types } from "pg";
import dotenv from "dotenv";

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
  if (dbSsl === "false") {
    return false;
  }
  if (dbSsl === "true") {
    return { rejectUnauthorized: true };
  }

  const nodeEnv = env.NODE_ENV?.trim().toLowerCase();
  const host = (env.DB_HOST ?? "").trim().toLowerCase();
  if (nodeEnv !== "production" || LOCALHOST_HOSTS.has(host)) {
    return false;
  }

  return { rejectUnauthorized: true };
}

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  ssl: resolveDbSslConfig(process.env),
});

export default pool;