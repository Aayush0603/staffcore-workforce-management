import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import type { AuthRequest } from "../../src/middleware/auth.middleware";

interface CategoryRow {
  id: number;
  code: string;
  name: string;
  description: string | null;
  is_overtime_eligible: boolean;
  is_active: boolean;
}

interface AssignmentRow {
  id: number;
  employee_id: number;
  category_id: number;
  effective_from: string;
  effective_to: string | null;
  assigned_by: number;
}

const state = {
  dbCurrentDate: "2026-04-10",
  nextCategoryId: 1,
  nextAssignmentId: 1,
  categories: [] as CategoryRow[],
  assignments: [] as AssignmentRow[],
  employees: [{ id: 10, employee_code: "EMP10", full_name: "Staff One" }],
  executedSql: [] as string[],
  auditCalls: [] as unknown[][],
  failAudit: false,
  throwTriggerError: null as string | null,
};

let snapshot: {
  nextCategoryId: number;
  nextAssignmentId: number;
  categories: CategoryRow[];
  assignments: AssignmentRow[];
} | null = null;

const { mockClientQuery, mockPoolQuery, mockClientRelease, mockPoolConnect } = vi.hoisted(() => ({
  mockClientQuery: vi.fn(),
  mockPoolQuery: vi.fn(),
  mockClientRelease: vi.fn(),
  mockPoolConnect: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    connect: mockPoolConnect,
    query: mockPoolQuery,
  },
}));

const handleClientQuery = async (sql: string, params: unknown[] = []) => {
  const normalized = sql.replace(/\s+/g, " ").trim();
  state.executedSql.push(normalized);

  if (normalized === "BEGIN") {
    snapshot = {
      nextCategoryId: state.nextCategoryId,
      nextAssignmentId: state.nextAssignmentId,
      categories: state.categories.map((c) => ({ ...c })),
      assignments: state.assignments.map((a) => ({ ...a })),
    };
    return { rows: [], rowCount: 0 };
  }

  if (normalized === "COMMIT") {
    snapshot = null;
    return { rows: [], rowCount: 0 };
  }

  if (normalized === "ROLLBACK") {
    if (snapshot) {
      state.nextCategoryId = snapshot.nextCategoryId;
      state.nextAssignmentId = snapshot.nextAssignmentId;
      state.categories = snapshot.categories;
      state.assignments = snapshot.assignments;
      snapshot = null;
    }
    return { rows: [], rowCount: 0 };
  }

  if (normalized.startsWith("INSERT INTO employee_categories")) {
    const code = String(params[0]);
    if (state.categories.some((c) => c.code === code)) {
      const err = new Error("duplicate key value violates unique constraint") as Error & { code: string };
      err.code = "23505";
      throw err;
    }
    const row: CategoryRow = {
      id: state.nextCategoryId++,
      code,
      name: String(params[1]),
      description: params[2] === null ? null : String(params[2]),
      is_overtime_eligible: Boolean(params[3]),
      is_active: Boolean(params[4]),
    };
    state.categories.push(row);
    return { rows: [{ ...row }], rowCount: 1 };
  }

  if (normalized.includes("FROM employee_categories WHERE id = $1 FOR UPDATE")) {
    const id = Number(params[0]);
    const rows = state.categories.filter((c) => c.id === id).map((c) => ({ ...c }));
    return { rows, rowCount: rows.length };
  }

  if (normalized.startsWith("UPDATE employee_categories SET")) {
    const id = Number(params[params.length - 1]);
    const target = state.categories.find((c) => c.id === id);
    if (!target) return { rows: [], rowCount: 0 };
    if (normalized.includes("name = $1")) target.name = String(params[0]);
    if (normalized.includes("is_active = $")) {
      const idx = normalized.match(/is_active = \$(\d+)/)?.[1];
      if (idx) target.is_active = Boolean(params[Number(idx) - 1]);
    }
    return { rows: [{ ...target }], rowCount: 1 };
  }

  if (normalized.includes("FROM employees WHERE id = $1 FOR UPDATE")) {
    const empId = Number(params[0]);
    const rows = state.employees.filter((e) => e.id === empId).map((e) => ({ id: e.id }));
    return { rows, rowCount: rows.length };
  }

  if (normalized.includes("SELECT id, is_active FROM employee_categories WHERE id = $1")) {
    const catId = Number(params[0]);
    const rows = state.categories.filter((c) => c.id === catId).map((c) => ({ id: c.id, is_active: c.is_active }));
    return { rows, rowCount: rows.length };
  }

  if (normalized.includes("SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date::text AS current_date")) {
    return { rows: [{ current_date: state.dbCurrentDate }], rowCount: 1 };
  }

  if (normalized.includes("FROM employee_category_assignments WHERE employee_id = $1 ORDER BY effective_from ASC")) {
    const empId = Number(params[0]);
    const rows = state.assignments
      .filter((a) => a.employee_id === empId)
      .sort((a, b) => a.effective_from.localeCompare(b.effective_from) || a.id - b.id)
      .map((a) => ({ ...a }));
    return { rows, rowCount: rows.length };
  }

  if (normalized.startsWith("UPDATE employee_category_assignments SET effective_to = $1::date WHERE id = $2")) {
    if (state.throwTriggerError) {
      const err = new Error(state.throwTriggerError) as Error & { code: string };
      err.code = "23514";
      throw err;
    }
    const newEnd = String(params[0]);
    const id = Number(params[1]);
    const target = state.assignments.find((a) => a.id === id);
    if (target) target.effective_to = newEnd;
    return { rows: [], rowCount: target ? 1 : 0 };
  }

  if (normalized.startsWith("INSERT INTO employee_category_assignments")) {
    if (state.throwTriggerError) {
      const err = new Error(state.throwTriggerError) as Error & { code: string };
      err.code = "23514";
      throw err;
    }
    const row: AssignmentRow = {
      id: state.nextAssignmentId++,
      employee_id: Number(params[0]),
      category_id: Number(params[1]),
      effective_from: String(params[2]),
      effective_to: params[3] ? String(params[3]) : null,
      assigned_by: Number(params[4]),
    };
    state.assignments.push(row);
    return { rows: [{ ...row }], rowCount: 1 };
  }

  if (normalized.startsWith("INSERT INTO audit_logs")) {
    if (state.failAudit) {
      throw new Error("Audit insert failed");
    }
    state.auditCalls.push(params);
    return { rows: [], rowCount: 1 };
  }

  throw new Error(`Unexpected client SQL: ${normalized}`);
};

import fs from "fs";
import path from "path";
import {
  assignEmployeeCategory,
  createEmployeeCategory,
  getEmployeeCategories,
  getEmployeeCategoryAssignments,
  getHospitalTodayIsoDate,
  getUnassignedEmployees,
  normalizeIsoDateString,
  updateEmployeeCategory,
} from "../../src/controllers/employeeCategory.controller";

function makeReqRes(
  body: unknown = {},
  params: Record<string, string> = {},
  query: Record<string, string> = {},
  user: { id: number; role: string } | null = { id: 1, role: "ADMIN" }
) {
  const req = {
    body,
    params,
    query,
    user: user === null ? undefined : user,
  } as unknown as AuthRequest;
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  } as unknown as Response;
  return { req, res };
}

describe("Employee Category Controller", () => {
  beforeEach(() => {
    state.dbCurrentDate = "2026-04-10";
    state.nextCategoryId = 1;
    state.nextAssignmentId = 1;
    state.categories = [];
    state.assignments = [];
    state.executedSql = [];
    state.auditCalls = [];
    state.failAudit = false;
    state.throwTriggerError = null;
    snapshot = null;
    vi.clearAllMocks();
    mockClientQuery.mockImplementation(handleClientQuery);
    mockPoolConnect.mockResolvedValue({
      query: mockClientQuery,
      release: mockClientRelease,
    });
  });

  it("creates category with audit log and rejects duplicate code with 409", async () => {
    const c1 = makeReqRes({
      code: "TECH_OT",
      name: "OT Eligible Technician",
      description: "Technicians eligible for overtime",
      is_overtime_eligible: true,
    });
    await createEmployeeCategory(c1.req as Request, c1.res);
    expect(c1.res.status).toHaveBeenCalledWith(201);
    expect(state.auditCalls[0][1]).toBe("CREATE");
    expect(state.auditCalls[0][2]).toBe("EMPLOYEE_CATEGORIES");

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const dup = makeReqRes({
        code: "TECH_OT",
        name: "Duplicate",
        is_overtime_eligible: false,
      });
      await createEmployeeCategory(dup.req as Request, dup.res);
      expect(dup.res.status).toHaveBeenCalledWith(409);
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it("updates name/deactivates category, rejects is_overtime_eligible changes on existing category, and audits", async () => {
    state.categories.push({
      id: 1,
      code: "STAFF",
      name: "General Staff",
      description: null,
      is_overtime_eligible: false,
      is_active: true,
    });

    const bad = makeReqRes({ is_overtime_eligible: true }, { id: "1" });
    await updateEmployeeCategory(bad.req as Request, bad.res);
    expect(bad.res.status).toHaveBeenCalledWith(400);
    expect(mockPoolConnect).not.toHaveBeenCalled();

    const ok = makeReqRes({ name: "General Staff (Archived)", is_active: false }, { id: "1" });
    await updateEmployeeCategory(ok.req as Request, ok.res);
    expect(ok.res.status).toHaveBeenCalledWith(200);
    expect(state.auditCalls[0][1]).toBe("DEACTIVATE");
  });

  it("lists categories with active_only filter, unassigned employees, and grouped assignments", async () => {
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ total: 1 }] })
      .mockResolvedValueOnce({ rows: [{ id: 1, code: "TECH", is_active: true }] });
    const list = makeReqRes({}, {}, { active_only: "true" });
    await getEmployeeCategories(list.req as Request, list.res);
    expect(list.res.status).toHaveBeenCalledWith(200);

    mockPoolQuery.mockResolvedValueOnce({ rows: [{ employee_id: 10, full_name: "Staff One" }] });
    const unassigned = makeReqRes();
    await getUnassignedEmployees(unassigned.req as Request, unassigned.res);
    expect(unassigned.res.status).toHaveBeenCalledWith(200);

    mockPoolQuery.mockResolvedValueOnce({
      rows: [
        { id: 3, effective_from: "2026-05-01", effective_to: null, current_date: "2026-04-10" },
        { id: 2, effective_from: "2026-04-01", effective_to: "2026-04-30", current_date: "2026-04-10" },
        { id: 1, effective_from: "2026-01-01", effective_to: "2026-03-31", current_date: "2026-04-10" },
      ],
    });
    const hist = makeReqRes({}, { employeeId: "10" });
    await getEmployeeCategoryAssignments(hist.req as Request, hist.res);
    expect(hist.res.status).toHaveBeenCalledWith(200);
    const payload = (hist.res.json as ReturnType<typeof vi.fn>).mock.calls[0][0].data;
    expect(payload.current.id).toBe(2);
    expect(payload.future.map((r: { id: number }) => r.id)).toEqual([3]);
    expect(payload.historical.map((r: { id: number }) => r.id)).toEqual([1]);
  });

  it("rejects missing/inactive categories, invalid dates, and backdated assignments (< CURRENT_DATE)", async () => {
    state.categories.push({
      id: 2,
      code: "OLD",
      name: "Old",
      description: null,
      is_overtime_eligible: false,
      is_active: false,
    });

    const badDate = makeReqRes({ employee_id: 10, category_id: 2, effective_from: "2026-02-30" });
    await assignEmployeeCategory(badDate.req as Request, badDate.res);
    expect(badDate.res.status).toHaveBeenCalledWith(400);
    expect(mockPoolConnect).not.toHaveBeenCalled();

    const inactive = makeReqRes({ employee_id: 10, category_id: 2, effective_from: "2026-04-15" });
    await assignEmployeeCategory(inactive.req as Request, inactive.res);
    expect(inactive.res.status).toHaveBeenCalledWith(400);

    state.categories.push({
      id: 3,
      code: "ACTIVE",
      name: "Active",
      description: null,
      is_overtime_eligible: true,
      is_active: true,
    });
    const backdated = makeReqRes({ employee_id: 10, category_id: 3, effective_from: "2026-04-01" });
    await assignEmployeeCategory(backdated.req as Request, backdated.res);
    expect(backdated.res.status).toHaveBeenCalledWith(400);
  });

  it("assigns category on arbitrary calendar date with authenticated assigned_by, caps previous/future intervals, and rejects duplicates/overlaps", async () => {
    state.categories.push({
      id: 1,
      code: "CAT1",
      name: "Cat 1",
      description: null,
      is_overtime_eligible: true,
      is_active: true,
    });

    // Current active assignment starting 2026-04-10 (ignores body.assigned_by = 999)
    const a1 = makeReqRes({
      employee_id: 10,
      category_id: 1,
      effective_from: "2026-04-10",
      assigned_by: 999,
    });
    await assignEmployeeCategory(a1.req as Request, a1.res);
    expect(a1.res.status).toHaveBeenCalledWith(201);
    expect(state.assignments[0].assigned_by).toBe(1);

    // Future assignment starting 2026-05-15 caps first assignment to 2026-05-14
    const a2 = makeReqRes({ employee_id: 10, category_id: 1, effective_from: "2026-05-15" });
    await assignEmployeeCategory(a2.req as Request, a2.res);
    expect(a2.res.status).toHaveBeenCalledWith(201);
    expect(state.assignments[0].effective_to).toBe("2026-05-14");

    // Intermediate future assignment on 2026-04-20 caps a1 to 2026-04-19 and sets a3.effective_to = 2026-05-14
    const a3 = makeReqRes({ employee_id: 10, category_id: 1, effective_from: "2026-04-20" });
    await assignEmployeeCategory(a3.req as Request, a3.res);
    expect(a3.res.status).toHaveBeenCalledWith(201);
    expect(state.assignments[0].effective_to).toBe("2026-04-19");
    expect(state.assignments[2].effective_to).toBe("2026-05-14");

    // Duplicate effective_from rejected with 409
    const dup = makeReqRes({ employee_id: 10, category_id: 1, effective_from: "2026-04-20" });
    await assignEmployeeCategory(dup.req as Request, dup.res);
    expect(dup.res.status).toHaveBeenCalledWith(409);

    // Explicit effective_to overlapping next assignment rejected with 409
    const overlap = makeReqRes({
      employee_id: 10,
      category_id: 1,
      effective_from: "2026-04-25",
      effective_to: "2026-05-20",
    });
    await assignEmployeeCategory(overlap.req as Request, overlap.res);
    expect(overlap.res.status).toHaveBeenCalledWith(409);
  });

  it("handles CATEGORY_ASSIGNMENT_IMMUTABLE trigger error (23514) with 409 and rolls back on audit failure", async () => {
    state.categories.push({
      id: 1,
      code: "CAT1",
      name: "Cat 1",
      description: null,
      is_overtime_eligible: true,
      is_active: true,
    });

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      state.throwTriggerError = "CATEGORY_ASSIGNMENT_IMMUTABLE: Historical category assignment 1 ended";
      const immut = makeReqRes({ employee_id: 10, category_id: 1, effective_from: "2026-04-15" });
      await assignEmployeeCategory(immut.req as Request, immut.res);
      expect(immut.res.status).toHaveBeenCalledWith(409);

      state.throwTriggerError = null;
      state.failAudit = true;
      const failAudit = makeReqRes({ employee_id: 10, category_id: 1, effective_from: "2026-04-15" });
      await assignEmployeeCategory(failAudit.req as Request, failAudit.res);
      expect(failAudit.res.status).toHaveBeenCalledWith(500);
      expect(state.assignments).toHaveLength(0);
      expect(mockClientRelease).toHaveBeenCalled();
    } finally {
      consoleSpy.mockRestore();
    }
  });
});

describe("Phase 3F.13 Asia/Kolkata date semantics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.dbCurrentDate = "2026-12-11";
    state.nextCategoryId = 1;
    state.nextAssignmentId = 1;
    state.categories = [
      {
        id: 1,
        code: "CAT_IST",
        name: "IST Category",
        description: null,
        is_overtime_eligible: true,
        is_active: true,
      },
    ];
    state.assignments = [];
    state.executedSql = [];
    state.auditCalls = [];
    state.failAudit = false;
    state.throwTriggerError = null;
    mockClientQuery.mockImplementation(handleClientQuery);
    mockPoolConnect.mockResolvedValue({
      query: mockClientQuery,
      release: mockClientRelease,
    });
  });

  it("formats IST boundary timestamps (00:00, 05:29:59, 05:30, 05:31 IST) to Asia/Kolkata date", () => {
    const boundaries = [
      { label: "00:00:00 IST", utc: "2026-12-10T18:30:00.000Z", expected: "2026-12-11" },
      { label: "05:29:59 IST", utc: "2026-12-10T23:59:59.000Z", expected: "2026-12-11" },
      { label: "05:30:00 IST", utc: "2026-12-11T00:00:00.000Z", expected: "2026-12-11" },
      { label: "05:31:00 IST", utc: "2026-12-11T00:01:00.000Z", expected: "2026-12-11" },
    ];

    for (const b of boundaries) {
      const dt = new Date(b.utc);
      expect(getHospitalTodayIsoDate(dt), b.label).toBe(b.expected);
      expect(normalizeIsoDateString(dt), b.label).toBe(b.expected);
    }
  });

  it("preserves date-only YYYY-MM-DD strings without timezone shifting", () => {
    expect(normalizeIsoDateString("2026-12-11")).toBe("2026-12-11");
    expect(normalizeIsoDateString(" 2026-12-11 ")).toBe("2026-12-11");
    expect(normalizeIsoDateString(null)).toBeNull();
    expect(normalizeIsoDateString(undefined)).toBeNull();
  });

  it("uses Asia/Kolkata SQL date in getEmployeeCategoryAssignments and classifies today as current", async () => {
    mockPoolQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 3,
          employee_id: 10,
          category_id: 1,
          effective_from: "2026-12-12",
          effective_to: null,
          assigned_by: 1,
          created_at: "2026-12-10T19:00:00Z",
          category_code: "CAT_IST",
          category_name: "IST Category",
          is_overtime_eligible: true,
          category_is_active: true,
          current_date: "2026-12-11",
        },
        {
          id: 2,
          employee_id: 10,
          category_id: 1,
          effective_from: "2026-12-11",
          effective_to: "2026-12-11",
          assigned_by: 1,
          created_at: "2026-12-10T18:35:00Z",
          category_code: "CAT_IST",
          category_name: "IST Category",
          is_overtime_eligible: true,
          category_is_active: true,
          current_date: "2026-12-11",
        },
        {
          id: 1,
          employee_id: 10,
          category_id: 1,
          effective_from: "2026-12-01",
          effective_to: "2026-12-10",
          assigned_by: 1,
          created_at: "2026-12-01T00:00:00Z",
          category_code: "CAT_IST",
          category_name: "IST Category",
          is_overtime_eligible: true,
          category_is_active: true,
          current_date: "2026-12-11",
        },
      ],
      rowCount: 3,
    });

    const { req, res } = makeReqRes({}, { employeeId: "10" });
    await getEmployeeCategoryAssignments(req as Request, res);

    const executedSql = String(mockPoolQuery.mock.calls[0]?.[0] ?? "");
    expect(executedSql).toContain("(NOW() AT TIME ZONE 'Asia/Kolkata')::date::text AS current_date");
    expect(executedSql).not.toMatch(/\bCURRENT_DATE\b/);

    expect(res.status).toHaveBeenCalledWith(200);
    const payload = (res.json as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload.data.current?.id).toBe(2);
    expect(payload.data.future).toHaveLength(1);
    expect(payload.data.future[0].id).toBe(3);
    expect(payload.data.historical).toHaveLength(1);
    expect(payload.data.historical[0].id).toBe(1);
  });

  it("uses Asia/Kolkata SQL date in assignEmployeeCategory and rejects expired previous assignment", async () => {
    state.dbCurrentDate = "2026-12-11";
    const ok = makeReqRes({
      employee_id: 10,
      category_id: 1,
      effective_from: "2026-12-11",
    });
    await assignEmployeeCategory(ok.req as Request, ok.res);
    expect(ok.res.status).toHaveBeenCalledWith(201);
    expect(
      state.executedSql.some((s) =>
        s.includes("SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date::text AS current_date")
      )
    ).toBe(true);
    expect(state.executedSql.some((s) => /\bCURRENT_DATE\b/.test(s))).toBe(false);

    // Expired historical assignment (ended 2026-12-10 < 2026-12-11 IST) rejected if attempted to modify
    state.assignments = [
      {
        id: 1,
        employee_id: 10,
        category_id: 1,
        effective_from: "2026-12-01",
        effective_to: "2026-12-10",
        assigned_by: 1,
      },
    ];
    const expired = makeReqRes({
      employee_id: 10,
      category_id: 1,
      effective_from: "2026-12-09",
    });
    await assignEmployeeCategory(expired.req as Request, expired.res);
    expect(expired.res.status).toHaveBeenCalledWith(400);

    // Trigger immutability at IST boundary mapped to 409
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      state.throwTriggerError = "CATEGORY_ASSIGNMENT_IMMUTABLE: Historical category assignment 1 ended";
      const immut = makeReqRes({
        employee_id: 10,
        category_id: 1,
        effective_from: "2026-12-11",
      });
      await assignEmployeeCategory(immut.req as Request, immut.res);
      expect(immut.res.status).toHaveBeenCalledWith(409);
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it("migration 007 Up section replaces all CURRENT_DATE usages with Asia/Kolkata date", () => {
    const migrationPath = path.resolve(
      __dirname,
      "../../migrations/007_employee_category_ist_date_semantics.sql"
    );
    const sql = fs.readFileSync(migrationPath, "utf8");
    const upSql = sql.split("-- Down Migration")[0] ?? "";
    const upSqlNoComments = upSql.replace(/--.*$/gm, "");

    expect(upSqlNoComments).toContain("CREATE OR REPLACE FUNCTION public.fn_enforce_category_assignment_non_overlap()");
    expect(upSqlNoComments).toContain("CREATE OR REPLACE VIEW public.v_unassigned_employee_categories AS");
    expect(upSqlNoComments).toContain("(NOW() AT TIME ZONE 'Asia/Kolkata')::date");
    expect(upSqlNoComments).not.toMatch(/\bCURRENT_DATE\b/);
  });
});
