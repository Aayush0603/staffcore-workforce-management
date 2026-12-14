import Module from "module";
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockIngestRawAgentPunches } = vi.hoisted(() => ({
  mockIngestRawAgentPunches: vi.fn(),
}));

vi.mock(
  "../../src/services/attendanceMachine/agentRawIngestion.service",
  () => ({
    ingestRawAgentPunches: mockIngestRawAgentPunches,
  }),
);

import pool from "../../src/config/db";
import app from "../../src/app";
import { JWT_SECRET } from "../../src/config/env";
import {
  isOdbcUnavailableError,
  loadOdbcModule,
  OdbcUnavailableError,
} from "../../src/services/attendanceMachine/essl/reader/odbcLoader";
import { defaultOdbcConnector } from "../../src/services/attendanceMachine/agent";

describe("ODBC build isolation and cloud API hardening", () => {
  const originalLoad = (Module as unknown as { _load: (...args: unknown[]) => unknown })._load;
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    mockIngestRawAgentPunches.mockReset();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = originalLoad;
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("loadOdbcModule maps missing odbc package, missing native binary, and invalid exports to OdbcUnavailableError", () => {
    expect(() =>
      loadOdbcModule(() => {
        const err = new Error("Cannot find module 'odbc'") as NodeJS.ErrnoException;
        err.code = "MODULE_NOT_FOUND";
        throw err;
      }),
    ).toThrow(OdbcUnavailableError);

    expect(() =>
      loadOdbcModule(() => {
        const err = new Error("libodbc.so.2: cannot open shared object file") as NodeJS.ErrnoException;
        err.code = "ERR_DLOPEN_FAILED";
        throw err;
      }),
    ).toThrow(OdbcUnavailableError);

    expect(() => loadOdbcModule(() => ({}))).toThrow(OdbcUnavailableError);
    expect(() => loadOdbcModule(() => ({ connect: "invalid" }))).toThrow(OdbcUnavailableError);
  });

  it("loadOdbcModule propagates unexpected module initialization errors unchanged", () => {
    const initError = new TypeError("Unexpected ODBC initialization failure");
    expect(() =>
      loadOdbcModule(() => {
        throw initError;
      }),
    ).toThrow(initError);

    const unrelatedMissingError = new Error(
      "Cannot find module 'unrelated-internal-dep'",
    ) as NodeJS.ErrnoException;
    unrelatedMissingError.code = "MODULE_NOT_FOUND";
    expect(() =>
      loadOdbcModule(() => {
        throw unrelatedMissingError;
      }),
    ).toThrow(unrelatedMissingError);
  });

  it("loadOdbcModule returns module when connect function is present", () => {
    const mockConnect = vi.fn();
    const mod = loadOdbcModule(() => ({ connect: mockConnect }));
    expect(mod.connect).toBe(mockConnect);
  });

  it("cloud app starts and serves root health endpoint without loading odbc", async () => {
    vi.spyOn(pool, "query").mockResolvedValueOnce({
      rows: [{ now: "2026-12-14T00:00:00.000Z" }],
    } as never);

    const res = await request(app).get("/");
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.message).toBe("Hospital Management API Running");
  });

  it("agent-sync remains independent of ODBC", async () => {
    process.env.ATTENDANCE_AGENT_SECRET = "test-agent-secret-key-32chars!!";

    (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = function (
      req: string,
      ...rest: unknown[]
    ) {
      if (req === "odbc") {
        throw new Error("odbc must not be loaded by agent-sync");
      }
      return originalLoad.apply(this, [req, ...rest]);
    };

    mockIngestRawAgentPunches.mockResolvedValueOnce({
      deviceSerial: "DEV-01",
      received: 1,
      inserted: 1,
      duplicates: 0,
    });

    const res = await request(app)
      .post("/api/attendance-machine/agent-sync")
      .set("X-Agent-Key", "test-agent-secret-key-32chars!!")
      .send({
        deviceSerial: "DEV-01",
        punches: [
          {
            employeeCode: "EMP001",
            punchTime: "2026-12-14T09:00:00+05:30",
          },
        ],
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(mockIngestRawAgentPunches).toHaveBeenCalledTimes(1);
  });

  it("legacy POST /api/attendance-machine/sync returns 503 without PG txn/lock when ODBC is unavailable (even if SQL Server env vars are unset)", async () => {
    delete process.env.ESSL_SQLSERVER_DEVICE_SERIAL;
    delete process.env.ESSL_SQLSERVER_CONNECTION_STRING;

    const adminToken = jwt.sign(
      { id: 1, role: "ADMIN", token_version: 0 },
      JWT_SECRET,
      { expiresIn: "1h" },
    );

    vi.spyOn(pool, "query").mockResolvedValueOnce({
      rows: [
        {
          id: 1,
          username: "admin",
          role: "ADMIN",
          employee_id: null,
          is_active: true,
          token_version: 0,
        },
      ],
    } as never);

    const connectSpy = vi.spyOn(pool, "connect");

    (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = function (
      req: string,
      ...rest: unknown[]
    ) {
      if (req === "odbc") {
        const err = new Error("Cannot find module 'odbc'") as NodeJS.ErrnoException;
        err.code = "MODULE_NOT_FOUND";
        throw err;
      }
      return originalLoad.apply(this, [req, ...rest]);
    };

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await request(app)
      .post("/api/attendance-machine/sync")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});

    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toContain("ODBC support is unavailable");
    expect(res.body.stack).toBeUndefined();
    expect(connectSpy).not.toHaveBeenCalled();
    expect(isOdbcUnavailableError(new OdbcUnavailableError())).toBe(true);
    expect(consoleSpy).toHaveBeenCalled();
  });

  it("legacy POST /api/attendance-machine/sync returns 503 without PG txn/lock when native ODBC binary fails (ERR_DLOPEN_FAILED)", async () => {
    process.env.ESSL_SQLSERVER_DEVICE_SERIAL = "ESSL-01";
    process.env.ESSL_SQLSERVER_CONNECTION_STRING =
      "Driver={ODBC Driver 17 for SQL Server};Server=10.0.0.5;Pwd=SuperSecretPassword;";

    const adminToken = jwt.sign(
      { id: 1, role: "ADMIN", token_version: 0 },
      JWT_SECRET,
      { expiresIn: "1h" },
    );

    vi.spyOn(pool, "query").mockResolvedValueOnce({
      rows: [
        {
          id: 1,
          username: "admin",
          role: "ADMIN",
          employee_id: null,
          is_active: true,
          token_version: 0,
        },
      ],
    } as never);

    const connectSpy = vi.spyOn(pool, "connect");

    (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = function (
      req: string,
      ...rest: unknown[]
    ) {
      if (req === "odbc") {
        const err = new Error("libodbc.so.2: cannot open shared object file") as NodeJS.ErrnoException;
        err.code = "ERR_DLOPEN_FAILED";
        throw err;
      }
      return originalLoad.apply(this, [req, ...rest]);
    };

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await request(app)
      .post("/api/attendance-machine/sync")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});

    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toContain("ODBC support is unavailable");
    expect(JSON.stringify(res.body)).not.toContain("SuperSecretPassword");
    expect(JSON.stringify(res.body)).not.toContain("10.0.0.5");
    expect(connectSpy).not.toHaveBeenCalled();
    expect(consoleSpy).toHaveBeenCalled();
  });

  it("legacy POST /api/attendance-machine/sync returns 503 without PG txn/lock when SQL Server device serial or connection string is missing", async () => {
    const adminToken = jwt.sign(
      { id: 1, role: "ADMIN", token_version: 0 },
      JWT_SECRET,
      { expiresIn: "1h" },
    );

    (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = function (
      req: string,
      ...rest: unknown[]
    ) {
      if (req === "odbc") {
        return { connect: vi.fn() };
      }
      return originalLoad.apply(this, [req, ...rest]);
    };

    const connectSpy = vi.spyOn(pool, "connect");

    delete process.env.ESSL_SQLSERVER_DEVICE_SERIAL;
    process.env.ESSL_SQLSERVER_CONNECTION_STRING = "mock-conn";
    vi.spyOn(pool, "query").mockResolvedValueOnce({
      rows: [{ id: 1, username: "admin", role: "ADMIN", employee_id: null, is_active: true, token_version: 0 }],
    } as never);

    const missingSerialRes = await request(app)
      .post("/api/attendance-machine/sync")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});
    expect(missingSerialRes.status).toBe(503);
    expect(missingSerialRes.body.success).toBe(false);
    expect(missingSerialRes.body.message).toContain("device serial is not configured");
    expect(connectSpy).not.toHaveBeenCalled();

    process.env.ESSL_SQLSERVER_DEVICE_SERIAL = "ESSL-01";
    delete process.env.ESSL_SQLSERVER_CONNECTION_STRING;
    vi.spyOn(pool, "query").mockResolvedValueOnce({
      rows: [{ id: 1, username: "admin", role: "ADMIN", employee_id: null, is_active: true, token_version: 0 }],
    } as never);

    const missingConnRes = await request(app)
      .post("/api/attendance-machine/sync")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});
    expect(missingConnRes.status).toBe(503);
    expect(missingConnRes.body.success).toBe(false);
    expect(missingConnRes.body.message).toContain("connection string is not configured");
    expect(connectSpy).not.toHaveBeenCalled();
  });

  it("legacy POST /api/attendance-machine/sync sanitizes SQL Server connection and query failures with HTTP 500 and rolls back PG txn", async () => {
    process.env.ESSL_SQLSERVER_DEVICE_SERIAL = "ESSL-01";
    process.env.ESSL_SQLSERVER_CONNECTION_STRING =
      "Driver={ODBC Driver 17 for SQL Server};Server=10.0.0.5;Pwd=SuperSecretPassword;";

    const adminToken = jwt.sign(
      { id: 1, role: "ADMIN", token_version: 0 },
      JWT_SECRET,
      { expiresIn: "1h" },
    );

    const mockClient = {
      query: vi.fn(async () => ({ rows: [] })),
      release: vi.fn(),
    };

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    // 1. Connection failure
    vi.spyOn(pool, "query").mockResolvedValueOnce({
      rows: [{ id: 1, username: "admin", role: "ADMIN", employee_id: null, is_active: true, token_version: 0 }],
    } as never);
    vi.spyOn(pool, "connect").mockResolvedValueOnce(mockClient as never);

    (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = function (
      req: string,
      ...rest: unknown[]
    ) {
      if (req === "odbc") {
        return {
          connect: vi.fn().mockRejectedValueOnce(
            new Error("[ODBC Driver 17] Login failed for user sa at 10.0.0.5 Pwd=SuperSecretPassword"),
          ),
        };
      }
      return originalLoad.apply(this, [req, ...rest]);
    };

    const connFailRes = await request(app)
      .post("/api/attendance-machine/sync")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});

    expect(connFailRes.status).toBe(500);
    expect(connFailRes.body).toEqual({
      success: false,
      message: "SQL Server attendance synchronization failed.",
    });
    expect(JSON.stringify(connFailRes.body)).not.toContain("SuperSecretPassword");
    expect(JSON.stringify(connFailRes.body)).not.toContain("10.0.0.5");
    expect(JSON.stringify(connFailRes.body)).not.toContain("ODBC Driver 17");
    expect(mockClient.query).toHaveBeenCalledWith("ROLLBACK");
    expect(mockClient.release).toHaveBeenCalledTimes(1);

    // 2. Query failure
    mockClient.query.mockClear();
    mockClient.release.mockClear();
    const closeMock = vi.fn().mockResolvedValueOnce(undefined);
    vi.spyOn(pool, "query").mockResolvedValueOnce({
      rows: [{ id: 1, username: "admin", role: "ADMIN", employee_id: null, is_active: true, token_version: 0 }],
    } as never);
    vi.spyOn(pool, "connect").mockResolvedValueOnce(mockClient as never);

    (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = function (
      req: string,
      ...rest: unknown[]
    ) {
      if (req === "odbc") {
        return {
          connect: vi.fn().mockResolvedValueOnce({
            query: vi.fn().mockRejectedValueOnce(new Error("Invalid object name dbo.Atten on 10.0.0.5")),
            close: closeMock,
          }),
        };
      }
      return originalLoad.apply(this, [req, ...rest]);
    };

    const queryFailRes = await request(app)
      .post("/api/attendance-machine/sync")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});

    expect(queryFailRes.status).toBe(500);
    expect(queryFailRes.body).toEqual({
      success: false,
      message: "SQL Server attendance synchronization failed.",
    });
    expect(JSON.stringify(queryFailRes.body)).not.toContain("10.0.0.5");
    expect(JSON.stringify(queryFailRes.body)).not.toContain("dbo.Atten");
    expect(closeMock).toHaveBeenCalledTimes(1);
    expect(mockClient.query).toHaveBeenCalledWith("ROLLBACK");
    expect(mockClient.release).toHaveBeenCalledTimes(1);
    expect(consoleSpy).toHaveBeenCalled();
  });

  it("legacy POST /api/attendance-machine/sync succeeds with HTTP 200 when ODBC and SQL Server config are valid", async () => {
    process.env.ESSL_SQLSERVER_DEVICE_SERIAL = "ESSL-01";
    process.env.ESSL_SQLSERVER_CONNECTION_STRING = "Driver={ODBC Driver 17 for SQL Server};Server=localhost;";

    const adminToken = jwt.sign(
      { id: 1, role: "ADMIN", token_version: 0 },
      JWT_SECRET,
      { expiresIn: "1h" },
    );

    vi.spyOn(pool, "query").mockResolvedValueOnce({
      rows: [{ id: 1, username: "admin", role: "ADMIN", employee_id: null, is_active: true, token_version: 0 }],
    } as never);

    const mockClient = {
      query: vi.fn(async () => ({ rows: [] })),
      release: vi.fn(),
    };
    vi.spyOn(pool, "connect").mockResolvedValueOnce(mockClient as never);

    const closeMock = vi.fn().mockResolvedValueOnce(undefined);
    (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = function (
      req: string,
      ...rest: unknown[]
    ) {
      if (req === "odbc") {
        return {
          connect: vi.fn().mockResolvedValueOnce({
            query: vi.fn().mockResolvedValueOnce([]),
            close: closeMock,
          }),
        };
      }
      return originalLoad.apply(this, [req, ...rest]);
    };

    const res = await request(app)
      .post("/api/attendance-machine/sync")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe("NO_NEW_PUNCHES");
    expect(mockClient.query).toHaveBeenCalledWith("COMMIT");
    expect(closeMock).toHaveBeenCalledTimes(1);
  });

  it("agent-sync rejects invalid X-Agent-Key with 401 without loading ODBC", async () => {
    process.env.ATTENDANCE_AGENT_SECRET = "test-agent-secret-key-32chars!!";

    (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = function (
      req: string,
      ...rest: unknown[]
    ) {
      if (req === "odbc") {
        throw new Error("odbc must not be loaded by agent-sync");
      }
      return originalLoad.apply(this, [req, ...rest]);
    };

    const res = await request(app)
      .post("/api/attendance-machine/agent-sync")
      .set("X-Agent-Key", "wrong-key")
      .send({ deviceSerial: "DEV-01", punches: [] });

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
    expect(mockIngestRawAgentPunches).not.toHaveBeenCalled();
  });

  it("Windows agent defaultOdbcConnector throws clear error when odbc is missing", async () => {
    (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = function (
      req: string,
      ...rest: unknown[]
    ) {
      if (req === "odbc") {
        throw new Error("Cannot find module 'odbc'");
      }
      return originalLoad.apply(this, [req, ...rest]);
    };

    await expect(defaultOdbcConnector("Driver={ODBC Driver 17 for SQL Server};")).rejects.toThrow(
      "The 'odbc' module is not installed or native drivers are missing.",
    );
  });

  it("Windows agent defaultOdbcConnector delegates query and close when odbc is available", async () => {
    const queryMock = vi.fn().mockResolvedValueOnce([{ ok: 1 }]);
    const closeMock = vi.fn().mockResolvedValueOnce(undefined);
    const connectMock = vi.fn().mockResolvedValueOnce({
      query: queryMock,
      close: closeMock,
    });

    (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = function (
      req: string,
      ...rest: unknown[]
    ) {
      if (req === "odbc") {
        return { connect: connectMock };
      }
      return originalLoad.apply(this, [req, ...rest]);
    };

    const conn = await defaultOdbcConnector("mock-conn");
    expect(connectMock).toHaveBeenCalledWith("mock-conn");
    const rows = await conn.query("SELECT 1");
    expect(rows).toEqual([{ ok: 1 }]);
    await conn.close();
    expect(closeMock).toHaveBeenCalledTimes(1);
  });
});
