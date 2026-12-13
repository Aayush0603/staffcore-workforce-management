import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

interface SalaryStructureRow {
  id: number;
  employee_id: number;
  basic_salary: number;
  hra: number;
  allowance: number;
  pf: number;
  pt: number;
  lic: number;
  deduction: number;
  effective_from: string;
  effective_to: string | null;
}

interface PayrollRow {
  id: number;
  employee_id: number;
  payroll_month: number;
  payroll_year: number;
  status: string;
  basic: number;
}

const state = {
  employees: [{ id: 101, employee_code: "EMP101", full_name: "Test Nurse", joining_date: "2025-01-01", leaving_date: null, status: "ACTIVE" }],
  salaryStructures: [] as SalaryStructureRow[],
  payrolls: [] as PayrollRow[],
  nextPayrollId: 1,
};

const { mockClientQuery, mockClientRelease, mockPoolConnect, mockPoolQuery } = vi.hoisted(() => ({
  mockClientQuery: vi.fn(),
  mockClientRelease: vi.fn(),
  mockPoolConnect: vi.fn(),
  mockPoolQuery: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    connect: mockPoolConnect,
    query: mockPoolQuery,
  },
}));

const handleClientQuery = async (sql: string, params: unknown[] = []) => {
  const normalized = sql.replace(/\s+/g, " ").trim();

  if (
    normalized === "BEGIN" ||
    normalized === "COMMIT" ||
    normalized === "ROLLBACK" ||
    normalized.startsWith("SAVEPOINT ") ||
    normalized.startsWith("ROLLBACK TO SAVEPOINT ") ||
    normalized.startsWith("RELEASE SAVEPOINT ") ||
    normalized.startsWith("SELECT pg_advisory_xact_lock") ||
    normalized.startsWith("INSERT INTO audit_logs")
  ) {
    return { rows: [], rowCount: 0 };
  }

  if (normalized.includes("SELECT id, status FROM payroll WHERE employee_id = $1")) {
    const empId = Number(params[0]);
    const month = Number(params[1]);
    const year = Number(params[2]);
    const rows = state.payrolls.filter(
      (p) => p.employee_id === empId && p.payroll_month === month && p.payroll_year === year
    );
    return { rows, rowCount: rows.length };
  }

  if (normalized.includes("FROM salary_structures WHERE employee_id = $1")) {
    const empId = Number(params[0]);
    const monthStart = String(params[1]);
    const rows = state.salaryStructures
      .filter(
        (s) =>
          s.employee_id === empId &&
          s.effective_from <= monthStart &&
          (s.effective_to === null || s.effective_to >= monthStart)
      )
      .sort((a, b) => b.effective_from.localeCompare(a.effective_from) || b.id - a.id);
    return { rows, rowCount: rows.length };
  }

  if (normalized.includes("FROM payroll_adjustments")) {
    return { rows: [], rowCount: 0 };
  }

  if (normalized.includes("FROM attendance")) {
    const rows = Array.from({ length: 20 }, (_, i) => ({
      work_date: `2026-01-${String(i + 1).padStart(2, "0")}`,
      status: "PRESENT",
      overtime_hours: 0,
      fine_minutes: 0,
    }));
    return {
      rows,
      rowCount: rows.length,
    };
  }

  if (normalized.startsWith("INSERT INTO payroll")) {
    const row: PayrollRow = {
      id: state.nextPayrollId++,
      employee_id: Number(params[0]),
      payroll_month: Number(params[1]),
      payroll_year: Number(params[2]),
      status: "GENERATED",
      basic: Number(params[10]),
    };
    state.payrolls.push(row);
    return { rows: [row], rowCount: 1 };
  }

  throw new Error(`Unexpected SQL in mockClientQuery: ${normalized}`);
};

import { generatePayroll } from "../../src/controllers/payroll.controller";

function makeReqRes(month: number, year: number) {
  const req = {
    body: { month, year },
    user: { id: 1, role: "ADMIN" },
  } as unknown as Request;
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  } as unknown as Response;
  return { req, res };
}

describe("Batch 2A: Monthly Salary Structure Selection in generatePayroll", () => {
  beforeEach(() => {
    state.salaryStructures = [];
    state.payrolls = [];
    state.nextPayrollId = 1;
    vi.clearAllMocks();
    mockPoolQuery.mockResolvedValue({ rows: state.employees, rowCount: 1 });
    mockClientQuery.mockImplementation(handleClientQuery);
    mockPoolConnect.mockResolvedValue({
      query: mockClientQuery,
      release: mockClientRelease,
    });
  });

  it("selects structure effective Jan 1 for January payroll and ignores future Feb 1 structure", async () => {
    state.salaryStructures = [
      {
        id: 1,
        employee_id: 101,
        basic_salary: 25000,
        hra: 5000,
        allowance: 2000,
        pf: 0,
        pt: 0,
        lic: 0,
        deduction: 0,
        effective_from: "2026-01-01",
        effective_to: "2026-01-31",
      },
      {
        id: 2,
        employee_id: 101,
        basic_salary: 40000,
        hra: 8000,
        allowance: 3000,
        pf: 0,
        pt: 0,
        lic: 0,
        deduction: 0,
        effective_from: "2026-02-01",
        effective_to: null,
      },
    ];

    const { req, res } = makeReqRes(1, 2026);
    await generatePayroll(req, res);

    expect(res.status).toHaveBeenCalledWith(201);
    expect(state.payrolls).toHaveLength(1);
    expect(state.payrolls[0].basic).toBe(25000);
  });

  it("does not select an expired structure ending Dec 31 for January payroll (skips with clear reason)", async () => {
    state.salaryStructures = [
      {
        id: 1,
        employee_id: 101,
        basic_salary: 25000,
        hra: 5000,
        allowance: 2000,
        pf: 0,
        pt: 0,
        lic: 0,
        deduction: 0,
        effective_from: "2025-12-01",
        effective_to: "2025-12-31",
      },
    ];

    const { req, res } = makeReqRes(1, 2026);
    await generatePayroll(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(state.payrolls).toHaveLength(0);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        skippedEmployees: [
          expect.objectContaining({
            employee_id: 101,
            reason: "No salary structure effective for this payroll month",
          }),
        ],
      })
    );
  });

  it("skips employee safely when multiple overlapping salary structures match (never silently picks LIMIT 1)", async () => {
    state.salaryStructures = [
      {
        id: 1,
        employee_id: 101,
        basic_salary: 25000,
        hra: 5000,
        allowance: 2000,
        pf: 0,
        pt: 0,
        lic: 0,
        deduction: 0,
        effective_from: "2026-01-01",
        effective_to: null,
      },
      {
        id: 2,
        employee_id: 101,
        basic_salary: 35000,
        hra: 7000,
        allowance: 3000,
        pf: 0,
        pt: 0,
        lic: 0,
        deduction: 0,
        effective_from: "2026-01-01",
        effective_to: null,
      },
    ];

    const { req, res } = makeReqRes(1, 2026);
    await generatePayroll(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(state.payrolls).toHaveLength(0);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        skippedEmployees: [
          expect.objectContaining({
            employee_id: 101,
            reason: "Overlapping salary structures found for this payroll month",
          }),
        ],
      })
    );
  });

  it("does not modify existing GENERATED or FINALIZED payroll rows when salary structures exist", async () => {
    state.salaryStructures = [
      {
        id: 1,
        employee_id: 101,
        basic_salary: 50000,
        hra: 10000,
        allowance: 5000,
        pf: 0,
        pt: 0,
        lic: 0,
        deduction: 0,
        effective_from: "2026-01-01",
        effective_to: null,
      },
    ];
    state.payrolls = [
      { id: 10, employee_id: 101, payroll_month: 1, payroll_year: 2026, status: "GENERATED", basic: 25000 },
    ];

    const genCall = makeReqRes(1, 2026);
    await generatePayroll(genCall.req, genCall.res);
    expect(state.payrolls[0].basic).toBe(25000);
    expect(genCall.res.status).toHaveBeenCalledWith(400);
    expect(genCall.res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        skippedEmployees: [
          expect.objectContaining({
            reason: "Payroll already generated for this employee and month",
          }),
        ],
      })
    );

    state.payrolls[0].status = "FINALIZED";
    const finCall = makeReqRes(1, 2026);
    await generatePayroll(finCall.req, finCall.res);
    expect(state.payrolls[0].basic).toBe(25000);
    expect(finCall.res.status).toHaveBeenCalledWith(400);
    expect(finCall.res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        skippedEmployees: [
          expect.objectContaining({
            reason: "Payroll is already finalized for this employee and month",
          }),
        ],
      })
    );
  });
});
