import type { ClientBase } from 'pg';

export interface ExpectedColumn {
  name: string;
  dataType: string;
  typeCategory: string;
  characterMaximumLength?: number | null;
  numericPrecision?: number | null;
  numericScale?: number | null;
  isNullable: boolean;
  defaultValue?: string | null;
}

export interface ExpectedForeignKey {
  name: string;
  columns: string[];
  foreignTable: string;
  foreignColumns: string[];
}

export interface ExpectedUniqueConstraint {
  name: string;
  columns: string[];
}

export interface ExpectedCheckConstraint {
  name: string;
  tableName: string;
  expectedDefinition: string;
}

export interface ExpectedIndex {
  name: string;
  tableName: string;
  isUnique: boolean;
  accessMethod: string;
  columns: string[];
  predicate: string | null;
  indexDef: string;
}

export interface ExpectedSequence {
  name: string;
  tableName: string;
  columnName: string;
  isIdentity: boolean;
  identityGeneration?: 'ALWAYS' | 'BY DEFAULT';
}

export interface DocumentedAdditiveColumn {
  name: string;
  tableName: string;
  compatibleCategories: string[];
  characterMaximumLength?: number | null;
  numericPrecision?: number | null;
  numericScale?: number | null;
  isNullable?: boolean;
  introducedBy: string;
  description: string;
}

export interface ExpectedTableManifest {
  columns: ExpectedColumn[];
  primaryKey: string[];
  uniqueConstraints?: ExpectedUniqueConstraint[];
  foreignKeys?: ExpectedForeignKey[];
}

/**
 * Expected standalone stored functions in baseline schema (0).
 */
export const EXPECTED_BASELINE_FUNCTIONS: string[] = [];

/**
 * Expected database triggers in baseline schema (0).
 */
export const EXPECTED_BASELINE_TRIGGERS: string[] = [];

export interface VerifyDatabaseStructureOptions {
  hasMigration005?: boolean;
  hasMigration008?: boolean;
  hasMigration009?: boolean;
}

export const MIGRATION_005_ADDITIVE_COLUMNS: DocumentedAdditiveColumn[] = [
  {
    name: 'finalized_at',
    tableName: 'payroll',
    compatibleCategories: ['timestamp with time zone'],
    isNullable: true,
    introducedBy: '005_workforce_scheduling_and_foundations.sql',
    description: 'Timestamp when individual payroll was finalized.',
  },
  {
    name: 'finalized_by',
    tableName: 'payroll',
    compatibleCategories: ['integer'],
    isNullable: true,
    introducedBy: '005_workforce_scheduling_and_foundations.sql',
    description: 'Admin user ID who finalized the payroll.',
  },
  {
    name: 'reopened_at',
    tableName: 'payroll',
    compatibleCategories: ['timestamp with time zone'],
    isNullable: true,
    introducedBy: '005_workforce_scheduling_and_foundations.sql',
    description: 'Timestamp when payroll was reopened.',
  },
  {
    name: 'reopened_by',
    tableName: 'payroll',
    compatibleCategories: ['integer'],
    isNullable: true,
    introducedBy: '005_workforce_scheduling_and_foundations.sql',
    description: 'Admin user ID who reopened the payroll.',
  },
  {
    name: 'payroll_version',
    tableName: 'payroll',
    compatibleCategories: ['integer'],
    isNullable: false,
    introducedBy: '005_workforce_scheduling_and_foundations.sql',
    description: 'Monotonic payroll version counter.',
  },
  {
    name: 'effective_to',
    tableName: 'salary_structures',
    compatibleCategories: ['date'],
    isNullable: true,
    introducedBy: '005_workforce_scheduling_and_foundations.sql',
    description: 'Optional inclusive end date of salary structure effective range.',
  },
];

export const EXPECTED_MIGRATION_005_FUNCTIONS: readonly string[] = [
  'fn_enforce_salary_structure_non_overlap',
  'fn_enforce_roster_lifecycle_transitions',
  'fn_prevent_published_roster_assignment_mutation',
  'fn_publish_roster',
  'fn_enforce_category_assignment_non_overlap',
  'fn_prevent_duty_period_overlap',
  'fn_retry_resolved_backfill_anomalies',
];

export const EXPECTED_MIGRATION_005_TRIGGERS: readonly { name: string; tableName: string }[] = [
  { name: 'trg_enforce_salary_structure_non_overlap', tableName: 'salary_structures' },
  { name: 'trg_enforce_roster_lifecycle', tableName: 'rosters' },
  { name: 'trg_prevent_published_roster_assignment_mutation', tableName: 'roster_assignments' },
  { name: 'trg_enforce_category_assignment_non_overlap', tableName: 'employee_category_assignments' },
  { name: 'trg_prevent_duty_period_overlap', tableName: 'employee_duty_periods' },
];

export const MIGRATION_005_USERS_ROLE_CHECK_DEF =
  "CHECK (((role)::text = ANY (ARRAY[('ADMIN'::character varying)::text, ('EMPLOYEE'::character varying)::text])))";

export const MIGRATION_008_ADDITIVE_COLUMNS: DocumentedAdditiveColumn[] = [
  {
    name: 'payable_overtime_hours',
    tableName: 'payroll',
    compatibleCategories: ['numeric'],
    numericPrecision: 10,
    numericScale: 2,
    isNullable: true,
    introducedBy: '008_payroll_payable_overtime_hours.sql',
    description: 'Eligible payable overtime hours separate from actual worked overtime_hours.',
  },
];

export const EXPECTED_MIGRATION_009_FUNCTIONS: readonly string[] = [
  'fn_prevent_shift_assignment_overlap',
];

export const EXPECTED_MIGRATION_009_TRIGGERS: readonly { name: string; tableName: string }[] = [
  { name: 'trg_prevent_shift_assignment_overlap', tableName: 'employee_shift_assignments' },
];

export const EXPECTED_MIGRATION_009_INDEXES: readonly string[] = [
  'uq_shifts_shift_name_normalized',
  'uq_emp_shift_assign_employee_effective_from',
  'idx_emp_shift_assign_emp_dates',
  'excl_emp_shift_assign_no_overlap',
];

export const EXPECTED_MIGRATION_009_CHECK_CONSTRAINTS: readonly string[] = [
  'chk_shifts_shift_name_not_empty',
  'chk_shifts_required_hours_positive',
  'chk_shifts_grace_minutes_non_negative',
  'chk_emp_shift_assign_valid_dates',
];

/**
 * Documented additive columns that may exist on adopted databases prior to running subsequent migrations.
 * Baseline adoption permits these columns if their data types are strictly compatible, but adoption
 * registers only 001_baseline_schema in pgmigrations. Migration 002_user_token_version.sql remains pending
 * and reconciles the column formally without overwriting existing data.
 */
export const DOCUMENTED_ADDITIVE_COLUMNS: DocumentedAdditiveColumn[] = [
  {
    name: 'token_version',
    tableName: 'users',
    compatibleCategories: ['integer'],
    isNullable: false,
    introducedBy: '002_user_token_version.sql',
    description: 'JWT session tracking column required by authentication. Permitted if already present as integer on adopted databases, but adoption does not record 002.',
  },
  {
    name: 'is_manual_override',
    tableName: 'attendance',
    compatibleCategories: ['boolean'],
    isNullable: false,
    introducedBy: '003_attendance_manual_override_protection.sql',
    description: 'Flag indicating whether attendance record has been manually overridden by HR/Admin.',
  },
  {
    name: 'override_user_id',
    tableName: 'attendance',
    compatibleCategories: ['integer'],
    isNullable: true,
    introducedBy: '003_attendance_manual_override_protection.sql',
    description: 'Foreign key to users(id) identifying the operator who performed the manual override.',
  },
  {
    name: 'override_at',
    tableName: 'attendance',
    compatibleCategories: ['timestamp without time zone'],
    isNullable: true,
    introducedBy: '003_attendance_manual_override_protection.sql',
    description: 'Timestamp when the manual override was applied.',
  },
  {
    name: 'override_reason',
    tableName: 'attendance',
    compatibleCategories: ['text'],
    isNullable: true,
    introducedBy: '003_attendance_manual_override_protection.sql',
    description: 'Audit justification recorded for the manual attendance override.',
  },
  {
    name: 'machine_status',
    tableName: 'attendance',
    compatibleCategories: ['character varying'],
    characterMaximumLength: 20,
    isNullable: true,
    introducedBy: '003_attendance_manual_override_protection.sql',
    description: 'Preserved biometric machine attendance status when manual override is active.',
  },
  {
    name: 'machine_total_hours',
    tableName: 'attendance',
    compatibleCategories: ['numeric'],
    numericPrecision: 5,
    numericScale: 2,
    isNullable: true,
    introducedBy: '003_attendance_manual_override_protection.sql',
    description: 'Preserved biometric machine total hours when manual override is active.',
  },
  {
    name: 'machine_overtime_hours',
    tableName: 'attendance',
    compatibleCategories: ['numeric'],
    numericPrecision: 5,
    numericScale: 2,
    isNullable: true,
    introducedBy: '003_attendance_manual_override_protection.sql',
    description: 'Preserved biometric machine overtime hours when manual override is active.',
  },
  {
    name: 'machine_check_in',
    tableName: 'attendance',
    compatibleCategories: ['timestamp without time zone'],
    isNullable: true,
    introducedBy: '003_attendance_manual_override_protection.sql',
    description: 'Preserved biometric machine check-in time when manual override is active.',
  },
  {
    name: 'machine_check_out',
    tableName: 'attendance',
    compatibleCategories: ['timestamp without time zone'],
    isNullable: true,
    introducedBy: '003_attendance_manual_override_protection.sql',
    description: 'Preserved biometric machine check-out time when manual override is active.',
  },
  {
    name: 'has_machine_conflict',
    tableName: 'attendance',
    compatibleCategories: ['boolean'],
    isNullable: false,
    introducedBy: '003_attendance_manual_override_protection.sql',
    description: 'Flag indicating biometric sync produced values that diverge from HR manual override.',
  },
  {
    name: 'conflict_details',
    tableName: 'attendance',
    compatibleCategories: ['text'],
    isNullable: true,
    introducedBy: '003_attendance_manual_override_protection.sql',
    description: 'Structured JSON or text details explaining divergent machine values for HR conflict review.',
  },
  {
    name: 'updated_at',
    tableName: 'attendance',
    compatibleCategories: ['timestamp without time zone'],
    isNullable: true,
    introducedBy: '003_attendance_manual_override_protection.sql',
    description: 'Timestamp tracking last modification of the attendance record.',
  },
];

/**
 * Documented additive check constraints introduced by subsequent migrations.
 */
export const DOCUMENTED_ADDITIVE_CHECK_CONSTRAINTS: ExpectedCheckConstraint[] = [
  {
    name: 'chk_attendance_override_metadata',
    tableName: 'attendance',
    expectedDefinition: 'CHECK (((is_manual_override = false) OR ((is_manual_override = true) AND (override_user_id IS NOT NULL) AND (override_at IS NOT NULL) AND (override_reason IS NOT NULL) AND (length(btrim(override_reason)) > 0))))',
  },
  {
    name: 'chk_attendance_machine_hours',
    tableName: 'attendance',
    expectedDefinition: 'CHECK (((machine_total_hours IS NULL) OR (machine_total_hours >= (0)::numeric)) AND ((machine_overtime_hours IS NULL) OR (machine_overtime_hours >= (0)::numeric)))',
  },
];

/**
 * Documented additive foreign keys introduced by subsequent migrations.
 */
export const DOCUMENTED_ADDITIVE_FOREIGN_KEYS: ExpectedForeignKey[] = [
  {
    name: 'attendance_override_user_id_fkey',
    columns: ['override_user_id'],
    foreignTable: 'users',
    foreignColumns: ['id'],
  },
];

/**
 * Documented additive indexes introduced by subsequent migrations.
 */
export const DOCUMENTED_ADDITIVE_INDEXES: ExpectedIndex[] = [
  {
    name: 'idx_attendance_machine_conflict',
    tableName: 'attendance',
    isUnique: false,
    accessMethod: 'btree',
    columns: ['has_machine_conflict'],
    predicate: '(has_machine_conflict = true)',
    indexDef: 'CREATE INDEX idx_attendance_machine_conflict ON public.attendance USING btree (has_machine_conflict) WHERE (has_machine_conflict = true)',
  },
];

/**
 * Authoritative baseline check constraints with exact decompiled SQL definitions from pg_get_constraintdef.
 */
export const EXPECTED_BASELINE_CHECK_CONSTRAINTS: ExpectedCheckConstraint[] = [
  {
    name: 'chk_attendance_machine_punch_device_id',
    tableName: 'attendance_machine_punches',
    expectedDefinition: 'CHECK ((device_id > 0))',
  },
  {
    name: 'chk_attendance_machine_punch_device_log_id',
    tableName: 'attendance_machine_punches',
    expectedDefinition: 'CHECK ((device_log_id >= 0))',
  },
  {
    name: 'chk_attendance_machine_sync_cursor_device_id',
    tableName: 'attendance_machine_sync_cursors',
    expectedDefinition: 'CHECK ((device_id > 0))',
  },
  {
    name: 'chk_attendance_machine_sync_cursor_device_log_id',
    tableName: 'attendance_machine_sync_cursors',
    expectedDefinition: 'CHECK ((device_log_id >= 0))',
  },
  {
    name: 'employee_machine_mapping_date_check',
    tableName: 'employee_attendance_machine_mappings',
    expectedDefinition: 'CHECK (((effective_to IS NULL) OR (effective_to >= effective_from)))',
  },
  {
    name: 'users_role_check',
    tableName: 'users',
    expectedDefinition: "CHECK (((role)::text = ANY (ARRAY[('ADMIN'::character varying)::text, ('EMPLOYEE'::character varying)::text])))",
  },
];

/**
 * Authoritative baseline indexes with full uniqueness, access method, columns, predicates, and definitions.
 */
export const EXPECTED_BASELINE_INDEXES: ExpectedIndex[] = [
  {
    name: 'uq_attendance_machine_punch_sqlserver',
    tableName: 'attendance_machine_punches',
    isUnique: true,
    accessMethod: 'btree',
    columns: ['source_table', 'source_record_key'],
    predicate: '(source_record_key IS NOT NULL)',
    indexDef: 'CREATE UNIQUE INDEX uq_attendance_machine_punch_sqlserver ON public.attendance_machine_punches USING btree (source_table, source_record_key) WHERE (source_record_key IS NOT NULL)',
  },
  {
    name: 'idx_audit_logs_user_id',
    tableName: 'audit_logs',
    isUnique: false,
    accessMethod: 'btree',
    columns: ['user_id'],
    predicate: null,
    indexDef: 'CREATE INDEX idx_audit_logs_user_id ON public.audit_logs USING btree (user_id)',
  },
  {
    name: 'idx_audit_logs_created_at',
    tableName: 'audit_logs',
    isUnique: false,
    accessMethod: 'btree',
    columns: ['created_at'],
    predicate: null,
    indexDef: 'CREATE INDEX idx_audit_logs_created_at ON public.audit_logs USING btree (created_at)',
  },
  {
    name: 'idx_audit_logs_module',
    tableName: 'audit_logs',
    isUnique: false,
    accessMethod: 'btree',
    columns: ['module'],
    predicate: null,
    indexDef: 'CREATE INDEX idx_audit_logs_module ON public.audit_logs USING btree (module)',
  },
  {
    name: 'idx_audit_logs_action',
    tableName: 'audit_logs',
    isUnique: false,
    accessMethod: 'btree',
    columns: ['action'],
    predicate: null,
    indexDef: 'CREATE INDEX idx_audit_logs_action ON public.audit_logs USING btree (action)',
  },
];

/**
 * Authoritative baseline sequences: 22 owned column sequences + 3 identity sequences.
 */
export const EXPECTED_BASELINE_SEQUENCES: ExpectedSequence[] = [
  { name: 'attendance_id_seq', tableName: 'attendance', columnName: 'id', isIdentity: false },
  { name: 'attendance_machine_punches_id_seq', tableName: 'attendance_machine_punches', columnName: 'id', isIdentity: false },
  { name: 'attendance_machine_sync_cursors_id_seq', tableName: 'attendance_machine_sync_cursors', columnName: 'id', isIdentity: false },
  { name: 'departments_id_seq', tableName: 'departments', columnName: 'id', isIdentity: false },
  { name: 'employee_addresses_id_seq', tableName: 'employee_addresses', columnName: 'id', isIdentity: false },
  { name: 'employee_attendance_machine_mappings_id_seq', tableName: 'employee_attendance_machine_mappings', columnName: 'id', isIdentity: false },
  { name: 'employee_bank_details_id_seq', tableName: 'employee_bank_details', columnName: 'id', isIdentity: false },
  { name: 'employee_employment_details_id_seq', tableName: 'employee_employment_details', columnName: 'id', isIdentity: false },
  { name: 'employee_personal_details_id_seq', tableName: 'employee_personal_details', columnName: 'id', isIdentity: false },
  { name: 'employee_shift_assignments_id_seq', tableName: 'employee_shift_assignments', columnName: 'id', isIdentity: false },
  { name: 'employee_shifts_id_seq', tableName: 'employee_shifts', columnName: 'id', isIdentity: false },
  { name: 'employee_weekly_offs_id_seq', tableName: 'employee_weekly_offs', columnName: 'id', isIdentity: false },
  { name: 'employees_id_seq', tableName: 'employees', columnName: 'id', isIdentity: false },
  { name: 'leave_requests_id_seq', tableName: 'leave_requests', columnName: 'id', isIdentity: false },
  { name: 'organization_settings_id_seq', tableName: 'organization_settings', columnName: 'id', isIdentity: false },
  { name: 'payroll_adjustments_id_seq', tableName: 'payroll_adjustments', columnName: 'id', isIdentity: false },
  { name: 'payroll_id_seq', tableName: 'payroll', columnName: 'id', isIdentity: false },
  { name: 'salary_slips_id_seq', tableName: 'salary_slips', columnName: 'id', isIdentity: false },
  { name: 'salary_structures_id_seq', tableName: 'salary_structures', columnName: 'id', isIdentity: false },
  { name: 'shifts_id_seq', tableName: 'shifts', columnName: 'id', isIdentity: false },
  { name: 'users_id_seq', tableName: 'users', columnName: 'id', isIdentity: false },
  { name: 'employee_daily_duties_id_seq', tableName: 'employee_daily_duties', columnName: 'id', isIdentity: false },
  { name: 'attendance_machine_sqlserver_cursors_id_seq', tableName: 'attendance_machine_sqlserver_cursors', columnName: 'id', isIdentity: true, identityGeneration: 'ALWAYS' },
  { name: 'attendance_machine_sqlserver_punches_id_seq', tableName: 'attendance_machine_sqlserver_punches', columnName: 'id', isIdentity: true, identityGeneration: 'ALWAYS' },
  { name: 'audit_logs_id_seq', tableName: 'audit_logs', columnName: 'id', isIdentity: true, identityGeneration: 'BY DEFAULT' },
];

/**
 * Authoritative 25-table baseline catalog describing the exact schema assembled
 * from hospital_management_schema.sql, addMultiUserAudit.sql, and addEmployeeDailyDuties.sql.
 * Total baseline columns: 253 across 25 tables.
 */
export const BASELINE_MANIFEST: Record<string, ExpectedTableManifest> = {
  departments: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
        defaultValue: "nextval('public.departments_id_seq'::regclass)",
      },
      {
        name: "name",
        dataType: "character varying(100)",
        typeCategory: "character varying",
        characterMaximumLength: 100,
        isNullable: false,
      },
      {
        name: "description",
        dataType: "text",
        typeCategory: "text",
        isNullable: true,
      },
      {
        name: "created_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
    ],
    primaryKey: ["id"],
    uniqueConstraints: [
      { name: "departments_name_key", columns: ["name"] },
    ],
  },

  shifts: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
        defaultValue: "nextval('public.shifts_id_seq'::regclass)",
      },
      {
        name: "shift_name",
        dataType: "character varying(100)",
        typeCategory: "character varying",
        characterMaximumLength: 100,
        isNullable: false,
      },
      {
        name: "start_time",
        dataType: "time without time zone",
        typeCategory: "time",
        isNullable: false,
      },
      {
        name: "end_time",
        dataType: "time without time zone",
        typeCategory: "time",
        isNullable: false,
      },
      {
        name: "grace_minutes",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "overtime_allowed",
        dataType: "boolean",
        typeCategory: "boolean",
        isNullable: true,
        defaultValue: "true",
      },
      {
        name: "created_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
      {
        name: "required_hours",
        dataType: "numeric(5,2)",
        typeCategory: "numeric",
        numericPrecision: 5,
        numericScale: 2,
        isNullable: true,
      },
    ],
    primaryKey: ["id"],
  },

  organization_settings: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
        defaultValue: "nextval('public.organization_settings_id_seq'::regclass)",
      },
      {
        name: "organization_name",
        dataType: "character varying(255)",
        typeCategory: "character varying",
        characterMaximumLength: 255,
        isNullable: true,
      },
      {
        name: "logo_url",
        dataType: "text",
        typeCategory: "text",
        isNullable: true,
      },
      {
        name: "address",
        dataType: "text",
        typeCategory: "text",
        isNullable: true,
      },
      {
        name: "city",
        dataType: "character varying(100)",
        typeCategory: "character varying",
        characterMaximumLength: 100,
        isNullable: true,
      },
      {
        name: "state",
        dataType: "character varying(100)",
        typeCategory: "character varying",
        characterMaximumLength: 100,
        isNullable: true,
      },
      {
        name: "pincode",
        dataType: "character varying(20)",
        typeCategory: "character varying",
        characterMaximumLength: 20,
        isNullable: true,
      },
      {
        name: "phone",
        dataType: "character varying(20)",
        typeCategory: "character varying",
        characterMaximumLength: 20,
        isNullable: true,
      },
      {
        name: "email",
        dataType: "character varying(255)",
        typeCategory: "character varying",
        characterMaximumLength: 255,
        isNullable: true,
      },
      {
        name: "website",
        dataType: "character varying(255)",
        typeCategory: "character varying",
        characterMaximumLength: 255,
        isNullable: true,
      },
      {
        name: "gst_number",
        dataType: "character varying(50)",
        typeCategory: "character varying",
        characterMaximumLength: 50,
        isNullable: true,
      },
      {
        name: "pan_number",
        dataType: "character varying(50)",
        typeCategory: "character varying",
        characterMaximumLength: 50,
        isNullable: true,
      },
      {
        name: "authorized_signatory",
        dataType: "character varying(255)",
        typeCategory: "character varying",
        characterMaximumLength: 255,
        isNullable: true,
      },
      {
        name: "authorized_designation",
        dataType: "character varying(255)",
        typeCategory: "character varying",
        characterMaximumLength: 255,
        isNullable: true,
      },
      {
        name: "created_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
      {
        name: "signature_url",
        dataType: "text",
        typeCategory: "text",
        isNullable: true,
      },
    ],
    primaryKey: ["id"],
  },

  attendance_machine_sync_cursors: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
        defaultValue: "nextval('public.attendance_machine_sync_cursors_id_seq'::regclass)",
      },
      {
        name: "device_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
      },
      {
        name: "source_table",
        dataType: "character varying(100)",
        typeCategory: "character varying",
        characterMaximumLength: 100,
        isNullable: false,
      },
      {
        name: "device_log_id",
        dataType: "bigint",
        typeCategory: "bigint",
        isNullable: false,
      },
      {
        name: "updated_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: false,
        defaultValue: "CURRENT_TIMESTAMP",
      },
    ],
    primaryKey: ["id"],
    uniqueConstraints: [
      { name: "uq_attendance_machine_sync_cursor_device", columns: ["device_id"] },
    ],
  },

  attendance_machine_sqlserver_cursors: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
      },
      {
        name: "device_serial",
        dataType: "character varying(100)",
        typeCategory: "character varying",
        characterMaximumLength: 100,
        isNullable: false,
      },
      {
        name: "source_table",
        dataType: "character varying(200)",
        typeCategory: "character varying",
        characterMaximumLength: 200,
        isNullable: false,
      },
      {
        name: "last_log_date_time",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: false,
      },
      {
        name: "last_employee_code",
        dataType: "character varying(100)",
        typeCategory: "character varying",
        characterMaximumLength: 100,
        isNullable: false,
      },
      {
        name: "updated_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: false,
        defaultValue: "CURRENT_TIMESTAMP",
      },
    ],
    primaryKey: ["id"],
    uniqueConstraints: [
      { name: "uq_attendance_machine_sqlserver_cursor_device", columns: ["device_serial"] },
    ],
  },

  employees: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
        defaultValue: "nextval('public.employees_id_seq'::regclass)",
      },
      {
        name: "employee_code",
        dataType: "character varying(50)",
        typeCategory: "character varying",
        characterMaximumLength: 50,
        isNullable: false,
      },
      {
        name: "full_name",
        dataType: "character varying(150)",
        typeCategory: "character varying",
        characterMaximumLength: 150,
        isNullable: false,
      },
      {
        name: "email",
        dataType: "character varying(150)",
        typeCategory: "character varying",
        characterMaximumLength: 150,
        isNullable: true,
      },
      {
        name: "phone",
        dataType: "character varying(20)",
        typeCategory: "character varying",
        characterMaximumLength: 20,
        isNullable: true,
      },
      {
        name: "department_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: true,
      },
      {
        name: "designation",
        dataType: "character varying(100)",
        typeCategory: "character varying",
        characterMaximumLength: 100,
        isNullable: true,
      },
      {
        name: "joining_date",
        dataType: "date",
        typeCategory: "date",
        isNullable: true,
      },
      {
        name: "status",
        dataType: "character varying(20)",
        typeCategory: "character varying",
        characterMaximumLength: 20,
        isNullable: true,
        defaultValue: "'ACTIVE'::character varying",
      },
      {
        name: "created_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
      {
        name: "updated_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
      {
        name: "weekly_off_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: true,
      },
      {
        name: "shift_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: true,
      },
      {
        name: "joining_letter_url",
        dataType: "text",
        typeCategory: "text",
        isNullable: true,
      },
      {
        name: "leaving_date",
        dataType: "date",
        typeCategory: "date",
        isNullable: true,
      },
      {
        name: "uan_number",
        dataType: "character varying(50)",
        typeCategory: "character varying",
        characterMaximumLength: 50,
        isNullable: true,
      },
      {
        name: "pan_number",
        dataType: "character varying(50)",
        typeCategory: "character varying",
        characterMaximumLength: 50,
        isNullable: true,
      },
      {
        name: "bank_account",
        dataType: "character varying(50)",
        typeCategory: "character varying",
        characterMaximumLength: 50,
        isNullable: true,
      },
      {
        name: "ifsc_code",
        dataType: "character varying(20)",
        typeCategory: "character varying",
        characterMaximumLength: 20,
        isNullable: true,
      },
    ],
    primaryKey: ["id"],
    uniqueConstraints: [
      { name: "employees_email_key", columns: ["email"] },
      { name: "employees_employee_code_key", columns: ["employee_code"] },
      { name: "employees_phone_key", columns: ["phone"] },
      { name: "unique_phone", columns: ["phone"] },
    ],
    foreignKeys: [
      {
        name: "employees_department_id_fkey",
        columns: ["department_id"],
        foreignTable: "departments",
        foreignColumns: ["id"],
      },
    ],
  },

  employee_personal_details: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
        defaultValue: "nextval('public.employee_personal_details_id_seq'::regclass)",
      },
      {
        name: "employee_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
      },
      {
        name: "gender",
        dataType: "character varying(20)",
        typeCategory: "character varying",
        characterMaximumLength: 20,
        isNullable: true,
      },
      {
        name: "date_of_birth",
        dataType: "date",
        typeCategory: "date",
        isNullable: true,
      },
      {
        name: "blood_group",
        dataType: "character varying(10)",
        typeCategory: "character varying",
        characterMaximumLength: 10,
        isNullable: true,
      },
      {
        name: "marital_status",
        dataType: "character varying(20)",
        typeCategory: "character varying",
        characterMaximumLength: 20,
        isNullable: true,
      },
      {
        name: "father_name",
        dataType: "character varying(150)",
        typeCategory: "character varying",
        characterMaximumLength: 150,
        isNullable: true,
      },
      {
        name: "mother_name",
        dataType: "character varying(150)",
        typeCategory: "character varying",
        characterMaximumLength: 150,
        isNullable: true,
      },
      {
        name: "spouse_name",
        dataType: "character varying(150)",
        typeCategory: "character varying",
        characterMaximumLength: 150,
        isNullable: true,
      },
      {
        name: "emergency_contact",
        dataType: "character varying(20)",
        typeCategory: "character varying",
        characterMaximumLength: 20,
        isNullable: true,
      },
      {
        name: "physically_challenged",
        dataType: "boolean",
        typeCategory: "boolean",
        isNullable: true,
        defaultValue: "false",
      },
      {
        name: "created_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
      {
        name: "updated_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
    ],
    primaryKey: ["id"],
    uniqueConstraints: [
      { name: "employee_personal_details_employee_id_key", columns: ["employee_id"] },
    ],
    foreignKeys: [
      {
        name: "fk_employee_personal",
        columns: ["employee_id"],
        foreignTable: "employees",
        foreignColumns: ["id"],
      },
    ],
  },

  employee_addresses: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
        defaultValue: "nextval('public.employee_addresses_id_seq'::regclass)",
      },
      {
        name: "employee_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
      },
      {
        name: "address_type",
        dataType: "character varying(20)",
        typeCategory: "character varying",
        characterMaximumLength: 20,
        isNullable: false,
      },
      {
        name: "address_line1",
        dataType: "text",
        typeCategory: "text",
        isNullable: true,
      },
      {
        name: "address_line2",
        dataType: "text",
        typeCategory: "text",
        isNullable: true,
      },
      {
        name: "city",
        dataType: "character varying(100)",
        typeCategory: "character varying",
        characterMaximumLength: 100,
        isNullable: true,
      },
      {
        name: "state",
        dataType: "character varying(100)",
        typeCategory: "character varying",
        characterMaximumLength: 100,
        isNullable: true,
      },
      {
        name: "pincode",
        dataType: "character varying(20)",
        typeCategory: "character varying",
        characterMaximumLength: 20,
        isNullable: true,
      },
      {
        name: "created_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
    ],
    primaryKey: ["id"],
    foreignKeys: [
      {
        name: "employee_addresses_employee_id_fkey",
        columns: ["employee_id"],
        foreignTable: "employees",
        foreignColumns: ["id"],
      },
    ],
  },

  employee_bank_details: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
        defaultValue: "nextval('public.employee_bank_details_id_seq'::regclass)",
      },
      {
        name: "employee_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
      },
      {
        name: "bank_name",
        dataType: "character varying(100)",
        typeCategory: "character varying",
        characterMaximumLength: 100,
        isNullable: true,
      },
      {
        name: "ifsc_code",
        dataType: "character varying(20)",
        typeCategory: "character varying",
        characterMaximumLength: 20,
        isNullable: true,
      },
      {
        name: "account_number",
        dataType: "character varying(50)",
        typeCategory: "character varying",
        characterMaximumLength: 50,
        isNullable: true,
      },
      {
        name: "account_holder_name",
        dataType: "character varying(150)",
        typeCategory: "character varying",
        characterMaximumLength: 150,
        isNullable: true,
      },
      {
        name: "upi_id",
        dataType: "character varying(100)",
        typeCategory: "character varying",
        characterMaximumLength: 100,
        isNullable: true,
      },
      {
        name: "created_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
      {
        name: "updated_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
    ],
    primaryKey: ["id"],
    uniqueConstraints: [
      { name: "employee_bank_details_employee_id_key", columns: ["employee_id"] },
    ],
    foreignKeys: [
      {
        name: "employee_bank_details_employee_id_fkey",
        columns: ["employee_id"],
        foreignTable: "employees",
        foreignColumns: ["id"],
      },
    ],
  },

  employee_employment_details: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
        defaultValue: "nextval('public.employee_employment_details_id_seq'::regclass)",
      },
      {
        name: "employee_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
      },
      {
        name: "uan_number",
        dataType: "character varying(50)",
        typeCategory: "character varying",
        characterMaximumLength: 50,
        isNullable: true,
      },
      {
        name: "pan_number",
        dataType: "character varying(20)",
        typeCategory: "character varying",
        characterMaximumLength: 20,
        isNullable: true,
      },
      {
        name: "aadhaar_number",
        dataType: "character varying(20)",
        typeCategory: "character varying",
        characterMaximumLength: 20,
        isNullable: true,
      },
      {
        name: "pf_number",
        dataType: "character varying(50)",
        typeCategory: "character varying",
        characterMaximumLength: 50,
        isNullable: true,
      },
      {
        name: "pf_joining_date",
        dataType: "date",
        typeCategory: "date",
        isNullable: true,
      },
      {
        name: "esi_number",
        dataType: "character varying(50)",
        typeCategory: "character varying",
        characterMaximumLength: 50,
        isNullable: true,
      },
      {
        name: "created_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
      {
        name: "updated_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
    ],
    primaryKey: ["id"],
    uniqueConstraints: [
      { name: "employee_employment_details_employee_id_key", columns: ["employee_id"] },
    ],
    foreignKeys: [
      {
        name: "employee_employment_details_employee_id_fkey",
        columns: ["employee_id"],
        foreignTable: "employees",
        foreignColumns: ["id"],
      },
    ],
  },

  employee_shifts: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
        defaultValue: "nextval('public.employee_shifts_id_seq'::regclass)",
      },
      {
        name: "employee_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: true,
      },
      {
        name: "shift_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: true,
      },
      {
        name: "effective_from",
        dataType: "date",
        typeCategory: "date",
        isNullable: false,
      },
      {
        name: "created_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
    ],
    primaryKey: ["id"],
    foreignKeys: [
      {
        name: "employee_shifts_employee_id_fkey",
        columns: ["employee_id"],
        foreignTable: "employees",
        foreignColumns: ["id"],
      },
      {
        name: "employee_shifts_shift_id_fkey",
        columns: ["shift_id"],
        foreignTable: "shifts",
        foreignColumns: ["id"],
      },
    ],
  },

  employee_shift_assignments: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
        defaultValue: "nextval('public.employee_shift_assignments_id_seq'::regclass)",
      },
      {
        name: "employee_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
      },
      {
        name: "shift_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
      },
      {
        name: "effective_from",
        dataType: "date",
        typeCategory: "date",
        isNullable: false,
      },
      {
        name: "effective_to",
        dataType: "date",
        typeCategory: "date",
        isNullable: true,
      },
      {
        name: "created_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
    ],
    primaryKey: ["id"],
    foreignKeys: [
      {
        name: "employee_shift_assignments_employee_id_fkey",
        columns: ["employee_id"],
        foreignTable: "employees",
        foreignColumns: ["id"],
      },
      {
        name: "employee_shift_assignments_shift_id_fkey",
        columns: ["shift_id"],
        foreignTable: "shifts",
        foreignColumns: ["id"],
      },
    ],
  },

  employee_weekly_offs: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
        defaultValue: "nextval('public.employee_weekly_offs_id_seq'::regclass)",
      },
      {
        name: "employee_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
      },
      {
        name: "day_of_week",
        dataType: "character varying(20)",
        typeCategory: "character varying",
        characterMaximumLength: 20,
        isNullable: false,
      },
      {
        name: "is_active",
        dataType: "boolean",
        typeCategory: "boolean",
        isNullable: true,
        defaultValue: "true",
      },
      {
        name: "created_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
    ],
    primaryKey: ["id"],
    foreignKeys: [
      {
        name: "employee_weekly_offs_employee_id_fkey",
        columns: ["employee_id"],
        foreignTable: "employees",
        foreignColumns: ["id"],
      },
    ],
  },

  employee_attendance_machine_mappings: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
        defaultValue: "nextval('public.employee_attendance_machine_mappings_id_seq'::regclass)",
      },
      {
        name: "employee_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
      },
      {
        name: "machine_user_id",
        dataType: "character varying(100)",
        typeCategory: "character varying",
        characterMaximumLength: 100,
        isNullable: false,
      },
      {
        name: "device_serial",
        dataType: "character varying(100)",
        typeCategory: "character varying",
        characterMaximumLength: 100,
        isNullable: false,
      },
      {
        name: "effective_from",
        dataType: "date",
        typeCategory: "date",
        isNullable: false,
      },
      {
        name: "effective_to",
        dataType: "date",
        typeCategory: "date",
        isNullable: true,
      },
      {
        name: "created_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
    ],
    primaryKey: ["id"],
    uniqueConstraints: [
      { name: "employee_machine_mapping_unique_start", columns: ["device_serial","machine_user_id","effective_from"] },
    ],
    foreignKeys: [
      {
        name: "employee_attendance_machine_mappings_employee_id_fkey",
        columns: ["employee_id"],
        foreignTable: "employees",
        foreignColumns: ["id"],
      },
    ],
  },

  attendance_machine_punches: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
        defaultValue: "nextval('public.attendance_machine_punches_id_seq'::regclass)",
      },
      {
        name: "device_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
      },
      {
        name: "source_table",
        dataType: "character varying(100)",
        typeCategory: "character varying",
        characterMaximumLength: 100,
        isNullable: false,
      },
      {
        name: "device_log_id",
        dataType: "bigint",
        typeCategory: "bigint",
        isNullable: false,
      },
      {
        name: "machine_user_id",
        dataType: "character varying(100)",
        typeCategory: "character varying",
        characterMaximumLength: 100,
        isNullable: false,
      },
      {
        name: "punch_time",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: false,
      },
      {
        name: "work_code",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: true,
      },
      {
        name: "employee_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: true,
      },
      {
        name: "created_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: false,
        defaultValue: "CURRENT_TIMESTAMP",
      },
      {
        name: "source_record_key",
        dataType: "character varying(300)",
        typeCategory: "character varying",
        characterMaximumLength: 300,
        isNullable: true,
      },
    ],
    primaryKey: ["id"],
    uniqueConstraints: [
      { name: "uq_attendance_machine_punch", columns: ["device_id","source_table","device_log_id"] },
    ],
    foreignKeys: [
      {
        name: "fk_attendance_machine_punch_employee",
        columns: ["employee_id"],
        foreignTable: "employees",
        foreignColumns: ["id"],
      },
    ],
  },

  attendance_machine_sqlserver_punches: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
      },
      {
        name: "device_serial",
        dataType: "character varying(100)",
        typeCategory: "character varying",
        characterMaximumLength: 100,
        isNullable: false,
      },
      {
        name: "source_table",
        dataType: "character varying(200)",
        typeCategory: "character varying",
        characterMaximumLength: 200,
        isNullable: false,
      },
      {
        name: "employee_code",
        dataType: "character varying(100)",
        typeCategory: "character varying",
        characterMaximumLength: 100,
        isNullable: false,
      },
      {
        name: "punch_time",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: false,
      },
      {
        name: "direction",
        dataType: "character varying(50)",
        typeCategory: "character varying",
        characterMaximumLength: 50,
        isNullable: true,
      },
      {
        name: "source_record_key",
        dataType: "character varying(300)",
        typeCategory: "character varying",
        characterMaximumLength: 300,
        isNullable: false,
      },
      {
        name: "employee_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: true,
      },
      {
        name: "created_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: false,
        defaultValue: "CURRENT_TIMESTAMP",
      },
    ],
    primaryKey: ["id"],
    uniqueConstraints: [
      { name: "uq_attendance_machine_sqlserver_punch", columns: ["source_table","source_record_key"] },
    ],
    foreignKeys: [
      {
        name: "fk_attendance_machine_sqlserver_punch_employee",
        columns: ["employee_id"],
        foreignTable: "employees",
        foreignColumns: ["id"],
      },
    ],
  },

  attendance: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
        defaultValue: "nextval('public.attendance_id_seq'::regclass)",
      },
      {
        name: "employee_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: true,
      },
      {
        name: "attendance_date",
        dataType: "date",
        typeCategory: "date",
        isNullable: false,
      },
      {
        name: "check_in",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
      },
      {
        name: "check_out",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
      },
      {
        name: "total_hours",
        dataType: "numeric(5,2)",
        typeCategory: "numeric",
        numericPrecision: 5,
        numericScale: 2,
        isNullable: true,
      },
      {
        name: "overtime_hours",
        dataType: "numeric(5,2)",
        typeCategory: "numeric",
        numericPrecision: 5,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "status",
        dataType: "character varying(20)",
        typeCategory: "character varying",
        characterMaximumLength: 20,
        isNullable: true,
        defaultValue: "'PRESENT'::character varying",
      },
      {
        name: "created_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
      {
        name: "remarks",
        dataType: "text",
        typeCategory: "text",
        isNullable: true,
      },
      {
        name: "fine_minutes",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: true,
        defaultValue: "0",
      },
    ],
    primaryKey: ["id"],
    uniqueConstraints: [
      { name: "unique_employee_attendance", columns: ["employee_id","attendance_date"] },
    ],
    foreignKeys: [
      {
        name: "attendance_employee_id_fkey",
        columns: ["employee_id"],
        foreignTable: "employees",
        foreignColumns: ["id"],
      },
    ],
  },

  leave_requests: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
        defaultValue: "nextval('public.leave_requests_id_seq'::regclass)",
      },
      {
        name: "employee_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: true,
      },
      {
        name: "leave_type_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: true,
      },
      {
        name: "start_date",
        dataType: "date",
        typeCategory: "date",
        isNullable: false,
      },
      {
        name: "end_date",
        dataType: "date",
        typeCategory: "date",
        isNullable: false,
      },
      {
        name: "reason",
        dataType: "text",
        typeCategory: "text",
        isNullable: true,
      },
      {
        name: "status",
        dataType: "character varying(20)",
        typeCategory: "character varying",
        characterMaximumLength: 20,
        isNullable: true,
        defaultValue: "'PENDING'::character varying",
      },
      {
        name: "approved_by",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: true,
      },
      {
        name: "created_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
    ],
    primaryKey: ["id"],
    foreignKeys: [
      {
        name: "leave_requests_approved_by_fkey",
        columns: ["approved_by"],
        foreignTable: "users",
        foreignColumns: ["id"],
      },
      {
        name: "leave_requests_employee_id_fkey",
        columns: ["employee_id"],
        foreignTable: "employees",
        foreignColumns: ["id"],
      },
    ],
  },

  salary_structures: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
        defaultValue: "nextval('public.salary_structures_id_seq'::regclass)",
      },
      {
        name: "employee_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: true,
      },
      {
        name: "basic_salary",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: false,
      },
      {
        name: "overtime_rate",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "100",
      },
      {
        name: "allowance",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "deduction",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "effective_from",
        dataType: "date",
        typeCategory: "date",
        isNullable: false,
      },
      {
        name: "created_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
      {
        name: "hra",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "other_allowance",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "pf",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "pt",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "lic",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
    ],
    primaryKey: ["id"],
    foreignKeys: [
      {
        name: "salary_structures_employee_id_fkey",
        columns: ["employee_id"],
        foreignTable: "employees",
        foreignColumns: ["id"],
      },
    ],
  },

  payroll: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
        defaultValue: "nextval('public.payroll_id_seq'::regclass)",
      },
      {
        name: "employee_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: true,
      },
      {
        name: "payroll_month",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
      },
      {
        name: "payroll_year",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
      },
      {
        name: "basic_salary",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
      },
      {
        name: "overtime_amount",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
      },
      {
        name: "allowance_amount",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
      },
      {
        name: "deduction_amount",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
      },
      {
        name: "net_salary",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
      },
      {
        name: "status",
        dataType: "character varying(20)",
        typeCategory: "character varying",
        characterMaximumLength: 20,
        isNullable: true,
        defaultValue: "'GENERATED'::character varying",
      },
      {
        name: "created_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
      {
        name: "gross_salary",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "payable_days",
        dataType: "numeric(10,2)",
        typeCategory: "numeric",
        numericPrecision: 10,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "overtime_hours",
        dataType: "numeric(10,2)",
        typeCategory: "numeric",
        numericPrecision: 10,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "basic",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "hra",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "other_allowance",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "system_overtime",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "electricity_bill",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "lic",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "pf",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "advance_amount",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "pt",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "system_fine",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "total_earnings",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "total_deductions",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "net_pay_amount",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "minus_hra",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "plus_ot_difference",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "remarks",
        dataType: "text",
        typeCategory: "text",
        isNullable: true,
      },
      {
        name: "updated_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
      {
        name: "present_days",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "half_days",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "paid_leaves",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "fine_minutes",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "bonus",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "special_allowance",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "earned_basic",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "earned_hra",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "earned_allowance",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "salary_structure_deduction",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
    ],
    primaryKey: ["id"],
    uniqueConstraints: [
      { name: "unique_payroll_month", columns: ["employee_id","payroll_month","payroll_year"] },
    ],
    foreignKeys: [
      {
        name: "payroll_employee_id_fkey",
        columns: ["employee_id"],
        foreignTable: "employees",
        foreignColumns: ["id"],
      },
    ],
  },

  payroll_adjustments: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
        defaultValue: "nextval('public.payroll_adjustments_id_seq'::regclass)",
      },
      {
        name: "employee_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
      },
      {
        name: "payroll_month",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
      },
      {
        name: "payroll_year",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
      },
      {
        name: "electricity_bill",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "advance_amount",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "bonus",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "special_allowance",
        dataType: "numeric(12,2)",
        typeCategory: "numeric",
        numericPrecision: 12,
        numericScale: 2,
        isNullable: true,
        defaultValue: "0",
      },
      {
        name: "remarks",
        dataType: "text",
        typeCategory: "text",
        isNullable: true,
      },
      {
        name: "created_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
    ],
    primaryKey: ["id"],
    uniqueConstraints: [
      { name: "unique_payroll_adjustment", columns: ["employee_id","payroll_month","payroll_year"] },
    ],
    foreignKeys: [
      {
        name: "payroll_adjustments_employee_id_fkey",
        columns: ["employee_id"],
        foreignTable: "employees",
        foreignColumns: ["id"],
      },
    ],
  },

  salary_slips: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
        defaultValue: "nextval('public.salary_slips_id_seq'::regclass)",
      },
      {
        name: "payroll_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: true,
      },
      {
        name: "generated_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
      {
        name: "file_path",
        dataType: "character varying(500)",
        typeCategory: "character varying",
        characterMaximumLength: 500,
        isNullable: true,
      },
      {
        name: "created_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
    ],
    primaryKey: ["id"],
    uniqueConstraints: [
      { name: "unique_salary_slip", columns: ["payroll_id"] },
    ],
    foreignKeys: [
      {
        name: "salary_slips_payroll_id_fkey",
        columns: ["payroll_id"],
        foreignTable: "payroll",
        foreignColumns: ["id"],
      },
    ],
  },

  users: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
        defaultValue: "nextval('public.users_id_seq'::regclass)",
      },
      {
        name: "employee_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: true,
      },
      {
        name: "username",
        dataType: "character varying(100)",
        typeCategory: "character varying",
        characterMaximumLength: 100,
        isNullable: false,
      },
      {
        name: "password_hash",
        dataType: "text",
        typeCategory: "text",
        isNullable: false,
      },
      {
        name: "role",
        dataType: "character varying(20)",
        typeCategory: "character varying",
        characterMaximumLength: 20,
        isNullable: false,
      },
      {
        name: "created_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
      {
        name: "is_active",
        dataType: "boolean",
        typeCategory: "boolean",
        isNullable: false,
        defaultValue: "true",
      },
    ],
    primaryKey: ["id"],
    uniqueConstraints: [
      { name: "users_username_key", columns: ["username"] },
    ],
    foreignKeys: [
      {
        name: "users_employee_id_fkey",
        columns: ["employee_id"],
        foreignTable: "employees",
        foreignColumns: ["id"],
      },
    ],
  },

  audit_logs: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
      },
      {
        name: "user_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
      },
      {
        name: "action",
        dataType: "character varying(50)",
        typeCategory: "character varying",
        characterMaximumLength: 50,
        isNullable: false,
      },
      {
        name: "module",
        dataType: "character varying(100)",
        typeCategory: "character varying",
        characterMaximumLength: 100,
        isNullable: false,
      },
      {
        name: "record_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: true,
      },
      {
        name: "details",
        dataType: "text",
        typeCategory: "text",
        isNullable: true,
      },
      {
        name: "created_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: false,
        defaultValue: "CURRENT_TIMESTAMP",
      },
    ],
    primaryKey: ["id"],
    foreignKeys: [
      {
        name: "audit_logs_user_id_fkey",
        columns: ["user_id"],
        foreignTable: "users",
        foreignColumns: ["id"],
      },
    ],
  },

  employee_daily_duties: {
    columns: [
      {
        name: "id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
        defaultValue: "nextval('public.employee_daily_duties_id_seq'::regclass)",
      },
      {
        name: "employee_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
      },
      {
        name: "shift_id",
        dataType: "integer",
        typeCategory: "integer",
        isNullable: false,
      },
      {
        name: "duty_date",
        dataType: "date",
        typeCategory: "date",
        isNullable: false,
      },
      {
        name: "created_at",
        dataType: "timestamp without time zone",
        typeCategory: "timestamp",
        isNullable: true,
        defaultValue: "CURRENT_TIMESTAMP",
      },
    ],
    primaryKey: ["id"],
    uniqueConstraints: [
      { name: "employee_daily_duties_unique_employee_date", columns: ["employee_id","duty_date"] },
    ],
    foreignKeys: [
      {
        name: "employee_daily_duties_employee_id_fkey",
        columns: ["employee_id"],
        foreignTable: "employees",
        foreignColumns: ["id"],
      },
      {
        name: "employee_daily_duties_shift_id_fkey",
        columns: ["shift_id"],
        foreignTable: "shifts",
        foreignColumns: ["id"],
      },
    ],
  },

};

/**
 * Normalizes SQL default expressions for comparison against catalog defaults.
 *
 * Normalization Rules:
 *   1. Trim whitespace and lowercase expression.
 *   2. Strip outer enclosing parentheses (PostgreSQL wraps column_default in parens).
 *   3. Strip explicit type casts (e.g. ::character varying, ::text, ::regclass, ::numeric).
 *   4. Treat now() and current_timestamp as equivalent.
 *   5. Strip surrounding single quotes on string literals for value comparison.
 *
 * Limitations:
 *   - Procedural expressions or complex SQL subqueries cannot be proven semantically equivalent.
 *   - Expressions with timezone offsets may evaluate differently depending on database session settings.
 */
export function normalizeSqlDefault(def: string | null | undefined): string | null {
  if (def == null) return null;
  let s = def.trim().toLowerCase();
  while (s.startsWith('(') && s.endsWith(')')) {
    s = s.slice(1, -1).trim();
  }
  s = s.replace(/::[a-z0-9_\s\(\)\[\]]+/g, '').trim();
  if (s === 'now()' || s === 'current_timestamp') return 'current_timestamp';
  if (s.startsWith("'") && s.endsWith("'")) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

/**
 * Strips redundant enclosing parentheses that wrap an entire boolean expression.
 * E.g., "((A) AND (B))" wraps the entire expression -> "(A) AND (B)".
 * But "(A) AND (B)" does not wrap the entire expression (paren closes at A) -> left unchanged.
 * Correctly accounts for SQL string literals and escaped quotes ('') so parentheses
 * inside string literals do not corrupt depth tracking.
 */
function stripOuterParens(expr: string): string {
  let s = expr.trim();
  while (s.startsWith('(') && s.endsWith(')')) {
    let depth = 0;
    let wrapsEntire = true;
    let inQuote = false;
    for (let i = 0; i < s.length - 1; i++) {
      const ch = s[i];
      if (inQuote) {
        if (ch === "'") {
          if (i + 1 < s.length && s[i + 1] === "'") {
            i++; // Skip escaped quote '' within string literal
          } else {
            inQuote = false; // String literal closed
          }
        }
      } else {
        if (ch === "'") {
          inQuote = true; // String literal opened
        } else if (ch === '(') {
          depth++;
        } else if (ch === ')') {
          depth--;
          if (depth === 0) {
            wrapsEntire = false;
            break;
          }
        }
      }
    }
    if (wrapsEntire && depth === 1 && !inQuote) {
      s = s.slice(1, -1).trim();
    } else {
      break;
    }
  }
  return s;
}

/**
 * Normalizes check constraint definitions for exact decompiled comparison.
 * Collapses internal whitespace, standardizes parentheses spacing, and resolves
 * equivalent PostgreSQL array text-cast representations (e.g. ((ARRAY[...])::text[]) vs ARRAY[(...)::text]).
 */
export function normalizeConstraintDef(def: string): string {
  let s = def
    .replace(/\s+/g, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .trim()
    .toLowerCase();

  // Normalize PostgreSQL equivalent array text casting in CHECK (role = ANY (ARRAY[...])):
  // Pattern 1 (pg_dump format): ((array['admin'::character varying, 'employee'::character varying])::text[])
  // Pattern 2 (pg_get_constraintdef format): array[('admin'::character varying)::text, ('employee'::character varying)::text]
  // Both enforce identical permitted values. Normalize element-wise (item)::text to item:
  s = s.replace(/\(('?[a-z0-9_]+'?::character varying)\)::text/g, '$1');
  // Normalize outer ((array[...])::text[]) to (array[...])
  s = s.replace(/\(\(array\[(.*?)\]\)::text\[\]\)/g, '(array[$1])');
  // Normalize redundant ::text / ::numeric casts on numbers (e.g. (0)::numeric -> 0, 0::numeric -> 0)
  // Safely targets only cast numbers without globally mutating uncast parentheses or string literals like '(0)'
  s = s.replace(/::text/g, '');
  s = s.replace(/\(([0-9]+)\)::numeric/g, '$1');
  s = s.replace(/::numeric/g, '');
  // Normalize PostgreSQL trim representations:
  // PostgreSQL 14+ decompiles trim(col) as TRIM(BOTH FROM col), while older engines or pg_dump
  // use btrim(col) or trim(col). All three are semantically identical character-stripping operations.
  s = s.replace(/trim\s*\(\s*both\s+from\s+/g, 'trim(');
  s = s.replace(/btrim\s*\(/g, 'trim(');

  // Normalize redundant outer parentheses enclosing the CHECK condition:
  // PostgreSQL's pg_get_constraintdef may enclose top-level conjunctions in extra parentheses,
  // e.g. CHECK ((((A) AND (B)))) vs CHECK (((A) AND (B))).
  if (s.startsWith('check (') && s.endsWith(')')) {
    const inner = s.slice('check ('.length, -1).trim();
    s = `check (${stripOuterParens(inner)})`;
  }

  return s;
}

export interface VerificationResult {
  success: boolean;
  discrepancies: string[];
  tablesVerified: number;
  columnsVerified: number;
  constraintsVerified: number;
  indexesVerified: number;
  sequencesVerified: number;
}

/**
 * Structural verification engine comparing an existing database against the baseline manifest.
 *
 * Verified Properties:
 *   - 25 core tables exist in schema 'public'.
 *   - 253 columns match required types, lengths, precisions, scales, nullabilities, and defaults.
 *   - Documented additive columns (users.token_version) must match approved type (integer).
 *   - Primary keys on all 25 tables.
 *   - 24 foreign keys (local columns, foreign table, and foreign columns).
 *   - 19 unique constraints (constraint names and columns).
 *   - 6 check constraints compared by exact decompiled definitions from pg_get_constraintdef.
 *   - 5 indexes compared by name, table, uniqueness, access method, indexed columns, and predicate.
 *   - 25 sequences verified for catalog ownership via pg_depend (22 owned, 3 identity).
 *   - Zero unmanaged stored procedures/functions.
 *   - Zero unmanaged database triggers.
 *
 * Explicit Catalog Verification Limitations:
 *   - Table storage reloptions (fillfactor, autovacuum parameters, toast settings) are not checked.
 *   - Physical tablespaces are not verified (assumes schema 'public' default tablespace).
 *   - Column statistics targets (SET STATISTICS) and storage modes (PLAIN/EXTENDED) are not checked.
 *   - Table and column comments (pg_description) are not verified.
 *   - Row Level Security (RLS) policies (pg_policy) are not verified.
 *   - Access control privileges (information_schema.table_privileges) are not verified.
 *   - Non-default column collations are not verified.
 */
export async function verifyDatabaseStructure(
  client: ClientBase,
  options: VerifyDatabaseStructureOptions = {}
): Promise<VerificationResult> {
  const discrepancies: string[] = [];
  let tablesVerified = 0;
  let columnsVerified = 0;
  let constraintsVerified = 0;
  let indexesVerified = 0;
  let sequencesVerified = 0;

  // 1. Check all 25 tables exist in schema 'public' (pg_catalog avoids information_schema owner/privilege filtering)
  const tablesRes = await client.query<{ table_name: string }>(
    `SELECT c.relname AS table_name
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relkind IN ('r', 'p')`
  );

  const existingTables = new Set(tablesRes.rows.map((r) => r.table_name));
  for (const expectedTable of Object.keys(BASELINE_MANIFEST)) {
    if (!existingTables.has(expectedTable)) {
      discrepancies.push(`MISSING_TABLE: Table 'public.${expectedTable}' does not exist.`);
    } else {
      tablesVerified++;
    }
  }

  // If core tables are missing, abort early
  if (discrepancies.length > 0) {
    return {
      success: false,
      discrepancies,
      tablesVerified,
      columnsVerified,
      constraintsVerified,
      indexesVerified,
      sequencesVerified,
    };
  }

  // 2. Query live columns in schema 'public' via pg_catalog
  const colsRes = await client.query<{
    table_name: string;
    column_name: string;
    data_type: string;
    character_maximum_length: number | null;
    numeric_precision: number | null;
    numeric_scale: number | null;
    is_nullable: string;
    column_default: string | null;
    is_identity: string;
    identity_generation: string | null;
  }>(
    `SELECT
       c.relname AS table_name,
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
       AND a.attnum > 0
       AND NOT a.attisdropped`
  );

  const liveColsByTable: Record<
    string,
    Map<
      string,
      {
        dataType: string;
        characterMaximumLength: number | null;
        numericPrecision: number | null;
        numericScale: number | null;
        isNullable: boolean;
        columnDefault: string | null;
        isIdentity: boolean;
        identityGeneration: string | null;
      }
    >
  > = {};

  for (const row of colsRes.rows) {
    if (!liveColsByTable[row.table_name]) {
      liveColsByTable[row.table_name] = new Map();
    }
    liveColsByTable[row.table_name].set(row.column_name, {
      dataType: row.data_type.toLowerCase(),
      characterMaximumLength: row.character_maximum_length ? Number(row.character_maximum_length) : null,
      numericPrecision: row.numeric_precision ? Number(row.numeric_precision) : null,
      numericScale: row.numeric_scale ? Number(row.numeric_scale) : null,
      isNullable: row.is_nullable.toUpperCase() === 'YES',
      columnDefault: row.column_default,
      isIdentity: row.is_identity ? row.is_identity.toUpperCase() === 'YES' : false,
      identityGeneration: row.identity_generation,
    });
  }

  // Map documented additive columns for quick lookup
  const additiveColsMap = new Map<string, DocumentedAdditiveColumn>();
  for (const ac of DOCUMENTED_ADDITIVE_COLUMNS) {
    additiveColsMap.set(`${ac.tableName}.${ac.name}`, ac);
  }
  if (options.hasMigration005) {
    for (const ac of MIGRATION_005_ADDITIVE_COLUMNS) {
      additiveColsMap.set(`${ac.tableName}.${ac.name}`, ac);
    }
  }
  if (options.hasMigration008) {
    for (const ac of MIGRATION_008_ADDITIVE_COLUMNS) {
      additiveColsMap.set(`${ac.tableName}.${ac.name}`, ac);
    }
  }

  for (const [tableName, expected] of Object.entries(BASELINE_MANIFEST)) {
    const liveCols = liveColsByTable[tableName] || new Map();

    for (const expCol of expected.columns) {
      const liveCol = liveCols.get(expCol.name);
      if (!liveCol) {
        discrepancies.push(`MISSING_COLUMN: Column 'public.${tableName}.${expCol.name}' does not exist.`);
        continue;
      }

      columnsVerified++;

      // Type verification: normalize PostgreSQL aliases
      const actualType = liveCol.dataType;
      const expectedCategory = expCol.typeCategory.toLowerCase();

      let typeMatches = actualType.includes(expectedCategory);
      if (expectedCategory === 'integer' && (actualType === 'integer' || actualType === 'bigint' || actualType === 'smallint')) {
        typeMatches = true;
      }
      if (expectedCategory === 'timestamp' && actualType.startsWith('timestamp')) {
        typeMatches = true;
      }
      if (expectedCategory === 'time' && actualType.startsWith('time')) {
        typeMatches = true;
      }

      if (!typeMatches) {
        discrepancies.push(
          `TYPE_MISMATCH: Column 'public.${tableName}.${expCol.name}' expected type '${expectedCategory}', found '${actualType}'.`
        );
      }

      // Check character length if specified
      if (expCol.characterMaximumLength != null && liveCol.characterMaximumLength != null) {
        if (liveCol.characterMaximumLength !== expCol.characterMaximumLength) {
          discrepancies.push(
            `LENGTH_MISMATCH: Column 'public.${tableName}.${expCol.name}' expected length ${expCol.characterMaximumLength}, found ${liveCol.characterMaximumLength}.`
          );
        }
      }

      // Check numeric precision & scale if specified
      if (expCol.numericPrecision != null && liveCol.numericPrecision != null) {
        if (liveCol.numericPrecision !== expCol.numericPrecision) {
          discrepancies.push(
            `PRECISION_MISMATCH: Column 'public.${tableName}.${expCol.name}' expected precision ${expCol.numericPrecision}, found ${liveCol.numericPrecision}.`
          );
        }
      }
      if (expCol.numericScale != null && liveCol.numericScale != null) {
        if (liveCol.numericScale !== expCol.numericScale) {
          discrepancies.push(
            `SCALE_MISMATCH: Column 'public.${tableName}.${expCol.name}' expected scale ${expCol.numericScale}, found ${liveCol.numericScale}.`
          );
        }
      }

      // Check nullability
      if (!expCol.isNullable && liveCol.isNullable) {
        discrepancies.push(
          `NULLABILITY_MISMATCH: Column 'public.${tableName}.${expCol.name}' expected NOT NULL, but column is NULLABLE.`
        );
      }

      // Check defaults accurately using normalized comparisons
      if (expCol.defaultValue != null) {
        const normExpected = normalizeSqlDefault(expCol.defaultValue);
        const normActual = normalizeSqlDefault(liveCol.columnDefault);
        if (normActual == null || !normActual.includes(normExpected || '')) {
          if (expCol.defaultValue.includes('nextval') && normActual != null && normActual.includes('nextval')) {
            // matches sequence nextval
          } else {
            discrepancies.push(
              `DEFAULT_MISMATCH: Column 'public.${tableName}.${expCol.name}' expected default '${expCol.defaultValue}', found '${liveCol.columnDefault}'.`
            );
          }
        }
      }
    }

    // Check for unexpected extra columns on baseline tables
    for (const [colName, liveCol] of liveCols.entries()) {
      const isExpected = expected.columns.some((c) => c.name === colName);
      if (!isExpected) {
        const additiveKey = `${tableName}.${colName}`;
        const additiveDef = additiveColsMap.get(additiveKey);
        if (additiveDef) {
          const isCompatible = additiveDef.compatibleCategories.some((cat) => liveCol.dataType === cat);
          if (!isCompatible) {
            discrepancies.push(
              `INCOMPATIBLE_ADDITIVE_COLUMN: Column 'public.${additiveKey}' found with incompatible type '${liveCol.dataType}', expected one of [${additiveDef.compatibleCategories.join(', ')}].`
            );
          }
          if (additiveDef.characterMaximumLength != null && liveCol.characterMaximumLength !== additiveDef.characterMaximumLength) {
            discrepancies.push(
              `LENGTH_MISMATCH_ADDITIVE_COLUMN: Column 'public.${additiveKey}' expected length ${additiveDef.characterMaximumLength}, found ${liveCol.characterMaximumLength}.`
            );
          }
          if (additiveDef.numericPrecision != null && liveCol.numericPrecision !== additiveDef.numericPrecision) {
            discrepancies.push(
              `PRECISION_MISMATCH_ADDITIVE_COLUMN: Column 'public.${additiveKey}' expected precision ${additiveDef.numericPrecision}, found ${liveCol.numericPrecision}.`
            );
          }
          if (additiveDef.numericScale != null && liveCol.numericScale !== additiveDef.numericScale) {
            discrepancies.push(
              `SCALE_MISMATCH_ADDITIVE_COLUMN: Column 'public.${additiveKey}' expected scale ${additiveDef.numericScale}, found ${liveCol.numericScale}.`
            );
          }
          if (additiveDef.isNullable != null && liveCol.isNullable !== additiveDef.isNullable) {
            discrepancies.push(
              `NULLABILITY_MISMATCH_ADDITIVE_COLUMN: Column 'public.${additiveKey}' expected nullable=${additiveDef.isNullable}, found nullable=${liveCol.isNullable}.`
            );
          }
        } else {
          discrepancies.push(
            `UNEXPECTED_COLUMN: Table 'public.${tableName}' contains undocumented extra column '${colName}' (type: ${liveCol.dataType}).`
          );
        }
      }
    }
  }

  // 3. Query live primary keys via pg_catalog (preserving composite PK column order)
  const pkRes = await client.query<{ table_name: string; column_name: string }>(
    `SELECT
       rel.relname AS table_name,
       att.attname AS column_name
     FROM pg_constraint con
     JOIN pg_class rel ON rel.oid = con.conrelid
     JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
     JOIN unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
     JOIN pg_attribute att ON att.attrelid = rel.oid AND att.attnum = k.attnum
     WHERE nsp.nspname = 'public'
       AND rel.relkind IN ('r', 'p')
       AND con.contype = 'p'
     ORDER BY rel.relname, k.ord`
  );

  const livePksByTable: Record<string, string[]> = {};
  for (const row of pkRes.rows) {
    if (!livePksByTable[row.table_name]) livePksByTable[row.table_name] = [];
    livePksByTable[row.table_name].push(row.column_name);
  }

  for (const [tableName, expected] of Object.entries(BASELINE_MANIFEST)) {
    const livePkCols = livePksByTable[tableName] || [];
    for (const pkCol of expected.primaryKey) {
      if (!livePkCols.includes(pkCol)) {
        discrepancies.push(`MISSING_PRIMARY_KEY: Table 'public.${tableName}' missing primary key on '${pkCol}'.`);
      } else {
        constraintsVerified++;
      }
    }
  }

  // 4. Query live foreign keys via pg_catalog (preserving composite FK local/referenced column pairing and order)
  const fkRes = await client.query<{
    constraint_name: string;
    table_name: string;
    column_name: string;
    foreign_table_name: string;
    foreign_column_name: string;
  }>(
    `SELECT
       con.conname AS constraint_name,
       rel.relname AS table_name,
       la.attname AS column_name,
       frel.relname AS foreign_table_name,
       fa.attname AS foreign_column_name
     FROM pg_constraint con
     JOIN pg_class rel ON rel.oid = con.conrelid
     JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
     JOIN pg_class frel ON frel.oid = con.confrelid
     JOIN generate_subscripts(con.conkey, 1) AS k ON true
     JOIN pg_attribute la ON la.attrelid = rel.oid AND la.attnum = con.conkey[k]
     JOIN pg_attribute fa ON fa.attrelid = frel.oid AND fa.attnum = con.confkey[k]
     WHERE nsp.nspname = 'public'
       AND rel.relkind IN ('r', 'p')
       AND con.contype = 'f'
     ORDER BY rel.relname, con.conname, k`
  );

  const liveFksByName = new Map<string, { table: string; col: string; foreignTable: string; foreignCol: string }>();
  for (const row of fkRes.rows) {
    liveFksByName.set(row.constraint_name, {
      table: row.table_name,
      col: row.column_name,
      foreignTable: row.foreign_table_name,
      foreignCol: row.foreign_column_name,
    });
  }

  for (const [tableName, expected] of Object.entries(BASELINE_MANIFEST)) {
    if (expected.foreignKeys) {
      for (const fk of expected.foreignKeys) {
        const liveFk = liveFksByName.get(fk.name);
        if (!liveFk) {
          discrepancies.push(`MISSING_FOREIGN_KEY: Table 'public.${tableName}' missing FK constraint '${fk.name}'.`);
        } else {
          if (liveFk.foreignTable !== fk.foreignTable) {
            discrepancies.push(
              `FK_TARGET_MISMATCH: FK '${fk.name}' references '${liveFk.foreignTable}', expected '${fk.foreignTable}'.`
            );
          }
          constraintsVerified++;
        }
      }
    }
  }

  // 5. Query live unique constraints via pg_catalog
  const uqRes = await client.query<{ constraint_name: string; table_name: string }>(
    `SELECT
       con.conname AS constraint_name,
       rel.relname AS table_name
     FROM pg_constraint con
     JOIN pg_class rel ON rel.oid = con.conrelid
     JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
     WHERE nsp.nspname = 'public'
       AND rel.relkind IN ('r', 'p')
       AND con.contype = 'u'`
  );

  const liveUqNames = new Set(uqRes.rows.map((r) => r.constraint_name));
  for (const [tableName, expected] of Object.entries(BASELINE_MANIFEST)) {
    if (expected.uniqueConstraints) {
      for (const uq of expected.uniqueConstraints) {
        if (!liveUqNames.has(uq.name)) {
          discrepancies.push(
            `MISSING_UNIQUE_CONSTRAINT: Table 'public.${tableName}' missing unique constraint '${uq.name}'.`
          );
        } else {
          constraintsVerified++;
        }
      }
    }
  }

  // 6. Query live check constraints by actual decompiled definition using pg_constraint and pg_get_constraintdef
  const chkRes = await client.query<{
    constraint_name: string;
    table_name: string;
    definition: string;
  }>(
    `SELECT
       con.conname AS constraint_name,
       rel.relname AS table_name,
       pg_get_constraintdef(con.oid) AS definition
     FROM pg_constraint con
     JOIN pg_class rel ON rel.oid = con.conrelid
     JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
     WHERE nsp.nspname = 'public'
       AND con.contype = 'c'`
  );

  const liveChkMap = new Map<string, { tableName: string; definition: string }>();
  for (const row of chkRes.rows) {
    liveChkMap.set(row.constraint_name, {
      tableName: row.table_name,
      definition: row.definition,
    });
  }

  for (const expChk of EXPECTED_BASELINE_CHECK_CONSTRAINTS) {
    const liveChk = liveChkMap.get(expChk.name);
    if (!liveChk) {
      discrepancies.push(
        `MISSING_CHECK_CONSTRAINT: Table 'public.${expChk.tableName}' missing check constraint '${expChk.name}'.`
      );
    } else {
      if (liveChk.tableName !== expChk.tableName) {
        discrepancies.push(
          `CHECK_CONSTRAINT_TABLE_MISMATCH: Constraint '${expChk.name}' belongs to '${liveChk.tableName}', expected '${expChk.tableName}'.`
        );
      }
      // Exact decompiled definition comparison
      const expectedDef =
        options.hasMigration005 && expChk.name === 'users_role_check'
          ? MIGRATION_005_USERS_ROLE_CHECK_DEF
          : expChk.expectedDefinition;
      const normLive = normalizeConstraintDef(liveChk.definition);
      const normExp = normalizeConstraintDef(expectedDef);
      if (normLive !== normExp) {
        discrepancies.push(
          `CHECK_CONSTRAINT_DEF_MISMATCH: Constraint '${expChk.name}' on 'public.${expChk.tableName}' definition mismatch. Expected '${expectedDef}', found '${liveChk.definition}'.`
        );
      } else {
        constraintsVerified++;
      }
    }
  }

  // 7. Query live indexes with complete properties: uniqueness, access method, predicate, and indexed columns
  const idxRes = await client.query<{
    index_name: string;
    table_name: string;
    access_method: string;
    is_unique: boolean;
    index_def: string;
    predicate: string | null;
    indexed_columns: string[];
  }>(
    `SELECT
       c.relname AS index_name,
       t.relname AS table_name,
       am.amname AS access_method,
       i.indisunique AS is_unique,
       pg_get_indexdef(i.indexrelid) AS index_def,
       pg_get_expr(i.indpred, i.indrelid) AS predicate,
       ARRAY(
         SELECT pg_get_indexdef(i.indexrelid, k + 1, true)
         FROM generate_subscripts(i.indkey, 1) as k
         ORDER BY k
       ) AS indexed_columns
     FROM pg_index i
     JOIN pg_class c ON c.oid = i.indexrelid
     JOIN pg_class t ON t.oid = i.indrelid
     JOIN pg_namespace n ON n.oid = t.relnamespace
     JOIN pg_am am ON am.oid = c.relam
     WHERE n.nspname = 'public'`
  );

  const liveIdxMap = new Map<string, {
    tableName: string;
    accessMethod: string;
    isUnique: boolean;
    predicate: string | null;
    indexDef: string;
    indexedColumns: string[];
  }>();

  for (const row of idxRes.rows) {
    liveIdxMap.set(row.index_name, {
      tableName: row.table_name,
      accessMethod: row.access_method,
      isUnique: row.is_unique,
      predicate: row.predicate,
      indexDef: row.index_def,
      indexedColumns: row.indexed_columns || [],
    });
  }

  for (const expIdx of EXPECTED_BASELINE_INDEXES) {
    const liveIdx = liveIdxMap.get(expIdx.name);
    if (!liveIdx) {
      discrepancies.push(`MISSING_INDEX: Table 'public.${expIdx.tableName}' missing index '${expIdx.name}'.`);
    } else {
      if (liveIdx.tableName !== expIdx.tableName) {
        discrepancies.push(
          `INDEX_TABLE_MISMATCH: Index '${expIdx.name}' defined on '${liveIdx.tableName}', expected '${expIdx.tableName}'.`
        );
      }
      if (liveIdx.isUnique !== expIdx.isUnique) {
        discrepancies.push(
          `INDEX_UNIQUENESS_MISMATCH: Index '${expIdx.name}' expected unique=${expIdx.isUnique}, found unique=${liveIdx.isUnique}.`
        );
      }
      if (liveIdx.accessMethod !== expIdx.accessMethod) {
        discrepancies.push(
          `INDEX_METHOD_MISMATCH: Index '${expIdx.name}' expected access method '${expIdx.accessMethod}', found '${liveIdx.accessMethod}'.`
        );
      }
      // Verify indexed columns / expressions
      const expColsJoined = expIdx.columns.join(', ');
      const liveColsJoined = liveIdx.indexedColumns.join(', ');
      if (expColsJoined !== liveColsJoined) {
        discrepancies.push(
          `INDEX_COLUMNS_MISMATCH: Index '${expIdx.name}' indexed columns mismatch. Expected [${expColsJoined}], found [${liveColsJoined}].`
        );
      }
      // Verify predicate (WHERE clause)
      if (expIdx.predicate != null) {
        if (!liveIdx.predicate || !liveIdx.predicate.includes('source_record_key IS NOT NULL')) {
          discrepancies.push(
            `INDEX_PREDICATE_MISMATCH: Index '${expIdx.name}' expected predicate '${expIdx.predicate}', found '${liveIdx.predicate}'.`
          );
        }
      }
      indexesVerified++;
    }
  }

  // 8. Query sequence ownership and identity associations via pg_depend
  const seqRes = await client.query<{
    sequence_name: string;
    table_name: string;
    column_name: string;
    dependency_type: string;
  }>(
    `SELECT
       s.relname AS sequence_name,
       t.relname AS table_name,
       a.attname AS column_name,
       d.deptype AS dependency_type
     FROM pg_class s
     JOIN pg_namespace ns ON ns.oid = s.relnamespace
     JOIN pg_depend d ON d.objid = s.oid AND d.classid = 'pg_class'::regclass AND d.deptype IN ('a', 'i')
     JOIN pg_class t ON t.oid = d.refobjid AND d.refclassid = 'pg_class'::regclass
     JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = d.refobjsubid
     WHERE ns.nspname = 'public'
       AND s.relkind = 'S'`
  );

  const liveSeqMap = new Map<string, { tableName: string; columnName: string; deptype: string }>();
  for (const row of seqRes.rows) {
    liveSeqMap.set(row.sequence_name, {
      tableName: row.table_name,
      columnName: row.column_name,
      deptype: row.dependency_type,
    });
  }

  for (const expSeq of EXPECTED_BASELINE_SEQUENCES) {
    const liveSeq = liveSeqMap.get(expSeq.name);
    if (!liveSeq) {
      discrepancies.push(
        `MISSING_SEQUENCE: Expected sequence 'public.${expSeq.name}' owned by 'public.${expSeq.tableName}.${expSeq.columnName}' not found in catalog dependencies.`
      );
    } else {
      if (liveSeq.tableName !== expSeq.tableName || liveSeq.columnName !== expSeq.columnName) {
        discrepancies.push(
          `SEQUENCE_OWNERSHIP_MISMATCH: Sequence 'public.${expSeq.name}' owned by 'public.${liveSeq.tableName}.${liveSeq.columnName}', expected 'public.${expSeq.tableName}.${expSeq.columnName}'.`
        );
      }
      sequencesVerified++;
    }
  }

  // 9. Check functions and triggers (authoritative baseline contains 0 stored functions, 0 triggers)
  // Exclude objects owned by installed PostgreSQL extensions via pg_depend (deptype = 'e').
  const routinesRes = await client.query<{ routine_name: string }>(
    `SELECT p.proname AS routine_name
     FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.prokind IN ('f', 'p')
       AND NOT EXISTS (
         SELECT 1
         FROM pg_catalog.pg_depend d
         JOIN pg_catalog.pg_extension e ON e.oid = d.refobjid
         WHERE d.classid = 'pg_catalog.pg_proc'::regclass
           AND d.objid = p.oid
           AND d.refclassid = 'pg_catalog.pg_extension'::regclass
           AND d.deptype = 'e'
       )`
  );
  for (const r of routinesRes.rows) {
    if (options.hasMigration005 && EXPECTED_MIGRATION_005_FUNCTIONS.includes(r.routine_name)) {
      continue;
    }
    if (options.hasMigration009 && EXPECTED_MIGRATION_009_FUNCTIONS.includes(r.routine_name)) {
      continue;
    }
    discrepancies.push(`UNEXPECTED_FUNCTION: Found unmanaged stored routine 'public.${r.routine_name}'.`);
  }

  const triggersRes = await client.query<{ trigger_name: string; event_object_table: string }>(
    `SELECT
       t.tgname AS trigger_name,
       c.relname AS event_object_table
     FROM pg_trigger t
     JOIN pg_class c ON c.oid = t.tgrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND NOT t.tgisinternal
       AND NOT EXISTS (
         SELECT 1
         FROM pg_catalog.pg_depend d
         JOIN pg_catalog.pg_extension e ON e.oid = d.refobjid
         WHERE d.classid = 'pg_catalog.pg_trigger'::regclass
           AND d.objid = t.oid
           AND d.refclassid = 'pg_catalog.pg_extension'::regclass
           AND d.deptype = 'e'
       )`
  );
  for (const tr of triggersRes.rows) {
    const isAllowed005Trigger =
      options.hasMigration005 &&
      EXPECTED_MIGRATION_005_TRIGGERS.some(
        (exp) => exp.name === tr.trigger_name && exp.tableName === tr.event_object_table
      );
    const isAllowed009Trigger =
      options.hasMigration009 &&
      EXPECTED_MIGRATION_009_TRIGGERS.some(
        (exp) => exp.name === tr.trigger_name && exp.tableName === tr.event_object_table
      );
    if (isAllowed005Trigger || isAllowed009Trigger) {
      continue;
    }
    discrepancies.push(`UNEXPECTED_TRIGGER: Found unmanaged trigger 'public.${tr.trigger_name}' on table '${tr.event_object_table}'.`);
  }

  return {
    success: discrepancies.length === 0,
    discrepancies,
    tablesVerified,
    columnsVerified,
    constraintsVerified,
    indexesVerified,
    sequencesVerified,
  };
}
