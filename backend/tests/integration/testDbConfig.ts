import { Pool, types } from "pg";

/*
  Fix PostgreSQL DATE timezone issue
  OID 1082 = DATE
*/
types.setTypeParser(1082, (value) => value);

export interface IntegrationTestDbConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password?: string;
}

const LOCAL_HOST_ALLOWLIST = Object.freeze(["localhost", "127.0.0.1", "::1"]);

/**
 * Resolves integration test database configuration exclusively from explicit process-level environment.
 * Deliberately rejects .env fallback and enforces test isolation safeguards.
 */
export function getIntegrationTestDbConfig(): IntegrationTestDbConfig {
  const rawHost = process.env.MIGRATOR_DB_HOST || process.env.TEST_DB_HOST;
  const rawPort = process.env.MIGRATOR_DB_PORT || process.env.TEST_DB_PORT;
  const rawDatabase = process.env.MIGRATOR_DB_NAME || process.env.TEST_DB_NAME;
  const rawUser = process.env.MIGRATOR_DB_USER || process.env.TEST_DB_USER;
  const rawPassword = process.env.MIGRATOR_DB_PASSWORD || process.env.TEST_DB_PASSWORD;

  const missing: string[] = [];
  if (!rawHost) missing.push("MIGRATOR_DB_HOST (or TEST_DB_HOST)");
  if (!rawPort) missing.push("MIGRATOR_DB_PORT (or TEST_DB_PORT)");
  if (!rawDatabase) missing.push("MIGRATOR_DB_NAME (or TEST_DB_NAME)");
  if (!rawUser) missing.push("MIGRATOR_DB_USER (or TEST_DB_USER)");
  if (!rawPassword) missing.push("MIGRATOR_DB_PASSWORD (or TEST_DB_PASSWORD)");

  if (missing.length > 0) {
    throw new Error(
      `FATAL: Integration tests require explicit process environment variables. Missing: ${missing.join(", ")}. Project .env fallback is strictly prohibited.`
    );
  }

  const host = rawHost!.trim();
  if (!LOCAL_HOST_ALLOWLIST.includes(host)) {
    throw new Error(
      `FATAL: Integration tests cannot target a remote host ('${host}'). Allowed hosts: ${LOCAL_HOST_ALLOWLIST.join(", ")}`
    );
  }

  const port = Number(rawPort);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      `FATAL: Invalid test database port '${rawPort}'. Must be an integer between 1 and 65535.`
    );
  }

  const database = rawDatabase!.trim();
  if (!database.endsWith("_test") || /\s/.test(database)) {
    throw new Error(
      `FATAL: Integration tests must target a database ending with '_test'. Received: '${database}'. Execution aborted to protect non-test databases.`
    );
  }

  const user = rawUser!.trim();
  if (user.length === 0 || /\s/.test(user)) {
    throw new Error(
      "FATAL: Test database username cannot be empty or contain whitespace."
    );
  }

  const password = rawPassword!;
  if (password.length === 0) {
    throw new Error("FATAL: Test database password cannot be empty.");
  }

  return {
    host,
    port,
    database,
    user,
    password,
  };
}

/**
 * Creates a dedicated pg.Pool for integration tests using verified local test configuration.
 * Does not reuse or affect the application runtime pool.
 */
export function createIntegrationTestPool(): Pool {
  const config = getIntegrationTestDbConfig();
  return new Pool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    max: 10,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 5000,
  });
}

export interface PreflightResult {
  currentDatabase: string;
  currentUser: string;
  serverAddress: string | null;
}

/**
 * Strict read-only database preflight.
 * Verifies connected database matches expected _test database before any fixture creation or mutation is permitted.
 */
export async function verifyIntegrationDatabasePreflight(
  pool: Pool
): Promise<PreflightResult> {
  const expectedDb = (process.env.MIGRATOR_DB_NAME || process.env.TEST_DB_NAME || "hospital_migration_test").trim();

  const client = await pool.connect();
  try {
    const res = await client.query<{
      db: string;
      usr: string;
      addr: string | null;
    }>(
      `SELECT current_database() AS db, current_user AS usr, inet_server_addr()::text AS addr`
    );

    if (res.rows.length === 0) {
      throw new Error("Preflight query returned zero rows.");
    }

    const { db, usr, addr } = res.rows[0];

    if (!db.endsWith("_test")) {
      throw new Error(
        `Preflight check failed: Connected database '${db}' does not end with '_test'. Aborting for safety.`
      );
    }

    if (expectedDb && db !== expectedDb) {
      throw new Error(
        `Preflight check failed: Connected database '${db}' does not match expected target '${expectedDb}'. Aborting.`
      );
    }

    return {
      currentDatabase: db,
      currentUser: usr,
      serverAddress: addr,
    };
  } finally {
    client.release();
  }
}
