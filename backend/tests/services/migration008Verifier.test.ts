import { describe, expect, it, vi } from "vitest";
import type { Client } from "pg";
import {
  computeColumnCountSummary,
  verifyMigration008Schema,
} from "../../scripts/migrate";
import { MIGRATION_008_ADDITIVE_COLUMNS } from "../../scripts/migrationSchemaManifest";

function makeMockClient(rows: unknown[]) {
  return {
    query: vi.fn().mockResolvedValueOnce({ rows }),
  } as unknown as Client;
}

describe("Migration 008 structural verifier", () => {
  it("documents payable_overtime_hours in MIGRATION_008_ADDITIVE_COLUMNS", () => {
    expect(MIGRATION_008_ADDITIVE_COLUMNS).toEqual([
      expect.objectContaining({
        name: "payable_overtime_hours",
        tableName: "payroll",
        compatibleCategories: ["numeric"],
        numericPrecision: 10,
        numericScale: 2,
        isNullable: true,
        introducedBy: "008_payroll_payable_overtime_hours.sql",
      }),
    ]);
  });

  it("passes when Migration 008 is applied and column is numeric(10,2) NULL with default NULL", async () => {
    const client = makeMockClient([
      {
        data_type: "numeric",
        numeric_precision: 10,
        numeric_scale: 2,
        is_nullable: "YES",
        column_default: null,
      },
    ]);
    const errors: string[] = [];

    const ok = await verifyMigration008Schema(client, true, errors);
    expect(ok).toBe(true);
    expect(errors).toEqual([]);
  });

  it("fails when Migration 008 is applied but column is missing", async () => {
    const client = makeMockClient([]);
    const errors: string[] = [];

    const ok = await verifyMigration008Schema(client, true, errors);
    expect(ok).toBe(false);
    expect(errors[0]).toContain("missing column 'public.payroll.payable_overtime_hours'");
  });

  it("fails when column exists without Migration 008 recorded in pgmigrations", async () => {
    const client = makeMockClient([
      {
        data_type: "numeric",
        numeric_precision: 10,
        numeric_scale: 2,
        is_nullable: "YES",
        column_default: null,
      },
    ]);
    const errors: string[] = [];

    const ok = await verifyMigration008Schema(client, false, errors);
    expect(ok).toBe(false);
    expect(errors[0]).toContain("migration 008 is not recorded in pgmigrations");
  });

  it("fails on incorrect data_type, precision, scale, nullability, or non-NULL default", async () => {
    const client = makeMockClient([
      {
        data_type: "integer",
        numeric_precision: 12,
        numeric_scale: 0,
        is_nullable: "NO",
        column_default: "0",
      },
    ]);
    const errors: string[] = [];

    const ok = await verifyMigration008Schema(client, true, errors);
    expect(ok).toBe(false);
    expect(errors).toHaveLength(5);
  });

  it("computes baseline 249 and total 268 (pre-008) vs 269 (post-008)", () => {
    const pre008 = computeColumnCountSummary({
      totalAppColumns: 268,
      hasTokenVersion: true,
      hasMigration003: true,
      overrideColumnsCount: 12,
      hasMigration005: true,
      m005BaselineAddedColsCount: 6,
      hasMigration008: false,
      m008AddedColsCount: 0,
    });
    expect(pre008).toEqual({ baselineColumnsCount: 249, expectedTotalColumns: 268 });

    const post008 = computeColumnCountSummary({
      totalAppColumns: 269,
      hasTokenVersion: true,
      hasMigration003: true,
      overrideColumnsCount: 12,
      hasMigration005: true,
      m005BaselineAddedColsCount: 6,
      hasMigration008: true,
      m008AddedColsCount: 1,
    });
    expect(post008).toEqual({ baselineColumnsCount: 249, expectedTotalColumns: 269 });
  });
});
