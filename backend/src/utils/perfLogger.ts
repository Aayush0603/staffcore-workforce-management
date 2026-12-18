import { AsyncLocalStorage } from "async_hooks";
import crypto from "crypto";
import type { NextFunction, Request, Response } from "express";

export interface PerfContext {
  requestId: string;
  startNs: bigint;
  authMs: number | null;
  bcryptMs: number | null;
  dbQueryMs: number;
  dbQueryCount: number;
}

export interface PoolMetricsProvider {
  totalCount?: number;
  idleCount?: number;
  waitingCount?: number;
}

const TARGET_ENDPOINTS = new Set([
  "GET /api/dashboard/stats",
  "GET /api/employees",
  "GET /api/notifications",
  "POST /api/auth/login",
]);

export const perfStorage = new AsyncLocalStorage<PerfContext>();

export function isPerfLoggingEnabled(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return env.ENABLE_PERF_LOGS?.trim().toLowerCase() === "true";
}

export function getPerfContext(): PerfContext | undefined {
  return perfStorage.getStore();
}

export function recordAuthMs(ms: number): void {
  const ctx = perfStorage.getStore();
  if (ctx) {
    ctx.authMs = Number(ms.toFixed(2));
  }
}

export function recordBcryptMs(ms: number): void {
  const ctx = perfStorage.getStore();
  if (ctx) {
    ctx.bcryptMs = Number(ms.toFixed(2));
  }
}

export function recordDbQueryMs(ms: number): void {
  const ctx = perfStorage.getStore();
  if (ctx) {
    ctx.dbQueryMs += ms;
    ctx.dbQueryCount += 1;
  }
}

export function createPerfRequestMiddleware(poolProvider?: PoolMetricsProvider) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!isPerfLoggingEnabled()) {
      next();
      return;
    }

    const endpointKey = `${req.method.toUpperCase()} ${req.path}`;
    if (!TARGET_ENDPOINTS.has(endpointKey)) {
      next();
      return;
    }

    const ctx: PerfContext = {
      requestId: crypto.randomUUID(),
      startNs: process.hrtime.bigint(),
      authMs: null,
      bcryptMs: null,
      dbQueryMs: 0,
      dbQueryCount: 0,
    };

    res.on("finish", () => {
      const totalMs =
        Number(process.hrtime.bigint() - ctx.startNs) / 1_000_000;
      const payload = {
        type: "PERF",
        requestId: ctx.requestId,
        method: req.method.toUpperCase(),
        endpoint: req.path,
        statusCode: res.statusCode,
        total_ms: Number(totalMs.toFixed(2)),
        auth_ms: ctx.authMs,
        bcrypt_ms: ctx.bcryptMs,
        db_query_ms: Number(ctx.dbQueryMs.toFixed(2)),
        db_query_count: ctx.dbQueryCount,
        pool: {
          totalCount: poolProvider?.totalCount ?? null,
          idleCount: poolProvider?.idleCount ?? null,
          waitingCount: poolProvider?.waitingCount ?? null,
        },
      };
      console.info(JSON.stringify(payload));
    });

    perfStorage.run(ctx, () => next());
  };
}
