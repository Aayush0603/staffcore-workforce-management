import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import dotenv from "dotenv";
import type { AgentConfig } from "./agentConfig";

export type ExtractionMode = "backfill" | "routine" | "full";

export interface AgentCliOptions {
  dryRun: boolean;
  mode?: ExtractionMode;
}

export interface AgentLockHandle {
  lockPath: string;
  release: () => void;
}

interface LockFilePayload {
  pid: number;
  token: string;
  startedAt: string;
}

const VALID_MODES = new Set<ExtractionMode>(["backfill", "routine", "full"]);
const DEFAULT_INCOMPLETE_LOCK_GRACE_MS = 5000;

/**
 * Resolves the backend root directory independently of `process.cwd()`
 * (works from both `src/services/attendanceMachine/agent` and `dist/...`).
 */
export function resolveBackendRoot(): string {
  return path.resolve(__dirname, "../../../../");
}

/**
 * Loads variables from `.env` without overriding variables already present
 * in `process.env` (such as Windows Task Scheduler or shell variables).
 */
export function loadAgentEnv(envFilePath?: string): void {
  const candidates = envFilePath
    ? [envFilePath]
    : [
        path.join(resolveBackendRoot(), ".env"),
        path.resolve(process.cwd(), ".env"),
      ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      dotenv.config({
        path: candidate,
        override: false,
        quiet: true,
      });
      return;
    }
  }
}

/**
 * Parses and validates supported CLI flags for the Windows attendance agent.
 */
export function parseAgentCliArgs(argv: string[]): AgentCliOptions {
  const options: AgentCliOptions = {
    dryRun: false,
  };
  let modeSpecified = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (arg === "--dry-run") {
      options.dryRun = true;
      continue;
    }

    if (arg === "--mode" || arg.startsWith("--mode=")) {
      if (modeSpecified) {
        throw new Error("CLI argument error: Duplicate --mode argument is not allowed.");
      }

      let rawValue: string;
      if (arg === "--mode") {
        const next = argv[i + 1];
        if (!next || next.startsWith("--")) {
          throw new Error(
            "CLI argument error: --mode requires a value ('backfill', 'routine', or 'full').",
          );
        }
        rawValue = next;
        i++;
      } else {
        rawValue = arg.slice("--mode=".length);
      }

      const normalized = rawValue.trim().toLowerCase() as ExtractionMode;
      if (!VALID_MODES.has(normalized)) {
        throw new Error(
          `CLI argument error: --mode must be 'backfill', 'routine', or 'full' (got '${rawValue}').`,
        );
      }
      options.mode = normalized;
      modeSpecified = true;
      continue;
    }

    throw new Error(`CLI argument error: Unsupported argument '${arg}'.`);
  }

  return options;
}

/**
 * Applies explicit CLI overrides on top of env-loaded config so CLI safety
 * flags like `--dry-run` cannot be overridden by environment variables.
 */
export function applyCliOverrides(
  config: AgentConfig,
  cliOptions: AgentCliOptions,
): AgentConfig {
  return {
    ...config,
    dryRun: cliOptions.dryRun ? true : config.dryRun,
    extractionMode: cliOptions.mode ?? config.extractionMode,
  };
}

export function defaultIsProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === "EPERM";
  }
}

export function getDefaultAgentLockPath(): string {
  const configured = process.env.AGENT_LOCK_FILE?.trim();
  if (configured) {
    return path.resolve(configured);
  }
  return path.join(os.tmpdir(), "staffcore-attendance-agent.lock");
}

function createLockFileAtomically(lockPath: string, payload: LockFilePayload): void {
  const fd = fs.openSync(lockPath, "wx");
  try {
    fs.writeFileSync(fd, JSON.stringify(payload), "utf8");
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Acquires an exclusive single-instance lockfile via atomic hard-link creation.
 * Stale locks are claimed via atomic `renameSync` before unlinking so two
 * concurrent recoveries can never unlink each other's newly acquired lock.
 */
export function acquireAgentLock(
  lockPath: string = getDefaultAgentLockPath(),
  options?: {
    isProcessAlive?: (pid: number) => boolean;
    pid?: number;
    incompleteLockGraceMs?: number;
    nowMs?: () => number;
  },
): AgentLockHandle {
  const isAlive = options?.isProcessAlive ?? defaultIsProcessAlive;
  const currentPid = options?.pid ?? process.pid;
  const graceMs = options?.incompleteLockGraceMs ?? DEFAULT_INCOMPLETE_LOCK_GRACE_MS;
  const nowMs = options?.nowMs ?? (() => Date.now());
  const token = `${currentPid}-${nowMs()}-${Math.random().toString(36).slice(2, 10)}`;
  const payload: LockFilePayload = {
    pid: currentPid,
    token,
    startedAt: new Date(nowMs()).toISOString(),
  };

  fs.mkdirSync(path.dirname(lockPath), { recursive: true });

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      createLockFileAtomically(lockPath, payload);

      return {
        lockPath,
        release: () => {
          try {
            const raw = fs.readFileSync(lockPath, "utf8");
            const parsed = JSON.parse(raw) as Partial<LockFilePayload>;
            if (parsed.token === token && parsed.pid === currentPid) {
              fs.unlinkSync(lockPath);
            }
          } catch {
            // Ignore missing or foreign lockfile on cleanup
          }
        },
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") {
        throw err;
      }

      let existing: Partial<LockFilePayload> | null = null;
      let lockAgeMs = 0;
      try {
        const stat = fs.statSync(lockPath);
        lockAgeMs = Math.max(0, nowMs() - stat.mtimeMs);
        existing = JSON.parse(fs.readFileSync(lockPath, "utf8")) as Partial<LockFilePayload>;
      } catch (readErr) {
        if ((readErr as NodeJS.ErrnoException).code === "ENOENT") {
          continue;
        }
        existing = null;
      }

      const existingPid = existing?.pid;
      if (typeof existingPid === "number" && isAlive(existingPid)) {
        throw new Error(
          `Another attendance agent instance is already running (PID ${existingPid}).`,
        );
      }

      // Treat recently created empty or incomplete lockfiles as potentially active.
      if (existing === null && lockAgeMs < graceMs) {
        throw new Error(
          "Another attendance agent instance is initializing its lockfile.",
        );
      }

      // Claim stale/corrupt lock atomically via rename before unlinking.
      const staleClaimPath = `${lockPath}.stale.${token}.${attempt}`;
      try {
        fs.renameSync(lockPath, staleClaimPath);
      } catch (renameErr) {
        if ((renameErr as NodeJS.ErrnoException).code === "ENOENT") {
          continue;
        }
        throw new Error(
          `Unable to claim stale attendance agent lock at '${lockPath}'.`,
        );
      }

      try {
        fs.unlinkSync(staleClaimPath);
      } catch {
        // Ignore cleanup failure after stale file was moved away from lockPath
      }
    }
  }

  throw new Error(`Unable to acquire attendance agent lock at '${lockPath}'.`);
}
