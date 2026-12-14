import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  acquireAgentLock,
  AgentIngestionClient,
  applyCliOverrides,
  AttendanceAgentService,
  loadAgentEnv,
  parseAgentCliArgs,
  resolveBackendRoot,
  runAgentCli,
  validateAndLoadConfig,
} from "../../src/services/attendanceMachine/agent";

describe("Phase 4H.14 / 4H.14.2 — Windows Attendance Agent CLI & Runner Hardening", () => {
  const originalEnv = { ...process.env };
  const originalCwd = process.cwd();
  let tempDir: string;

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "staffcore-agent-test-"));
  });

  afterEach(() => {
    process.chdir(originalCwd);
    process.env = { ...originalEnv };
    fs.rmSync(tempDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("loads variables from .env without overriding existing process.env values and resolves backend root regardless of cwd", () => {
    const envPath = path.join(tempDir, ".env");
    fs.writeFileSync(
      envPath,
      [
        "AGENT_DEVICE_SERIAL=FROM_DOTENV",
        "AGENT_BACKEND_URL=https://from-dotenv.example.com",
        "AGENT_EXTRACTION_MODE=backfill",
      ].join("\n"),
      "utf8",
    );

    process.env.AGENT_DEVICE_SERIAL = "FROM_WINDOWS_ENV";
    delete process.env.AGENT_BACKEND_URL;
    delete process.env.AGENT_EXTRACTION_MODE;

    loadAgentEnv(envPath);

    expect(process.env.AGENT_DEVICE_SERIAL).toBe("FROM_WINDOWS_ENV");
    expect(process.env.AGENT_BACKEND_URL).toBe("https://from-dotenv.example.com");
    expect(process.env.AGENT_EXTRACTION_MODE).toBe("backfill");

    // Different cwd still resolves the backend root independently of process.cwd()
    process.chdir(tempDir);
    const backendRoot = resolveBackendRoot();
    expect(fs.existsSync(path.join(backendRoot, "package.json"))).toBe(true);
  });

  it("parses --dry-run and --mode CLI flags and rejects unsupported, invalid, or duplicate arguments", () => {
    expect(parseAgentCliArgs([])).toEqual({ dryRun: false });
    expect(parseAgentCliArgs(["--dry-run"])).toEqual({ dryRun: true });
    expect(parseAgentCliArgs(["--dry-run", "--mode", "backfill"])).toEqual({
      dryRun: true,
      mode: "backfill",
    });
    expect(parseAgentCliArgs(["--mode=full"])).toEqual({
      dryRun: false,
      mode: "full",
    });

    expect(() => parseAgentCliArgs(["--unknown-flag"])).toThrow(/Unsupported argument/);
    expect(() => parseAgentCliArgs(["--mode"])).toThrow(/--mode requires a value/);
    expect(() => parseAgentCliArgs(["--mode=weekly"])).toThrow(/must be 'backfill', 'routine', or 'full'/);
    expect(() => parseAgentCliArgs(["--mode", "backfill", "--mode", "full"])).toThrow(/Duplicate --mode/);
    expect(() => parseAgentCliArgs(["--mode=routine", "--mode=full"])).toThrow(/Duplicate --mode/);
  });

  it("CLI --dry-run and --mode override environment configuration", () => {
    const envConfig = validateAndLoadConfig({
      AGENT_SQLSERVER_CONNECTION_STRING: "Server=localhost;Database=TimeTrack;",
      AGENT_DEVICE_SERIAL: "DEV-01",
      AGENT_BACKEND_URL: "https://staffcore.example.com",
      ATTENDANCE_AGENT_SECRET: "secret-key",
      AGENT_DRY_RUN: "false",
      AGENT_EXTRACTION_MODE: "routine",
    });

    const overridden = applyCliOverrides(envConfig, {
      dryRun: true,
      mode: "backfill",
    });

    expect(overridden.dryRun).toBe(true);
    expect(overridden.extractionMode).toBe("backfill");
  });

  it("enforces single-instance lock contention and preserves lock ownership", () => {
    const lockPath = path.join(tempDir, "agent.lock");
    const handle1 = acquireAgentLock(lockPath, {
      pid: 1111,
      isProcessAlive: () => true,
    });

    expect(fs.existsSync(lockPath)).toBe(true);

    expect(() =>
      acquireAgentLock(lockPath, {
        pid: 2222,
        isProcessAlive: (pid) => pid === 1111,
      }),
    ).toThrow(/already running \(PID 1111\)/);

    // Replace lockfile with another owner and confirm stale handle1.release() does not unlink it
    const originalContent = fs.readFileSync(lockPath, "utf8");
    fs.writeFileSync(
      lockPath,
      JSON.stringify({ pid: 9999, token: "other-owner", startedAt: new Date().toISOString() }),
      "utf8",
    );
    handle1.release();
    expect(fs.existsSync(lockPath)).toBe(true);

    // Restore original content so handle1 can clean up its own lock
    fs.writeFileSync(lockPath, originalContent, "utf8");
    handle1.release();
    expect(fs.existsSync(lockPath)).toBe(false);
  });

  it("recovers stale locks safely, refuses to unlink recently created incomplete locks, and handles concurrent stale recovery", () => {
    const lockPath = path.join(tempDir, "stale.lock");
    fs.writeFileSync(
      lockPath,
      JSON.stringify({ pid: 999999, token: "dead", startedAt: "2026-12-14T00:00:00.000Z" }),
      "utf8",
    );

    // Simultaneous recovery: process A wins rename+link, process B sees A's live PID and fails closed
    const handleA = acquireAgentLock(lockPath, {
      pid: 3333,
      isProcessAlive: (pid) => pid === 3333,
    });
    expect(() =>
      acquireAgentLock(lockPath, {
        pid: 4444,
        isProcessAlive: (pid) => pid === 3333,
      }),
    ).toThrow(/already running \(PID 3333\)/);
    handleA.release();
    expect(fs.existsSync(lockPath)).toBe(false);

    // Recently created empty/incomplete lockfile must fail closed without unlinking
    fs.writeFileSync(lockPath, "", "utf8");
    expect(() =>
      acquireAgentLock(lockPath, {
        pid: 5555,
        incompleteLockGraceMs: 60_000,
        nowMs: () => Date.now(),
      }),
    ).toThrow(/initializing its lockfile/);
    expect(fs.existsSync(lockPath)).toBe(true);

    // Once past grace period, corrupt lockfile is safely recovered
    const recovered = acquireAgentLock(lockPath, {
      pid: 5555,
      incompleteLockGraceMs: 0,
      isProcessAlive: () => true,
    });
    expect(fs.existsSync(lockPath)).toBe(true);
    recovered.release();
    expect(fs.existsSync(lockPath)).toBe(false);
  });

  it("dry-run mode reads punches and makes zero HTTP requests", async () => {
    const envConfig = validateAndLoadConfig({
      AGENT_SQLSERVER_CONNECTION_STRING: "Server=localhost;Database=TimeTrack;",
      AGENT_DEVICE_SERIAL: "DEV-01",
      AGENT_BACKEND_URL: "https://staffcore.example.com",
      ATTENDANCE_AGENT_SECRET: "secret-key",
      AGENT_DRY_RUN: "0",
    });
    const config = applyCliOverrides(envConfig, { dryRun: true });

    const sendBatch = vi.fn();
    const service = new AttendanceAgentService(
      config,
      { sendBatch } as unknown as AgentIngestionClient,
    );

    const closeMock = vi.fn().mockResolvedValueOnce(undefined);
    const summary = await service.runSync(async () => ({
      query: async () => [
        {
          EmployeeCode: "EMP001",
          LogDateTime: "2026-12-14 09:00:00.000",
          Direction: "IN",
        },
      ],
      close: closeMock,
    }));

    expect(summary.success).toBe(true);
    expect(summary.rowsExtracted).toBe(1);
    expect(summary.totalBatches).toBe(1);
    expect(summary.totalPunchesTransferred).toBe(0);
    expect(sendBatch).not.toHaveBeenCalled();
    expect(closeMock).toHaveBeenCalledTimes(1);
  });

  it("stops retries when shutdown is requested during an active batch", async () => {
    const client = new AgentIngestionClient({
      backendUrl: "https://staffcore.example.com",
      agentSecret: "secret-key",
      maxRetries: 3,
      retryDelayMs: 10,
    });

    let shuttingDown = false;
    const executeSpy = vi
      .spyOn(
        client as unknown as { executePostRequest: () => Promise<unknown> },
        "executePostRequest",
      )
      .mockImplementation(async () => {
        shuttingDown = true;
        const err = new Error("Server returned HTTP 503: Unavailable") as Error & {
          statusCode?: number;
        };
        err.statusCode = 503;
        throw err;
      });

    const result = await client.sendBatch(
      {
        deviceSerial: "DEV-01",
        sourceTable: "dbo.Atten",
        punches: [
          { employeeCode: "EMP001", punchTime: "2026-12-14T09:00:00+05:30" },
        ],
      },
      0,
      { isShuttingDown: () => shuttingDown },
    );

    expect(executeSpy).toHaveBeenCalledTimes(1);
    expect(result.acknowledged).toBe(false);
    expect(result.attempts).toBe(1);
  });

  it("graceful shutdown stops starting new batches while allowing the active batch to complete", async () => {
    const config = validateAndLoadConfig({
      AGENT_SQLSERVER_CONNECTION_STRING: "Server=localhost;Database=TimeTrack;",
      AGENT_DEVICE_SERIAL: "DEV-01",
      AGENT_BACKEND_URL: "https://staffcore.example.com",
      ATTENDANCE_AGENT_SECRET: "secret-key",
      AGENT_BATCH_SIZE: "1",
    });

    let shuttingDown = false;
    const sendBatch = vi.fn().mockImplementation(async () => {
      shuttingDown = true;
      return {
        batchIndex: 0,
        punchesInBatch: 1,
        acknowledged: true,
        stored: 1,
        attempts: 1,
      };
    });

    const service = new AttendanceAgentService(
      config,
      { sendBatch } as unknown as AgentIngestionClient,
    );

    const summary = await service.runSync(
      async () => ({
        query: async () => [
          { EmployeeCode: "EMP001", LogDateTime: "2026-12-14 09:00:00.000", Direction: "IN" },
          { EmployeeCode: "EMP002", LogDateTime: "2026-12-14 09:05:00.000", Direction: "IN" },
        ],
        close: async () => undefined,
      }),
      undefined,
      { isShuttingDown: () => shuttingDown },
    );

    expect(sendBatch).toHaveBeenCalledTimes(1);
    expect(summary.successfulBatches).toBe(1);
    expect(summary.totalBatches).toBe(2);
    expect(summary.success).toBe(false);
    expect(summary.error).toContain("Interrupted by shutdown signal");
  });

  it("runAgentCli returns exit code 0 and 1 with lockfile cleanup and handles repeated shutdown signals", async () => {
    const lockPath = path.join(tempDir, "cli.lock");
    process.env.AGENT_LOCK_FILE = lockPath;
    process.env.AGENT_SQLSERVER_CONNECTION_STRING = "Server=localhost;Database=TimeTrack;";
    process.env.AGENT_DEVICE_SERIAL = "DEV-01";
    process.env.AGENT_BACKEND_URL = "https://staffcore.example.com";
    process.env.ATTENDANCE_AGENT_SECRET = "secret-key";

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    // 1. Exit code 0 + lock cleanup
    vi.spyOn(AttendanceAgentService.prototype, "runSync").mockResolvedValueOnce({
      mode: "routine",
      deviceSerial: "DEV-01",
      sourceTable: "dbo.Atten",
      queryDescription: "mock",
      rowsExtracted: 0,
      totalBatches: 0,
      successfulBatches: 0,
      failedBatches: 0,
      totalPunchesTransferred: 0,
      success: true,
      batchResults: [],
    });

    const sigintBefore = process.listenerCount("SIGINT");
    const exitZero = await runAgentCli(["--dry-run"]);
    expect(exitZero).toBe(0);
    expect(fs.existsSync(lockPath)).toBe(false);
    expect(process.listenerCount("SIGINT")).toBe(sigintBefore);

    // 2. Exit code 1 + lock cleanup + repeated shutdown signals
    vi.spyOn(AttendanceAgentService.prototype, "runSync").mockImplementationOnce(
      async (_connector, _ref, runOptions) => {
        process.emit("SIGINT");
        process.emit("SIGTERM");
        expect(runOptions?.isShuttingDown?.()).toBe(true);
        throw new Error("Simulated SQL error");
      },
    );

    const exitOne = await runAgentCli(["--dry-run"]);
    expect(exitOne).toBe(1);
    expect(fs.existsSync(lockPath)).toBe(false);
    expect(process.listenerCount("SIGINT")).toBe(sigintBefore);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalled();
  });
});
