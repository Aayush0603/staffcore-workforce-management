import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Response } from "express";
import type { PoolClient } from "pg";
import type { AuthRequest } from "../../src/middleware/auth.middleware";

interface AssignmentRecord {
  id: number;
  employee_id: number;
  shift_id: number;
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
  nextAssignmentId: 1,
  assignments: [] as AssignmentRecord[],
  employees: [{ id: 10, shift_id: 1, status: "ACTIVE" }],
  shifts: [
    { id: 1, shift_name: "Shift A", start_time: "07:00:00", end_time: "15:00:00", required_hours: 8 },
    { id: 2, shift_name: "Shift B", start_time: "15:00:00", end_time: "23:00:00", required_hours: 8 },
    { id: 3, shift_name: "Shift C", start_time: "23:00:00", end_time: "07:00:00", required_hours: 8 },
  ],
  payrolls: [] as PayrollRecord[],
  executedSql: [] as string[],
  advisoryLocks: [] as [number, number][],
  onAdvisoryLock: null as null | ((empId: number, lockPeriod: number) => Promise<void>),
};

let snapshot: {
  nextAssignmentId: number;
  assignments: AssignmentRecord[];
  employees: { id: number; shift_id: number; status: string }[];
} | null = null;

function monthBounds(year: number, month: number): { start: string; end: string } {
  const start = `${year}-${String(month).padStart(2, "0")}-01`;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const end = `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  return { start, end };
}

const { mockQuery, mockClientRelease } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockClientRelease: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    connect: vi.fn(async () => ({
      query: mockQuery,
      release: mockClientRelease,
    })),
    query: mockQuery,
  },
}));
const handleMockQuery = async (sql: string, params: unknown[] = []) => {
  const normalized = sql.replace(/\s+/g, " ").trim();
  state.executedSql.push(normalized);

  if (normalized === "BEGIN") {
    snapshot = {
      nextAssignmentId: state.nextAssignmentId,
      assignments: state.assignments.map((a) => ({ ...a })),
      employees: state.employees.map((e) => ({ ...e })),
    };
    return { rows: [], rowCount: 0 };
  }

  if (normalized === "COMMIT") {
    snapshot = null;
    return { rows: [], rowCount: 0 };
  }

  if (normalized === "ROLLBACK") {
    if (snapshot) {
      state.nextAssignmentId = snapshot.nextAssignmentId;
      state.assignments = snapshot.assignments;
      state.employees = snapshot.employees;
      snapshot = null;
    }
    return { rows: [], rowCount: 0 };
  }

  if (normalized.includes("FROM employees WHERE id = $1 FOR UPDATE")) {
    const empId = Number(params[0]);
    const rows = state.employees.filter((e) => e.id === empId).map((e) => ({ id: e.id, status: e.status }));
    return { rows, rowCount: rows.length };
  }

  if (normalized.includes("FROM shifts WHERE id = $1")) {
    const shiftId = Number(params[0]);
    const rows = state.shifts.filter((s) => s.id === shiftId).map((s) => ({ id: s.id }));
    return { rows, rowCount: rows.length };
  }

  if (normalized.includes("FROM employee_shift_assignments WHERE employee_id = $1 ORDER BY effective_from ASC")) {
    const empId = Number(params[0]);
    const rows = state.assignments
      .filter((a) => a.employee_id === empId)
      .sort((a, b) => a.effective_from.localeCompare(b.effective_from) || a.id - b.id)
      .map((a) => ({ ...a }));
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
    const empId = Number(params[0]);
    const lockPeriod = Number(params[1]);
    state.advisoryLocks.push([empId, lockPeriod]);
    if (state.onAdvisoryLock) {
      await state.onAdvisoryLock(empId, lockPeriod);
    }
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

  if (normalized.startsWith("UPDATE employee_shift_assignments SET effective_to = $1::date WHERE id = $2")) {
    const newEnd = String(params[0]);
    const id = Number(params[1]);
    const target = state.assignments.find((a) => a.id === id);
    if (target) target.effective_to = newEnd;
    return { rows: [], rowCount: target ? 1 : 0 };
  }

  if (normalized.startsWith("INSERT INTO employee_shift_assignments")) {
    const row: AssignmentRecord = {
      id: state.nextAssignmentId++,
      employee_id: Number(params[0]),
      shift_id: Number(params[1]),
      effective_from: String(params[2]),
      effective_to: params[3] ? String(params[3]) : null,
    };
    state.assignments.push(row);
    return { rows: [{ ...row }], rowCount: 1 };
  }

  if (normalized.startsWith("UPDATE employees SET shift_id = $1 WHERE id = $2")) {
    const shiftId = Number(params[0]);
    const empId = Number(params[1]);
    const emp = state.employees.find((e) => e.id === empId);
    if (emp) emp.shift_id = shiftId;
    return { rows: [], rowCount: emp ? 1 : 0 };
  }

  if (normalized.startsWith("INSERT INTO audit_logs")) {
    return { rows: [], rowCount: 1 };
  }

  if (normalized.includes("FROM employee_daily_duties edd")) {
    return { rows: [], rowCount: 0 };
  }

  if (normalized.includes("FROM employee_shift_assignments esa JOIN shifts s ON esa.shift_id = s.id")) {
    const empId = Number(params[0]);
    const targetDate = String(params[1]);
    const matching = state.assignments
      .filter(
        (a) =>
          a.employee_id === empId &&
          a.effective_from <= targetDate &&
          (a.effective_to === null || a.effective_to >= targetDate)
      )
      .sort((a, b) => b.effective_from.localeCompare(a.effective_from) || b.id - a.id)
      .map((a) => {
        const s = state.shifts.find((sh) => sh.id === a.shift_id)!;
        return {
          ...a,
          shift_name: s.shift_name,
          start_time: s.start_time,
          end_time: s.end_time,
          required_hours: s.required_hours,
        };
      });
    const rows = normalized.includes("LIMIT 1") ? matching.slice(0, 1) : matching;
    return { rows, rowCount: rows.length };
  }

  throw new Error(`Unexpected SQL in test mock: ${normalized}`);
};

import { assignShift, getCurrentShift } from "../../src/controllers/shift.controller";
import { resolveEmployeeShiftWithClient } from "../../src/services/attendanceMachine/shiftResolution.service";

function makeReqRes(body: Record<string, unknown> = {}, params: Record<string, string> = {}) {
  const req = {
    body,
    params,
    query: {},
    user: { id: 1, role: "ADMIN" },
  } as unknown as AuthRequest;
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  } as unknown as Response;
  return { req, res };
}

describe("Batch 2: Shift Assignment Timeline & Finalized Payroll Protection", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-20T06:00:00.000Z")); // 2026-03-20 11:30 IST
    state.nextAssignmentId = 1;
    state.assignments = [];
    state.employees = [{ id: 10, shift_id: 1, status: "ACTIVE" }];
    state.payrolls = [];
    state.executedSql = [];
    state.advisoryLocks = [];
    state.onAdvisoryLock = null;
    snapshot = null;
    vi.clearAllMocks();
    mockQuery.mockImplementation(handleMockQuery);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("Jan 1 Shift A -> Mar 15 Shift B -> Feb 1 Shift C creates contiguous non-overlapping ranges, preserves employees.shift_id = B, and resolves attendance cleanly", async () => {
    await assignShift(makeReqRes({ employee_id: 10, shift_id: 1, effective_from: "2026-01-01" }).req, makeReqRes().res);
    await assignShift(makeReqRes({ employee_id: 10, shift_id: 2, effective_from: "2026-03-15" }).req, makeReqRes().res);

    const febCall = makeReqRes({ employee_id: 10, shift_id: 3, effective_from: "2026-02-01" });
    await assignShift(febCall.req, febCall.res);

    expect(febCall.res.status).toHaveBeenCalledWith(201);
    expect(state.assignments).toEqual([
      { id: 1, employee_id: 10, shift_id: 1, effective_from: "2026-01-01", effective_to: "2026-01-31" },
      { id: 2, employee_id: 10, shift_id: 2, effective_from: "2026-03-15", effective_to: null },
      { id: 3, employee_id: 10, shift_id: 3, effective_from: "2026-02-01", effective_to: "2026-03-14" },
    ]);
    expect(state.employees[0].shift_id).toBe(2);

    const currentCall = makeReqRes({}, { employeeId: "10" });
    await getCurrentShift(currentCall.req, currentCall.res);
    expect(currentCall.res.status).toHaveBeenCalledWith(200);
    expect((currentCall.res.json as ReturnType<typeof vi.fn>).mock.calls[0][0].data.shift_id).toBe(2);

    const fakeClient = { query: mockQuery } as unknown as PoolClient;
    const janShift = await resolveEmployeeShiftWithClient(fakeClient, 10, "2026-01-15");
    const febShift = await resolveEmployeeShiftWithClient(fakeClient, 10, "2026-02-15");
    const marShift = await resolveEmployeeShiftWithClient(fakeClient, 10, "2026-03-20");

    expect(janShift.status).toBe("SHIFT_FOUND");
    expect(janShift.shift?.shiftId).toBe(1);
    expect(febShift.status).toBe("SHIFT_FOUND");
    expect(febShift.shift?.shiftId).toBe(3);
    expect(marShift.status).toBe("SHIFT_FOUND");
    expect(marShift.shift?.shiftId).toBe(2);

    // Existing attendance and payroll rows are never modified
    expect(state.executedSql.some((s) => s.includes("UPDATE attendance") || s.includes("UPDATE payroll"))).toBe(false);
  });

  it("does not prematurely replace today's shift when assigning a future-dated shift", async () => {
    await assignShift(makeReqRes({ employee_id: 10, shift_id: 1, effective_from: "2026-03-01" }).req, makeReqRes().res);

    const futureCall = makeReqRes({ employee_id: 10, shift_id: 2, effective_from: "2026-04-01" });
    await assignShift(futureCall.req, futureCall.res);

    expect(futureCall.res.status).toHaveBeenCalledWith(201);
    expect(state.employees[0].shift_id).toBe(1);

    const currentCall = makeReqRes({}, { employeeId: "10" });
    await getCurrentShift(currentCall.req, currentCall.res);
    expect((currentCall.res.json as ReturnType<typeof vi.fn>).mock.calls[0][0].data.shift_id).toBe(1);
  });

  it("rejects backdated assignment overlapping FINALIZED payroll with HTTP 409 and rolls back", async () => {
    await assignShift(makeReqRes({ employee_id: 10, shift_id: 1, effective_from: "2026-01-01" }).req, makeReqRes().res);
    state.payrolls.push({ id: 99, employee_id: 10, payroll_month: 2, payroll_year: 2026, status: "FINALIZED" });

    const backdatedCall = makeReqRes({ employee_id: 10, shift_id: 3, effective_from: "2026-02-10" });
    await assignShift(backdatedCall.req, backdatedCall.res);

    expect(backdatedCall.res.status).toHaveBeenCalledWith(409);
    expect(state.assignments).toHaveLength(1);
    expect(state.assignments[0].effective_to).toBeNull();
    expect(mockClientRelease).toHaveBeenCalled();
  });

  it("accepts backdated assignment when overlapping payroll is GENERATED (not FINALIZED)", async () => {
    await assignShift(makeReqRes({ employee_id: 10, shift_id: 1, effective_from: "2026-01-01" }).req, makeReqRes().res);
    state.payrolls.push({ id: 100, employee_id: 10, payroll_month: 2, payroll_year: 2026, status: "GENERATED" });

    const backdatedCall = makeReqRes({ employee_id: 10, shift_id: 3, effective_from: "2026-02-10" });
    await assignShift(backdatedCall.req, backdatedCall.res);

    expect(backdatedCall.res.status).toHaveBeenCalledWith(201);
    expect(state.assignments).toEqual([
      { id: 1, employee_id: 10, shift_id: 1, effective_from: "2026-01-01", effective_to: "2026-02-09" },
      { id: 2, employee_id: 10, shift_id: 3, effective_from: "2026-02-10", effective_to: null },
    ]);
  });

  it("acquires FOR UPDATE locks on employees and employee_shift_assignments for concurrent serialization", async () => {
    const call = makeReqRes({ employee_id: 10, shift_id: 1, effective_from: "2026-03-01" });
    await assignShift(call.req, call.res);

    expect(state.executedSql.some((s) => s.includes("FROM employees WHERE id = $1 FOR UPDATE"))).toBe(true);
    expect(state.executedSql.some((s) => s.includes("FROM employee_shift_assignments") && s.includes("FOR UPDATE"))).toBe(true);
  });

  it("protects complete truncated interval when pre-existing overlapping assignment has bounded effective_to after newEffectiveTo", async () => {
    // Pre-existing corrupted overlap: A (Jan 1..Apr 30) overlaps B (Mar 15..NULL)
    state.assignments = [
      { id: 1, employee_id: 10, shift_id: 1, effective_from: "2026-01-01", effective_to: "2026-04-30" },
      { id: 2, employee_id: 10, shift_id: 2, effective_from: "2026-03-15", effective_to: null },
    ];
    // Finalized payroll is in April (after newEffectiveTo = 2026-03-14, but within A's truncated tail)
    state.payrolls.push({ id: 201, employee_id: 10, payroll_month: 4, payroll_year: 2026, status: "FINALIZED" });

    const call = makeReqRes({ employee_id: 10, shift_id: 3, effective_from: "2026-02-01" });
    await assignShift(call.req, call.res);

    expect(call.res.status).toHaveBeenCalledWith(409);
    expect(state.assignments).toEqual([
      { id: 1, employee_id: 10, shift_id: 1, effective_from: "2026-01-01", effective_to: "2026-04-30" },
      { id: 2, employee_id: 10, shift_id: 2, effective_from: "2026-03-15", effective_to: null },
    ]);
  });

  it("keeps affected interval open-ended when pre-existing overlapping previous assignment had effective_to = NULL", async () => {
    // Pre-existing corrupted overlap: A (Jan 1..NULL) overlaps B (Mar 15..NULL)
    state.assignments = [
      { id: 1, employee_id: 10, shift_id: 1, effective_from: "2026-01-01", effective_to: null },
      { id: 2, employee_id: 10, shift_id: 2, effective_from: "2026-03-15", effective_to: null },
    ];
    state.payrolls.push({ id: 202, employee_id: 10, payroll_month: 5, payroll_year: 2026, status: "FINALIZED" });

    const call = makeReqRes({ employee_id: 10, shift_id: 3, effective_from: "2026-02-01" });
    await assignShift(call.req, call.res);

    expect(call.res.status).toHaveBeenCalledWith(409);
    expect(state.assignments[0].effective_to).toBeNull();
  });

  it("acquires matching pg_advisory_xact_lock keys in ascending chronological order before finalized check and skips unrelated months/employees", async () => {
    state.assignments = [
      { id: 1, employee_id: 10, shift_id: 1, effective_from: "2026-01-01", effective_to: "2026-05-31" },
      { id: 2, employee_id: 10, shift_id: 2, effective_from: "2026-06-01", effective_to: null },
    ];
    // Out-of-order payroll rows for employee 10 + unrelated employee 11 + unaffected month Jan 2026
    state.payrolls = [
      { id: 1, employee_id: 10, payroll_month: 4, payroll_year: 2026, status: "GENERATED" },
      { id: 2, employee_id: 10, payroll_month: 2, payroll_year: 2026, status: "GENERATED" },
      { id: 3, employee_id: 10, payroll_month: 3, payroll_year: 2026, status: "GENERATED" },
      { id: 4, employee_id: 10, payroll_month: 1, payroll_year: 2026, status: "FINALIZED" },
      { id: 5, employee_id: 11, payroll_month: 2, payroll_year: 2026, status: "FINALIZED" },
    ];

    const call = makeReqRes({ employee_id: 10, shift_id: 3, effective_from: "2026-02-15" });
    await assignShift(call.req, call.res);

    expect(call.res.status).toHaveBeenCalledWith(201);
    expect(state.advisoryLocks).toEqual([
      [10, 202602],
      [10, 202603],
      [10, 202604],
    ]);

    const firstLockIdx = state.executedSql.findIndex((s) => s.includes("pg_advisory_xact_lock"));
    const finalizedCheckIdx = state.executedSql.findIndex((s) => s.includes("status = 'FINALIZED'"));
    const updateAssignmentIdx = state.executedSql.findIndex((s) => s.startsWith("UPDATE employee_shift_assignments"));
    expect(firstLockIdx).toBeGreaterThan(-1);
    expect(finalizedCheckIdx).toBeGreaterThan(firstLockIdx);
    expect(updateAssignmentIdx).toBeGreaterThan(finalizedCheckIdx);
  });

  it("waits for an in-progress advisory lock holder and sees newly finalized payroll before modifying assignments", async () => {
    state.assignments = [
      { id: 1, employee_id: 10, shift_id: 1, effective_from: "2026-01-01", effective_to: null },
    ];
    state.payrolls = [
      { id: 1, employee_id: 10, payroll_month: 2, payroll_year: 2026, status: "GENERATED" },
    ];

    // Simulate finalizePayroll holding [10, 202602] and committing FINALIZED just as assignShift acquires the lock
    state.onAdvisoryLock = async (empId, lockPeriod) => {
      if (empId === 10 && lockPeriod === 202602) {
        state.payrolls[0].status = "FINALIZED";
      }
    };

    const call = makeReqRes({ employee_id: 10, shift_id: 3, effective_from: "2026-02-10" });
    await assignShift(call.req, call.res);

    expect(call.res.status).toHaveBeenCalledWith(409);
    expect(state.assignments).toEqual([
      { id: 1, employee_id: 10, shift_id: 1, effective_from: "2026-01-01", effective_to: null },
    ]);
  });

  it("rejects shift assignment to an INACTIVE employee with HTTP 409", async () => {
    state.employees = [{ id: 10, shift_id: 1, status: "INACTIVE" }];
    const call = makeReqRes({ employee_id: 10, shift_id: 2, effective_from: "2026-03-01" });

    await assignShift(call.req, call.res);

    expect(call.res.status).toHaveBeenCalledWith(409);
    expect(call.res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        message: "Cannot assign shift to an inactive employee",
      })
    );
    expect(state.assignments).toEqual([]);
  });

  it("rejects shift assignment when employee is missing with HTTP 404", async () => {
    state.employees = [];
    const call = makeReqRes({ employee_id: 999, shift_id: 2, effective_from: "2026-03-01" });

    await assignShift(call.req, call.res);

    expect(call.res.status).toHaveBeenCalledWith(404);
    expect(call.res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        message: "Employee not found",
      })
    );
  });
});
