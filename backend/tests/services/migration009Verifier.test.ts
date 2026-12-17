import { describe, expect, it, vi } from "vitest";
import type { Client } from "pg";
import { verifyMigration009Schema } from "../../scripts/migrate";

interface MockCatalogState {
  notNullColsRows?: Array<{ attname: string; attnotnull: boolean }>;
  conRows?: Array<{
    table_name: string;
    conname: string;
    contype: string;
    convalidated: boolean;
    condef: string;
  }>;
  idxRows?: Array<{
    table_name: string;
    index_name: string;
    access_method: string;
    is_unique: boolean;
    is_valid: boolean;
    is_ready: boolean;
    predicate: string | null;
    key_columns: string[];
    include_columns: string[];
  }>;
  fnRows?: Array<{ proname: string; return_type: string; prosrc: string }>;
  trgRows?: Array<{
    trigger_name: string;
    table_name: string;
    tgenabled: string;
    tgtype: number;
    function_name: string;
  }>;
}

const BASE_CONSTRAINTS = [
  {
    table_name: "shifts",
    conname: "chk_shifts_shift_name_not_empty",
    contype: "c",
    convalidated: true,
    condef: "CHECK ((btrim((shift_name)::text) <> ''::text))",
  },
  {
    table_name: "shifts",
    conname: "chk_shifts_required_hours_positive",
    contype: "c",
    convalidated: true,
    condef: "CHECK ((required_hours > (0)::numeric))",
  },
  {
    table_name: "shifts",
    conname: "chk_shifts_grace_minutes_non_negative",
    contype: "c",
    convalidated: true,
    condef: "CHECK ((grace_minutes >= 0))",
  },
  {
    table_name: "employee_shift_assignments",
    conname: "chk_emp_shift_assign_valid_dates",
    contype: "c",
    convalidated: true,
    condef: "CHECK (((effective_to IS NULL) OR (effective_to >= effective_from)))",
  },
  {
    table_name: "employee_shift_assignments",
    conname: "uq_emp_shift_assign_employee_effective_from",
    contype: "u",
    convalidated: true,
    condef: "UNIQUE (employee_id, effective_from)",
  },
];

const BASE_INDEXES = [
  {
    table_name: "shifts",
    index_name: "uq_shifts_shift_name_normalized",
    access_method: "btree",
    is_unique: true,
    is_valid: true,
    is_ready: true,
    predicate: null,
    key_columns: ["lower(btrim((shift_name)::text))"],
    include_columns: [],
  },
  {
    table_name: "employee_shift_assignments",
    index_name: "uq_emp_shift_assign_employee_effective_from",
    access_method: "btree",
    is_unique: true,
    is_valid: true,
    is_ready: true,
    predicate: null,
    key_columns: ["employee_id", "effective_from"],
    include_columns: [],
  },
  {
    table_name: "employee_shift_assignments",
    index_name: "idx_emp_shift_assign_emp_dates",
    access_method: "btree",
    is_unique: false,
    is_valid: true,
    is_ready: true,
    predicate: null,
    key_columns: ["employee_id", "effective_from", "effective_to"],
    include_columns: [],
  },
];

const GIST_CONSTRAINT = {
  table_name: "employee_shift_assignments",
  conname: "excl_emp_shift_assign_no_overlap",
  contype: "x",
  convalidated: true,
  condef:
    "EXCLUDE USING gist (employee_id WITH =, daterange(effective_from, COALESCE(effective_to, 'infinity'::date), '[]'::text) WITH &&)",
};

const GIST_INDEX = {
  table_name: "employee_shift_assignments",
  index_name: "excl_emp_shift_assign_no_overlap",
  access_method: "gist",
  is_unique: false,
  is_valid: true,
  is_ready: true,
  predicate: null,
  key_columns: [
    "employee_id",
    "daterange(effective_from, COALESCE(effective_to, 'infinity'::date), '[]'::text)",
  ],
  include_columns: [],
};

const FALLBACK_FN = {
  proname: "fn_prevent_shift_assignment_overlap",
  return_type: "trigger",
  prosrc: "SELECT 1 FROM public.employee_shift_assignments esa ... ERRCODE = '23P01'",
};

const FALLBACK_TRG = {
  trigger_name: "trg_prevent_shift_assignment_overlap",
  table_name: "employee_shift_assignments",
  tgenabled: "O",
  tgtype: 23,
  function_name: "fn_prevent_shift_assignment_overlap",
};

function makeMockClient(state: MockCatalogState) {
  return {
    query: vi
      .fn()
      .mockResolvedValueOnce({
        rows: state.notNullColsRows ?? [
          { attname: "required_hours", attnotnull: true },
          { attname: "grace_minutes", attnotnull: true },
        ],
      })
      .mockResolvedValueOnce({ rows: state.conRows ?? [...BASE_CONSTRAINTS, GIST_CONSTRAINT] })
      .mockResolvedValueOnce({ rows: state.idxRows ?? [...BASE_INDEXES, GIST_INDEX] })
      .mockResolvedValueOnce({ rows: state.fnRows ?? [] })
      .mockResolvedValueOnce({ rows: state.trgRows ?? [] }),
  } as unknown as Client;
}

describe("Migration 009 structural verifier", () => {
  it("passes for valid GiST exclusion branch", async () => {
    const client = makeMockClient({});
    const errors: string[] = [];

    const ok = await verifyMigration009Schema(client, true, errors);
    expect(ok).toBe(true);
    expect(errors).toEqual([]);
  });

  it("passes for valid trigger fallback branch without requiring GiST exclusion", async () => {
    const client = makeMockClient({
      conRows: BASE_CONSTRAINTS,
      idxRows: BASE_INDEXES,
      fnRows: [FALLBACK_FN],
      trgRows: [FALLBACK_TRG],
    });
    const errors: string[] = [];

    const ok = await verifyMigration009Schema(client, true, errors);
    expect(ok).toBe(true);
    expect(errors).toEqual([]);
  });

  it("fails when shifts.required_hours is nullable", async () => {
    const client = makeMockClient({
      notNullColsRows: [
        { attname: "required_hours", attnotnull: false },
        { attname: "grace_minutes", attnotnull: true },
      ],
    });
    const errors: string[] = [];

    const ok = await verifyMigration009Schema(client, true, errors);
    expect(ok).toBe(false);
    expect(errors).toContain("Migration 009 requires 'public.shifts.required_hours' to be NOT NULL.");
  });

  it("fails when shifts.grace_minutes is nullable", async () => {
    const client = makeMockClient({
      notNullColsRows: [
        { attname: "required_hours", attnotnull: true },
        { attname: "grace_minutes", attnotnull: false },
      ],
    });
    const errors: string[] = [];

    const ok = await verifyMigration009Schema(client, true, errors);
    expect(ok).toBe(false);
    expect(errors).toContain("Migration 009 requires 'public.shifts.grace_minutes' to be NOT NULL.");
  });

  it("fails when required indexes are missing", async () => {
    const client = makeMockClient({
      idxRows: [BASE_INDEXES[0], GIST_INDEX],
    });
    const errors: string[] = [];

    const ok = await verifyMigration009Schema(client, true, errors);
    expect(ok).toBe(false);
    expect(errors.some((e) => e.includes("uq_emp_shift_assign_employee_effective_from"))).toBe(true);
    expect(errors.some((e) => e.includes("idx_emp_shift_assign_emp_dates"))).toBe(true);
  });

  it("fails when required check constraints are missing", async () => {
    const client = makeMockClient({
      conRows: [BASE_CONSTRAINTS[4], GIST_CONSTRAINT],
    });
    const errors: string[] = [];

    const ok = await verifyMigration009Schema(client, true, errors);
    expect(ok).toBe(false);
    expect(errors.some((e) => e.includes("chk_shifts_shift_name_not_empty"))).toBe(true);
    expect(errors.some((e) => e.includes("chk_shifts_required_hours_positive"))).toBe(true);
    expect(errors.some((e) => e.includes("chk_shifts_grace_minutes_non_negative"))).toBe(true);
    expect(errors.some((e) => e.includes("chk_emp_shift_assign_valid_dates"))).toBe(true);
  });

  it("fails when neither exclusion constraint nor trigger fallback is installed", async () => {
    const client = makeMockClient({
      conRows: BASE_CONSTRAINTS,
      idxRows: BASE_INDEXES,
      fnRows: [],
      trgRows: [],
    });
    const errors: string[] = [];

    const ok = await verifyMigration009Schema(client, true, errors);
    expect(ok).toBe(false);
    expect(errors[0]).toContain("missing overlap-prevention mechanism");
  });

  it("fails when trigger fallback is incomplete or invalid", async () => {
    const client = makeMockClient({
      conRows: BASE_CONSTRAINTS,
      idxRows: BASE_INDEXES,
      fnRows: [{ proname: "fn_prevent_shift_assignment_overlap", return_type: "void", prosrc: "SELECT 1;" }],
      trgRows: [{ ...FALLBACK_TRG, tgenabled: "D", tgtype: 7 }],
    });
    const errors: string[] = [];

    const ok = await verifyMigration009Schema(client, true, errors);
    expect(ok).toBe(false);
    expect(errors.some((e) => e.includes("expected return type 'trigger'"))).toBe(true);
    expect(errors.some((e) => e.includes("23P01"))).toBe(true);
    expect(errors.some((e) => e.includes("is disabled"))).toBe(true);
    expect(errors.some((e) => e.includes("BEFORE INSERT OR UPDATE FOR EACH ROW"))).toBe(true);
  });

  it("fails when trigger exists without its function", async () => {
    const client = makeMockClient({
      conRows: BASE_CONSTRAINTS,
      idxRows: BASE_INDEXES,
      fnRows: [],
      trgRows: [FALLBACK_TRG],
    });
    const errors: string[] = [];

    const ok = await verifyMigration009Schema(client, true, errors);
    expect(ok).toBe(false);
    expect(errors).toContain("Migration 009 trigger fallback missing function 'public.fn_prevent_shift_assignment_overlap'.");
  });

  it("fails when Migration 009 objects exist without 009 recorded in pgmigrations", async () => {
    const client = makeMockClient({});
    const errors: string[] = [];

    const ok = await verifyMigration009Schema(client, false, errors);
    expect(ok).toBe(false);
    expect(errors.some((e) => e.includes("migration 009 is not recorded in pgmigrations"))).toBe(true);
  });

  it("fails when a B-tree index is invalid or unready", async () => {
    const client = makeMockClient({
      idxRows: [{ ...BASE_INDEXES[0], is_valid: false, is_ready: false }, BASE_INDEXES[1], BASE_INDEXES[2], GIST_INDEX],
    });
    const errors: string[] = [];

    const ok = await verifyMigration009Schema(client, true, errors);
    expect(ok).toBe(false);
    expect(errors.some((e) => e.includes("uq_shifts_shift_name_normalized") && e.includes("not valid/ready"))).toBe(true);
  });

  it("fails when a B-tree index has the wrong access method", async () => {
    const client = makeMockClient({
      idxRows: [BASE_INDEXES[0], BASE_INDEXES[1], { ...BASE_INDEXES[2], access_method: "hash" }, GIST_INDEX],
    });
    const errors: string[] = [];

    const ok = await verifyMigration009Schema(client, true, errors);
    expect(ok).toBe(false);
    expect(errors.some((e) => e.includes("idx_emp_shift_assign_emp_dates") && e.includes("expected btree"))).toBe(true);
  });

  it("fails when a B-tree index has incorrect uniqueness", async () => {
    const client = makeMockClient({
      idxRows: [{ ...BASE_INDEXES[0], is_unique: false }, BASE_INDEXES[1], BASE_INDEXES[2], GIST_INDEX],
    });
    const errors: string[] = [];

    const ok = await verifyMigration009Schema(client, true, errors);
    expect(ok).toBe(false);
    expect(errors.some((e) => e.includes("uq_shifts_shift_name_normalized") && e.includes("unique=true"))).toBe(true);
  });

  it("fails when a B-tree index has incorrect indexed columns or column order", async () => {
    const client = makeMockClient({
      idxRows: [
        BASE_INDEXES[0],
        { ...BASE_INDEXES[1], key_columns: ["effective_from", "employee_id"] },
        BASE_INDEXES[2],
        GIST_INDEX,
      ],
    });
    const errors: string[] = [];

    const ok = await verifyMigration009Schema(client, true, errors);
    expect(ok).toBe(false);
    expect(errors.some((e) => e.includes("uq_emp_shift_assign_employee_effective_from") && e.includes("key columns mismatch"))).toBe(true);
  });

  it("fails when a B-tree index has an unexpected partial predicate", async () => {
    const client = makeMockClient({
      idxRows: [
        BASE_INDEXES[0],
        BASE_INDEXES[1],
        { ...BASE_INDEXES[2], predicate: "(effective_to IS NULL)" },
        GIST_INDEX,
      ],
    });
    const errors: string[] = [];

    const ok = await verifyMigration009Schema(client, true, errors);
    expect(ok).toBe(false);
    expect(errors.some((e) => e.includes("idx_emp_shift_assign_emp_dates") && e.includes("partial predicate"))).toBe(true);
  });

  it("fails when GiST exclusion constraint is missing or has an invalid backing index", async () => {
    const clientMissing = makeMockClient({
      idxRows: BASE_INDEXES,
    });
    const errorsMissing: string[] = [];
    expect(await verifyMigration009Schema(clientMissing, true, errorsMissing)).toBe(false);
    expect(errorsMissing.some((e) => e.includes("missing backing GiST index 'excl_emp_shift_assign_no_overlap'"))).toBe(true);

    const clientInvalid = makeMockClient({
      idxRows: [...BASE_INDEXES, { ...GIST_INDEX, access_method: "btree", is_valid: false }],
    });
    const errorsInvalid: string[] = [];
    expect(await verifyMigration009Schema(clientInvalid, true, errorsInvalid)).toBe(false);
    expect(errorsInvalid.some((e) => e.includes("excl_emp_shift_assign_no_overlap") && e.includes("not valid/ready"))).toBe(true);
    expect(errorsInvalid.some((e) => e.includes("expected access_method 'gist'"))).toBe(true);
  });

  it("fails when GiST exclusion constraint definition is invalid", async () => {
    const client = makeMockClient({
      conRows: [
        ...BASE_CONSTRAINTS,
        {
          ...GIST_CONSTRAINT,
          condef: "EXCLUDE USING gist (employee_id WITH =, daterange(effective_from, effective_to, '()'::text) WITH &&)",
        },
      ],
    });
    const errors: string[] = [];

    const ok = await verifyMigration009Schema(client, true, errors);
    expect(ok).toBe(false);
    expect(errors.some((e) => e.includes("excl_emp_shift_assign_no_overlap") && e.includes("definition mismatch"))).toBe(true);
  });

  it("fails when a Migration 009 constraint has convalidated = false", async () => {
    const client = makeMockClient({
      conRows: [
        { ...BASE_CONSTRAINTS[0], convalidated: false },
        ...BASE_CONSTRAINTS.slice(1),
        GIST_CONSTRAINT,
      ],
    });
    const errors: string[] = [];

    const ok = await verifyMigration009Schema(client, true, errors);
    expect(ok).toBe(false);
    expect(errors.some((e) => e.includes("chk_shifts_shift_name_not_empty") && e.includes("convalidated=false"))).toBe(true);
  });

  it("fails when a Migration 009 check constraint definition is incorrect", async () => {
    const client = makeMockClient({
      conRows: [
        BASE_CONSTRAINTS[0],
        { ...BASE_CONSTRAINTS[1], condef: "CHECK ((required_hours >= (0)::numeric))" },
        ...BASE_CONSTRAINTS.slice(2),
        GIST_CONSTRAINT,
      ],
    });
    const errors: string[] = [];

    const ok = await verifyMigration009Schema(client, true, errors);
    expect(ok).toBe(false);
    expect(errors.some((e) => e.includes("chk_shifts_required_hours_positive") && e.includes("definition mismatch"))).toBe(true);
  });

  it("fails when trigger fallback function exists without the trigger", async () => {
    const client = makeMockClient({
      conRows: BASE_CONSTRAINTS,
      idxRows: BASE_INDEXES,
      fnRows: [FALLBACK_FN],
      trgRows: [],
    });
    const errors: string[] = [];

    const ok = await verifyMigration009Schema(client, true, errors);
    expect(ok).toBe(false);
    expect(errors).toContain(
      "Migration 009 trigger fallback missing trigger 'trg_prevent_shift_assignment_overlap' on 'public.employee_shift_assignments'."
    );
  });

  it("passes for PostgreSQL catalog representation lower(btrim(shift_name::text)) and trim(both from ...) variants", async () => {
    for (const expr of [
      "lower(btrim(shift_name::text))",
      "lower(trim(both from shift_name::text))",
      "LOWER( BTRIM( (shift_name)::text ) )",
    ]) {
      const client = makeMockClient({
        idxRows: [{ ...BASE_INDEXES[0], key_columns: [expr] }, BASE_INDEXES[1], BASE_INDEXES[2], GIST_INDEX],
      });
      const errors: string[] = [];
      const ok = await verifyMigration009Schema(client, true, errors);
      expect(ok).toBe(true);
      expect(errors).toEqual([]);
    }
  });

  it("fails when uq_shifts_shift_name_normalized has a genuinely different expression", async () => {
    for (const expr of ["lower(shift_name)", "btrim(shift_name::text)", "lower(btrim(other_col::text))"]) {
      const client = makeMockClient({
        idxRows: [{ ...BASE_INDEXES[0], key_columns: [expr] }, BASE_INDEXES[1], BASE_INDEXES[2], GIST_INDEX],
      });
      const errors: string[] = [];
      const ok = await verifyMigration009Schema(client, true, errors);
      expect(ok).toBe(false);
      expect(errors.some((e) => e.includes("uq_shifts_shift_name_normalized") && e.includes("key columns mismatch"))).toBe(true);
    }
  });
});
