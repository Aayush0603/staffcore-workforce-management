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

  it("legacy POST /api/attendance-machine/sync returns 503 without leaking secrets when ODBC is unavailable", async () => {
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

    const mockClient = {
      query: vi.fn(async () => ({ rows: [] })),
      release: vi.fn(),
    };
    vi.spyOn(pool, "connect").mockResolvedValueOnce(mockClient as never);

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
    expect(JSON.stringify(res.body)).not.toContain("SuperSecretPassword");
    expect(JSON.stringify(res.body)).not.toContain("10.0.0.5");
    expect(res.body.stack).toBeUndefined();
    expect(isOdbcUnavailableError(new OdbcUnavailableError())).toBe(true);
    expect(consoleSpy).toHaveBeenCalled();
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
