import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

const { mockPoolQuery, mockPoolConnect, mockClientQuery, mockClientRelease, pdfTextMock } = vi.hoisted(() => ({
  mockPoolQuery: vi.fn(),
  mockPoolConnect: vi.fn(),
  mockClientQuery: vi.fn(),
  mockClientRelease: vi.fn(),
  pdfTextMock: vi.fn().mockReturnThis(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    query: mockPoolQuery,
    connect: mockPoolConnect,
  },
}));

vi.mock("pdfkit", () => {
  return {
    default: class MockPDFDocument {
      pipe = vi.fn().mockReturnThis();
      rect = vi.fn().mockReturnThis();
      fillAndStroke = vi.fn().mockReturnThis();
      stroke = vi.fn().mockReturnThis();
      fill = vi.fn().mockReturnThis();
      fontSize = vi.fn().mockReturnThis();
      font = vi.fn().mockReturnThis();
      text = pdfTextMock;
      moveTo = vi.fn().mockReturnThis();
      lineTo = vi.fn().mockReturnThis();
      lineWidth = vi.fn().mockReturnThis();
      fillColor = vi.fn().mockReturnThis();
      strokeColor = vi.fn().mockReturnThis();
      image = vi.fn().mockReturnThis();
      addPage = vi.fn().mockReturnThis();
      registerFont = vi.fn().mockReturnThis();
      end = vi.fn().mockReturnThis();
      y = 100;
      x = 100;
      page = { width: 595.28, height: 841.89, margins: { top: 40, bottom: 40, left: 40, right: 40 } };
    },
  };
});

// Real services & controllers (no mocks on eligibility, shift resolution, calculation, or salary slip)
import { generatePayroll } from "../../src/controllers/payroll.controller";
import { downloadSalarySlip } from "../../src/controllers/salarySlip.controller";

interface ShiftAssign {
  employee_id: number;
  shift_id: number;
  shift_name: string;
  start_time: string;
  end_time: string;
  required_hours: number;
  overtime_allowed: boolean;
  effective_from: string;
  effective_to: string | null;
}

interface CatAssign {
  assignment_id: number;
  employee_id: number;
  category_id: number;
  category_code: string;
  is_overtime_eligible: boolean;
  is_active: boolean;
  effective_from: string;
  effective_to: string | null;
}

interface AttRow {
  employee_id: number;
  work_date: string;
  status: string;
  overtime_hours: number;
  fine_minutes: number;
}

const inMemoryDb = {
  employees: [
    {
      id: 101,
      employee_code: "EMP101",
      full_name: "Wired Test Nurse",
      designation: "Staff Nurse",
      department_name: "ICU",
      joining_date: "2025-01-01",
      leaving_date: null as string | null,
      status: "ACTIVE",
    },
  ],
  salaryStructure: {
    basic_salary: "24800", // 24800 / 31 / 8 = Rs. 100/hr in Jan
    hra: "0",
    allowance: "0",
    lic: "0",
    pf: "0",
    pt: "0",
    deduction: "0",
  },
  shiftAssignments: [] as ShiftAssign[],
  categoryAssignments: [] as CatAssign[],
  attendance: [] as AttRow[],
  payrolls: [] as Record<string, unknown>[],
  nextPayrollId: 1,
};

function installStatefulSqlMock() {
  const handleSql = async (sql: string, params: unknown[] = []) => {
    const normalized = sql.replace(/\s+/g, " ").trim();

    if (
      normalized === "BEGIN" ||
      normalized === "COMMIT" ||
      normalized === "ROLLBACK" ||
      normalized.startsWith("SAVEPOINT ") ||
      normalized.startsWith("RELEASE SAVEPOINT ") ||
      normalized.startsWith("ROLLBACK TO SAVEPOINT ") ||
      normalized.startsWith("SELECT pg_advisory_xact_lock")
    ) {
      return { rows: [], rowCount: 0 };
    }

    if (normalized.includes("FROM employees WHERE status = 'ACTIVE'")) {
      return { rows: inMemoryDb.employees, rowCount: inMemoryDb.employees.length };
    }

    if (normalized.startsWith("SELECT id, status FROM payroll WHERE employee_id = $1")) {
      const empId = Number(params[0]);
      const month = Number(params[1]);
      const year = Number(params[2]);
      const rows = inMemoryDb.payrolls.filter(
        (p) => p.employee_id === empId && p.payroll_month === month && p.payroll_year === year
      );
      return { rows, rowCount: rows.length };
    }

    if (normalized.includes("FROM salary_structures")) {
      return { rows: [inMemoryDb.salaryStructure], rowCount: 1 };
    }

    if (normalized.includes("FROM payroll_adjustments")) {
      return { rows: [], rowCount: 0 };
    }

    if (normalized.includes("FROM attendance WHERE employee_id = $1")) {
      const empId = Number(params[0]);
      const rows = inMemoryDb.attendance
        .filter((a) => a.employee_id === empId)
        .sort((a, b) => a.work_date.localeCompare(b.work_date));
      return { rows, rowCount: rows.length };
    }

    if (normalized.includes("FROM employee_daily_duties")) {
      return { rows: [], rowCount: 0 };
    }

    if (normalized.includes("FROM employee_shift_assignments")) {
      const empId = Number(params[0]);
      const workDate = String(params[1]);
      const rows = inMemoryDb.shiftAssignments.filter(
        (s) =>
          s.employee_id === empId &&
          s.effective_from <= workDate &&
          (s.effective_to === null || s.effective_to >= workDate)
      );
      return { rows, rowCount: rows.length };
    }

    if (normalized.includes("FROM employee_category_assignments")) {
      const empId = Number(params[0]);
      const workDate = String(params[1]);
      const rows = inMemoryDb.categoryAssignments.filter(
        (c) =>
          c.employee_id === empId &&
          c.effective_from <= workDate &&
          (c.effective_to === null || c.effective_to >= workDate)
      );
      return { rows, rowCount: rows.length };
    }

    if (normalized.startsWith("INSERT INTO payroll")) {
      const row = {
        id: inMemoryDb.nextPayrollId++,
        employee_id: Number(params[0]),
        payroll_month: Number(params[1]),
        payroll_year: Number(params[2]),
        status: "FINALIZED",
        gross_salary: Number(params[3]),
        payable_days: Number(params[4]),
        present_days: Number(params[5]),
        half_days: Number(params[6]),
        paid_leaves: Number(params[7]),
        fine_minutes: Number(params[8]),
        overtime_hours: Number(params[9]),
        basic: Number(params[10]),
        hra: Number(params[11]),
        other_allowance: Number(params[12]),
        system_overtime: Number(params[13]),
        bonus: Number(params[14]),
        special_allowance: Number(params[15]),
        electricity_bill: Number(params[16]),
        lic: Number(params[17]),
        pf: Number(params[18]),
        advance_amount: Number(params[19]),
        pt: Number(params[20]),
        system_fine: Number(params[21]),
        salary_structure_deduction: Number(params[22]),
        total_earnings: Number(params[23]),
        total_deductions: Number(params[24]),
        net_pay_amount: Number(params[25]),
        minus_hra: Number(params[26]),
        plus_ot_difference: Number(params[27]),
        net_salary: Number(params[28]),
        earned_basic: Number(params[29]),
        earned_hra: Number(params[30]),
        earned_allowance: Number(params[31]),
        payable_overtime_hours: Number(params[32]),
      };
      inMemoryDb.payrolls.push(row);
      return { rows: [row], rowCount: 1 };
    }

    if (normalized.startsWith("INSERT INTO audit_logs")) {
      return { rows: [], rowCount: 1 };
    }

    if (normalized.includes("FROM payroll p") && normalized.includes("WHERE p.id = $1")) {
      const id = Number(params[0]);
      const p = inMemoryDb.payrolls.find((r) => r.id === id);
      if (!p) return { rows: [], rowCount: 0 };
      const emp = inMemoryDb.employees.find((e) => e.id === p.employee_id);
      return {
        rows: [
          {
            ...p,
            employee_code: emp?.employee_code,
            full_name: emp?.full_name,
            designation: emp?.designation,
            department_name: emp?.department_name,
          },
        ],
        rowCount: 1,
      };
    }

    if (normalized.includes("FROM organization_settings")) {
      return { rows: [{ hospital_name: "StaffCore Hospital" }], rowCount: 1 };
    }

    throw new Error(`Unexpected SQL in wired integration test: ${normalized}`);
  };

  mockPoolQuery.mockImplementation(handleSql);
  mockClientQuery.mockImplementation(handleSql);
}

function makeRes() {
  const status = vi.fn().mockReturnThis();
  const json = vi.fn().mockReturnThis();
  const setHeader = vi.fn().mockReturnThis();
  const res = { status, json, setHeader } as unknown as Response;
  return { res, status, json };
}

describe("Wired overtime integration (stateful in-memory SQL mock, real services)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    inMemoryDb.shiftAssignments = [];
    inMemoryDb.categoryAssignments = [];
    inMemoryDb.attendance = [];
    inMemoryDb.payrolls = [];
    inMemoryDb.nextPayrollId = 1;
    installStatefulSqlMock();
    mockPoolConnect.mockResolvedValue({
      query: mockClientQuery,
      release: mockClientRelease,
    });
  });

  it("1. Eligible shift & category: actual=8, payable=8, system_overtime=800, slip consistent", async () => {
    inMemoryDb.shiftAssignments.push({
      employee_id: 101,
      shift_id: 1,
      shift_name: "OT Shift",
      start_time: "08:00:00",
      end_time: "16:00:00",
      required_hours: 8,
      overtime_allowed: true,
      effective_from: "2026-01-01",
      effective_to: null,
    });
    inMemoryDb.categoryAssignments.push({
      assignment_id: 1,
      employee_id: 101,
      category_id: 1,
      category_code: "NURSE_OT",
      is_overtime_eligible: true,
      is_active: true,
      effective_from: "2026-01-01",
      effective_to: null,
    });
    inMemoryDb.attendance.push({
      employee_id: 101,
      work_date: "2026-01-10",
      status: "PRESENT",
      overtime_hours: 8,
      fine_minutes: 0,
    });

    const gen = makeRes();
    await generatePayroll(
      { user: { id: 1, role: "ADMIN" }, body: { month: 1, year: 2026 } } as unknown as Request,
      gen.res
    );
    expect(gen.status).toHaveBeenCalledWith(201);
    expect(inMemoryDb.payrolls[0].overtime_hours).toBe(8);
    expect(inMemoryDb.payrolls[0].payable_overtime_hours).toBe(8);
    expect(inMemoryDb.payrolls[0].system_overtime).toBe(800);

    const slip = makeRes();
    await downloadSalarySlip(
      { params: { id: "1" }, user: { id: 1, role: "ADMIN" } } as unknown as Request,
      slip.res
    );
    const rendered = pdfTextMock.mock.calls.map((c) => String(c[0]));
    expect(rendered).toContain("OT Hours");
    expect(rendered).toContain("8");
    expect(rendered).toContain("Overtime");
    expect(rendered).toContain("Rs. 800.00");
  });

  it("2. Ineligible category: actual=8, payable=0, system_overtime=0, slip shows 8 OT Hours and Rs. 0.00", async () => {
    inMemoryDb.shiftAssignments.push({
      employee_id: 101,
      shift_id: 1,
      shift_name: "OT Shift",
      start_time: "08:00:00",
      end_time: "16:00:00",
      required_hours: 8,
      overtime_allowed: true,
      effective_from: "2026-01-01",
      effective_to: null,
    });
    inMemoryDb.categoryAssignments.push({
      assignment_id: 1,
      employee_id: 101,
      category_id: 2,
      category_code: "CLERK_NO_OT",
      is_overtime_eligible: false,
      is_active: true,
      effective_from: "2026-01-01",
      effective_to: null,
    });
    inMemoryDb.attendance.push({
      employee_id: 101,
      work_date: "2026-01-10",
      status: "PRESENT",
      overtime_hours: 8,
      fine_minutes: 0,
    });

    const gen = makeRes();
    await generatePayroll(
      { user: { id: 1, role: "ADMIN" }, body: { month: 1, year: 2026 } } as unknown as Request,
      gen.res
    );
    expect(gen.status).toHaveBeenCalledWith(201);
    expect(inMemoryDb.payrolls[0].overtime_hours).toBe(8);
    expect(inMemoryDb.payrolls[0].payable_overtime_hours).toBe(0);
    expect(inMemoryDb.payrolls[0].system_overtime).toBe(0);

    const slip = makeRes();
    await downloadSalarySlip(
      { params: { id: "1" }, user: { id: 1, role: "ADMIN" } } as unknown as Request,
      slip.res
    );
    const rendered = pdfTextMock.mock.calls.map((c) => String(c[0]));
    expect(rendered).toContain("OT Hours");
    expect(rendered).toContain("8");
    expect(rendered).toContain("Overtime");
    expect(rendered).toContain("Rs. 0.00");
  });

  it("3. Mixed eligibility across mid-month category change: actual=8, payable=4, system_overtime=400", async () => {
    inMemoryDb.shiftAssignments.push({
      employee_id: 101,
      shift_id: 1,
      shift_name: "OT Shift",
      start_time: "08:00:00",
      end_time: "16:00:00",
      required_hours: 8,
      overtime_allowed: true,
      effective_from: "2026-01-01",
      effective_to: null,
    });
    inMemoryDb.categoryAssignments.push(
      {
        assignment_id: 1,
        employee_id: 101,
        category_id: 1,
        category_code: "NURSE_OT",
        is_overtime_eligible: true,
        is_active: true,
        effective_from: "2026-01-01",
        effective_to: "2026-01-14",
      },
      {
        assignment_id: 2,
        employee_id: 101,
        category_id: 2,
        category_code: "CLERK_NO_OT",
        is_overtime_eligible: false,
        is_active: true,
        effective_from: "2026-01-15",
        effective_to: null,
      }
    );
    inMemoryDb.attendance.push(
      { employee_id: 101, work_date: "2026-01-10", status: "PRESENT", overtime_hours: 4, fine_minutes: 0 },
      { employee_id: 101, work_date: "2026-01-20", status: "PRESENT", overtime_hours: 4, fine_minutes: 0 }
    );

    const gen = makeRes();
    await generatePayroll(
      { user: { id: 1, role: "ADMIN" }, body: { month: 1, year: 2026 } } as unknown as Request,
      gen.res
    );
    expect(gen.status).toHaveBeenCalledWith(201);
    expect(inMemoryDb.payrolls[0].overtime_hours).toBe(8);
    expect(inMemoryDb.payrolls[0].payable_overtime_hours).toBe(4);
    expect(inMemoryDb.payrolls[0].system_overtime).toBe(400);
  });

  it("4. Historical inactive category remains eligible for historical attendance dates", async () => {
    inMemoryDb.shiftAssignments.push({
      employee_id: 101,
      shift_id: 1,
      shift_name: "OT Shift",
      start_time: "08:00:00",
      end_time: "16:00:00",
      required_hours: 8,
      overtime_allowed: true,
      effective_from: "2026-01-01",
      effective_to: null,
    });
    inMemoryDb.categoryAssignments.push({
      assignment_id: 1,
      employee_id: 101,
      category_id: 9,
      category_code: "RETIRED_OT",
      is_overtime_eligible: true,
      is_active: false, // deactivated later
      effective_from: "2026-01-01",
      effective_to: "2026-01-31",
    });
    inMemoryDb.attendance.push({
      employee_id: 101,
      work_date: "2026-01-12",
      status: "PRESENT",
      overtime_hours: 8,
      fine_minutes: 0,
    });

    const gen = makeRes();
    await generatePayroll(
      { user: { id: 1, role: "ADMIN" }, body: { month: 1, year: 2026 } } as unknown as Request,
      gen.res
    );
    expect(gen.status).toHaveBeenCalledWith(201);
    expect(inMemoryDb.payrolls[0].overtime_hours).toBe(8);
    expect(inMemoryDb.payrolls[0].payable_overtime_hours).toBe(8);
    expect(inMemoryDb.payrolls[0].system_overtime).toBe(800);
  });
});
