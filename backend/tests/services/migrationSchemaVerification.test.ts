import { describe, expect, it } from 'vitest';
import type { ClientBase } from 'pg';
import {
  BASELINE_MANIFEST,
  EXPECTED_BASELINE_CHECK_CONSTRAINTS,
  EXPECTED_BASELINE_INDEXES,
  EXPECTED_BASELINE_SEQUENCES,
  verifyDatabaseStructure,
} from '../../scripts/migrationSchemaManifest';

const SCHEMA_OWNER_TABLES = new Set([
  'users',
  'attendance',
  'payroll',
  'salary_structures',
  'employees',
  'departments',
  'shifts',
  'employee_daily_duties',
]);

function mapManifestDataType(rawType: string): string {
  const lower = rawType.toLowerCase();
  if (lower.startsWith('character varying')) return 'character varying';
  if (lower.startsWith('numeric')) return 'numeric';
  return lower;
}

function createSplitOwnershipCatalogClient(): {
  client: ClientBase;
  executedQueries: string[];
} {
  const executedQueries: string[] = [];

  const allTableNames = Object.keys(BASELINE_MANIFEST);

  const client = {
    async query(sql: string) {
      executedQueries.push(sql);
      const normalizedSql = sql.replace(/\s+/g, ' ').trim();

      // Simulate PostgreSQL information_schema privilege filtering:
      // unowned tables (17 of 25) are hidden when queried via information_schema.
      const isInfoSchema = /\binformation_schema\./i.test(normalizedSql);
      const visibleTables = isInfoSchema
        ? allTableNames.filter((t) => SCHEMA_OWNER_TABLES.has(t))
        : allTableNames;

      if (
        normalizedSql.includes('AS table_name') &&
        normalizedSql.includes('FROM pg_class c') &&
        !normalizedSql.includes('pg_attribute') &&
        !normalizedSql.includes('pg_index')
      ) {
        return { rows: visibleTables.map((table_name) => ({ table_name })) };
      }

      if (normalizedSql.includes('FROM information_schema.tables')) {
        return { rows: visibleTables.map((table_name) => ({ table_name })) };
      }

      if (normalizedSql.includes('AS column_default') && normalizedSql.includes('pg_attribute a')) {
        const rows = visibleTables.flatMap((tableName) =>
          BASELINE_MANIFEST[tableName].columns.map((col) => ({
            table_name: tableName,
            column_name: col.name,
            data_type: mapManifestDataType(col.dataType),
            character_maximum_length: col.characterMaximumLength ?? null,
            numeric_precision: col.numericPrecision ?? null,
            numeric_scale: col.numericScale ?? null,
            is_nullable: col.isNullable ? 'YES' : 'NO',
            column_default: col.defaultValue ?? null,
            is_identity: 'NO',
            identity_generation: null,
          }))
        );
        return { rows };
      }

      if (normalizedSql.includes("con.contype = 'p'")) {
        const rows = visibleTables.flatMap((tableName) =>
          BASELINE_MANIFEST[tableName].primaryKey.map((column_name) => ({
            table_name: tableName,
            column_name,
          }))
        );
        return { rows };
      }

      if (normalizedSql.includes("con.contype = 'f'")) {
        const rows = visibleTables.flatMap((tableName) =>
          (BASELINE_MANIFEST[tableName].foreignKeys ?? []).map((fk) => ({
            constraint_name: fk.name,
            table_name: tableName,
            column_name: fk.columns[0],
            foreign_table_name: fk.foreignTable,
            foreign_column_name: fk.foreignColumns[0],
          }))
        );
        return { rows };
      }

      if (normalizedSql.includes("con.contype = 'u'")) {
        const rows = visibleTables.flatMap((tableName) =>
          (BASELINE_MANIFEST[tableName].uniqueConstraints ?? []).map((uq) => ({
            constraint_name: uq.name,
            table_name: tableName,
          }))
        );
        return { rows };
      }

      if (normalizedSql.includes("con.contype = 'c'")) {
        const rows = EXPECTED_BASELINE_CHECK_CONSTRAINTS.map((chk) => ({
          constraint_name: chk.name,
          table_name: chk.tableName,
          definition: chk.expectedDefinition,
        }));
        return { rows };
      }

      if (normalizedSql.includes('FROM pg_index i')) {
        const rows = EXPECTED_BASELINE_INDEXES.map((idx) => ({
          index_name: idx.name,
          table_name: idx.tableName,
          access_method: idx.accessMethod,
          is_unique: idx.isUnique,
          index_def: idx.indexDef,
          predicate: idx.predicate,
          indexed_columns: idx.columns,
        }));
        return { rows };
      }

      if (normalizedSql.includes('FROM pg_class s') && normalizedSql.includes("s.relkind = 'S'")) {
        const rows = EXPECTED_BASELINE_SEQUENCES.map((seq) => ({
          sequence_name: seq.name,
          table_name: seq.tableName,
          column_name: seq.columnName,
          dependency_type: seq.isIdentity ? 'i' : 'a',
        }));
        return { rows };
      }

      if (normalizedSql.includes('FROM pg_proc p') || normalizedSql.includes('FROM pg_trigger t')) {
        return { rows: [] };
      }

      throw new Error(`Unexpected query in mock catalog client: ${normalizedSql}`);
    },
  } as unknown as ClientBase;

  return { client, executedQueries };
}

describe('Migration Structural Verification Catalog Visibility', () => {
  it('verifies all 25 baseline tables and 249 columns via pg_catalog when 17 tables are owned by another role with no data grants', async () => {
    const { client, executedQueries } = createSplitOwnershipCatalogClient();

    const result = await verifyDatabaseStructure(client);

    expect(result.discrepancies).toEqual([]);
    expect(result.success).toBe(true);
    expect(result.tablesVerified).toBe(25);
    expect(result.columnsVerified).toBe(249);
    expect(result.constraintsVerified).toBeGreaterThan(0);
    expect(result.indexesVerified).toBe(EXPECTED_BASELINE_INDEXES.length);
    expect(result.sequencesVerified).toBe(EXPECTED_BASELINE_SEQUENCES.length);

    for (const sql of executedQueries) {
      expect(sql).not.toMatch(/\binformation_schema\./i);
      expect(sql).not.toMatch(/format_type\([^)]*atttypmod/i);
    }

    const colSql = executedQueries.find((s) => s.includes('FROM pg_attribute a'));
    expect(colSql).toContain('format_type(a.atttypid, NULL) AS data_type');

    const pkSql = executedQueries.find((s) => s.includes("con.contype = 'p'"));
    expect(pkSql).toContain('WITH ORDINALITY AS k(attnum, ord)');
    expect(pkSql).toContain('ORDER BY rel.relname, k.ord');

    const fkSql = executedQueries.find((s) => s.includes("con.contype = 'f'"));
    expect(fkSql).toContain('generate_subscripts(con.conkey, 1) AS k');
    expect(fkSql).toContain('ORDER BY rel.relname, con.conname, k');

    const procSql = executedQueries.find((s) => s.includes('FROM pg_proc p'));
    expect(procSql).toContain("p.prokind IN ('f', 'p')");
  });

  it('detects varchar length and numeric precision/scale mismatches while keeping base data_type decoupled', async () => {
    const { client } = createSplitOwnershipCatalogClient();
    const originalQuery = client.query.bind(client);

    client.query = (async (sql: string) => {
      const res = await originalQuery(sql);
      if (sql.includes('AS column_default') && sql.includes('pg_attribute a')) {
        return {
          rows: res.rows.map(
            (r: {
              table_name: string;
              column_name: string;
              character_maximum_length: number | null;
              numeric_precision: number | null;
              numeric_scale: number | null;
            }) => {
              if (r.table_name === 'audit_logs' && r.column_name === 'module') {
                return { ...r, character_maximum_length: 50 };
              }
              if (r.table_name === 'payroll_adjustments' && r.column_name === 'bonus') {
                return { ...r, numeric_precision: 10, numeric_scale: 4 };
              }
              return r;
            }
          ),
        };
      }
      return res;
    }) as ClientBase['query'];

    const result = await verifyDatabaseStructure(client);

    expect(result.success).toBe(false);
    expect(result.discrepancies).toContain(
      "LENGTH_MISMATCH: Column 'public.audit_logs.module' expected length 100, found 50."
    );
    expect(result.discrepancies).toContain(
      "PRECISION_MISMATCH: Column 'public.payroll_adjustments.bonus' expected precision 12, found 10."
    );
    expect(result.discrepancies).toContain(
      "SCALE_MISMATCH: Column 'public.payroll_adjustments.bonus' expected scale 2, found 4."
    );
  });

  it('still reports discrepancies on unowned tables when a column is actually missing', async () => {
    const { client } = createSplitOwnershipCatalogClient();
    const originalQuery = client.query.bind(client);

    client.query = (async (sql: string) => {
      const res = await originalQuery(sql);
      if (sql.includes('AS column_default') && sql.includes('pg_attribute a')) {
        return {
          rows: res.rows.filter(
            (r: { table_name: string; column_name: string }) =>
              !(r.table_name === 'audit_logs' && r.column_name === 'action')
          ),
        };
      }
      return res;
    }) as ClientBase['query'];

    const result = await verifyDatabaseStructure(client);

    expect(result.success).toBe(false);
    expect(result.discrepancies).toContain(
      "MISSING_COLUMN: Column 'public.audit_logs.action' does not exist."
    );
  });

  it('excludes extension-owned routines via pg_depend while still flagging unexpected application routines', async () => {
    const { client, executedQueries } = createSplitOwnershipCatalogClient();
    const originalQuery = client.query.bind(client);

    const mockRoutines = [
      { routine_name: 'gbt_int4_consistent', isExtensionOwned: true },
      { routine_name: 'gbtreekey4_in', isExtensionOwned: true },
      { routine_name: 'custom_unmanaged_fn', isExtensionOwned: false },
    ];

    client.query = (async (sql: string) => {
      executedQueries.push(sql);
      const normalizedSql = sql.replace(/\s+/g, ' ').trim();
      if (normalizedSql.includes('AS routine_name') && normalizedSql.includes('pg_proc')) {
        const filtersExtensionOwned =
          normalizedSql.includes('pg_catalog.pg_depend') &&
          normalizedSql.includes('pg_catalog.pg_extension') &&
          normalizedSql.includes("d.deptype = 'e'");
        return {
          rows: mockRoutines
            .filter((r) => !(filtersExtensionOwned && r.isExtensionOwned))
            .map((r) => ({ routine_name: r.routine_name })),
        };
      }
      return originalQuery(sql);
    }) as ClientBase['query'];

    const result = await verifyDatabaseStructure(client);

    const procQuery = executedQueries.find((q) => q.includes('pg_proc'));
    expect(procQuery).toContain("d.classid = 'pg_catalog.pg_proc'::regclass");
    expect(procQuery).toContain("d.refclassid = 'pg_catalog.pg_extension'::regclass");
    expect(procQuery).toContain("d.deptype = 'e'");

    expect(result.success).toBe(false);
    expect(result.discrepancies).toEqual([
      "UNEXPECTED_FUNCTION: Found unmanaged stored routine 'public.custom_unmanaged_fn'.",
    ]);
  });

  it('permits Migration 009 fallback trigger and function only when hasMigration009 is true', async () => {
    const { client } = createSplitOwnershipCatalogClient();
    const originalQuery = client.query.bind(client);

    client.query = (async (sql: string) => {
      const normalizedSql = sql.replace(/\s+/g, ' ').trim();
      if (normalizedSql.includes('AS routine_name') && normalizedSql.includes('pg_proc')) {
        return { rows: [{ routine_name: 'fn_prevent_shift_assignment_overlap' }] };
      }
      if (normalizedSql.includes('AS trigger_name') && normalizedSql.includes('pg_trigger')) {
        return {
          rows: [{ trigger_name: 'trg_prevent_shift_assignment_overlap', event_object_table: 'employee_shift_assignments' }],
        };
      }
      return originalQuery(sql);
    }) as ClientBase['query'];

    const resWithout009 = await verifyDatabaseStructure(client, { hasMigration009: false });
    expect(resWithout009.success).toBe(false);
    expect(resWithout009.discrepancies).toHaveLength(2);

    const resWith009 = await verifyDatabaseStructure(client, { hasMigration009: true });
    expect(resWith009.success).toBe(true);
    expect(resWith009.discrepancies).toEqual([]);
  });
});
