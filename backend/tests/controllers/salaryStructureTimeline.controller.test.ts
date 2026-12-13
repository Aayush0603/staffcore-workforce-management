import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Response } from "express";
import type { AuthRequest } from "../../src/middleware/auth.middleware";

interface SalaryStructureRecord {
  id: number;
  employee_id: number;
  basic_salary: number;
  hra: number;
  allowance: number;
  overtime_rate: number;
  pf: number;
  pt: number;
  lic: number;
  deduction: number;
  effective_from: string;
  effective_to: string | null;
}

interface PayrollRecord {
  id: number;
  employee_id: number;
  payroll_month: number;
  payroll_year: number;
  status: string;
}

const state = {
  nextStructureId: 1,
  structures: [] as SalaryStructureRecord[],
  employees: [{ id: 101 }],
  payrolls: [] as PayrollRecord[],
  executedSql: [] as string[],
  advisoryLocks: [] as [number, number][],
  failAudit: false,
};

let snapshot: {
  nextStructureId: number;
  structures: SalaryStructureRecord[];
} | null = null;

function monthBounds(year: number, month: number): { start: string; end: string } {
  const start = `${year}-${String(month).padStart(2, "0")}-01`;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const end = `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  return { start, end };
}

const { mockQuery, mockClientRelease, mockPoolConnect } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockClientRelease: vi.fn(),
  mockPoolConnect: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    connect: mockPoolConnect,
    query: mockQuery,
  },
}));

const handleMockQuery = async (sql: string, params: unknown[] = []) => {
  const normalized = sql.replace(/\s+/g, " ").trim();
  state.executedSql.push(normalized);

  if (normalized === "BEGIN") {
    snapshot = {
      nextStructureId: state.nextStructureId,
      structures: state.structures.map((s) => ({ ...s })),
    };
    return { rows: [], rowCount: 0 };
  }

  if (normalized === "COMMIT") {
    snapshot = null;
    return { rows: [], rowCount: 0 };
  }

  if (normalized === "ROLLBACK") {
    if (snapshot) {
      state.nextStructureId = snapshot.nextStructureId;
      state.structures = snapshot.structures;
      snapshot = null;
    }
    return { rows: [], rowCount: 0 };
  }

  if (normalized.includes("FROM employees WHERE id = $1 FOR UPDATE")) {
    const empId = Number(params[0]);
    const rows = state.employees.filter((e) => e.id === empId);
    return { rows, rowCount: rows.length };
  }

  if (normalized.includes("FROM salary_structures WHERE employee_id = $1 ORDER BY effective_from ASC")) {
    const empId = Number(params[0]);
    const rows = state.structures
      .filter((s) => s.employee_id === empId)
      .sort((a, b) => a.effective_from.localeCompare(b.effective_from) || a.id - b.id)
      .map((s) => ({ ...s }));
    return { rows, rowCount: rows.length };
  }

  if (normalized.includes("SELECT DISTINCT (payroll_year * 100 + payroll_month) AS lock_period FROM payroll")) {
    const empId = Number(params[0]);
    const rangeStart = String(params[1]);
    const rangeEnd = params[2] ? String(params[2]) : null;
    const periods = Array.from(
      new Set(
        state.payrolls
          .filter((p) => {
            if (p.employee_id !== empId) return false;
            const { start, end } = monthBounds(p.payroll_year, p.payroll_month);
            return end >= rangeStart && (rangeEnd === null || start <= rangeEnd);
          })
          .map((p) => p.payroll_year * 100 + p.payroll_month)
      )
    )
      .sort((a, b) => a - b)
      .map((lock_period) => ({ lock_period }));
    return { rows: periods, rowCount: periods.length };
  }

  if (normalized.startsWith("SELECT pg_advisory_xact_lock($1, $2)")) {
    state.advisoryLocks.push([Number(params[0]), Number(params[1])]);
    return { rows: [{ pg_advisory_xact_lock: "" }], rowCount: 1 };
  }

  if (normalized.includes("FROM payroll WHERE employee_id = $1 AND status = 'FINALIZED'")) {
    const empId = Number(params[0]);
    const rangeStart = String(params[1]);
    const rangeEnd = params[2] ? String(params[2]) : null;
    const rows = state.payrolls.filter((p) => {
      if (p.employee_id !== empId || p.status !== "FINALIZED") return false;
      const { start, end } = monthBounds(p.payroll_year, p.payroll_month);
      return end >= rangeStart && (rangeEnd === null || start <= rangeEnd);
    });
    return { rows, rowCount: rows.length };
  }

  if (normalized.startsWith("UPDATE salary_structures SET effective_to = $1::date WHERE id = $2")) {
    const newEnd = String(params[0]);
    const id = Number(params[1]);
    const target = state.structures.find((s) => s.id === id);
    if (target) target.effective_to = newEnd;
    return { rows: [], rowCount: target ? 1 : 0 };
  }

  if (normalized.startsWith("INSERT INTO salary_structures")) {
    const record: SalaryStructureRecord = {
      id: state.nextStructureId++,
      employee_id: Number(params[0]),
      basic_salary: Number(params[1]),
      hra: Number(params[2]),
      allowance: Number(params[3]),
      overtime_rate: Number(params[4]),
      pf: Number(params[5]),
      pt: Number(params[6]),
      lic: Number(params[7]),
      deduction: Number(params[8]),
      effective_from: String(params[9]),
      effective_to: params[10] ? String(params[10]) : null,
    };
    state.structures.push(record);
    return { rows: [{ ...record }], rowCount: 1 };
  }

  if (normalized.startsWith("INSERT INTO audit_logs")) {
    if (state.failAudit) {
      throw new Error("Simulated audit failure");
    }
    return { rows: [], rowCount: 1 };
  }

  throw new Error(`Unexpected SQL in test mock: ${normalized}`);
};

import { createSalaryStructure } from "../../src/controllers/salaryStructure.controller";

function makeReqRes(
  body: Record<string, unknown>,
  user: { id: number; role: string } | null = { id: 1, role: "ADMIN" }
) {
  const req = {
    body,
    params: {},
    query: {},
    user: user === null ? undefined : user,
  } as unknown as AuthRequest;
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  } as unknown as Response;
  return { req, res };
}

describe("Batch 1: Salary Structure Timeline Integrity", () => {
  beforeEach(() => {
    state.nextStructureId = 1;
    state.structures = [];
    state.employees = [{ id: 101 }];
    state.payrolls = [];
    state.executedSql = [];
    state.advisoryLocks = [];
    state.failAudit = false;
    snapshot = null;
    vi.clearAllMocks();
    mockQuery.mockImplementation(handleMockQuery);
    mockPoolConnect.mockResolvedValue({
      query: mockQuery,
      release: mockClientRelease,
    });
  });

  it("accepts a valid salary structure effective on the 1st day of a month", async () => {
    const { req, res } = makeReqRes({
      employee_id: 101,
      basic_salary: 30000,
      effective_from: "2026-01-01",
    });

    await createSalaryStructure(req, res);

    expect(res.status).toHaveBeenCalledWith(201);
    expect(state.structures).toEqual([
      expect.objectContaining({
        id: 1,
        employee_id: 101,
        basic_salary: 30000,
        effective_from: "2026-01-01",
        effective_to: null,
      }),
    ]);
    expect(mockClientRelease).toHaveBeenCalledTimes(1);
  });

  it("rejects mid-month effective_from dates with 400 before pool.connect", async () => {
    for (const badDate of ["2026-01-15", "2026-02-28", "2026-05-02"]) {
      const { req, res } = makeReqRes({
        employee_id: 101,
        basic_salary: 30000,
        effective_from: badDate,
      });
      await createSalaryStructure(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
    }
    expect(mockPoolConnect).not.toHaveBeenCalled();
  });

  it("rejects duplicate effective_from dates for the same employee with 409 and rolls back", async () => {
    await createSalaryStructure(
      makeReqRes({ employee_id: 101, basic_salary: 30000, effective_from: "2026-01-01" }).req,
      makeReqRes({}).res
    );

    const dup = makeReqRes({ employee_id: 101, basic_salary: 35000, effective_from: "2026-01-01" });
    await createSalaryStructure(dup.req, dup.res);

    expect(dup.res.status).toHaveBeenCalledWith(409);
    expect(state.structures).toHaveLength(1);
    expect(state.structures[0].basic_salary).toBe(30000);
  });

  it("caps previous structure effective_to and preserves unrelated historical structures when creating future structures", async () => {
    await createSalaryStructure(
      makeReqRes({ employee_id: 101, basic_salary: 25000, effective_from: "2026-01-01" }).req,
      makeReqRes({}).res
    );
    await createSalaryStructure(
      makeReqRes({ employee_id: 101, basic_salary: 30000, effective_from: "2026-02-01" }).req,
      makeReqRes({}).res
    );
    const apr = makeReqRes({ employee_id: 101, basic_salary: 35000, effective_from: "2026-04-01" });
    await createSalaryStructure(apr.req, apr.res);

    expect(apr.res.status).toHaveBeenCalledWith(201);
    expect(state.structures.map((s) => [s.effective_from, s.effective_to])).toEqual([
      ["2026-01-01", "2026-01-31"],
      ["2026-02-01", "2026-03-31"],
      ["2026-04-01", null],
    ]);
  });

  it("caps new structure effective_to when a future structure exists (backdated insertion Jan -> Mar -> Feb)", async () => {
    await createSalaryStructure(
      makeReqRes({ employee_id: 101, basic_salary: 25000, effective_from: "2026-01-01" }).req,
      makeReqRes({}).res
    );
    await createSalaryStructure(
      makeReqRes({ employee_id: 101, basic_salary: 35000, effective_from: "2026-03-01" }).req,
      makeReqRes({}).res
    );

    const feb = makeReqRes({ employee_id: 101, basic_salary: 30000, effective_from: "2026-02-01" });
    await createSalaryStructure(feb.req, feb.res);

    expect(feb.res.status).toHaveBeenCalledWith(201);
    expect(state.structures.map((s) => [s.id, s.effective_from, s.effective_to])).toEqual([
      [1, "2026-01-01", "2026-01-31"],
      [2, "2026-03-01", null],
      [3, "2026-02-01", "2026-02-28"],
    ]);
  });

  it("rejects backdated salary structure affecting FINALIZED payroll with 409 and leaves timeline unchanged", async () => {
    await createSalaryStructure(
      makeReqRes({ employee_id: 101, basic_salary: 25000, effective_from: "2026-01-01" }).req,
      makeReqRes({}).res
    );
    state.payrolls.push({
      id: 50,
      employee_id: 101,
      payroll_month: 2,
      payroll_year: 2026,
      status: "FINALIZED",
    });

    const feb = makeReqRes({ employee_id: 101, basic_salary: 30000, effective_from: "2026-02-01" });
    await createSalaryStructure(feb.req, feb.res);

    expect(feb.res.status).toHaveBeenCalledWith(409);
    expect(state.structures).toHaveLength(1);
    expect(state.structures[0].effective_to).toBeNull();
    expect(state.advisoryLocks).toEqual([[101, 202602]]);
  });

  it("rolls back timeline updates and releases client when audit insertion fails", async () => {
    await createSalaryStructure(
      makeReqRes({ employee_id: 101, basic_salary: 25000, effective_from: "2026-01-01" }).req,
      makeReqRes({}).res
    );
    state.failAudit = true;

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const feb = makeReqRes({ employee_id: 101, basic_salary: 30000, effective_from: "2026-02-01" });
      await createSalaryStructure(feb.req, feb.res);

      expect(feb.res.status).toHaveBeenCalledWith(500);
      expect(state.structures).toHaveLength(1);
      expect(state.structures[0].effective_to).toBeNull();
      expect(mockClientRelease).toHaveBeenCalledTimes(2);
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it("acquires employee FOR UPDATE lock, structure FOR UPDATE lock, and ascending payroll advisory locks", async () => {
    state.payrolls = [
      { id: 1, employee_id: 101, payroll_month: 3, payroll_year: 2026, status: "GENERATED" },
      { id: 2, employee_id: 101, payroll_month: 2, payroll_year: 2026, status: "GENERATED" },
    ];

    const feb = makeReqRes({ employee_id: 101, basic_salary: 30000, effective_from: "2026-02-01" });
    await createSalaryStructure(feb.req, feb.res);

    expect(feb.res.status).toHaveBeenCalledWith(201);
    expect(state.advisoryLocks).toEqual([
      [101, 202602],
      [101, 202603],
    ]);

    const empLockIdx = state.executedSql.findIndex((s) => s.includes("FROM employees WHERE id = $1 FOR UPDATE"));
    const structLockIdx = state.executedSql.findIndex((s) => s.includes("FROM salary_structures") && s.includes("FOR UPDATE"));
    const advLockIdx = state.executedSql.findIndex((s) => s.includes("pg_advisory_xact_lock"));
    const finalizedIdx = state.executedSql.findIndex((s) => s.includes("status = 'FINALIZED'"));
    const insertIdx = state.executedSql.findIndex((s) => s.startsWith("INSERT INTO salary_structures"));

    expect(empLockIdx).toBeGreaterThan(-1);
    expect(structLockIdx).toBeGreaterThan(empLockIdx);
    expect(advLockIdx).toBeGreaterThan(structLockIdx);
    expect(finalizedIdx).toBeGreaterThan(advLockIdx);
    expect(insertIdx).toBeGreaterThan(finalizedIdx);
  });

  it("rejects unauthenticated requests with 401 before opening DB connection", async () => {
    const { req, res } = makeReqRes(
      { employee_id: 101, basic_salary: 30000, effective_from: "2026-01-01" },
      null
    );
    await createSalaryStructure(req, res);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(mockPoolConnect).not.toHaveBeenCalled();
  });
});
