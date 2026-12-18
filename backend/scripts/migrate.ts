import path from 'path';
import fs from 'fs';
import dotenv from 'dotenv';
import runner from 'node-pg-migrate';
import { Client, type ClientConfig } from 'pg';
import {
  BASELINE_MANIFEST,
  normalizeSqlDefault,
  normalizeConstraintDef,
  DOCUMENTED_ADDITIVE_CHECK_CONSTRAINTS,
  EXPECTED_MIGRATION_005_FUNCTIONS,
  EXPECTED_MIGRATION_005_TRIGGERS,
  EXPECTED_MIGRATION_009_CHECK_CONSTRAINTS,
  EXPECTED_MIGRATION_009_FUNCTIONS,
  EXPECTED_MIGRATION_009_INDEXES,
  EXPECTED_MIGRATION_009_TRIGGERS,
  MIGRATION_005_USERS_ROLE_CHECK_DEF,
  verifyDatabaseStructure,
} from './migrationSchemaManifest';

// Snapshot the explicit calling process environment before any .env file is loaded.
// For targetEnv === 'test', all five MIGRATOR_DB_* variables must already exist in this
// snapshot; values loaded subsequently from project .env files cannot satisfy this requirement.
const initialProcessEnv: Readonly<Record<string, string | undefined>> = Object.freeze({ ...process.env });

type SupportedCommand = 'status' | 'up' | 'down' | 'adopt' | 'ping' | 'verify';

interface ParsedArgs {
  command: SupportedCommand;
  flags: Record<string, string | boolean>;
}

function parseCliArgs(args: string[]): ParsedArgs {
  const rawCommand = args[0];
  const supportedCommands: SupportedCommand[] = ['status', 'up', 'down', 'adopt', 'ping', 'verify'];

  if (!rawCommand || !supportedCommands.includes(rawCommand as SupportedCommand)) {
    console.error('================================================================');
    console.error('ERROR: Invalid or missing migration command.');
    console.error(`Received: '${rawCommand || ''}'`);
    console.error(`Supported commands: ${supportedCommands.join(', ')}`);
    console.error('Usage: ts-node scripts/migrate.ts <status|up|down|adopt|ping|verify> [options]');
    console.error('================================================================');
    process.exit(1);
  }

  const flags: Record<string, string | boolean> = {};
  for (let i = 1; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith('--')) {
      const parts = arg.slice(2).split('=');
      const key = parts[0];
      const val = parts.length > 1 ? parts.slice(1).join('=') : true;
      flags[key] = val;
    }
  }

  return {
    command: rawCommand as SupportedCommand,
    flags,
  };
}

function resolveEnvironment(flags: Record<string, string | boolean>): string {
  const envFlag = typeof flags['env'] === 'string' ? flags['env'].toLowerCase() : undefined;
  const hostEnv = (process.env.NODE_ENV || '').toLowerCase();

  // Security Invariant: If the host environment is production, CLI cannot downgrade to development
  if (hostEnv === 'production') {
    if (envFlag && envFlag !== 'production') {
      console.error('FATAL: Attempted to specify a non-production environment flag on a host with NODE_ENV=production.');
      console.error('Environment downgrade is strictly prohibited.');
      process.exit(1);
    }
    return 'production';
  }

  const targetEnv = envFlag || hostEnv || 'development';
  const validEnvironments = ['development', 'test', 'production'];

  if (!validEnvironments.includes(targetEnv)) {
    console.error(`FATAL: Unrecognized environment '${targetEnv}'. Must be one of: ${validEnvironments.join(', ')}`);
    process.exit(1);
  }

  return targetEnv;
}

function getDatabaseConfig(targetEnv: string): ClientConfig {
  if (targetEnv === 'test') {
    const rawHost = initialProcessEnv.MIGRATOR_DB_HOST;
    const rawPort = initialProcessEnv.MIGRATOR_DB_PORT;
    const rawDatabase = initialProcessEnv.MIGRATOR_DB_NAME;
    const rawUser = initialProcessEnv.MIGRATOR_DB_USER;
    const rawPassword = initialProcessEnv.MIGRATOR_DB_PASSWORD;

    if (!rawHost || !rawPort || !rawDatabase || !rawUser || !rawPassword) {
      const missingVars: string[] = [];
      if (!rawHost) missingVars.push('MIGRATOR_DB_HOST');
      if (!rawPort) missingVars.push('MIGRATOR_DB_PORT');
      if (!rawDatabase) missingVars.push('MIGRATOR_DB_NAME');
      if (!rawUser) missingVars.push('MIGRATOR_DB_USER');
      if (!rawPassword) missingVars.push('MIGRATOR_DB_PASSWORD');

      console.error('================================================================');
      console.error('FATAL: Test environment requires explicit MIGRATOR_DB_* configuration.');
      console.error(`Missing or non-process environment variable(s): ${missingVars.join(', ')}`);
      console.error('All five MIGRATOR_DB_* variables must be explicitly defined in the calling');
      console.error('process environment (e.g. PowerShell session) before script launch.');
      console.error('Values loaded from project .env files cannot satisfy this requirement.');
      console.error('================================================================');
      process.exit(1);
    }

    const localHostAllowlist = ['localhost', '127.0.0.1', '::1'];
    if (!localHostAllowlist.includes(rawHost)) {
      console.error('================================================================');
      console.error(`FATAL: Test migrations cannot target a remote host ('${rawHost}').`);
      console.error(`MIGRATOR_DB_HOST must be one of: ${localHostAllowlist.join(', ')}`);
      console.error('Remote hosts, including cloud/Supabase databases, are strictly prohibited in test mode.');
      console.error('================================================================');
      process.exit(1);
    }

    if (!/^[1-9][0-9]*$/.test(rawPort)) {
      console.error('================================================================');
      console.error(`FATAL: Invalid MIGRATOR_DB_PORT format '${rawPort}'.`);
      console.error('Port must be a complete decimal integer string without signs, decimals, or whitespace.');
      console.error('================================================================');
      process.exit(1);
    }

    const port = Number(rawPort);
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
      console.error('================================================================');
      console.error(`FATAL: Invalid MIGRATOR_DB_PORT '${rawPort}'. Must be an integer between 1 and 65535.`);
      console.error('================================================================');
      process.exit(1);
    }

    if (!rawDatabase.endsWith('_test') || /\s/.test(rawDatabase)) {
      console.error('================================================================');
      console.error(`FATAL: Test migrations must target a valid database ending with '_test'. Received: '${rawDatabase}'`);
      console.error('Execution aborted to protect development and production databases.');
      console.error('================================================================');
      process.exit(1);
    }

    if (rawUser.length === 0 || /\s/.test(rawUser)) {
      console.error('================================================================');
      console.error(`FATAL: Invalid MIGRATOR_DB_USER '${rawUser}'. Username cannot be empty or contain whitespace.`);
      console.error('================================================================');
      process.exit(1);
    }

    if (rawPassword.length === 0) {
      console.error('================================================================');
      console.error('FATAL: Invalid MIGRATOR_DB_PASSWORD. Password cannot be empty.');
      console.error('================================================================');
      process.exit(1);
    }

    return {
      host: rawHost,
      port,
      database: rawDatabase,
      user: rawUser,
      password: rawPassword,
      ssl: false,
    };
  }

  let user: string | undefined;
  let password: string | undefined;

  if (targetEnv === 'production') {
    user = process.env.MIGRATOR_DB_USER;
    password = process.env.MIGRATOR_DB_PASSWORD;

    if (!user || !password) {
      console.error('FATAL: Production migrations require explicit MIGRATOR_DB_USER and MIGRATOR_DB_PASSWORD.');
      console.error('Falling back to runtime application credentials (DB_USER) in production is strictly forbidden.');
      process.exit(1);
    }

    if (user === process.env.DB_USER || user === 'hospital_web_app' || user === 'hospital_worker') {
      console.error(`FATAL: Migrations cannot be executed using application runtime credentials ('${user}').`);
      console.error('A dedicated migrator identity (e.g. hospital_migrator) is required.');
      process.exit(1);
    }
  } else {
    // Development fallback
    user = process.env.MIGRATOR_DB_USER || process.env.DB_USER || 'postgres';
    password = process.env.MIGRATOR_DB_PASSWORD || process.env.DB_PASSWORD || 'postgres';
  }

  const host = process.env.MIGRATOR_DB_HOST || process.env.DB_HOST || 'localhost';
  const port = parseInt(process.env.MIGRATOR_DB_PORT || process.env.DB_PORT || '5432', 10);
  const database = process.env.MIGRATOR_DB_NAME || process.env.DB_NAME || 'hospital_management';
  let ssl: ClientConfig['ssl'] = false;

  if (targetEnv === 'production') {
    const homeDirectory = process.env.USERPROFILE || process.env.HOME;

    if (!homeDirectory) {
      throw new Error('Production TLS configuration requires a valid user home directory.');
    }

    const caPath = path.join(
      homeDirectory,
      '.supabase',
      'prod-ca-2021.crt'
    );

    if (!fs.existsSync(caPath)) {
      throw new Error(`Production Supabase CA certificate not found: ${caPath}`);
    }

    const ca = fs.readFileSync(caPath, 'utf8');

    if (!ca.includes('-----BEGIN CERTIFICATE-----')) {
      throw new Error('Production Supabase CA certificate is not a valid PEM file.');
    }

    ssl = {
      ca,
      rejectUnauthorized: true,
    };
  }

  if (targetEnv === 'production') {
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
      console.error(`FATAL: Production migrations cannot target a localhost host ('${host}').`);
      process.exit(1);
    }
  }

  return {
    user,
    password,
    host,
    port,
    database,
    ssl,
  };
}

function printBanner(command: SupportedCommand, targetEnv: string, dbConfig: ClientConfig): void {
  console.log('================================================================');
  console.log('              HOSPITAL MANAGEMENT MIGRATION RUNNER             ');
  console.log('================================================================');
  console.log(`Action      : ${command.toUpperCase()}`);
  console.log(`Environment : ${targetEnv.toUpperCase()}`);
  console.log(`Database    : ${dbConfig.database}`);
  console.log(`Host        : ${dbConfig.host}:${dbConfig.port}`);
  console.log(`Migrator    : ${dbConfig.user}`);
  console.log(`SSL Active  : ${Boolean(dbConfig.ssl)}`);
  console.log('Secrets     : [PROTECTED / MASKED]');
  console.log('================================================================');
}

function validateProductionSafety(command: SupportedCommand, flags: Record<string, string | boolean>): void {
  if (command === 'up') {
    const confirmUp = flags['confirm-up'];
    if (!confirmUp || typeof confirmUp !== 'string' || confirmUp.trim() === '') {
      console.error('FATAL: Production migration execution requires explicit operator confirmation.');
      console.error('Pass: --confirm-up=<exact_migration_name> (e.g. --confirm-up=002_attendance_provenance_and_sessions)');
      process.exit(1);
    }
  }

  if (command === 'down') {
    const confirmRollback = flags['confirm-rollback'];
    const authPhrase = flags['auth-phrase'];

    if (!confirmRollback || typeof confirmRollback !== 'string' || confirmRollback.trim() === '') {
      console.error('FATAL: Production rollback requires explicit target confirmation.');
      console.error('Pass: --confirm-rollback=<exact_migration_name>');
      process.exit(1);
    }

    if (authPhrase !== 'CONFIRM_ROLLBACK') {
      console.error('FATAL: Production rollback requires safety acknowledgement phrase.');
      console.error('Pass: --auth-phrase=CONFIRM_ROLLBACK');
      process.exit(1);
    }
  }

  if (command === 'adopt') {
    const confirmAdopt = flags['confirm-adopt'];
    if (!confirmAdopt || typeof confirmAdopt !== 'string' || confirmAdopt !== '001_baseline_schema') {
      console.error('FATAL: Production baseline adoption requires: --confirm-adopt=001_baseline_schema');
      process.exit(1);
    }
  }
}

const MIGRATION_005_NEW_TABLES = [
  'rosters',
  'roster_assignments',
  'employee_categories',
  'employee_category_assignments',
  'employee_duty_periods',
  'duty_period_backfill_anomalies',
] as const;

interface ParsedMigrationFile {
  num: number;
  baseName: string;
  fileName: string;
}

function parseMigrationDiskFiles(migrationsDir: string, errors: string[]): ParsedMigrationFile[] {
  const rawFiles = fs.readdirSync(migrationsDir).filter((f: string) => f.endsWith('.sql'));
  const parsed: ParsedMigrationFile[] = [];
  const seenNums = new Set<number>();

  for (const fileName of rawFiles) {
    const match = /^(\d+)_([a-z0-9_]+)\.sql$/i.exec(fileName);
    if (!match) {
      errors.push(`Invalid migration filename format '${fileName}'. Expected '<NNN>_<name>.sql'.`);
      continue;
    }
    const num = parseInt(match[1], 10);
    if (seenNums.has(num)) {
      errors.push(`Duplicate migration sequence prefix '${match[1]}' found on disk ('${fileName}').`);
      continue;
    }
    seenNums.add(num);
    parsed.push({
      num,
      baseName: fileName.slice(0, -4),
      fileName,
    });
  }

  parsed.sort((a, b) => a.num - b.num);

  for (let i = 0; i < parsed.length; i++) {
    const expectedNum = i + 1;
    if (parsed[i].num !== expectedNum) {
      errors.push(
        `Missing or out-of-sequence migration number: expected sequence ${String(expectedNum).padStart(3, '0')}, found '${parsed[i].fileName}'.`
      );
      break;
    }
  }

  return parsed;
}

export function normalizePgExpression(expr: string): string {
  let s = expr.replace(/\s+/g, ' ').trim();
  const hasCheckPrefix = /^check\s*\(/i.test(s);
  if (hasCheckPrefix) {
    s = s.replace(/^check\s*/i, '');
  }
  s = stripBalancedParens(s);
  // Remove PostgreSQL explicit type casts (including array casts) added during decompilation
  s = s.replace(
    /::(?:character varying|text|integer|bigint|smallint|numeric|date|timestamp with time zone|timestamp without time zone)(?:\[\])?/gi,
    ''
  );
  // Normalize paren spacing and remove redundant parens around standalone identifiers, literals, and ARRAY[...]
  s = s.replace(/\(\s+/g, '(').replace(/\s+\)/g, ')');
  s = s.replace(/(?<![a-z0-9_])\(\s*([a-z_][a-z0-9_]*)\s*\)/gi, '$1');
  s = s.replace(/\('([^']*)'\)/g, "'$1'");
  s = s.replace(/\((ARRAY\[[^\]]*\])\)/gi, '$1');
  // Normalize ARRAY[...] representations
  s = normalizeConstraintDef(s);
  // Re-unwrap ARRAY[...] in case normalizeConstraintDef left ((array[...]))
  s = s.replace(/\((array\[[^\]]*\])\)/gi, '$1');
  s = stripBalancedParens(s);
  const normalized = s.toLowerCase();
  return hasCheckPrefix ? `check (${normalized})` : normalized;
}

function normalizedExprMatches(actual: string | null | undefined, acceptedForms: string[]): boolean {
  if (!actual) return false;
  const normActual = normalizePgExpression(actual);
  return acceptedForms.some((form) => normalizePgExpression(form) === normActual);
}

async function verifyMigration005Schema(client: Client, errors: string[]): Promise<boolean> {
  const errStart = errors.length;

  const expectedNewTableSpecs: Record<
    string,
    {
      columns: { name: string; typeMatch: string; isNullable: boolean; isIdentity?: boolean; identityGen?: string }[];
      pk: string[];
      fks: { name: string; columns: string[]; foreignSchema: string; foreignTable: string; foreignColumns: string[]; deleteAction: 'r' | 'n' }[];
      checks: { name: string; acceptedDefs: string[] }[];
      uniques: { name: string; columns: string[] }[];
      indexes: { name: string; isUnique: boolean; columns: string[]; acceptedPredicates?: string[] }[];
    }
  > = {
    rosters: {
      columns: [
        { name: 'id', typeMatch: 'integer', isNullable: false, isIdentity: true, identityGen: 'ALWAYS' },
        { name: 'department_id', typeMatch: 'integer', isNullable: true },
        { name: 'roster_month', typeMatch: 'date', isNullable: false },
        { name: 'version', typeMatch: 'integer', isNullable: false },
        { name: 'status', typeMatch: 'character varying', isNullable: false },
        { name: 'previous_version_id', typeMatch: 'integer', isNullable: true },
        { name: 'published_by', typeMatch: 'integer', isNullable: true },
        { name: 'published_at', typeMatch: 'timestamp with time zone', isNullable: true },
        { name: 'superseded_at', typeMatch: 'timestamp with time zone', isNullable: true },
        { name: 'cancelled_by', typeMatch: 'integer', isNullable: true },
        { name: 'cancelled_at', typeMatch: 'timestamp with time zone', isNullable: true },
        { name: 'cancellation_reason', typeMatch: 'text', isNullable: true },
        { name: 'created_at', typeMatch: 'timestamp with time zone', isNullable: false },
        { name: 'updated_at', typeMatch: 'timestamp with time zone', isNullable: false },
      ],
      pk: ['id'],
      fks: [
        { name: 'fk_roster_department', columns: ['department_id'], foreignSchema: 'public', foreignTable: 'departments', foreignColumns: ['id'], deleteAction: 'r' },
        { name: 'fk_roster_previous_version', columns: ['previous_version_id'], foreignSchema: 'public', foreignTable: 'rosters', foreignColumns: ['id'], deleteAction: 'r' },
        { name: 'fk_roster_published_by', columns: ['published_by'], foreignSchema: 'public', foreignTable: 'users', foreignColumns: ['id'], deleteAction: 'r' },
        { name: 'fk_roster_cancelled_by', columns: ['cancelled_by'], foreignSchema: 'public', foreignTable: 'users', foreignColumns: ['id'], deleteAction: 'r' },
      ],
      checks: [
        { name: 'chk_rosters_month_start', acceptedDefs: ["CHECK ((roster_month = (date_trunc('month', roster_month))::date))", "CHECK (roster_month = DATE_TRUNC('month', roster_month)::date)"] },
        { name: 'chk_rosters_status', acceptedDefs: ["CHECK (status IN ('DRAFT', 'PUBLISHING', 'PUBLISHED', 'SUPERSEDED', 'CANCELLED'))", "CHECK ((status = ANY (ARRAY['DRAFT', 'PUBLISHING', 'PUBLISHED', 'SUPERSEDED', 'CANCELLED'])))"] },
        { name: 'chk_rosters_cancellation', acceptedDefs: ["CHECK (((status <> 'CANCELLED') AND (cancelled_by IS NULL) AND (cancelled_at IS NULL) AND (cancellation_reason IS NULL)) OR ((status = 'CANCELLED') AND (cancelled_by IS NOT NULL) AND (cancelled_at IS NOT NULL) AND (btrim(cancellation_reason) <> '')))"] },
      ],
      uniques: [],
      indexes: [
        { name: 'uq_rosters_dept_month_version', isUnique: true, columns: ['department_id', 'roster_month', 'version'], acceptedPredicates: ['department_id IS NOT NULL'] },
        { name: 'uq_rosters_hospital_month_version', isUnique: true, columns: ['roster_month', 'version'], acceptedPredicates: ['department_id IS NULL'] },
        { name: 'uq_single_published_roster_dept', isUnique: true, columns: ['department_id', 'roster_month'], acceptedPredicates: ["(status = 'PUBLISHED') AND (department_id IS NOT NULL)", "status = 'PUBLISHED' AND department_id IS NOT NULL"] },
        { name: 'uq_single_published_roster_hospital', isUnique: true, columns: ['roster_month'], acceptedPredicates: ["(status = 'PUBLISHED') AND (department_id IS NULL)", "status = 'PUBLISHED' AND department_id IS NULL"] },
      ],
    },
    roster_assignments: {
      columns: [
        { name: 'id', typeMatch: 'integer', isNullable: false, isIdentity: true, identityGen: 'ALWAYS' },
        { name: 'roster_id', typeMatch: 'integer', isNullable: false },
        { name: 'employee_id', typeMatch: 'integer', isNullable: false },
        { name: 'duty_date', typeMatch: 'date', isNullable: false },
        { name: 'duty_sequence', typeMatch: 'integer', isNullable: false },
        { name: 'shift_id', typeMatch: 'integer', isNullable: false },
        { name: 'created_at', typeMatch: 'timestamp with time zone', isNullable: false },
      ],
      pk: ['id'],
      fks: [
        { name: 'fk_roster_assignments_roster', columns: ['roster_id'], foreignSchema: 'public', foreignTable: 'rosters', foreignColumns: ['id'], deleteAction: 'r' },
        { name: 'fk_roster_assignments_employee', columns: ['employee_id'], foreignSchema: 'public', foreignTable: 'employees', foreignColumns: ['id'], deleteAction: 'r' },
        { name: 'fk_roster_assignments_shift', columns: ['shift_id'], foreignSchema: 'public', foreignTable: 'shifts', foreignColumns: ['id'], deleteAction: 'r' },
      ],
      checks: [],
      uniques: [{ name: 'uq_roster_assignment', columns: ['roster_id', 'employee_id', 'duty_date', 'duty_sequence'] }],
      indexes: [
        { name: 'idx_roster_assignments_emp_date', isUnique: false, columns: ['employee_id', 'duty_date'] },
      ],
    },
    employee_categories: {
      columns: [
        { name: 'id', typeMatch: 'integer', isNullable: false, isIdentity: true, identityGen: 'ALWAYS' },
        { name: 'code', typeMatch: 'character varying', isNullable: false },
        { name: 'name', typeMatch: 'character varying', isNullable: false },
        { name: 'description', typeMatch: 'text', isNullable: true },
        { name: 'is_overtime_eligible', typeMatch: 'boolean', isNullable: false },
        { name: 'is_active', typeMatch: 'boolean', isNullable: false },
        { name: 'created_at', typeMatch: 'timestamp with time zone', isNullable: false },
        { name: 'updated_at', typeMatch: 'timestamp with time zone', isNullable: false },
      ],
      pk: ['id'],
      fks: [],
      checks: [],
      uniques: [{ name: 'employee_categories_code_key', columns: ['code'] }],
      indexes: [],
    },
    employee_category_assignments: {
      columns: [
        { name: 'id', typeMatch: 'integer', isNullable: false, isIdentity: true, identityGen: 'ALWAYS' },
        { name: 'employee_id', typeMatch: 'integer', isNullable: false },
        { name: 'category_id', typeMatch: 'integer', isNullable: false },
        { name: 'effective_from', typeMatch: 'date', isNullable: false },
        { name: 'effective_to', typeMatch: 'date', isNullable: true },
        { name: 'assigned_by', typeMatch: 'integer', isNullable: false },
        { name: 'created_at', typeMatch: 'timestamp with time zone', isNullable: false },
      ],
      pk: ['id'],
      fks: [
        { name: 'fk_emp_cat_assignment_employee', columns: ['employee_id'], foreignSchema: 'public', foreignTable: 'employees', foreignColumns: ['id'], deleteAction: 'r' },
        { name: 'fk_emp_cat_assignment_category', columns: ['category_id'], foreignSchema: 'public', foreignTable: 'employee_categories', foreignColumns: ['id'], deleteAction: 'r' },
        { name: 'fk_emp_cat_assignment_assigned_by', columns: ['assigned_by'], foreignSchema: 'public', foreignTable: 'users', foreignColumns: ['id'], deleteAction: 'r' },
      ],
      checks: [
        { name: 'chk_emp_category_dates', acceptedDefs: ['CHECK ((effective_to IS NULL) OR (effective_to >= effective_from))'] },
      ],
      uniques: [],
      indexes: [
        { name: 'idx_emp_cat_assignment_lookup', isUnique: false, columns: ['employee_id', 'effective_from', 'effective_to'] },
      ],
    },
    employee_duty_periods: {
      columns: [
        { name: 'id', typeMatch: 'integer', isNullable: false, isIdentity: true, identityGen: 'ALWAYS' },
        { name: 'legacy_duty_id', typeMatch: 'integer', isNullable: true },
        { name: 'employee_id', typeMatch: 'integer', isNullable: false },
        { name: 'shift_id', typeMatch: 'integer', isNullable: false },
        { name: 'roster_id', typeMatch: 'integer', isNullable: true },
        { name: 'duty_date', typeMatch: 'date', isNullable: false },
        { name: 'duty_sequence', typeMatch: 'integer', isNullable: false },
        { name: 'planned_start_timestamp', typeMatch: 'timestamp with time zone', isNullable: false },
        { name: 'planned_end_timestamp', typeMatch: 'timestamp with time zone', isNullable: false },
        { name: 'source_type', typeMatch: 'character varying', isNullable: false },
        { name: 'status', typeMatch: 'character varying', isNullable: false },
        { name: 'created_at', typeMatch: 'timestamp with time zone', isNullable: false },
        { name: 'updated_at', typeMatch: 'timestamp with time zone', isNullable: false },
      ],
      pk: ['id'],
      fks: [
        { name: 'fk_duty_period_legacy', columns: ['legacy_duty_id'], foreignSchema: 'public', foreignTable: 'employee_daily_duties', foreignColumns: ['id'], deleteAction: 'r' },
        { name: 'fk_duty_period_employee', columns: ['employee_id'], foreignSchema: 'public', foreignTable: 'employees', foreignColumns: ['id'], deleteAction: 'r' },
        { name: 'fk_duty_period_shift', columns: ['shift_id'], foreignSchema: 'public', foreignTable: 'shifts', foreignColumns: ['id'], deleteAction: 'r' },
        { name: 'fk_duty_period_roster', columns: ['roster_id'], foreignSchema: 'public', foreignTable: 'rosters', foreignColumns: ['id'], deleteAction: 'n' },
      ],
      checks: [
        { name: 'chk_duty_period_times', acceptedDefs: ['CHECK (planned_end_timestamp > planned_start_timestamp)'] },
        { name: 'chk_duty_period_source_type', acceptedDefs: ["CHECK (source_type IN ('ROSTER', 'LEGACY_DAILY_DUTY', 'MANUAL_OVERRIDE'))", "CHECK (source_type = ANY (ARRAY['ROSTER', 'LEGACY_DAILY_DUTY', 'MANUAL_OVERRIDE']))"] },
        { name: 'chk_duty_period_status', acceptedDefs: ["CHECK (status IN ('SCHEDULED', 'IN_PROGRESS', 'SUPERSEDED', 'CANCELLED'))", "CHECK (status = ANY (ARRAY['SCHEDULED', 'IN_PROGRESS', 'SUPERSEDED', 'CANCELLED']))"] },
      ],
      uniques: [
        { name: 'uq_duty_period_legacy_duty', columns: ['legacy_duty_id'] },
        { name: 'uq_duty_period_composite_identity', columns: ['id', 'employee_id', 'duty_date'] },
      ],
      indexes: [
        { name: 'idx_duty_periods_emp_date', isUnique: false, columns: ['employee_id', 'duty_date'] },
        { name: 'uq_duty_period_active_emp_date_seq', isUnique: true, columns: ['employee_id', 'duty_date', 'duty_sequence'], acceptedPredicates: ["status <> ALL (ARRAY['CANCELLED', 'SUPERSEDED'])", "status NOT IN ('CANCELLED', 'SUPERSEDED')"] },
      ],
    },
    duty_period_backfill_anomalies: {
      columns: [
        { name: 'id', typeMatch: 'integer', isNullable: false, isIdentity: true, identityGen: 'ALWAYS' },
        { name: 'legacy_duty_id', typeMatch: 'integer', isNullable: false },
        { name: 'employee_id', typeMatch: 'integer', isNullable: false },
        { name: 'shift_id', typeMatch: 'integer', isNullable: true },
        { name: 'duty_date', typeMatch: 'date', isNullable: false },
        { name: 'anomaly_reason', typeMatch: 'character varying', isNullable: false },
        { name: 'status', typeMatch: 'character varying', isNullable: false },
        { name: 'detected_at', typeMatch: 'timestamp with time zone', isNullable: false },
        { name: 'resolved_by', typeMatch: 'integer', isNullable: true },
        { name: 'resolved_at', typeMatch: 'timestamp with time zone', isNullable: true },
        { name: 'resolution_note', typeMatch: 'text', isNullable: true },
        { name: 'migrated_at', typeMatch: 'timestamp with time zone', isNullable: true },
      ],
      pk: ['id'],
      fks: [
        { name: 'fk_anomaly_legacy_duty', columns: ['legacy_duty_id'], foreignSchema: 'public', foreignTable: 'employee_daily_duties', foreignColumns: ['id'], deleteAction: 'r' },
        { name: 'fk_anomaly_resolved_by', columns: ['resolved_by'], foreignSchema: 'public', foreignTable: 'users', foreignColumns: ['id'], deleteAction: 'r' },
      ],
      checks: [
        { name: 'chk_anomaly_status', acceptedDefs: ["CHECK (status IN ('UNRESOLVED', 'RESOLVED', 'BLOCKED_MISMATCH', 'MIGRATED', 'IGNORED'))", "CHECK (status = ANY (ARRAY['UNRESOLVED', 'RESOLVED', 'BLOCKED_MISMATCH', 'MIGRATED', 'IGNORED']))"] },
        { name: 'chk_anomaly_resolution_fields', acceptedDefs: ['CHECK (((resolved_by IS NULL) AND (resolved_at IS NULL) AND (resolution_note IS NULL)) OR ((resolved_by IS NOT NULL) AND (resolved_at IS NOT NULL)))'] },
        { name: 'chk_anomaly_status_resolution', acceptedDefs: ["CHECK (((status IN ('RESOLVED', 'BLOCKED_MISMATCH', 'MIGRATED', 'IGNORED')) AND (resolved_by IS NOT NULL) AND (resolved_at IS NOT NULL)) OR (status = 'UNRESOLVED'))", "CHECK (((status = ANY (ARRAY['RESOLVED', 'BLOCKED_MISMATCH', 'MIGRATED', 'IGNORED'])) AND (resolved_by IS NOT NULL) AND (resolved_at IS NOT NULL)) OR (status = 'UNRESOLVED'))"] },
      ],
      uniques: [{ name: 'uq_backfill_anomaly_legacy_duty', columns: ['legacy_duty_id'] }],
      indexes: [],
    },
  };

  const targetTables = [...MIGRATION_005_NEW_TABLES, 'users', 'payroll', 'salary_structures', 'attendance'];

  const colRes = await client.query<{
    table_name: string;
    column_name: string;
    data_type: string;
    is_nullable: string;
    is_identity: string;
    identity_generation: string | null;
  }>(
    `SELECT
       c.relname AS table_name,
       a.attname AS column_name,
       format_type(a.atttypid, NULL) AS data_type,
       CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END AS is_nullable,
       CASE WHEN a.attidentity IN ('a', 'd') THEN 'YES' ELSE 'NO' END AS is_identity,
       CASE a.attidentity
         WHEN 'a' THEN 'ALWAYS'
         WHEN 'd' THEN 'BY DEFAULT'
         ELSE NULL
       END AS identity_generation
     FROM pg_attribute a
     JOIN pg_class c ON c.oid = a.attrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relkind IN ('r', 'p')
       AND c.relname = ANY($1::text[])
       AND a.attnum > 0
       AND NOT a.attisdropped`,
    [targetTables]
  );

  const colsByTable = new Map<
    string,
    Map<string, { dataType: string; isNullable: boolean; isIdentity: boolean; identityGeneration: string | null }>
  >();
  for (const r of colRes.rows) {
    if (!colsByTable.has(r.table_name)) colsByTable.set(r.table_name, new Map());
    colsByTable.get(r.table_name)!.set(r.column_name, {
      dataType: r.data_type.toLowerCase(),
      isNullable: r.is_nullable.toUpperCase() === 'YES',
      isIdentity: r.is_identity.toUpperCase() === 'YES',
      identityGeneration: r.identity_generation,
    });
  }

  const conRes = await client.query<{
    table_name: string;
    conname: string;
    contype: string;
    confdeltype: string;
    condef: string;
    foreign_schema: string | null;
    foreign_table: string | null;
    local_cols: string[];
    foreign_cols: string[];
  }>(
    `SELECT
       rel.relname AS table_name,
       con.conname,
       con.contype::text AS contype,
       con.confdeltype::text AS confdeltype,
       pg_get_constraintdef(con.oid) AS condef,
       fnsp.nspname AS foreign_schema,
       frel.relname AS foreign_table,
       ARRAY(
         SELECT la.attname::text
         FROM unnest(con.conkey) WITH ORDINALITY AS u(attnum, ord)
         JOIN pg_attribute la ON la.attrelid = rel.oid AND la.attnum = u.attnum
         ORDER BY u.ord
       ) AS local_cols,
       ARRAY(
         SELECT fa.attname::text
         FROM unnest(con.confkey) WITH ORDINALITY AS u(attnum, ord)
         JOIN pg_attribute fa ON fa.attrelid = frel.oid AND fa.attnum = u.attnum
         ORDER BY u.ord
       ) AS foreign_cols
     FROM pg_constraint con
     JOIN pg_class rel ON rel.oid = con.conrelid
     JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
     LEFT JOIN pg_class frel ON frel.oid = con.confrelid
     LEFT JOIN pg_namespace fnsp ON fnsp.oid = frel.relnamespace
     WHERE nsp.nspname = 'public' AND rel.relname = ANY($1::text[]) AND con.contype <> 'n'`,
    [targetTables]
  );

  const idxRes = await client.query<{
    table_name: string;
    index_name: string;
    access_method: string;
    is_unique: boolean;
    is_valid: boolean;
    is_ready: boolean;
    is_constraint_index: boolean;
    predicate: string | null;
    key_columns: string[];
    include_columns: string[];
  }>(
    `SELECT
       t.relname AS table_name,
       c.relname AS index_name,
       am.amname AS access_method,
       i.indisunique AS is_unique,
       i.indisvalid AS is_valid,
       i.indisready AS is_ready,
       EXISTS (
         SELECT 1 FROM pg_constraint con
         WHERE con.conindid = i.indexrelid AND con.contype IN ('p', 'u')
       ) AS is_constraint_index,
       pg_get_expr(i.indpred, i.indrelid) AS predicate,
       ARRAY(
         SELECT pg_get_indexdef(i.indexrelid, k, true)
         FROM generate_series(1, i.indnkeyatts) AS k
         ORDER BY k
       ) AS key_columns,
       ARRAY(
         SELECT pg_get_indexdef(i.indexrelid, k, true)
         FROM generate_series(i.indnkeyatts + 1, COALESCE(array_length(i.indkey, 1), 0)) AS k
         ORDER BY k
       ) AS include_columns
     FROM pg_index i
     JOIN pg_class c ON c.oid = i.indexrelid
     JOIN pg_class t ON t.oid = i.indrelid
     JOIN pg_namespace n ON n.oid = t.relnamespace
     JOIN pg_am am ON am.oid = c.relam
     WHERE n.nspname = 'public' AND t.relname = ANY($1::text[])`,
    [targetTables]
  );

  for (const [tbl, spec] of Object.entries(expectedNewTableSpecs)) {
    const liveCols = colsByTable.get(tbl);
    if (!liveCols || liveCols.size === 0) {
      errors.push(`Migration 005 table 'public.${tbl}' does not exist or has no columns.`);
      continue;
    }

    // Columns: expected + reject unexpected
    const expColNames = new Set(spec.columns.map((c) => c.name));
    for (const c of spec.columns) {
      const liveCol = liveCols.get(c.name);
      if (!liveCol) {
        errors.push(`Migration 005 missing column 'public.${tbl}.${c.name}'.`);
      } else {
        if (!liveCol.dataType.includes(c.typeMatch)) {
          errors.push(`Migration 005 type mismatch on 'public.${tbl}.${c.name}': expected '${c.typeMatch}', found '${liveCol.dataType}'.`);
        }
        if (liveCol.isNullable !== c.isNullable) {
          errors.push(`Migration 005 nullability mismatch on 'public.${tbl}.${c.name}': expected nullable=${c.isNullable}, found nullable=${liveCol.isNullable}.`);
        }
        if (c.isIdentity) {
          if (!liveCol.isIdentity || liveCol.identityGeneration !== c.identityGen) {
            errors.push(`Migration 005 identity mismatch on 'public.${tbl}.${c.name}': expected IDENTITY ${c.identityGen}.`);
          }
        }
      }
    }
    for (const liveColName of liveCols.keys()) {
      if (!expColNames.has(liveColName)) {
        errors.push(`Migration 005 unexpected column 'public.${tbl}.${liveColName}'.`);
      }
    }

    // Constraints: PK, FKs, CHECKs, UNIQUEs + reject unexpected
    const tblCons = conRes.rows.filter((r) => r.table_name === tbl);
    const expectedConNames = new Set<string>([
      `${tbl}_pkey`,
      ...spec.fks.map((f) => f.name),
      ...spec.checks.map((c) => c.name),
      ...spec.uniques.map((u) => u.name),
    ]);

    const pkCon = tblCons.find((r) => r.contype === 'p');
    if (!pkCon || pkCon.local_cols.join(',') !== spec.pk.join(',')) {
      errors.push(`Migration 005 PK mismatch on 'public.${tbl}': expected [${spec.pk.join(', ')}], found [${pkCon?.local_cols.join(', ') || 'none'}].`);
    }

    for (const fk of spec.fks) {
      const liveFk = tblCons.find((r) => r.contype === 'f' && r.conname === fk.name);
      if (!liveFk) {
        errors.push(`Migration 005 missing FK '${fk.name}' on 'public.${tbl}'.`);
      } else if (
        liveFk.local_cols.join(',') !== fk.columns.join(',') ||
        liveFk.foreign_schema !== fk.foreignSchema ||
        liveFk.foreign_table !== fk.foreignTable ||
        liveFk.foreign_cols.join(',') !== fk.foreignColumns.join(',') ||
        liveFk.confdeltype !== fk.deleteAction
      ) {
        errors.push(`Migration 005 FK '${fk.name}' on 'public.${tbl}' definition, columns, schema, or ON DELETE mismatch.`);
      }
    }

    for (const chk of spec.checks) {
      const liveChk = tblCons.find((r) => r.contype === 'c' && r.conname === chk.name);
      if (!liveChk) {
        errors.push(`Migration 005 missing check constraint '${chk.name}' on 'public.${tbl}'.`);
      } else if (!normalizedExprMatches(liveChk.condef, chk.acceptedDefs)) {
        errors.push(`Migration 005 check constraint '${chk.name}' on 'public.${tbl}' definition mismatch: found '${liveChk.condef}'.`);
      }
    }

    for (const uq of spec.uniques) {
      const liveUq = tblCons.find((r) => r.contype === 'u' && r.conname === uq.name);
      if (!liveUq) {
        errors.push(`Migration 005 missing unique constraint '${uq.name}' on 'public.${tbl}'.`);
      } else if (liveUq.local_cols.join(',') !== uq.columns.join(',')) {
        errors.push(`Migration 005 unique constraint '${uq.name}' columns mismatch: expected [${uq.columns.join(', ')}], found [${liveUq.local_cols.join(', ')}].`);
      }
    }

    for (const liveCon of tblCons) {
      if (!expectedConNames.has(liveCon.conname)) {
        errors.push(`Migration 005 unexpected constraint '${liveCon.conname}' (type=${liveCon.contype}) on 'public.${tbl}'.`);
      }
    }

    // Indexes: verify validity, readiness, uniqueness, btree, key_columns, 0 INCLUDE columns, exact normalized predicate + reject unexpected non-constraint indexes
    const tblIdxs = idxRes.rows.filter((r) => r.table_name === tbl);
    const expIdxNames = new Set(spec.indexes.map((i) => i.name));

    for (const idx of spec.indexes) {
      const liveIdx = tblIdxs.find((r) => r.index_name === idx.name);
      if (!liveIdx) {
        errors.push(`Migration 005 missing index '${idx.name}' on 'public.${tbl}'.`);
      } else {
        if (!liveIdx.is_valid || !liveIdx.is_ready) {
          errors.push(`Migration 005 index '${idx.name}' on 'public.${tbl}' is not valid/ready (valid=${liveIdx.is_valid}, ready=${liveIdx.is_ready}).`);
        }
        if (liveIdx.is_unique !== idx.isUnique || liveIdx.access_method !== 'btree') {
          errors.push(`Migration 005 index '${idx.name}' uniqueness or access method mismatch.`);
        }
        if (liveIdx.include_columns.length > 0) {
          errors.push(`Migration 005 index '${idx.name}' has unexpected INCLUDE columns: [${liveIdx.include_columns.join(', ')}].`);
        }
        if (liveIdx.key_columns.join(',') !== idx.columns.join(',')) {
          errors.push(`Migration 005 index '${idx.name}' key columns mismatch: expected [${idx.columns.join(', ')}], found [${liveIdx.key_columns.join(', ')}].`);
        }
        if (idx.acceptedPredicates) {
          if (!normalizedExprMatches(liveIdx.predicate, idx.acceptedPredicates)) {
            errors.push(`Migration 005 index '${idx.name}' predicate mismatch: found '${liveIdx.predicate}'.`);
          }
        } else if (liveIdx.predicate !== null) {
          errors.push(`Migration 005 index '${idx.name}' has unexpected partial predicate '${liveIdx.predicate}'.`);
        }
      }
    }

    for (const liveIdx of tblIdxs) {
      if (!liveIdx.is_constraint_index && !expIdxNames.has(liveIdx.index_name)) {
        errors.push(`Migration 005 unexpected non-constraint index '${liveIdx.index_name}' on 'public.${tbl}'.`);
      } else if (liveIdx.is_constraint_index && (!liveIdx.is_valid || !liveIdx.is_ready)) {
        errors.push(`Migration 005 constraint index '${liveIdx.index_name}' on 'public.${tbl}' is not valid/ready.`);
      }
    }
  }

  // Existing-table Migration 005 checks
  const usersRoleChk = conRes.rows.find((r) => r.table_name === 'users' && r.conname === 'users_role_check');
  if (!usersRoleChk || normalizeConstraintDef(usersRoleChk.condef) !== normalizeConstraintDef(MIGRATION_005_USERS_ROLE_CHECK_DEF)) {
    errors.push(`Migration 005 'users_role_check' does not match expected ADMIN/EMPLOYEE role constraint.`);
  }

  const payrollCols = colsByTable.get('payroll');
  const expectedPayrollCols: { name: string; typeMatch: string; isNullable: boolean }[] = [
    { name: 'finalized_at', typeMatch: 'timestamp with time zone', isNullable: true },
    { name: 'finalized_by', typeMatch: 'integer', isNullable: true },
    { name: 'reopened_at', typeMatch: 'timestamp with time zone', isNullable: true },
    { name: 'reopened_by', typeMatch: 'integer', isNullable: true },
    { name: 'payroll_version', typeMatch: 'integer', isNullable: false },
  ];
  for (const pc of expectedPayrollCols) {
    const lc = payrollCols?.get(pc.name);
    if (!lc || !lc.dataType.includes(pc.typeMatch) || lc.isNullable !== pc.isNullable) {
      errors.push(`Migration 005 missing or invalid column 'public.payroll.${pc.name}'.`);
    }
  }

  const ssCols = colsByTable.get('salary_structures');
  const effTo = ssCols?.get('effective_to');
  if (!effTo || !effTo.dataType.includes('date') || !effTo.isNullable) {
    errors.push("Migration 005 missing or invalid column 'public.salary_structures.effective_to' (expected nullable date).");
  }

  const payrollCons = conRes.rows.filter((r) => r.table_name === 'payroll');
  const expectedPayrollFks: { name: string; col: string }[] = [
    { name: 'fk_payroll_finalized_by', col: 'finalized_by' },
    { name: 'fk_payroll_reopened_by', col: 'reopened_by' },
  ];
  for (const fkSpec of expectedPayrollFks) {
    const fk = payrollCons.find((r) => r.conname === fkSpec.name && r.contype === 'f');
    if (
      !fk ||
      fk.foreign_schema !== 'public' ||
      fk.foreign_table !== 'users' ||
      fk.local_cols.join(',') !== fkSpec.col ||
      fk.foreign_cols.join(',') !== 'id' ||
      fk.confdeltype !== 'r'
    ) {
      errors.push(`Migration 005 missing or invalid FK '${fkSpec.name}' on 'public.payroll' (expected (${fkSpec.col}) -> public.users(id) ON DELETE RESTRICT).`);
    }
  }

  const ssChk = conRes.rows.find((r) => r.table_name === 'salary_structures' && r.conname === 'chk_salary_structures_effective_range' && r.contype === 'c');
  if (!ssChk || !normalizedExprMatches(ssChk.condef, ['CHECK ((effective_to IS NULL) OR (effective_to >= effective_from))'])) {
    errors.push("Migration 005 missing or invalid check constraint 'chk_salary_structures_effective_range' on 'public.salary_structures'.");
  }

  const attUq = conRes.rows.find((r) => r.table_name === 'attendance' && r.conname === 'uq_attendance_composite_identity' && r.contype === 'u');
  if (!attUq || attUq.local_cols.join(',') !== 'id,employee_id,attendance_date') {
    errors.push("Migration 005 missing or invalid unique constraint 'uq_attendance_composite_identity' on 'public.attendance(id, employee_id, attendance_date)'.");
  }

  // Functions: exact 7 functions, exact signatures, return types, no overloads, SECURITY DEFINER, search_path, PUBLIC ACL (grantee=0)
  const procRes = await client.query<{
    proname: string;
    arg_types: string[];
    result_type: string;
    prosecdef: boolean;
    proconfig: string[] | null;
    public_can_exec: boolean;
  }>(
    `SELECT
       p.proname,
       ARRAY(
         SELECT t::regtype::text
         FROM unnest(p.proargtypes) WITH ORDINALITY AS u(t, ord)
         ORDER BY u.ord
       ) AS arg_types,
       pg_get_function_result(p.oid) AS result_type,
       p.prosecdef,
       p.proconfig,
       CASE
         WHEN p.proacl IS NULL THEN true
         ELSE EXISTS (
           SELECT 1
           FROM aclexplode(p.proacl) AS acl
           WHERE acl.grantee = 0::oid
             AND acl.privilege_type = 'EXECUTE'
         )
       END AS public_can_exec
     FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY($1::text[])`,
    [EXPECTED_MIGRATION_005_FUNCTIONS]
  );

  const expectedFnSpecs: Record<string, { args: string[]; secDef: boolean; resultContains: string }> = {
    fn_enforce_salary_structure_non_overlap: { args: [], secDef: false, resultContains: 'trigger' },
    fn_enforce_roster_lifecycle_transitions: { args: [], secDef: false, resultContains: 'trigger' },
    fn_prevent_published_roster_assignment_mutation: { args: [], secDef: false, resultContains: 'trigger' },
    fn_publish_roster: { args: ['integer', 'integer'], secDef: true, resultContains: 'table(' },
    fn_enforce_category_assignment_non_overlap: { args: [], secDef: false, resultContains: 'trigger' },
    fn_prevent_duty_period_overlap: { args: [], secDef: false, resultContains: 'trigger' },
    fn_retry_resolved_backfill_anomalies: { args: ['integer', 'text'], secDef: true, resultContains: 'table(' },
  };

  for (const [fnName, fnSpec] of Object.entries(expectedFnSpecs)) {
    const matches = procRes.rows.filter((r) => r.proname === fnName);
    if (matches.length === 0) {
      errors.push(`Migration 005 missing function 'public.${fnName}'.`);
      continue;
    }
    if (matches.length > 1) {
      errors.push(`Migration 005 unexpected overload(s) detected for function 'public.${fnName}' (found ${matches.length} overloads).`);
      continue;
    }
    const fn = matches[0];
    if (fn.arg_types.join(',') !== fnSpec.args.join(',')) {
      errors.push(`Migration 005 function 'public.${fnName}' signature mismatch: expected (${fnSpec.args.join(', ')}), found (${fn.arg_types.join(', ')}).`);
    }
    if (!fn.result_type.toLowerCase().includes(fnSpec.resultContains)) {
      errors.push(`Migration 005 function 'public.${fnName}' return type mismatch: expected '${fnSpec.resultContains}', found '${fn.result_type}'.`);
    }
    if (fn.prosecdef !== fnSpec.secDef) {
      errors.push(`Migration 005 function 'public.${fnName}' SECURITY DEFINER mismatch: expected ${fnSpec.secDef}, found ${fn.prosecdef}.`);
    }
    if (fnSpec.secDef) {
      if (!fn.proconfig || !fn.proconfig.some((c) => c.includes('search_path') && c.includes('pg_catalog') && c.includes('public'))) {
        errors.push(`Migration 005 function 'public.${fnName}' missing fixed search_path = pg_catalog, public.`);
      }
      if (fn.public_can_exec) {
        errors.push(`Migration 005 SECURITY DEFINER function 'public.${fnName}' grants EXECUTE to PUBLIC (proacl/aclexplode grantee=0).`);
      }
    }
  }

  // Triggers: exact 5 triggers + reject unexpected user triggers on target tables
  const trgRes = await client.query<{
    tgname: string;
    table_name: string;
    fn_name: string;
    tgenabled: string;
  }>(
    `SELECT
       tr.tgname,
       cls.relname AS table_name,
       p.proname AS fn_name,
       tr.tgenabled::text AS tgenabled
     FROM pg_trigger tr
     JOIN pg_class cls ON cls.oid = tr.tgrelid
     JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
     JOIN pg_proc p ON p.oid = tr.tgfoid
     WHERE nsp.nspname = 'public' AND NOT tr.tgisinternal AND cls.relname = ANY($1::text[])`,
    [targetTables]
  );

  const expectedTrgFnMap: Record<string, string> = {
    trg_enforce_salary_structure_non_overlap: 'fn_enforce_salary_structure_non_overlap',
    trg_enforce_roster_lifecycle: 'fn_enforce_roster_lifecycle_transitions',
    trg_prevent_published_roster_assignment_mutation: 'fn_prevent_published_roster_assignment_mutation',
    trg_enforce_category_assignment_non_overlap: 'fn_enforce_category_assignment_non_overlap',
    trg_prevent_duty_period_overlap: 'fn_prevent_duty_period_overlap',
  };

  for (const expTrg of EXPECTED_MIGRATION_005_TRIGGERS) {
    const liveTrg = trgRes.rows.find((r) => r.tgname === expTrg.name && r.table_name === expTrg.tableName);
    if (!liveTrg) {
      errors.push(`Migration 005 missing trigger '${expTrg.name}' on 'public.${expTrg.tableName}'.`);
    } else {
      if (liveTrg.fn_name !== expectedTrgFnMap[expTrg.name]) {
        errors.push(`Migration 005 trigger '${expTrg.name}' invokes '${liveTrg.fn_name}', expected '${expectedTrgFnMap[expTrg.name]}'.`);
      }
      if (liveTrg.tgenabled !== 'O') {
        errors.push(`Migration 005 trigger '${expTrg.name}' is not enabled (tgenabled='${liveTrg.tgenabled}').`);
      }
    }
  }
  for (const liveTrg of trgRes.rows) {
    const isExpected = EXPECTED_MIGRATION_005_TRIGGERS.some(
      (exp) => exp.name === liveTrg.tgname && exp.tableName === liveTrg.table_name
    );
    if (!isExpected) {
      errors.push(`Migration 005 unexpected user trigger '${liveTrg.tgname}' on 'public.${liveTrg.table_name}'.`);
    }
  }

  // Views: exact ordered columns, types, reject unexpected columns, check pg_get_viewdef
  const expectedViews: Record<
    string,
    { cols: { name: string; typeMatch: string }[]; requiredViewTokens: string[] }
  > = {
    v_legacy_payroll_reconciliation_queue: {
      cols: [
        { name: 'payroll_year', typeMatch: 'integer' },
        { name: 'payroll_month', typeMatch: 'integer' },
        { name: 'total_records', typeMatch: 'bigint' },
        { name: 'total_disbursed', typeMatch: 'numeric' },
        { name: 'earliest_generation', typeMatch: 'timestamp' },
        { name: 'latest_generation', typeMatch: 'timestamp' },
      ],
      requiredViewTokens: ['payroll', 'generated', 'finalized_at is null'],
    },
    v_salary_structure_conflicts: {
      cols: [
        { name: 'employee_id', typeMatch: 'integer' },
        { name: 'employee_code', typeMatch: 'character varying' },
        { name: 'full_name', typeMatch: 'character varying' },
        { name: 'structure_id_1', typeMatch: 'integer' },
        { name: 'structure_id_2', typeMatch: 'integer' },
        { name: 'effective_from', typeMatch: 'date' },
        { name: 'basic_salary_1', typeMatch: 'numeric' },
        { name: 'basic_salary_2', typeMatch: 'numeric' },
        { name: 'conflict_reason', typeMatch: 'text' },
      ],
      requiredViewTokens: ['salary_structures', 'employees'],
    },
    v_unassigned_employee_categories: {
      cols: [
        { name: 'employee_id', typeMatch: 'integer' },
        { name: 'employee_code', typeMatch: 'character varying' },
        { name: 'full_name', typeMatch: 'character varying' },
        { name: 'department_id', typeMatch: 'integer' },
        { name: 'department_name', typeMatch: 'character varying' },
        { name: 'designation', typeMatch: 'character varying' },
        { name: 'employee_status', typeMatch: 'character varying' },
        { name: 'joining_date', typeMatch: 'date' },
      ],
      requiredViewTokens: ['employees', 'employee_category_assignments', 'active'],
    },
  };

  const viewColsRes = await client.query<{
    table_name: string;
    column_name: string;
    data_type: string;
    ordinal_position: number;
    view_def: string;
  }>(
    `SELECT
       cls.relname AS table_name,
       a.attname AS column_name,
       format_type(a.atttypid, NULL) AS data_type,
       a.attnum AS ordinal_position,
       pg_get_viewdef(cls.oid, true) AS view_def
     FROM pg_class cls
     JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
     JOIN pg_attribute a ON a.attrelid = cls.oid
     WHERE nsp.nspname = 'public'
       AND cls.relkind = 'v'
       AND cls.relname = ANY($1::text[])
       AND a.attnum > 0
       AND NOT a.attisdropped
     ORDER BY cls.relname, a.attnum ASC`,
    [Object.keys(expectedViews)]
  );

  for (const [viewName, vSpec] of Object.entries(expectedViews)) {
    const liveRows = viewColsRes.rows.filter((r) => r.table_name === viewName);
    if (liveRows.length === 0) {
      errors.push(`Migration 005 missing view 'public.${viewName}'.`);
      continue;
    }
    const expNames = vSpec.cols.map((c) => c.name);
    const liveNames = liveRows.map((r) => r.column_name);
    if (liveNames.join(',') !== expNames.join(',')) {
      errors.push(`Migration 005 view 'public.${viewName}' columns/order mismatch: expected [${expNames.join(', ')}], found [${liveNames.join(', ')}].`);
    }
    for (let i = 0; i < Math.min(liveRows.length, vSpec.cols.length); i++) {
      const liveType = liveRows[i].data_type.toLowerCase();
      if (!liveType.includes(vSpec.cols[i].typeMatch)) {
        errors.push(`Migration 005 view 'public.${viewName}' column '${vSpec.cols[i].name}' type mismatch: expected '${vSpec.cols[i].typeMatch}', found '${liveType}'.`);
      }
    }
    const normViewDef = liveRows[0].view_def.replace(/\s+/g, ' ').toLowerCase();
    for (const token of vSpec.requiredViewTokens) {
      if (!normViewDef.includes(token)) {
        errors.push(`Migration 005 view 'public.${viewName}' definition missing expected reference '${token}'.`);
      }
    }
  }

  return errors.length === errStart;
}

async function verifyMigration006Schema(
  client: Client,
  hasMigration006: boolean,
  errors: string[]
): Promise<boolean> {
  const errStart = errors.length;

  const chkRes = await client.query<{ conname: string; condef: string }>(
    `SELECT con.conname, pg_get_constraintdef(con.oid) AS condef
     FROM pg_constraint con
     JOIN pg_class rel ON rel.oid = con.conrelid
     JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
     WHERE nsp.nspname = 'public' AND rel.relname = 'payroll' AND con.conname = 'chk_payroll_status'`
  );

  const idxRes = await client.query<{
    index_name: string;
    access_method: string;
    is_unique: boolean;
    is_valid: boolean;
    is_ready: boolean;
    predicate: string | null;
    key_columns: string[];
    include_columns: string[];
  }>(
    `SELECT
       c.relname AS index_name,
       am.amname AS access_method,
       i.indisunique AS is_unique,
       i.indisvalid AS is_valid,
       i.indisready AS is_ready,
       pg_get_expr(i.indpred, i.indrelid) AS predicate,
       ARRAY(
         SELECT pg_get_indexdef(i.indexrelid, k, true)
         FROM generate_series(1, i.indnkeyatts) AS k
         ORDER BY k
       ) AS key_columns,
       ARRAY(
         SELECT pg_get_indexdef(i.indexrelid, k, true)
         FROM generate_series(i.indnkeyatts + 1, COALESCE(array_length(i.indkey, 1), 0)) AS k
         ORDER BY k
       ) AS include_columns
     FROM pg_index i
     JOIN pg_class c ON c.oid = i.indexrelid
     JOIN pg_class t ON t.oid = i.indrelid
     JOIN pg_namespace n ON n.oid = t.relnamespace
     JOIN pg_am am ON am.oid = c.relam
     WHERE n.nspname = 'public' AND t.relname = 'payroll' AND c.relname = 'idx_payroll_employee_status'`
  );

  if (!hasMigration006) {
    if (chkRes.rows.length > 0) {
      errors.push("Constraint 'chk_payroll_status' exists on 'public.payroll', but migration 006 is not recorded in pgmigrations.");
    }
    if (idxRes.rows.length > 0) {
      errors.push("Index 'idx_payroll_employee_status' exists on 'public.payroll', but migration 006 is not recorded in pgmigrations.");
    }
    return errors.length === errStart;
  }

  const expectedPayrollStatusDef =
    "CHECK (((status)::text = ANY (ARRAY[('GENERATED'::character varying)::text, ('FINALIZED'::character varying)::text])))";
  if (chkRes.rows.length === 0) {
    errors.push("Migration 006 missing check constraint 'chk_payroll_status' on 'public.payroll'.");
  } else if (normalizeConstraintDef(chkRes.rows[0].condef) !== normalizeConstraintDef(expectedPayrollStatusDef)) {
    errors.push(`Migration 006 'chk_payroll_status' definition mismatch: found '${chkRes.rows[0].condef}'.`);
  }

  if (idxRes.rows.length === 0) {
    errors.push("Migration 006 missing index 'idx_payroll_employee_status' on 'public.payroll'.");
  } else {
    const idx = idxRes.rows[0];
    const expCols = ['employee_id', 'payroll_year', 'payroll_month', 'status'];
    if (!idx.is_valid || !idx.is_ready) {
      errors.push(`Migration 006 index 'idx_payroll_employee_status' is not valid/ready (valid=${idx.is_valid}, ready=${idx.is_ready}).`);
    }
    if (idx.access_method !== 'btree' || idx.is_unique || idx.predicate !== null) {
      errors.push("Migration 006 index 'idx_payroll_employee_status' must be a non-unique btree index with no predicate.");
    }
    if (idx.include_columns.length > 0) {
      errors.push(`Migration 006 index 'idx_payroll_employee_status' has unexpected INCLUDE columns: [${idx.include_columns.join(', ')}].`);
    }
    if (idx.key_columns.join(',') !== expCols.join(',')) {
      errors.push(`Migration 006 index 'idx_payroll_employee_status' key columns mismatch: expected [${expCols.join(', ')}], found [${idx.key_columns.join(', ')}].`);
    }
  }

  return errors.length === errStart;
}

export async function verifyMigration008Schema(
  client: Client,
  hasMigration008: boolean,
  errors: string[]
): Promise<boolean> {
  const errStart = errors.length;


  const colRes = await client.query<{
    data_type: string;
    numeric_precision: number | string | null;
    numeric_scale: number | string | null;
    is_nullable: string;
    column_default: string | null;
  }>(
    `SELECT
       t.typname AS data_type,
       CASE
         WHEN t.typname = 'numeric' AND a.atttypmod >= 4
         THEN ((a.atttypmod - 4) >> 16) & 65535
         ELSE NULL
       END AS numeric_precision,
       CASE
         WHEN t.typname = 'numeric' AND a.atttypmod >= 4
         THEN (a.atttypmod - 4) & 65535
         ELSE NULL
       END AS numeric_scale,
       CASE
         WHEN a.attnotnull THEN 'NO'
         ELSE 'YES'
       END AS is_nullable,
       pg_get_expr(ad.adbin, ad.adrelid) AS column_default
     FROM pg_attribute a
     JOIN pg_class c ON c.oid = a.attrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
     JOIN pg_type t ON t.oid = a.atttypid
     LEFT JOIN pg_attrdef ad
       ON ad.adrelid = a.attrelid
       AND ad.adnum = a.attnum
     WHERE n.nspname = 'public'
       AND c.relname = 'payroll'
       AND c.relkind IN ('r', 'p')
       AND a.attname = 'payable_overtime_hours'
       AND a.attnum > 0
       AND NOT a.attisdropped`
  );


  if (!hasMigration008) {
    if (colRes.rows.length > 0) {
      errors.push("Column 'public.payroll.payable_overtime_hours' exists, but migration 008 is not recorded in pgmigrations.");
    }
    return errors.length === errStart;
  }

  if (colRes.rows.length === 0) {
    errors.push("Migration 008 missing column 'public.payroll.payable_overtime_hours'.");
    return false;
  }

  const col = colRes.rows[0];
  if (col.data_type !== 'numeric') {
    errors.push(`Migration 008 'public.payroll.payable_overtime_hours' expected data_type 'numeric', found '${col.data_type}'.`);
  }
  if (Number(col.numeric_precision) !== 10) {
    errors.push(`Migration 008 'public.payroll.payable_overtime_hours' expected precision 10, found ${col.numeric_precision}.`);
  }
  if (Number(col.numeric_scale) !== 2) {
    errors.push(`Migration 008 'public.payroll.payable_overtime_hours' expected scale 2, found ${col.numeric_scale}.`);
  }
  if (col.is_nullable !== 'YES') {
    errors.push(`Migration 008 'public.payroll.payable_overtime_hours' expected is_nullable 'YES', found '${col.is_nullable}'.`);
  }
  if (col.column_default !== null) {
    errors.push(`Migration 008 'public.payroll.payable_overtime_hours' expected default NULL, found '${col.column_default}'.`);
  }

  return errors.length === errStart;
}

export async function verifyMigration009Schema(
  client: Client,
  hasMigration009: boolean,
  errors: string[]
): Promise<boolean> {
  const errStart = errors.length;

  const expectedConstraints: Record<string, { tableName: string; contype: string }> = {
    chk_shifts_shift_name_not_empty: { tableName: 'shifts', contype: 'c' },
    chk_shifts_required_hours_positive: { tableName: 'shifts', contype: 'c' },
    chk_shifts_grace_minutes_non_negative: { tableName: 'shifts', contype: 'c' },
    chk_emp_shift_assign_valid_dates: { tableName: 'employee_shift_assignments', contype: 'c' },
    uq_emp_shift_assign_employee_effective_from: { tableName: 'employee_shift_assignments', contype: 'u' },
  };
  const allQueriedConstraintNames = [
    ...EXPECTED_MIGRATION_009_CHECK_CONSTRAINTS,
    'uq_emp_shift_assign_employee_effective_from',
    'excl_emp_shift_assign_no_overlap',
  ];

  const notNullColsRes = await client.query<{ attname: string; attnotnull: boolean }>(
    `SELECT a.attname, a.attnotnull
     FROM pg_attribute a
     JOIN pg_class c ON c.oid = a.attrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relname = 'shifts'
       AND a.attname IN ('required_hours', 'grace_minutes')
       AND a.attnum > 0
       AND NOT a.attisdropped`
  );

  const conRes = await client.query<{
    table_name: string;
    conname: string;
    contype: string;
    convalidated: boolean;
    condef: string;
  }>(
    `SELECT rel.relname AS table_name, con.conname, con.contype, con.convalidated, pg_get_constraintdef(con.oid) AS condef
     FROM pg_constraint con
     JOIN pg_class rel ON rel.oid = con.conrelid
     JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
     WHERE nsp.nspname = 'public'
       AND rel.relname IN ('shifts', 'employee_shift_assignments')
       AND con.conname = ANY($1::text[])`,
    [allQueriedConstraintNames]
  );

  const idxRes = await client.query<{
    table_name: string;
    index_name: string;
    access_method: string;
    is_unique: boolean;
    is_valid: boolean;
    is_ready: boolean;
    predicate: string | null;
    key_columns: string[];
    include_columns: string[];
  }>(
    `SELECT
       t.relname AS table_name,
       c.relname AS index_name,
       am.amname AS access_method,
       i.indisunique AS is_unique,
       i.indisvalid AS is_valid,
       i.indisready AS is_ready,
       pg_get_expr(i.indpred, i.indrelid) AS predicate,
       ARRAY(
         SELECT pg_get_indexdef(i.indexrelid, k, true)
         FROM generate_series(1, i.indnkeyatts) AS k
         ORDER BY k
       ) AS key_columns,
       ARRAY(
         SELECT pg_get_indexdef(i.indexrelid, k, true)
         FROM generate_series(i.indnkeyatts + 1, COALESCE(array_length(i.indkey, 1), 0)) AS k
         ORDER BY k
       ) AS include_columns
     FROM pg_index i
     JOIN pg_class c ON c.oid = i.indexrelid
     JOIN pg_class t ON t.oid = i.indrelid
     JOIN pg_namespace n ON n.oid = t.relnamespace
     JOIN pg_am am ON am.oid = c.relam
     WHERE n.nspname = 'public'
       AND t.relname IN ('shifts', 'employee_shift_assignments')
       AND c.relname = ANY($1::text[])`,
    [[...EXPECTED_MIGRATION_009_INDEXES]]
  );

  const fnRes = await client.query<{
    proname: string;
    return_type: string;
    prosrc: string;
  }>(
    `SELECT p.proname, pg_get_function_result(p.oid) AS return_type, p.prosrc
     FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname = ANY($1::text[])`,
    [[...EXPECTED_MIGRATION_009_FUNCTIONS]]
  );

  const trgRes = await client.query<{
    trigger_name: string;
    table_name: string;
    tgenabled: string;
    tgtype: number;
    function_name: string;
  }>(
    `SELECT
       t.tgname AS trigger_name,
       c.relname AS table_name,
       t.tgenabled,
       t.tgtype,
       p.proname AS function_name
     FROM pg_trigger t
     JOIN pg_class c ON c.oid = t.tgrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
     JOIN pg_proc p ON p.oid = t.tgfoid
     WHERE n.nspname = 'public'
       AND NOT t.tgisinternal
       AND t.tgname = ANY($1::text[])`,
    [EXPECTED_MIGRATION_009_TRIGGERS.map((t) => t.name)]
  );

  if (!hasMigration009) {
    for (const c of conRes.rows) {
      errors.push(`Constraint '${c.conname}' exists on 'public.${c.table_name}', but migration 009 is not recorded in pgmigrations.`);
    }
    for (const idx of idxRes.rows) {
      errors.push(`Index '${idx.index_name}' exists on 'public.${idx.table_name}', but migration 009 is not recorded in pgmigrations.`);
    }
    for (const fn of fnRes.rows) {
      errors.push(`Function '${fn.proname}' exists in 'public', but migration 009 is not recorded in pgmigrations.`);
    }
    for (const trg of trgRes.rows) {
      errors.push(`Trigger '${trg.trigger_name}' exists on 'public.${trg.table_name}', but migration 009 is not recorded in pgmigrations.`);
    }
    return errors.length === errStart;
  }

  // 1. shifts.required_hours and shifts.grace_minutes NOT NULL
  for (const colName of ['required_hours', 'grace_minutes'] as const) {
    const colRow = notNullColsRes.rows.find((r) => r.attname === colName);
    if (!colRow || !colRow.attnotnull) {
      errors.push(`Migration 009 requires 'public.shifts.${colName}' to be NOT NULL.`);
    }
  }

  const normalizeMigration009Expr = (expr: string): string => {
    let normalized = normalizeConstraintDef(expr).replace(/pg_catalog\./g, '');
    // Unwrap redundant parens around bare identifiers (e.g. ((shift_name)) -> (shift_name))
    // without stripping function-call parens like trim(shift_name).
    let prev: string;
    do {
      prev = normalized;
      normalized = normalized.replace(/(^|[^a-z0-9_])\(\s*([a-z_][a-z0-9_]*)\s*\)/g, '$1$2');
    } while (normalized !== prev);
    return normalized;
  };

  const expectedCheckDefs: Record<string, readonly string[]> = {
    chk_shifts_shift_name_not_empty: ["check (trim(shift_name) <> '')", "check (trim(shift_name) != '')"],
    chk_shifts_required_hours_positive: ['check (required_hours > 0)'],
    chk_shifts_grace_minutes_non_negative: ['check (grace_minutes >= 0)'],
    chk_emp_shift_assign_valid_dates: [
      'check ((effective_to is null) or (effective_to >= effective_from))',
      'check (effective_to is null or effective_to >= effective_from)',
    ],
  };

  // 2. Check constraints & unique constraint
  for (const [conName, meta] of Object.entries(expectedConstraints)) {
    const found = conRes.rows.find((r) => r.conname === conName && r.table_name === meta.tableName);
    if (!found) {
      errors.push(`Migration 009 missing constraint '${conName}' on 'public.${meta.tableName}'.`);
      continue;
    }
    if (found.contype !== meta.contype) {
      errors.push(`Migration 009 constraint '${conName}' on 'public.${meta.tableName}' expected contype '${meta.contype}', found '${found.contype}'.`);
    }
    if (!found.convalidated) {
      errors.push(`Migration 009 constraint '${conName}' on 'public.${meta.tableName}' is not validated (convalidated=false).`);
    }
    const allowedDefs = expectedCheckDefs[conName];
    if (allowedDefs) {
      const normDef = normalizeMigration009Expr(found.condef);
      if (!allowedDefs.includes(normDef)) {
        errors.push(`Migration 009 constraint '${conName}' on 'public.${meta.tableName}' definition mismatch: found '${found.condef}'.`);
      }
    }
  }

  // 3. Always-present indexes
  const expectedBtreeIndexes: {
    name: string;
    tableName: string;
    isUnique: boolean;
    keyColumns: string[];
  }[] = [
    {
      name: 'uq_shifts_shift_name_normalized',
      tableName: 'shifts',
      isUnique: true,
      keyColumns: ['lower(trim(shift_name))'],
    },
    {
      name: 'uq_emp_shift_assign_employee_effective_from',
      tableName: 'employee_shift_assignments',
      isUnique: true,
      keyColumns: ['employee_id', 'effective_from'],
    },
    {
      name: 'idx_emp_shift_assign_emp_dates',
      tableName: 'employee_shift_assignments',
      isUnique: false,
      keyColumns: ['employee_id', 'effective_from', 'effective_to'],
    },
  ];

  for (const expIdx of expectedBtreeIndexes) {
    const found = idxRes.rows.find((r) => r.index_name === expIdx.name && r.table_name === expIdx.tableName);
    if (!found) {
      errors.push(`Migration 009 missing index '${expIdx.name}' on 'public.${expIdx.tableName}'.`);
      continue;
    }
    if (!found.is_valid || !found.is_ready) {
      errors.push(`Migration 009 index '${expIdx.name}' on 'public.${expIdx.tableName}' is not valid/ready (valid=${found.is_valid}, ready=${found.is_ready}).`);
    }
    if (found.access_method !== 'btree' || found.is_unique !== expIdx.isUnique) {
      errors.push(`Migration 009 index '${expIdx.name}' on 'public.${expIdx.tableName}' expected btree (unique=${expIdx.isUnique}), found ${found.access_method} (unique=${found.is_unique}).`);
    }
    if (found.predicate !== null) {
      errors.push(`Migration 009 index '${expIdx.name}' on 'public.${expIdx.tableName}' must not have a partial predicate, found '${found.predicate}'.`);
    }
    if (found.include_columns.length > 0) {
      errors.push(`Migration 009 index '${expIdx.name}' on 'public.${expIdx.tableName}' has unexpected INCLUDE columns: [${found.include_columns.join(', ')}].`);
    }
    const normKeys = found.key_columns.map(normalizeMigration009Expr);
    if (normKeys.join(',') !== expIdx.keyColumns.join(',')) {
      errors.push(`Migration 009 index '${expIdx.name}' on 'public.${expIdx.tableName}' key columns mismatch: expected [${expIdx.keyColumns.join(', ')}], found [${found.key_columns.join(', ')}].`);
    }
  }

  // 4. Overlap-prevention branch: GiST exclusion constraint OR trigger-based fallback
  const exclCon = conRes.rows.find(
    (r) => r.conname === 'excl_emp_shift_assign_no_overlap' && r.table_name === 'employee_shift_assignments'
  );
  const exclIdx = idxRes.rows.find(
    (r) => r.index_name === 'excl_emp_shift_assign_no_overlap' && r.table_name === 'employee_shift_assignments'
  );
  const overlapFn = fnRes.rows.find((r) => r.proname === 'fn_prevent_shift_assignment_overlap');
  const overlapTrg = trgRes.rows.find(
    (r) => r.trigger_name === 'trg_prevent_shift_assignment_overlap' && r.table_name === 'employee_shift_assignments'
  );

  if (exclCon) {
    if (exclCon.contype !== 'x') {
      errors.push(`Migration 009 'excl_emp_shift_assign_no_overlap' expected exclusion constraint ('x'), found '${exclCon.contype}'.`);
    }
    if (!exclCon.convalidated) {
      errors.push("Migration 009 exclusion constraint 'excl_emp_shift_assign_no_overlap' is not validated (convalidated=false).");
    }
    const normExclDef = normalizeMigration009Expr(exclCon.condef);
    const hasGistMethod = normExclDef.startsWith('exclude using gist (');
    const hasEmployeeEq = /\bemployee_id\b(?:\s+[a-z0-9_.]*gist_int4_ops)?\s+with\s+=/.test(normExclDef);
    const hasDateRangeOverlap = normExclDef.includes("daterange(effective_from, coalesce(effective_to, 'infinity'::date), '[]') with &&");
    if (!hasGistMethod || !hasEmployeeEq || !hasDateRangeOverlap) {
      errors.push(`Migration 009 'excl_emp_shift_assign_no_overlap' definition mismatch: found '${exclCon.condef}'.`);
    }
    if (!exclIdx) {
      errors.push("Migration 009 missing backing GiST index 'excl_emp_shift_assign_no_overlap' on 'public.employee_shift_assignments'.");
    } else {
      if (!exclIdx.is_valid || !exclIdx.is_ready) {
        errors.push(`Migration 009 index 'excl_emp_shift_assign_no_overlap' is not valid/ready (valid=${exclIdx.is_valid}, ready=${exclIdx.is_ready}).`);
      }
      if (exclIdx.access_method !== 'gist') {
        errors.push(`Migration 009 index 'excl_emp_shift_assign_no_overlap' expected access_method 'gist', found '${exclIdx.access_method}'.`);
      }
    }
  } else if (overlapFn || overlapTrg) {
    if (!overlapFn) {
      errors.push("Migration 009 trigger fallback missing function 'public.fn_prevent_shift_assignment_overlap'.");
    } else {
      if (overlapFn.return_type !== 'trigger') {
        errors.push(`Migration 009 function 'fn_prevent_shift_assignment_overlap' expected return type 'trigger', found '${overlapFn.return_type}'.`);
      }
      if (!overlapFn.prosrc.includes('employee_shift_assignments') || !overlapFn.prosrc.includes('23P01')) {
        errors.push("Migration 009 function 'fn_prevent_shift_assignment_overlap' body is missing expected overlap check or SQLSTATE '23P01'.");
      }
    }

    if (!overlapTrg) {
      errors.push("Migration 009 trigger fallback missing trigger 'trg_prevent_shift_assignment_overlap' on 'public.employee_shift_assignments'.");
    } else {
      if (overlapTrg.tgenabled === 'D') {
        errors.push("Migration 009 trigger 'trg_prevent_shift_assignment_overlap' is disabled.");
      }
      if (overlapTrg.function_name !== 'fn_prevent_shift_assignment_overlap') {
        errors.push(`Migration 009 trigger 'trg_prevent_shift_assignment_overlap' calls '${overlapTrg.function_name}' instead of 'fn_prevent_shift_assignment_overlap'.`);
      }
      // tgtype bitmask: 1=ROW, 2=BEFORE, 4=INSERT, 16=UPDATE -> 23
      if (typeof overlapTrg.tgtype !== 'number' || (overlapTrg.tgtype & 23) !== 23) {
        errors.push(`Migration 009 trigger 'trg_prevent_shift_assignment_overlap' must be BEFORE INSERT OR UPDATE FOR EACH ROW (tgtype=${overlapTrg.tgtype}).`);
      }
    }
  } else {
    errors.push(
      "Migration 009 missing overlap-prevention mechanism on 'public.employee_shift_assignments': neither 'excl_emp_shift_assign_no_overlap' nor trigger fallback 'trg_prevent_shift_assignment_overlap' is installed."
    );
  }

  return errors.length === errStart;
}

export function computeColumnCountSummary(input: {
  totalAppColumns: number;
  hasTokenVersion: boolean;
  hasMigration003: boolean;
  overrideColumnsCount: number;
  hasMigration005: boolean;
  m005BaselineAddedColsCount: number;
  hasMigration008: boolean;
  m008AddedColsCount: number;
}): { baselineColumnsCount: number; expectedTotalColumns: number } {
  const baselineColumnsCount =
    input.totalAppColumns -
    (input.hasTokenVersion ? 1 : 0) -
    input.overrideColumnsCount -
    input.m005BaselineAddedColsCount -
    input.m008AddedColsCount;

  const expectedTotalColumns =
    249 +
    (input.hasTokenVersion ? 1 : 0) +
    (input.hasMigration003 ? 12 : input.overrideColumnsCount) +
    (input.hasMigration005 ? 6 : input.m005BaselineAddedColsCount) +
    (input.hasMigration008 ? 1 : 0);

  return { baselineColumnsCount, expectedTotalColumns };
}
// ================================================================

// Helper: Strip outer balanced parentheses from an expression
export function stripBalancedParens(str: string): string {
  let s = str.trim();
  while (s.startsWith('(') && s.endsWith(')')) {
    let depth = 0;
    let wrapsEntire = true;
    for (let i = 0; i < s.length - 1; i++) {
      if (s[i] === '(') depth++;
      else if (s[i] === ')') {
        depth--;
        if (depth === 0) {
          wrapsEntire = false;
          break;
        }
      }
    }
    if (wrapsEntire && depth === 1) {
      s = s.slice(1, -1).trim();
    } else {
      break;
    }
  }
  return s;
}

// Helper: Strict structural & semantic validator for single-column membership expressions
// Used for both chk_attendance_job_status and idx_attendance_jobs_claim predicate
export function validateSingleMembershipExpression(
  rawExpr: string,
  columnName: string,
  expectedLiterals: string[]
): { valid: boolean; reason?: string } {
  const norm = normalizeConstraintDef(rawExpr);

  // 1. Strict rejection of any negation
  if (/\bnot\b/i.test(norm) || norm.includes('!=') || norm.includes('<>')) {
    return { valid: false, reason: "Expression contains negation ('NOT', '!=', or '<>')" };
  }

  // 2. Strict rejection of Boolean connectives (AND, OR)
  if (/\band\b/i.test(norm) || /\bor\b/i.test(norm)) {
    return { valid: false, reason: "Expression contains Boolean conjunction/disjunction ('AND' or 'OR')" };
  }

  // 3. Extract all single-quoted literals and verify exact set and count
  const literalMatches = Array.from(rawExpr.matchAll(/'([A-Za-z0-9_]+)'/g), (m) => m[1].toUpperCase());
  const uniqueFound = Array.from(new Set(literalMatches)).sort();
  const sortedExpected = [...expectedLiterals].map((s) => s.toUpperCase()).sort();

  if (uniqueFound.length !== sortedExpected.length || !uniqueFound.every((val, idx) => val === sortedExpected[idx])) {
    return {
      valid: false,
      reason: `Permitted literal set mismatch: found [${uniqueFound.join(', ')}], expected [${sortedExpected.join(', ')}]`,
    };
  }

  if (literalMatches.length !== expectedLiterals.length) {
    return {
      valid: false,
      reason: `Expected exactly ${expectedLiterals.length} literals without duplicates, found ${literalMatches.length}`,
    };
  }

  // 4. Expression must reference the target column outside of string literals
  const normWithoutLiterals = norm.replace(/'[^']*'/g, '');
  const colRegex = new RegExp(`\\b${columnName}\\b`, 'i');
  if (!colRegex.test(normWithoutLiterals)) {
    return { valid: false, reason: `Expression does not reference column '${columnName}'` };
  }

  // 5. Must use ANY, IN, or = comparison
  if (!norm.includes('any') && !norm.includes('in') && !norm.includes('=')) {
    return { valid: false, reason: "Expression does not perform membership comparison ('ANY', 'IN', or '=')" };
  }

  // 6. Residual token check: strip literals and allowlisted tokens; remainder must be empty
  let residual = normWithoutLiterals;
  const allowedPatterns = [
    new RegExp(`\\b${columnName}\\b`, 'g'),
    /\bcheck\b/g,
    /\bany\b/g,
    /\bin\b/g,
    /\barray\b/g,
    /\bcharacter\s+varying\b/g,
    /\bvarchar\b/g,
    /\btext\b/g,
    /::/g,
    /[(),\[\]=\s]/g,
  ];
  for (const pat of allowedPatterns) {
    residual = residual.replace(pat, '');
  }

  if (residual.length > 0) {
    return {
      valid: false,
      reason: `Expression contains unexpected residual tokens or identifiers: '${residual}'`,
    };
  }

  return { valid: true };
}

// Helper: Strict structural & semantic validator for chk_attendance_job_identity
export function validateIdentityCheckExpression(rawDef: string): { valid: boolean; reason?: string } {
  const norm = normalizeConstraintDef(rawDef);

  // Fast path: canonical PostgreSQL decompiled representations
  const canonicalForms = [
    'check (((employee_id is not null) or ((device_serial is not null) and (employee_code is not null))))',
    'check ((employee_id is not null) or ((device_serial is not null) and (employee_code is not null)))',
    'check (((device_serial is not null) and (employee_code is not null)) or (employee_id is not null))',
    'check ((((device_serial is not null) and (employee_code is not null)) or (employee_id is not null)))',
    'check ((employee_id is not null) or (device_serial is not null and employee_code is not null))',
    'check ((device_serial is not null and employee_code is not null) or (employee_id is not null))',
  ];
  if (canonicalForms.includes(norm)) {
    return { valid: true };
  }

  // Strict check: reject naked 'IS NULL' (not preceded by 'NOT')
  const withoutNotNull = norm.replace(/\bis\s+not\s+null\b/g, '');
  if (/\bis\s+null\b/.test(withoutNotNull)) {
    return { valid: false, reason: "Contains naked 'IS NULL' condition" };
  }

  // Strict check: reject unexpected negation or comparison operators
  if (/\bnot\b/.test(withoutNotNull) || norm.includes('!=') || norm.includes('<>') || norm.includes('=')) {
    return { valid: false, reason: "Contains unexpected negation or comparison operators" };
  }

  // Strip 'check' prefix and outer parentheses
  let s = norm.startsWith('check') ? norm.slice('check'.length).trim() : norm;
  s = stripBalancedParens(s);

  // Find top-level OR operators at depth 0
  const topOrSplits: number[] = [];
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') depth--;
    else if (depth === 0 && s.startsWith(' or ', i)) {
      topOrSplits.push(i);
    }
  }

  // Must have EXACTLY one top-level OR disjunction (2 branches)
  if (topOrSplits.length !== 1) {
    return { valid: false, reason: `Expected exactly 1 top-level OR disjunction, found ${topOrSplits.length}` };
  }

  const part1 = stripBalancedParens(s.slice(0, topOrSplits[0]).trim());
  const part2 = stripBalancedParens(s.slice(topOrSplits[0] + ' or '.length).trim());

  const isEmployeeIdBranch = (branch: string): boolean => {
    const clean = stripBalancedParens(branch);
    return clean === 'employee_id is not null';
  };

  const isDeviceAndCodeBranch = (branch: string): boolean => {
    const b = stripBalancedParens(branch);
    const andSplits: number[] = [];
    let d = 0;
    for (let i = 0; i < b.length; i++) {
      if (b[i] === '(') d++;
      else if (b[i] === ')') d--;
      else if (d === 0 && b.startsWith(' and ', i)) {
        andSplits.push(i);
      }
    }
    if (andSplits.length !== 1) return false;
    const left = stripBalancedParens(b.slice(0, andSplits[0]).trim());
    const right = stripBalancedParens(b.slice(andSplits[0] + ' and '.length).trim());
    return (
      (left === 'device_serial is not null' && right === 'employee_code is not null') ||
      (left === 'employee_code is not null' && right === 'device_serial is not null')
    );
  };

  const valid = (isEmployeeIdBranch(part1) && isDeviceAndCodeBranch(part2)) ||
                (isDeviceAndCodeBranch(part1) && isEmployeeIdBranch(part2));

  if (!valid) {
    return { valid: false, reason: "Branches do not match (employee_id IS NOT NULL) and (device_serial IS NOT NULL AND employee_code IS NOT NULL)" };
  }

  return { valid: true };
}

// Helper: Strict normalizer for PostgreSQL column array metadata (supports string literal or Array)
export function normalizePgColumnArray(val: unknown): string[] {
  if (Array.isArray(val)) {
    if (val.every((item) => typeof item === 'string')) {
      return [...val];
    }
    throw new Error(`Invalid PostgreSQL array: contains non-string elements [${val.map((x) => typeof x).join(', ')}]`);
  }

  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed === '{}') {
      return [];
    }
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      const inner = trimmed.slice(1, -1).trim();
      if (inner.length === 0) {
        return [];
      }
      const result: string[] = [];
      let current = '';
      let inQuotes = false;
      let escaped = false;
      let itemHasQuotes = false;

      for (let i = 0; i < inner.length; i++) {
        const char = inner[i];
        if (escaped) {
          current += char;
          escaped = false;
        } else if (char === '\\') {
          escaped = true;
        } else if (char === '"') {
          if (!inQuotes) {
            // Opening quote: drop leading whitespace accumulated before quote
            current = current.trim();
          }
          inQuotes = !inQuotes;
          itemHasQuotes = true;
        } else if (char === ',' && !inQuotes) {
          result.push(itemHasQuotes ? current : current.trim());
          current = '';
          itemHasQuotes = false;
        } else {
          if (!inQuotes && itemHasQuotes && /\s/.test(char)) {
            continue;
          }
          current += char;
        }
      }

      if (inQuotes || escaped) {
        throw new Error(`Malformed PostgreSQL array literal: unclosed quotes or trailing escape in '${val}'`);
      }

      result.push(itemHasQuotes ? current : current.trim());
      return result;
    }
    throw new Error(`Malformed PostgreSQL array literal: missing enclosing braces in '${val}'`);
  }

  throw new Error(`Invalid PostgreSQL array metadata type: ${val === null ? 'null' : typeof val}`);
}

async function run(): Promise<void> {
  const { command, flags } = parseCliArgs(process.argv.slice(2));

  // Reject manual --fake flag in arbitrary commands
  if (flags['fake'] !== undefined) {
    console.error('FATAL: Manual --fake flag is strictly prohibited.');
    console.error('Fake execution is internal to the guarded adopt command.');
    process.exit(1);
  }

  const targetEnv = resolveEnvironment(flags);
  const dbConfig = getDatabaseConfig(targetEnv);

  printBanner(command, targetEnv, dbConfig);

  if (targetEnv === 'production') {
    validateProductionSafety(command, flags);
  }

  const migrationsDir = path.resolve(__dirname, '../migrations');

  if (command === 'ping') {
    console.log('[MIGRATE] Executing connection-only diagnostic (STRICTLY READ-ONLY)...');
    const client = new Client(dbConfig);
    try {
      await client.connect();
      const res = await client.query<{
        connection_test: number;
        database_name: string;
        database_user: string;
        server_version: string;
      }>(
        `SELECT
           1 AS connection_test,
           current_database() AS database_name,
           current_user AS database_user,
           version() AS server_version;`
      );

      const row = res.rows[0];
      if (!row || row.connection_test !== 1) {
        throw new Error('Diagnostic query did not return expected result (connection_test === 1).');
      }

      console.log('----------------------------------------------------------------');
      console.log(`Connection Test : ${row.connection_test === 1 ? 'PASSED (1)' : 'FAILED'}`);
      console.log(`Database Name   : ${row.database_name}`);
      console.log(`Database User   : ${row.database_user}`);
      console.log(`Server Version  : ${row.server_version}`);
      console.log('----------------------------------------------------------------');
      console.log('[MIGRATE] Connection diagnostic completed successfully.');
    } catch (err) {
      console.error('================================================================');
      console.error('FATAL: Database connection diagnostic failed.');
      console.error(err instanceof Error ? err.message : err);
      console.error('================================================================');
      process.exitCode = 1;
    } finally {
      try {
        await client.end();
      } catch {
        // ignore client disconnect error
      }
    }
    return;
  }

  if (command === 'verify') {
    console.log('[MIGRATE] Executing post-migration structural verification (STRICTLY READ-ONLY)...');
    const client = new Client(dbConfig);
    try {
      await client.connect();

      const errors: string[] = [];
      const expectedBaselineTables = Object.keys(BASELINE_MANIFEST);

      // 1. Verify Migration History Dynamically Against Disk Files
      console.log('[MIGRATE] 1. Inspecting migration history in public.pgmigrations...');

      const diskMigrations = parseMigrationDiskFiles(migrationsDir, errors);

      const migCheck = await client.query<{ regclass: string | null }>(
        `SELECT to_regclass('public.pgmigrations') AS regclass`
      );
      if (!migCheck.rows[0]?.regclass) {
        throw new Error("Table 'public.pgmigrations' does not exist. No migrations have been tracked.");
      }

      const historyRes = await client.query<{ id: number; name: string; run_on: Date }>(
        `SELECT id, name, run_on
         FROM public.pgmigrations
         ORDER BY id ASC;`
      );

      console.log(`[MIGRATE] Found ${historyRes.rows.length} applied migration record(s):`);
      historyRes.rows.forEach((r, idx) => {
        console.log(`  [${idx + 1}] ID: ${r.id}, Name: '${r.name}', Run On: ${r.run_on.toISOString()}`);
      });

      const hasMigration003 = historyRes.rows.some((r) => r.name.includes('003_attendance_manual_override_protection'));
      const hasMigration004 = historyRes.rows.some((r) => r.name.includes('004_attendance_processing_jobs'));
      const hasMigration005 = historyRes.rows.some((r) => r.name.includes('005_workforce_scheduling_and_foundations'));
      const hasMigration006 = historyRes.rows.some((r) => r.name.includes('006_individual_payroll_finalization'));
      const hasMigration008 = historyRes.rows.some((r) => r.name.includes('008_payroll_payable_overtime_hours'));
      const hasMigration009 = historyRes.rows.some((r) => r.name.includes('009_daily_duty_and_shift_hardening'));

      if (hasMigration004 && !hasMigration003) {
        errors.push("Migration history records '004_attendance_processing_jobs', but '003_attendance_manual_override_protection' is missing.");
      }
      if (hasMigration005 && !hasMigration004) {
        errors.push("Migration history records '005_workforce_scheduling_and_foundations', but '004_attendance_processing_jobs' is missing.");
      }
      if (hasMigration006 && !hasMigration005) {
        errors.push("Migration history records '006_individual_payroll_finalization', but '005_workforce_scheduling_and_foundations' is missing.");
      }

      const expectedMigrationCount = diskMigrations.length;
      if (historyRes.rows.length !== expectedMigrationCount) {
        errors.push(
          `Expected ${expectedMigrationCount} applied migration record(s) matching disk files, but found ${historyRes.rows.length} in public.pgmigrations.`
        );
      }

      const compareCount = Math.min(historyRes.rows.length, diskMigrations.length);
      for (let i = 0; i < compareCount; i++) {
        const appliedName = historyRes.rows[i].name;
        const diskMig = diskMigrations[i];
        if (appliedName !== diskMig.baseName && appliedName !== diskMig.fileName) {
          errors.push(
            `Migration order/name mismatch at position ${i + 1}: expected '${diskMig.baseName}', found '${appliedName}'.`
          );
        }
      }
      if (historyRes.rows.length > diskMigrations.length) {
        for (let i = diskMigrations.length; i < historyRes.rows.length; i++) {
          errors.push(`Unknown extra migration record in public.pgmigrations: '${historyRes.rows[i].name}'.`);
        }
      }

      // 2. Check for unexpected non-baseline tables in schema 'public' (pg_catalog avoids privilege filtering)
      // Exclude extension-owned tables via pg_depend (deptype = 'e').
      const allTablesRes = await client.query<{ table_name: string }>(
        `SELECT c.relname AS table_name
         FROM pg_catalog.pg_class c
         JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public'
           AND c.relkind IN ('r', 'p')
           AND NOT EXISTS (
             SELECT 1
             FROM pg_catalog.pg_depend d
             JOIN pg_catalog.pg_extension e ON e.oid = d.refobjid
             WHERE d.classid = 'pg_catalog.pg_class'::regclass
               AND d.objid = c.oid
               AND d.refclassid = 'pg_catalog.pg_extension'::regclass
               AND d.deptype = 'e'
           )
         ORDER BY c.relname ASC;`
      );
      const allTableNames = allTablesRes.rows.map((r) => r.table_name);
      const hasJobTable = allTableNames.includes('attendance_processing_jobs');

      if (hasMigration004 && !hasJobTable) {
        errors.push("Migration history records '004_attendance_processing_jobs', but table 'public.attendance_processing_jobs' does not exist in schema 'public'.");
      }
      if (!hasMigration004 && hasJobTable) {
        errors.push("Table 'public.attendance_processing_jobs' exists in schema 'public', but migration history does not contain '004_attendance_processing_jobs'.");
      }

      const allowedExtraTables = ['pgmigrations'];
      if (hasMigration004 && hasJobTable) {
        allowedExtraTables.push('attendance_processing_jobs');
      }
      if (hasMigration005) {
        allowedExtraTables.push(...MIGRATION_005_NEW_TABLES);
      }

      const unexpectedTables = allTableNames.filter(
        (t) => !allowedExtraTables.includes(t) && !expectedBaselineTables.includes(t)
      );
      if (unexpectedTables.length > 0) {
        errors.push(`Found unexpected table(s) in schema 'public': ${unexpectedTables.join(', ')}.`);
      }

      // 3. Execute Baseline Structural Verification Engine (migration-aware for 005, 008 & 009)
      console.log('[MIGRATE] 2. Verifying database structure against baseline manifest...');
      const structResult = await verifyDatabaseStructure(client, { hasMigration005, hasMigration008, hasMigration009 });
      if (!structResult.success) {
        structResult.discrepancies.forEach((d) => errors.push(d));
      }

      // 4. Independently Verify users.token_version
      console.log('[MIGRATE] 3. Independently verifying users.token_version specification...');
      const tvRes = await client.query<{
        column_name: string;
        data_type: string;
        is_nullable: string;
        column_default: string | null;
      }>(
        `SELECT
           a.attname AS column_name,
           format_type(a.atttypid, NULL) AS data_type,
           CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END AS is_nullable,
           CASE
             WHEN a.atthasdef AND a.attidentity = '' AND a.attgenerated = ''
               THEN pg_get_expr(d.adbin, d.adrelid)
             ELSE NULL
           END AS column_default
         FROM pg_attribute a
         JOIN pg_class c ON c.oid = a.attrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
         WHERE n.nspname = 'public'
           AND c.relkind IN ('r', 'p')
           AND c.relname = 'users'
           AND a.attname = 'token_version'
           AND a.attnum > 0
           AND NOT a.attisdropped;`
      );

      let tokenVersionValid = false;
      if (tvRes.rows.length === 0) {
        errors.push("Column 'public.users.token_version' does not exist.");
      } else {
        const tv = tvRes.rows[0];
        let tvErrors = 0;
        if (tv.data_type !== 'integer') {
          errors.push(`Column 'users.token_version' data type is '${tv.data_type}', expected 'integer'.`);
          tvErrors++;
        }
        if (tv.is_nullable !== 'NO') {
          errors.push(`Column 'users.token_version' nullability is '${tv.is_nullable}', expected 'NO' (NOT NULL).`);
          tvErrors++;
        }
        const rawDefault = (tv.column_default || '').trim();
        const normDefault = normalizeSqlDefault(rawDefault);
        const isZeroDefault = /^\(?0(?:::integer)?\)?$/i.test(rawDefault) || normDefault === '0' || normDefault === '(0)';
        if (!isZeroDefault) {
          errors.push(`Column 'users.token_version' default expression is '${tv.column_default}', expected exact zero ('0').`);
          tvErrors++;
        }
        if (tvErrors === 0) {
          tokenVersionValid = true;
        }
      }

      // 4b. Independently Verify attendance manual override columns & constraints if migration 003 is present
      let overrideSchemaValid = false;
      const expectedOverrideSpecs: Record<
        string,
        {
          dataType: string;
          charLen?: number;
          numPrec?: number;
          numScale?: number;
          isNullable: string;
          defaultCheck?: (d: string | null) => boolean;
        }
      > = {
        is_manual_override: { dataType: 'boolean', isNullable: 'NO', defaultCheck: (d) => Boolean(d && d.includes('false')) },
        override_user_id: { dataType: 'integer', isNullable: 'YES' },
        override_at: { dataType: 'timestamp without time zone', isNullable: 'YES' },
        override_reason: { dataType: 'text', isNullable: 'YES' },
        machine_status: { dataType: 'character varying', charLen: 20, isNullable: 'YES' },
        machine_total_hours: { dataType: 'numeric', numPrec: 5, numScale: 2, isNullable: 'YES' },
        machine_overtime_hours: { dataType: 'numeric', numPrec: 5, numScale: 2, isNullable: 'YES' },
        machine_check_in: { dataType: 'timestamp without time zone', isNullable: 'YES' },
        machine_check_out: { dataType: 'timestamp without time zone', isNullable: 'YES' },
        has_machine_conflict: { dataType: 'boolean', isNullable: 'NO', defaultCheck: (d) => Boolean(d && d.includes('false')) },
        conflict_details: { dataType: 'text', isNullable: 'YES' },
        updated_at: { dataType: 'timestamp without time zone', isNullable: 'YES' },
      };

      const expectedOverrideCols = Object.keys(expectedOverrideSpecs);

      const attColsRes = await client.query<{
        column_name: string;
        data_type: string;
        character_maximum_length: number | null;
        numeric_precision: number | null;
        numeric_scale: number | null;
        is_nullable: string;
        column_default: string | null;
      }>(
        `SELECT
           a.attname AS column_name,
           format_type(a.atttypid, NULL) AS data_type,
           CASE
             WHEN t.typname IN ('varchar', 'bpchar') AND a.atttypmod > 4 THEN a.atttypmod - 4
             ELSE NULL
           END AS character_maximum_length,
           CASE
             WHEN t.typname = 'numeric' AND a.atttypmod > 4 THEN ((a.atttypmod - 4) >> 16) & 65535
             ELSE NULL
           END AS numeric_precision,
           CASE
             WHEN t.typname = 'numeric' AND a.atttypmod > 4
               THEN ((a.atttypmod - 4) & 32767) - ((a.atttypmod - 4) & 32768)
             ELSE NULL
           END AS numeric_scale,
           CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END AS is_nullable,
           CASE
             WHEN a.atthasdef AND a.attidentity = '' AND a.attgenerated = ''
               THEN pg_get_expr(d.adbin, d.adrelid)
             ELSE NULL
           END AS column_default
         FROM pg_attribute a
         JOIN pg_class c ON c.oid = a.attrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         JOIN pg_type t ON t.oid = a.atttypid
         LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
         WHERE n.nspname = 'public'
           AND c.relkind IN ('r', 'p')
           AND c.relname = 'attendance'
           AND a.attname = ANY($1::text[])
           AND a.attnum > 0
           AND NOT a.attisdropped;`,
        [expectedOverrideCols]
      );

      const foundOverrideCols = new Map(attColsRes.rows.map((r) => [r.column_name, r]));
      const overrideColumnsCount = foundOverrideCols.size;

      if (hasMigration003 || overrideColumnsCount > 0) {
        console.log('[MIGRATE] 3b. Independently verifying attendance manual override protection specification...');
        let attErrors = 0;
        for (const [col, spec] of Object.entries(expectedOverrideSpecs)) {
          const live = foundOverrideCols.get(col);
          if (!live) {
            errors.push(`Column 'public.attendance.${col}' does not exist.`);
            attErrors++;
            continue;
          }

          if (live.data_type !== spec.dataType) {
            errors.push(`Column 'public.attendance.${col}' expected type '${spec.dataType}', found '${live.data_type}'.`);
            attErrors++;
          }
          if (spec.charLen != null && live.character_maximum_length !== spec.charLen) {
            errors.push(`Column 'public.attendance.${col}' expected length ${spec.charLen}, found ${live.character_maximum_length}.`);
            attErrors++;
          }
          if (spec.numPrec != null && live.numeric_precision !== spec.numPrec) {
            errors.push(`Column 'public.attendance.${col}' expected precision ${spec.numPrec}, found ${live.numeric_precision}.`);
            attErrors++;
          }
          if (spec.numScale != null && live.numeric_scale !== spec.numScale) {
            errors.push(`Column 'public.attendance.${col}' expected scale ${spec.numScale}, found ${live.numeric_scale}.`);
            attErrors++;
          }
          if (live.is_nullable !== spec.isNullable) {
            errors.push(`Column 'public.attendance.${col}' expected nullable='${spec.isNullable}', found '${live.is_nullable}'.`);
            attErrors++;
          }
          if (spec.defaultCheck && !spec.defaultCheck(live.column_default)) {
            errors.push(`Column 'public.attendance.${col}' expected valid default, found '${live.column_default}'.`);
            attErrors++;
          }
        }

        // Verify foreign key constraint on override_user_id with ON DELETE RESTRICT
        const fkCheck = await client.query<{
          contype: string;
          local_count: number;
          ref_count: number;
          local_table: string;
          local_schema: string;
          foreign_table: string;
          foreign_schema: string;
          local_column: string;
          foreign_column: string;
          confdeltype: string;
        }>(
          `SELECT
             con.contype,
             cardinality(con.conkey) AS local_count,
             cardinality(con.confkey) AS ref_count,
             t_local.relname AS local_table,
             nsp_local.nspname AS local_schema,
             t_ref.relname AS foreign_table,
             nsp_ref.nspname AS foreign_schema,
             a_local.attname AS local_column,
             a_ref.attname AS foreign_column,
             con.confdeltype
           FROM pg_constraint con
           JOIN pg_class t_local ON t_local.oid = con.conrelid
           JOIN pg_namespace nsp_local ON nsp_local.oid = t_local.relnamespace
           JOIN pg_class t_ref ON t_ref.oid = con.confrelid
           JOIN pg_namespace nsp_ref ON nsp_ref.oid = t_ref.relnamespace
           JOIN pg_attribute a_local ON a_local.attrelid = t_local.oid AND a_local.attnum = con.conkey[1]
           JOIN pg_attribute a_ref ON a_ref.attrelid = t_ref.oid AND a_ref.attnum = con.confkey[1]
           WHERE con.conname = 'attendance_override_user_id_fkey'
             AND con.conrelid = 'public.attendance'::regclass;`
        );
        if (fkCheck.rows.length === 0) {
          errors.push("Foreign key 'attendance_override_user_id_fkey' does not exist on public.attendance.");
          attErrors++;
        } else if (fkCheck.rows.length > 1) {
          errors.push(`Found ${fkCheck.rows.length} duplicate foreign keys named 'attendance_override_user_id_fkey' on public.attendance.`);
          attErrors++;
        } else {
          const fk = fkCheck.rows[0];
          if (fk.contype !== 'f') {
            errors.push(`Constraint 'attendance_override_user_id_fkey' is not a foreign key (type: '${fk.contype}').`);
            attErrors++;
          }
          if (fk.local_count !== 1 || fk.ref_count !== 1) {
            errors.push(`Foreign key 'attendance_override_user_id_fkey' must reference exactly 1 column pair, found ${fk.local_count} local and ${fk.ref_count} referenced.`);
            attErrors++;
          }
          if (fk.local_schema !== 'public' || fk.local_table !== 'attendance' || fk.local_column !== 'override_user_id') {
            errors.push(`Foreign key 'attendance_override_user_id_fkey' local target mismatch: ${fk.local_schema}.${fk.local_table}(${fk.local_column}), expected public.attendance(override_user_id).`);
            attErrors++;
          }
          if (fk.foreign_schema !== 'public' || fk.foreign_table !== 'users' || fk.foreign_column !== 'id') {
            errors.push(`Foreign key 'attendance_override_user_id_fkey' foreign target mismatch: ${fk.foreign_schema}.${fk.foreign_table}(${fk.foreign_column}), expected public.users(id).`);
            attErrors++;
          }
          if (fk.confdeltype !== 'r') {
            errors.push(`Foreign key 'attendance_override_user_id_fkey' deletion action is '${fk.confdeltype}', expected 'r' (RESTRICT).`);
            attErrors++;
          }
        }

        // Verify check constraints with decompiled definitions via normalizeConstraintDef
        const chkCheck = await client.query<{ conname: string; contype: string; definition: string }>(
          `SELECT con.conname, con.contype, pg_get_constraintdef(con.oid) AS definition
           FROM pg_constraint con
           WHERE con.conname IN ('chk_attendance_override_metadata', 'chk_attendance_machine_hours')
             AND con.conrelid = 'public.attendance'::regclass;`
        );
        const chkMap = new Map(chkCheck.rows.map((r) => [r.conname, r]));

        const metaChkExp = DOCUMENTED_ADDITIVE_CHECK_CONSTRAINTS.find((c) => c.name === 'chk_attendance_override_metadata');
        const metaChkLive = chkMap.get('chk_attendance_override_metadata');
        if (!metaChkLive) {
          errors.push("Check constraint 'chk_attendance_override_metadata' does not exist on public.attendance.");
          attErrors++;
        } else if (metaChkLive.contype !== 'c') {
          errors.push(`Object 'chk_attendance_override_metadata' is not a CHECK constraint (contype: '${metaChkLive.contype}').`);
          attErrors++;
        } else if (metaChkExp) {
          const normLive = normalizeConstraintDef(metaChkLive.definition);
          const normExp = normalizeConstraintDef(metaChkExp.expectedDefinition);
          if (normLive !== normExp) {
            errors.push(`Check constraint 'chk_attendance_override_metadata' definition mismatch. Expected '${metaChkExp.expectedDefinition}', found '${metaChkLive.definition}'.`);
            attErrors++;
          }
        }

        const hrsChkExp = DOCUMENTED_ADDITIVE_CHECK_CONSTRAINTS.find((c) => c.name === 'chk_attendance_machine_hours');
        const hrsChkLive = chkMap.get('chk_attendance_machine_hours');
        if (!hrsChkLive) {
          errors.push("Check constraint 'chk_attendance_machine_hours' does not exist on public.attendance.");
          attErrors++;
        } else if (hrsChkLive.contype !== 'c') {
          errors.push(`Object 'chk_attendance_machine_hours' is not a CHECK constraint (contype: '${hrsChkLive.contype}').`);
          attErrors++;
        } else if (hrsChkExp) {
          const normLive = normalizeConstraintDef(hrsChkLive.definition);
          const normExp = normalizeConstraintDef(hrsChkExp.expectedDefinition);
          if (normLive !== normExp) {
            errors.push(`Check constraint 'chk_attendance_machine_hours' definition mismatch. Expected '${hrsChkExp.expectedDefinition}', found '${hrsChkLive.definition}'.`);
            attErrors++;
          }
        }

        // Verify partial index idx_attendance_machine_conflict with full properties
        const idxCheck = await client.query<{
          table_name: string;
          table_schema: string;
          access_method: string;
          is_valid: boolean;
          is_ready: boolean;
          is_unique: boolean;
          total_attributes: number;
          key_attributes: number;
          predicate: string | null;
          indexed_columns: string[];
        }>(
          `SELECT
             t.relname AS table_name,
             nsp.nspname AS table_schema,
             am.amname AS access_method,
             i.indisvalid AS is_valid,
             i.indisready AS is_ready,
             i.indisunique AS is_unique,
             i.indnatts AS total_attributes,
             i.indnkeyatts AS key_attributes,
             pg_get_expr(i.indpred, i.indrelid) AS predicate,
             ARRAY(
               SELECT pg_get_indexdef(i.indexrelid, k + 1, true)
               FROM generate_subscripts(i.indkey, 1) as k
               ORDER BY k
             ) AS indexed_columns
           FROM pg_index i
           JOIN pg_class c ON c.oid = i.indexrelid
           JOIN pg_class t ON t.oid = i.indrelid
           JOIN pg_namespace nsp ON nsp.oid = t.relnamespace
           JOIN pg_am am ON am.oid = c.relam
           WHERE c.relname = 'idx_attendance_machine_conflict' AND nsp.nspname = 'public';`
        );
        if (idxCheck.rows.length === 0) {
          errors.push("Index 'public.idx_attendance_machine_conflict' does not exist.");
          attErrors++;
        } else if (idxCheck.rows.length > 1) {
          errors.push(`Found ${idxCheck.rows.length} duplicate indexes named 'idx_attendance_machine_conflict' in schema public.`);
          attErrors++;
        } else {
          const idx = idxCheck.rows[0];
          if (idx.table_schema !== 'public' || idx.table_name !== 'attendance') {
            errors.push(`Index 'idx_attendance_machine_conflict' belongs to '${idx.table_schema}.${idx.table_name}', expected 'public.attendance'.`);
            attErrors++;
          }
          if (idx.access_method !== 'btree') {
            errors.push(`Index 'idx_attendance_machine_conflict' access method is '${idx.access_method}', expected 'btree'.`);
            attErrors++;
          }
          if (!idx.is_valid || !idx.is_ready) {
            errors.push(`Index 'idx_attendance_machine_conflict' is not valid/ready (is_valid: ${idx.is_valid}, is_ready: ${idx.is_ready}).`);
            attErrors++;
          }
          if (idx.is_unique) {
            errors.push("Index 'idx_attendance_machine_conflict' must be non-unique, but found is_unique=true.");
            attErrors++;
          }
          if (idx.total_attributes !== 1 || idx.key_attributes !== 1) {
            errors.push(`Index 'idx_attendance_machine_conflict' attribute count mismatch: total=${idx.total_attributes}, key=${idx.key_attributes}, expected total=1, key=1 (no INCLUDE columns).`);
            attErrors++;
          }
          let conflictCols: string[] = [];
          try {
            conflictCols = normalizePgColumnArray(idx.indexed_columns);
          } catch (e: any) {
            errors.push(`Index 'idx_attendance_machine_conflict' invalid indexed columns metadata: ${e?.message || e}`);
            attErrors++;
          }
          if (conflictCols.length !== 1 || conflictCols[0] !== 'has_machine_conflict') {
            errors.push(`Index 'idx_attendance_machine_conflict' indexed columns mismatch: [${conflictCols.join(', ')}], expected [has_machine_conflict].`);
            attErrors++;
          }
          const normPred = (idx.predicate || '').replace(/\s+/g, ' ').replace(/^\(+|\)+$/g, '').trim().toLowerCase();
          if (normPred !== 'has_machine_conflict = true') {
            errors.push(`Index 'idx_attendance_machine_conflict' predicate mismatch: '${idx.predicate}', expected '(has_machine_conflict = true)'.`);
            attErrors++;
          }
        }

        if (attErrors === 0 && overrideColumnsCount === 12) {
          overrideSchemaValid = true;
        }
      }

      // 4c. Independently verify attendance processing queue specification if migration 004 is present
      let jobSchemaValid = false;
      if (hasMigration004 || hasJobTable) {
        console.log('[MIGRATE] 3c. Independently verifying attendance processing queue specification...');
        let jobErrors = 0;

        // Query columns from pg_catalog
        const jobColsRes = await client.query<{
          column_name: string;
          data_type: string;
          character_maximum_length: number | null;
          is_nullable: string;
          column_default: string | null;
          is_identity: string;
          identity_generation: string | null;
        }>(
          `SELECT
             a.attname AS column_name,
             format_type(a.atttypid, NULL) AS data_type,
             CASE
               WHEN t.typname IN ('varchar', 'bpchar') AND a.atttypmod > 4 THEN a.atttypmod - 4
               ELSE NULL
             END AS character_maximum_length,
             CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END AS is_nullable,
             CASE
               WHEN a.atthasdef AND a.attidentity = '' AND a.attgenerated = ''
                 THEN pg_get_expr(d.adbin, d.adrelid)
               ELSE NULL
             END AS column_default,
             CASE WHEN a.attidentity IN ('a', 'd') THEN 'YES' ELSE 'NO' END AS is_identity,
             CASE a.attidentity
               WHEN 'a' THEN 'ALWAYS'
               WHEN 'd' THEN 'BY DEFAULT'
               ELSE NULL
             END AS identity_generation
           FROM pg_attribute a
           JOIN pg_class c ON c.oid = a.attrelid
           JOIN pg_namespace n ON n.oid = c.relnamespace
           JOIN pg_type t ON t.oid = a.atttypid
           LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
           WHERE n.nspname = 'public'
             AND c.relkind IN ('r', 'p')
             AND c.relname = 'attendance_processing_jobs'
             AND a.attnum > 0
             AND NOT a.attisdropped;`
        );

        const foundJobCols = new Map(jobColsRes.rows.map((r) => [r.column_name, r]));
        const expectedJobColumns: Record<
          string,
          {
            dataType: string;
            charLen?: number;
            isNullable: string;
            defaultCheck?: (d: string | null) => boolean;
          }
        > = {
          id: { dataType: 'integer', isNullable: 'NO' },
          employee_id: { dataType: 'integer', isNullable: 'YES' },
          device_serial: { dataType: 'character varying', charLen: 100, isNullable: 'YES' },
          employee_code: { dataType: 'character varying', charLen: 100, isNullable: 'YES' },
          work_date: { dataType: 'date', isNullable: 'NO' },
          status: {
            dataType: 'character varying',
            charLen: 50,
            isNullable: 'NO',
            defaultCheck: (d) => {
              if (!d) return false;
              const clean = d.trim().replace(/::character varying/g, '').replace(/::text/g, '').replace(/^'+|'+$/g, '');
              return clean === 'PENDING';
            },
          },
          version: {
            dataType: 'integer',
            isNullable: 'NO',
            defaultCheck: (d) => {
              if (!d) return false;
              const clean = d.trim().replace(/::integer/g, '').replace(/::int4/g, '');
              return clean === '1';
            },
          },
          retry_count: {
            dataType: 'integer',
            isNullable: 'NO',
            defaultCheck: (d) => {
              if (!d) return false;
              const clean = d.trim().replace(/::integer/g, '').replace(/::int4/g, '');
              return clean === '0';
            },
          },
          claim_token: { dataType: 'uuid', isNullable: 'YES' },
          claimed_at: { dataType: 'timestamp without time zone', isNullable: 'YES' },
          lease_expires_at: { dataType: 'timestamp without time zone', isNullable: 'YES' },
          last_error: { dataType: 'text', isNullable: 'YES' },
          created_at: {
            dataType: 'timestamp without time zone',
            isNullable: 'NO',
            defaultCheck: (d) => {
              if (!d) return false;
              const clean = d.trim().toLowerCase();
              return clean === 'current_timestamp' || clean === 'now()' || clean === 'now()::timestamp without time zone';
            },
          },
          updated_at: {
            dataType: 'timestamp without time zone',
            isNullable: 'NO',
            defaultCheck: (d) => {
              if (!d) return false;
              const clean = d.trim().toLowerCase();
              return clean === 'current_timestamp' || clean === 'now()' || clean === 'now()::timestamp without time zone';
            },
          },
        };

        // 1. Check all 14 columns
        if (jobColsRes.rows.length !== 14) {
          errors.push(`Table 'public.attendance_processing_jobs' expected 14 columns, found ${jobColsRes.rows.length}.`);
          jobErrors++;
        }

        for (const [col, spec] of Object.entries(expectedJobColumns)) {
          const live = foundJobCols.get(col);
          if (!live) {
            errors.push(`Column 'public.attendance_processing_jobs.${col}' does not exist.`);
            jobErrors++;
            continue;
          }
          if (live.data_type !== spec.dataType) {
            errors.push(`Column 'public.attendance_processing_jobs.${col}' expected type '${spec.dataType}', found '${live.data_type}'.`);
            jobErrors++;
          }
          if (spec.charLen != null && live.character_maximum_length !== spec.charLen) {
            errors.push(`Column 'public.attendance_processing_jobs.${col}' expected length ${spec.charLen}, found ${live.character_maximum_length}.`);
            jobErrors++;
          }
          if (live.is_nullable !== spec.isNullable) {
            errors.push(`Column 'public.attendance_processing_jobs.${col}' expected nullable='${spec.isNullable}', found '${live.is_nullable}'.`);
            jobErrors++;
          }
          if (spec.defaultCheck) {
            if (!spec.defaultCheck(live.column_default)) {
              errors.push(`Column 'public.attendance_processing_jobs.${col}' expected valid default, found '${live.column_default}'.`);
              jobErrors++;
            }
          } else if (live.column_default !== null) {
            errors.push(`Column 'public.attendance_processing_jobs.${col}' expected no default, found '${live.column_default}'.`);
            jobErrors++;
          }
        }

        // 2. Check id is GENERATED ALWAYS AS IDENTITY and PRIMARY KEY
        const idCol = foundJobCols.get('id');
        if (idCol) {
          if (idCol.is_identity !== 'YES' || idCol.identity_generation !== 'ALWAYS') {
            errors.push(`Column 'public.attendance_processing_jobs.id' identity mismatch: is_identity='${idCol.is_identity}', generation='${idCol.identity_generation}' (expected YES and ALWAYS).`);
            jobErrors++;
          }
        }

        const pkCheck = await client.query<{
          contype: string;
          attname: string;
        }>(
          `SELECT con.contype, a.attname
           FROM pg_constraint con
           JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = ANY(con.conkey)
           WHERE con.conrelid = 'public.attendance_processing_jobs'::regclass
             AND con.contype = 'p';`
        );
        if (pkCheck.rows.length === 0) {
          errors.push("Primary key constraint does not exist on 'public.attendance_processing_jobs'.");
          jobErrors++;
        } else if (pkCheck.rows.length !== 1 || pkCheck.rows[0].attname !== 'id') {
          errors.push(`Primary key on 'public.attendance_processing_jobs' expected on column [id], found [${pkCheck.rows.map((r) => r.attname).join(', ')}].`);
          jobErrors++;
        }

        // 3. Check foreign key fk_attendance_job_employee (employee_id -> public.employees.id ON DELETE RESTRICT)
        const fkCheck = await client.query<{
          conname: string;
          contype: string;
          local_count: number;
          ref_count: number;
          local_schema: string;
          local_table: string;
          local_columns: unknown;
          foreign_schema: string;
          foreign_table: string;
          foreign_columns: unknown;
          confdeltype: string;
        }>(
          `SELECT
             con.conname,
             con.contype,
             cardinality(con.conkey) AS local_count,
             cardinality(con.confkey) AS ref_count,
             nsp_local.nspname AS local_schema,
             t_local.relname AS local_table,
             ARRAY(
               SELECT a.attname::text
               FROM generate_subscripts(con.conkey, 1) k
               JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = con.conkey[k]
               ORDER BY k
             ) AS local_columns,
             nsp_ref.nspname AS foreign_schema,
             t_ref.relname AS foreign_table,
             ARRAY(
               SELECT a.attname::text
               FROM generate_subscripts(con.confkey, 1) k
               JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = con.confkey[k]
               ORDER BY k
             ) AS foreign_columns,
             con.confdeltype
           FROM pg_constraint con
           JOIN pg_class t_local ON t_local.oid = con.conrelid
           JOIN pg_namespace nsp_local ON nsp_local.oid = t_local.relnamespace
           JOIN pg_class t_ref ON t_ref.oid = con.confrelid
           JOIN pg_namespace nsp_ref ON nsp_ref.oid = t_ref.relnamespace
           WHERE con.conname = 'fk_attendance_job_employee'
             AND con.conrelid = 'public.attendance_processing_jobs'::regclass;`
        );
        if (fkCheck.rows.length === 0) {
          errors.push("Foreign key 'fk_attendance_job_employee' does not exist on public.attendance_processing_jobs.");
          jobErrors++;
        } else if (fkCheck.rows.length !== 1) {
          errors.push(`Expected exactly 1 constraint named 'fk_attendance_job_employee', found ${fkCheck.rows.length}.`);
          jobErrors++;
        } else {
          const fk = fkCheck.rows[0];
          if (fk.contype !== 'f') {
            errors.push(`Constraint 'fk_attendance_job_employee' is not a foreign key (type: '${fk.contype}').`);
            jobErrors++;
          }

          let localCols: string[] = [];
          let localValid = false;
          try {
            localCols = normalizePgColumnArray(fk.local_columns);
            localValid = true;
          } catch (e: any) {
            errors.push(`Foreign key 'fk_attendance_job_employee' local columns metadata invalid: ${e?.message || e}`);
            jobErrors++;
          }

          if (localValid) {
            if (Number(fk.local_count) !== 1 || localCols.length !== 1 || localCols[0] !== 'employee_id') {
              errors.push(`Foreign key 'fk_attendance_job_employee' local columns mismatch: [${localCols.join(', ')}], expected exactly 1 column [employee_id].`);
              jobErrors++;
            }
          }

          let foreignCols: string[] = [];
          let foreignValid = false;
          try {
            foreignCols = normalizePgColumnArray(fk.foreign_columns);
            foreignValid = true;
          } catch (e: any) {
            errors.push(`Foreign key 'fk_attendance_job_employee' foreign columns metadata invalid: ${e?.message || e}`);
            jobErrors++;
          }

          if (foreignValid) {
            if (Number(fk.ref_count) !== 1 || foreignCols.length !== 1 || foreignCols[0] !== 'id') {
              errors.push(`Foreign key 'fk_attendance_job_employee' foreign columns mismatch: [${foreignCols.join(', ')}], expected exactly 1 column [id].`);
              jobErrors++;
            }
          }

          if (fk.local_schema !== 'public' || fk.local_table !== 'attendance_processing_jobs') {
            errors.push(`Foreign key 'fk_attendance_job_employee' source table mismatch: ${fk.local_schema}.${fk.local_table}, expected public.attendance_processing_jobs.`);
            jobErrors++;
          }
          if (fk.foreign_schema !== 'public' || fk.foreign_table !== 'employees') {
            errors.push(`Foreign key 'fk_attendance_job_employee' target table mismatch: ${fk.foreign_schema}.${fk.foreign_table}, expected public.employees.`);
            jobErrors++;
          }
          if (fk.confdeltype !== 'r') {
            errors.push(`Foreign key 'fk_attendance_job_employee' deletion action is '${fk.confdeltype}', expected 'r' (RESTRICT).`);
            jobErrors++;
          }
        }

        // 4. Check the 4 CHECK constraints
        const chkRes = await client.query<{
          conname: string;
          contype: string;
          definition: string;
        }>(
          `SELECT con.conname, con.contype, pg_get_constraintdef(con.oid) AS definition
           FROM pg_constraint con
           WHERE con.conrelid = 'public.attendance_processing_jobs'::regclass
             AND con.contype = 'c';`
        );
        const chkMap = new Map(chkRes.rows.map((r) => [r.conname, r]));

        const expectedCheckNames = [
          'chk_attendance_job_identity',
          'chk_attendance_job_status',
          'chk_attendance_job_version',
          'chk_attendance_job_retry_count',
        ];

        if (chkRes.rows.length !== 4) {
          errors.push(`Table 'public.attendance_processing_jobs' expected exactly 4 CHECK constraints, found ${chkRes.rows.length}: [${chkRes.rows.map((r) => r.conname).join(', ')}].`);
          jobErrors++;
        }

        for (const row of chkRes.rows) {
          if (!expectedCheckNames.includes(row.conname)) {
            errors.push(`Table 'public.attendance_processing_jobs' has unexpected CHECK constraint '${row.conname}'.`);
            jobErrors++;
          }
        }

        for (const chkName of expectedCheckNames) {
          const live = chkMap.get(chkName);
          if (!live) {
            errors.push(`Check constraint '${chkName}' does not exist on public.attendance_processing_jobs.`);
            jobErrors++;
            continue;
          }
          const normDef = normalizeConstraintDef(live.definition);

          if (chkName === 'chk_attendance_job_identity') {
            const identityValidation = validateIdentityCheckExpression(live.definition);
            if (!identityValidation.valid) {
              errors.push(`Check constraint 'chk_attendance_job_identity' definition mismatch: '${live.definition}' (${identityValidation.reason || 'invalid Boolean semantics'}). Expected '((employee_id IS NOT NULL) OR (device_serial IS NOT NULL AND employee_code IS NOT NULL))'.`);
              jobErrors++;
            }
          } else if (chkName === 'chk_attendance_job_status') {
            const expectedStatuses = ['COMPLETED', 'FAILED', 'PENDING', 'PROCESSING', 'QUARANTINED', 'RETRY'];
            const statusValidation = validateSingleMembershipExpression(live.definition, 'status', expectedStatuses);
            if (!statusValidation.valid) {
              errors.push(`Check constraint 'chk_attendance_job_status' definition mismatch: '${live.definition}' (${statusValidation.reason || 'invalid status membership expression'}).`);
              jobErrors++;
            }
          } else if (chkName === 'chk_attendance_job_version') {
            if (!normDef.includes('version >= 1') && !normDef.includes('(version >= 1)')) {
              errors.push(`Check constraint 'chk_attendance_job_version' definition mismatch: '${live.definition}', expected 'version >= 1'.`);
              jobErrors++;
            }
          } else if (chkName === 'chk_attendance_job_retry_count') {
            if (!normDef.includes('retry_count >= 0') && !normDef.includes('(retry_count >= 0)')) {
              errors.push(`Check constraint 'chk_attendance_job_retry_count' definition mismatch: '${live.definition}', expected 'retry_count >= 0'.`);
              jobErrors++;
            }
          }
        }

        // 5. Check the 3 non-primary partial indexes (2 partial unique, 1 claim index) and 1 primary key index
        const idxRes = await client.query<{
          index_name: string;
          access_method: string;
          is_valid: boolean;
          is_ready: boolean;
          is_unique: boolean;
          is_primary: boolean;
          predicate: string | null;
          indexed_columns: string[];
        }>(
          `SELECT
             c.relname AS index_name,
             am.amname AS access_method,
             i.indisvalid AS is_valid,
             i.indisready AS is_ready,
             i.indisunique AS is_unique,
             i.indisprimary AS is_primary,
             pg_get_expr(i.indpred, i.indrelid) AS predicate,
             ARRAY(
               SELECT pg_get_indexdef(i.indexrelid, k + 1, true)
               FROM generate_subscripts(i.indkey, 1) as k
               ORDER BY k
             ) AS indexed_columns
           FROM pg_index i
           JOIN pg_class c ON c.oid = i.indexrelid
           JOIN pg_class t ON t.oid = i.indrelid
           JOIN pg_namespace nsp ON nsp.oid = t.relnamespace
           JOIN pg_am am ON am.oid = c.relam
           WHERE t.relname = 'attendance_processing_jobs' AND nsp.nspname = 'public';`
        );
        const idxMap = new Map(idxRes.rows.map((r) => [r.index_name, r]));

        const pkIndexes = idxRes.rows.filter((r) => r.is_primary);
        const nonPrimaryIndexes = idxRes.rows.filter((r) => !r.is_primary);

        if (pkIndexes.length !== 1) {
          errors.push(`Table 'public.attendance_processing_jobs' expected exactly 1 primary key index, found ${pkIndexes.length}.`);
          jobErrors++;
        }

        const expectedNonPrimaryIndexNames = [
          'uq_attendance_jobs_mapped',
          'uq_attendance_jobs_unmapped',
          'idx_attendance_jobs_claim',
        ];

        if (nonPrimaryIndexes.length !== 3) {
          errors.push(`Table 'public.attendance_processing_jobs' expected exactly 3 non-primary indexes, found ${nonPrimaryIndexes.length}: [${nonPrimaryIndexes.map((r) => r.index_name).join(', ')}].`);
          jobErrors++;
        }

        for (const idx of nonPrimaryIndexes) {
          if (!expectedNonPrimaryIndexNames.includes(idx.index_name)) {
            errors.push(`Table 'public.attendance_processing_jobs' has unexpected non-primary index '${idx.index_name}'.`);
            jobErrors++;
          }
          if (idx.access_method !== 'btree') {
            errors.push(`Index '${idx.index_name}' access method is '${idx.access_method}', expected 'btree'.`);
            jobErrors++;
          }
        }

        // Index 1: uq_attendance_jobs_mapped
        const uqMapped = idxMap.get('uq_attendance_jobs_mapped');
        if (!uqMapped) {
          errors.push("Index 'public.uq_attendance_jobs_mapped' does not exist.");
          jobErrors++;
        } else {
          if (!uqMapped.is_unique) {
            errors.push("Index 'uq_attendance_jobs_mapped' must be UNIQUE.");
            jobErrors++;
          }
          if (!uqMapped.is_valid || !uqMapped.is_ready) {
            errors.push("Index 'uq_attendance_jobs_mapped' is not valid/ready.");
            jobErrors++;
          }
          let cols: string[] = [];
          try {
            cols = normalizePgColumnArray(uqMapped.indexed_columns).map((c) => c.trim().toLowerCase());
          } catch (e: any) {
            errors.push(`Index 'uq_attendance_jobs_mapped' invalid columns metadata: ${e?.message || e}`);
            jobErrors++;
          }
          if (cols.length !== 2 || cols[0] !== 'employee_id' || cols[1] !== 'work_date') {
            errors.push(`Index 'uq_attendance_jobs_mapped' columns mismatch: [${cols.join(', ')}], expected [employee_id, work_date].`);
            jobErrors++;
          }
          const normPred = (uqMapped.predicate || '').replace(/\s+/g, ' ').replace(/^\(+|\)+$/g, '').trim().toLowerCase();
          if (normPred !== 'employee_id is not null') {
            errors.push(`Index 'uq_attendance_jobs_mapped' predicate mismatch: '${uqMapped.predicate}', expected '(employee_id IS NOT NULL)'.`);
            jobErrors++;
          }
        }

        // Index 2: uq_attendance_jobs_unmapped
        const uqUnmapped = idxMap.get('uq_attendance_jobs_unmapped');
        if (!uqUnmapped) {
          errors.push("Index 'public.uq_attendance_jobs_unmapped' does not exist.");
          jobErrors++;
        } else {
          if (!uqUnmapped.is_unique) {
            errors.push("Index 'uq_attendance_jobs_unmapped' must be UNIQUE.");
            jobErrors++;
          }
          if (!uqUnmapped.is_valid || !uqUnmapped.is_ready) {
            errors.push("Index 'uq_attendance_jobs_unmapped' is not valid/ready.");
            jobErrors++;
          }
          let cols: string[] = [];
          try {
            cols = normalizePgColumnArray(uqUnmapped.indexed_columns).map((c) => c.trim().toLowerCase());
          } catch (e: any) {
            errors.push(`Index 'uq_attendance_jobs_unmapped' invalid columns metadata: ${e?.message || e}`);
            jobErrors++;
          }
          if (cols.length !== 3 || cols[0] !== 'device_serial' || cols[1] !== 'employee_code' || cols[2] !== 'work_date') {
            errors.push(`Index 'uq_attendance_jobs_unmapped' columns mismatch: [${cols.join(', ')}], expected [device_serial, employee_code, work_date].`);
            jobErrors++;
          }
          const normPred = (uqUnmapped.predicate || '').replace(/\s+/g, ' ').replace(/^\(+|\)+$/g, '').trim().toLowerCase();
          if (normPred !== 'employee_id is null') {
            errors.push(`Index 'uq_attendance_jobs_unmapped' predicate mismatch: '${uqUnmapped.predicate}', expected '(employee_id IS NULL)'.`);
            jobErrors++;
          }
        }

        // Index 3: idx_attendance_jobs_claim
        const idxClaim = idxMap.get('idx_attendance_jobs_claim');
        if (!idxClaim) {
          errors.push("Index 'public.idx_attendance_jobs_claim' does not exist.");
          jobErrors++;
        } else {
          if (idxClaim.is_unique) {
            errors.push("Index 'idx_attendance_jobs_claim' must be non-unique.");
            jobErrors++;
          }
          if (!idxClaim.is_valid || !idxClaim.is_ready) {
            errors.push("Index 'idx_attendance_jobs_claim' is not valid/ready.");
            jobErrors++;
          }
          let cols: string[] = [];
          try {
            cols = normalizePgColumnArray(idxClaim.indexed_columns).map((c) => c.trim().toLowerCase());
          } catch (e: any) {
            errors.push(`Index 'idx_attendance_jobs_claim' invalid columns metadata: ${e?.message || e}`);
            jobErrors++;
          }
          if (cols.length !== 3 || cols[0] !== 'status' || cols[1] !== 'lease_expires_at' || cols[2] !== 'work_date') {
            errors.push(`Index 'idx_attendance_jobs_claim' columns mismatch: [${cols.join(', ')}], expected [status, lease_expires_at, work_date].`);
            jobErrors++;
          }
          if (!idxClaim.predicate || idxClaim.predicate.trim() === '') {
            errors.push("Index 'idx_attendance_jobs_claim' has no partial predicate (expected status IN ('PENDING', 'RETRY', 'PROCESSING')).");
            jobErrors++;
          } else {
            const expectedClaimStatuses = ['PENDING', 'PROCESSING', 'RETRY'];
            const claimValidation = validateSingleMembershipExpression(idxClaim.predicate, 'status', expectedClaimStatuses);
            if (!claimValidation.valid) {
              errors.push(`Index 'idx_attendance_jobs_claim' predicate mismatch: '${idxClaim.predicate}' (${claimValidation.reason || 'invalid claim predicate'}). Expected status IN ('PENDING', 'RETRY', 'PROCESSING').`);
              jobErrors++;
            }
          }
        }

        if (jobErrors === 0 && jobColsRes.rows.length === 14) {
          jobSchemaValid = true;
        }
      }

      // 4d. Independently verify Migration 005 & 006 specifications
      let migration005Valid = false;
      if (hasMigration005) {
        console.log('[MIGRATE] 3d. Independently verifying Migration 005 workforce scheduling & foundations...');
        migration005Valid = await verifyMigration005Schema(client, errors);
      }

      console.log('[MIGRATE] 3e. Independently verifying Migration 006 payroll finalization constraint & index...');
      const migration006Valid = await verifyMigration006Schema(client, hasMigration006, errors);

      console.log('[MIGRATE] 3f. Independently verifying Migration 008 payroll payable_overtime_hours column...');
      const migration008Valid = await verifyMigration008Schema(client, hasMigration008, errors);

      console.log('[MIGRATE] 3g. Independently verifying Migration 009 daily duty & shift hardening...');
      const migration009Valid = await verifyMigration009Schema(client, hasMigration009, errors);

      // 5. Independently Count Columns Across 25 Baseline Tables
      console.log('[MIGRATE] 4. Counting actual columns across baseline tables...');
      const m005AddedColsRes = await client.query<{ count: string }>(
        `SELECT count(*)::text AS count
         FROM pg_attribute a
         JOIN pg_class c ON c.oid = a.attrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public'
           AND c.relkind IN ('r', 'p')
           AND a.attnum > 0
           AND NOT a.attisdropped
           AND (
             (c.relname = 'payroll' AND a.attname IN ('finalized_at', 'finalized_by', 'reopened_at', 'reopened_by', 'payroll_version'))
             OR (c.relname = 'salary_structures' AND a.attname = 'effective_to')
           );`
      );
      const m005BaselineAddedColsCount = parseInt(m005AddedColsRes.rows[0]?.count || '0', 10);

      const m008AddedColsRes = await client.query<{ count: string }>(
        `SELECT count(*)::text AS count
         FROM pg_attribute a
         JOIN pg_class c ON c.oid = a.attrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public'
           AND c.relkind IN ('r', 'p')
           AND a.attnum > 0
           AND NOT a.attisdropped
           AND c.relname = 'payroll'
           AND a.attname = 'payable_overtime_hours';`
      );
      const m008AddedColsCount = parseInt(m008AddedColsRes.rows[0]?.count || '0', 10);

      const colsRes = await client.query<{ total_app_columns: string }>(
        `SELECT count(*)::text AS total_app_columns
         FROM pg_attribute a
         JOIN pg_class c ON c.oid = a.attrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public'
           AND c.relkind IN ('r', 'p')
           AND c.relname = ANY($1::text[])
           AND a.attnum > 0
           AND NOT a.attisdropped;`,
        [expectedBaselineTables]
      );
      const totalAppColumns = parseInt(colsRes.rows[0]?.total_app_columns || '0', 10);
      const { baselineColumnsCount, expectedTotalColumns } = computeColumnCountSummary({
        totalAppColumns,
        hasTokenVersion: tvRes.rows.length > 0,
        hasMigration003,
        overrideColumnsCount,
        hasMigration005,
        m005BaselineAddedColsCount,
        hasMigration008,
        m008AddedColsCount,
      });

      if (baselineColumnsCount !== 249) {
        errors.push(`Expected 249 baseline columns across 25 tables, but counted ${baselineColumnsCount}.`);
      }

      if (totalAppColumns !== expectedTotalColumns) {
        errors.push(`Expected ${expectedTotalColumns} total columns across 25 tables, but counted ${totalAppColumns}.`);
      }

      // 6. Report Full Audit Summary
      console.log('----------------------------------------------------------------');
      console.log('POST-MIGRATION STRUCTURAL VERIFICATION REPORT');
      console.log('----------------------------------------------------------------');
      console.log(`Migration History   : ${errors.every((e) => !e.toLowerCase().includes('migration')) ? `PASSED (${historyRes.rows.length}/${expectedMigrationCount} sequential)` : 'FAILED'}`);
      console.log(`Tables Verified     : ${structResult.tablesVerified} / 25`);
      console.log(`Baseline Columns    : ${baselineColumnsCount} / 249`);
      console.log(`Total Columns       : ${totalAppColumns} / ${expectedTotalColumns}`);
      console.log(`users.token_version : ${tokenVersionValid ? 'PASSED (INTEGER NOT NULL DEFAULT 0)' : 'FAILED'}`);
      if (hasMigration003 || overrideColumnsCount > 0) {
        console.log(`attendance override : ${overrideSchemaValid ? 'PASSED (12 columns + partial index)' : `FAILED (${overrideColumnsCount}/12 columns)`}`);
      }
      if (hasMigration004 || hasJobTable) {
        console.log(`attendance queue    : ${jobSchemaValid ? 'PASSED (14 columns, identity, FK RESTRICT, 4 check constraints, 3 partial indexes)' : 'FAILED'}`);
      }
      if (hasMigration005) {
        console.log(`migration 005       : ${migration005Valid ? 'PASSED (6 tables, 7 functions, 5 triggers, 3 views, baseline extensions)' : 'FAILED'}`);
      }
      if (hasMigration006) {
        console.log(`migration 006       : ${migration006Valid ? 'PASSED (chk_payroll_status + idx_payroll_employee_status)' : 'FAILED'}`);
      }
      if (hasMigration008) {
        console.log(`migration 008       : ${migration008Valid ? 'PASSED (public.payroll.payable_overtime_hours numeric(10,2) NULL)' : 'FAILED'}`);
      }
      if (hasMigration009) {
        console.log(`migration 009       : ${migration009Valid ? 'PASSED (shifts NOT NULL/checks/indexes + shift-assignment overlap guard)' : 'FAILED'}`);
      }
      console.log(`Total Table Columns : ${totalAppColumns} / ${expectedTotalColumns}`);
      console.log(`Constraints Checked : ${structResult.constraintsVerified} (PKs, FKs, Unique, Check)`);
      console.log(`Indexes Checked     : ${structResult.indexesVerified}`);
      console.log(`Sequences Checked   : ${structResult.sequencesVerified}`);
      console.log('----------------------------------------------------------------');

      if (errors.length > 0) {
        console.error('================================================================');
        console.error(`VERIFICATION FAILED: Encountered ${errors.length} discrepancy(ies):`);
        errors.forEach((e, idx) => {
          console.error(`  [${idx + 1}] ${e}`);
        });
        console.error('================================================================');
        process.exitCode = 1;
      } else {
        console.log('[MIGRATE] Post-migration structural verification PASSED with 100% catalog integrity.');
      }
    } catch (err) {
      console.error('================================================================');
      console.error('FATAL: Post-migration verification failed with an unhandled exception.');
      console.error(err instanceof Error ? err.message : err);
      console.error('================================================================');
      process.exitCode = 1;
    } finally {
      try {
        await client.end();
      } catch {
        // ignore client disconnect error
      }
    }
    return;
  }

  if (command === 'adopt') {
    console.log('[MIGRATE] Initializing fail-closed structural baseline verification...');
    const client = new Client(dbConfig);
    try {
      await client.connect();

      // Check migration history state
      const tableCheck = await client.query<{ regclass: string | null }>(
        `SELECT to_regclass('public.pgmigrations') AS regclass`
      );

      if (tableCheck.rows[0]?.regclass) {
        const historyRes = await client.query<{ name: string }>(
          `SELECT name FROM public.pgmigrations ORDER BY id ASC`
        );
        const existingNames = historyRes.rows.map((r) => r.name);
        if (existingNames.some((n) => n.includes('001_baseline_schema'))) {
          console.log('[MIGRATE] Baseline migration 001_baseline_schema is ALREADY registered as adopted.');
          console.log('[MIGRATE] Adoption aborted because baseline is already active.');
          await client.end();
          return;
        }

        if (existingNames.length > 0) {
          console.error('================================================================');
          console.error('FATAL: Unexpected migration history detected in pgmigrations without baseline.');
          console.error(`Existing records: ${existingNames.join(', ')}`);
          console.error('Adoption aborted to prevent corrupted migration sequence.');
          console.error('================================================================');
          await client.end();
          process.exit(1);
        }
      }

      // Execute complete 25-table structural verification
      const verification = await verifyDatabaseStructure(client);
      await client.end();

      if (!verification.success) {
        console.error('================================================================');
        console.error(`FATAL: Structural verification FAILED with ${verification.discrepancies.length} discrepancy(ies):`);
        verification.discrepancies.forEach((d, idx) => {
          console.error(`  [${idx + 1}] ${d}`);
        });
        console.error('Adoption aborted. The database cannot be marked as baseline.');
        console.error('================================================================');
        process.exit(1);
      }

      console.log('----------------------------------------------------------------');
      console.log(`[MIGRATE] Structural verification PASSED.`);
      console.log(
        `[MIGRATE] Verified ${verification.tablesVerified} tables, ${verification.columnsVerified} columns, ${verification.constraintsVerified} constraints, ${verification.indexesVerified} indexes, and ${verification.sequencesVerified} sequences.`
      );
      console.log('----------------------------------------------------------------');

      // Execute safe fake adoption exclusively for 001_baseline_schema
      console.log('[MIGRATE] Registering 001_baseline_schema as adopted (fake: true)...');
      const applied = await runner({
        databaseUrl: dbConfig,
        dir: migrationsDir,
        direction: 'up',
        count: 1,
        fake: true,
        singleTransaction: true,
        migrationsTable: 'pgmigrations',
      });

      console.log(`[MIGRATE] Successfully registered baseline: ${applied.map((m) => m.name).join(', ')}`);

      // Verify the resulting history entry
      const verifyClient = new Client(dbConfig);
      await verifyClient.connect();
      const verifyRes = await verifyClient.query<{ id: number; name: string; run_on: Date }>(
        `SELECT id, name, run_on FROM public.pgmigrations WHERE name LIKE '%001_baseline_schema%'`
      );
      await verifyClient.end();

      if (verifyRes.rows.length === 0) {
        console.error('FATAL: Baseline adoption verification query returned zero records in pgmigrations.');
        process.exit(1);
      }

      console.log(`[MIGRATE] Confirmed history entry in pgmigrations: ID ${verifyRes.rows[0].id}, Name '${verifyRes.rows[0].name}'.`);
      console.log('[MIGRATE] Baseline schema adoption complete.');
      return;
    } catch (err) {
      try {
        await client.end();
      } catch {
        // ignore disconnect error
      }
      console.error('================================================================');
      console.error('FATAL ADOPTION ERROR:');
      console.error(err instanceof Error ? err.message : err);
      console.error('================================================================');
      process.exit(1);
    }
  }

  try {
    if (command === 'status') {
      console.log('[MIGRATE] Checking migration status...');
      // Note on metadata-creation side effect:
      // node-pg-migrate executes migrations in dryRun mode (skipping all application migration DDL).
      // However, node-pg-migrate internally executes ensureMigrationsTable() before running checks.
      // On a fresh/virgin database where public.pgmigrations does not exist, node-pg-migrate
      // executes CREATE TABLE public.pgmigrations outside the dry-run transaction.
      // Therefore, status is read-only regarding application migrations, but will create the
      // pgmigrations tracking table if it is not already present.
      const pendingMigrations = await runner({
        databaseUrl: dbConfig,
        dir: migrationsDir,
        direction: 'up',
        dryRun: true,
        singleTransaction: true,
        migrationsTable: 'pgmigrations',
      });

      console.log('----------------------------------------------------------------');
      if (pendingMigrations.length === 0) {
        console.log('[MIGRATE] Database schema is up to date. Zero pending migrations.');
      } else {
        console.log(`[MIGRATE] Pending migrations count: ${pendingMigrations.length}`);
        pendingMigrations.forEach((m, idx) => {
          console.log(`  [${idx + 1}] ${m.name}`);
        });
      }
      console.log('----------------------------------------------------------------');
      console.log('[MIGRATE] Status check completed (no application migrations applied).');
      return;
    }

    if (command === 'up') {
      console.log('[MIGRATE] Applying pending migrations...');
      const count = typeof flags['count'] === 'string' ? parseInt(flags['count'], 10) : undefined;
      const applied = await runner({
        databaseUrl: dbConfig,
        dir: migrationsDir,
        direction: 'up',
        count,
        singleTransaction: true,
        migrationsTable: 'pgmigrations',
      });

      console.log(`[MIGRATE] Successfully applied ${applied.length} migration(s).`);
      applied.forEach((m) => console.log(`  + Applied: ${m.name}`));
      return;
    }

    if (command === 'down') {
      const count = typeof flags['count'] === 'string' ? parseInt(flags['count'], 10) : 1;

      // Baseline rollback safeguard: inspect candidate rollback migrations
      const client = new Client(dbConfig);
      await client.connect();
      const targetMigrationsRes = await client.query<{ name: string }>(
        `SELECT name FROM public.pgmigrations ORDER BY id DESC LIMIT $1`,
        [count]
      );
      await client.end();

      const candidateNames = targetMigrationsRes.rows.map((r) => r.name);
      const targetsBaseline = candidateNames.some((name) => name.includes('001_baseline_schema'));

      if (targetsBaseline) {
        console.error('================================================================');
        console.error('FATAL: Baseline migration 001_baseline_schema CANNOT be rolled back.');
        console.error('Reversing the baseline would destroy the fundamental operational schema.');
        console.error('The guarded runner permanently refuses baseline rollback.');
        console.error('================================================================');
        process.exit(1);
      }

      console.log(`[MIGRATE] Reverting ${count} migration step(s)...`);
      // node-pg-migrate executes down operations inside a single transaction (singleTransaction: true).
      // If any down step raises an error or fails, the transaction is rolled back by PostgreSQL.
      const reverted = await runner({
        databaseUrl: dbConfig,
        dir: migrationsDir,
        direction: 'down',
        count,
        singleTransaction: true,
        migrationsTable: 'pgmigrations',
      });

      console.log(`[MIGRATE] Successfully reverted ${reverted.length} migration(s).`);
      reverted.forEach((m) => console.log(`  - Reverted: ${m.name}`));
      return;
    }
  } catch (error) {
    console.error('================================================================');
    console.error('FATAL MIGRATION ERROR:');
    console.error(error instanceof Error ? error.message : error);
    console.error('================================================================');
    process.exit(1);
  }
}

// Execute runner when script is invoked directly
if (require.main === module) {
  // Load environment configuration for development/production CLI execution
  dotenv.config();
  void run();
}
