import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

const {
  mockPoolQuery,
  mockPoolConnect,
  mockClientQuery,
  mockClientRelease,
  mockResolveOvertimeEligibility,
} = vi.hoisted(() => ({
  mockPoolQuery: vi.fn(),
  mockPoolConnect: vi.fn(),
  mockClientQuery: vi.fn(),
  mockClientRelease: vi.fn(),
  mockResolveOvertimeEligibility: vi.fn(),
}));

const mockClient = {
  query: mockClientQuery,
  release: mockClientRelease,
};

vi.mock("../../src/config/db", () => ({
  default: {
    query: mockPoolQuery,
    connect: mockPoolConnect,
  },
}));

vi.mock("../../src/services/overtimeEligibility.service", () => ({
  resolveEmployeeOvertimeEligibilityWithClient: mockResolveOvertimeEligibility,
}));

import { finalizePayroll, generatePayroll, updatePayrollForEmployee } from "../../src/controllers/payroll.controller";

describe("payroll controller", () => {
  let req: Partial<Request>;
  let res: Partial<Response>;
  let statusMock: ReturnType<typeof vi.fn>;
  let jsonMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockPoolConnect.mockResolvedValue(mockClient);
    mockResolveOvertimeEligibility.mockResolvedValue({
      eligible: true,
      reason: "ELIGIBLE",
      message: "Eligible",
      shift: null,
      category: null,
    });
    statusMock = vi.fn().mockReturnThis();
    jsonMock = vi.fn().mockReturnThis();
    res = {
      status: statusMock as unknown as Response["status"],
      json: jsonMock as unknown as Response["json"],
    };
  });

  describe("generatePayroll controller", () => {
    it("returns 400 for invalid month or year", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { month: 13, year: 2025 },
      };

      await generatePayroll(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(400);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: "Invalid month or year",
        }),
      );
    });

    it("skips employee when payroll is already generated for that employee and month", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { month: 1, year: 2026 },
      };

      // 1. Fetch active employees
      mockPoolQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: 101,
            employee_code: "EMP101",
            full_name: "John Doe",
            joining_date: "2025-01-01",
            leaving_date: null,
          },
        ],
      });

      // 2. Client queries inside outer transaction + per-employee savepoint:
      // BEGIN
      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      // SAVEPOINT sp_emp_0
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      // Advisory lock
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      // Duplicate payroll check for employee 101 -> already exists
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 999, status: "GENERATED" }],
      });
      // ROLLBACK
      mockClientQuery.mockResolvedValueOnce({ command: "ROLLBACK" });

      await generatePayroll(req as Request, res as Response);

      expect(mockClientQuery).toHaveBeenCalledWith(
        "SELECT pg_advisory_xact_lock($1, $2)",
        [101, 202601],
      );
      expect(mockClientQuery).toHaveBeenCalledWith(
        expect.stringContaining("FROM payroll"),
        [101, 1, 2026],
      );
      expect(statusMock).toHaveBeenCalledWith(400);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: "No payroll could be generated for the selected month",
          skippedEmployees: [
            expect.objectContaining({
              employee_id: 101,
              reason: "Payroll already generated for this employee and month",
            }),
          ],
        }),
      );
    });

    it("skips employee without overwriting when payroll is already FINALIZED for that employee and month", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { month: 1, year: 2026 },
      };

      // 1. Fetch active employees
      mockPoolQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: 101,
            employee_code: "EMP101",
            full_name: "John Doe",
            joining_date: "2025-01-01",
            leaving_date: null,
          },
        ],
      });

      // 2. Client queries inside per-employee transaction:
      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] }); // SAVEPOINT
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 999, status: "FINALIZED" }],
      });
      mockClientQuery.mockResolvedValueOnce({ command: "ROLLBACK" });

      await generatePayroll(req as Request, res as Response);

      expect(mockClientQuery).toHaveBeenCalledWith(
        "SELECT pg_advisory_xact_lock($1, $2)",
        [101, 202601],
      );
      expect(mockClientQuery).toHaveBeenCalledWith(
        expect.stringContaining("FROM payroll"),
        [101, 1, 2026],
      );
      expect(statusMock).toHaveBeenCalledWith(400);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: "No payroll could be generated for the selected month",
          skippedEmployees: [
            expect.objectContaining({
              employee_id: 101,
              reason: "Payroll is already finalized for this employee and month",
            }),
          ],
        }),
      );
    });

    it("successfully generates payroll for active employees with payable attendance", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { month: 1, year: 2026 },
      };

      // 1. Fetch active employees
      mockPoolQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: 101,
            employee_code: "EMP101",
            full_name: "John Doe",
            joining_date: "2025-01-01",
            leaving_date: null,
          },
        ],
      });

      // 2. Client queries inside per-employee transaction
      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] }); // SAVEPOINT
      mockClientQuery.mockResolvedValueOnce({ rows: [] }); // advisory lock
      // Duplicate check for employee 101 -> not generated yet
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 0,
        rows: [],
      });

      // 3. Salary structure for employee 101
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            basic_salary: "24000",
            hra: "6000",
            allowance: "3000",
            lic: "100",
            pf: "200",
            pt: "50",
            deduction: "0",
          },
        ],
      });

      // 4. Payroll adjustments for employee 101
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            electricity_bill: "50",
            advance_amount: "500",
            bonus: "1000",
            special_allowance: "200",
          },
        ],
      });

      // 5. Attendance rows for employee 101 (20 PRESENT, 2 HALF_DAY, 1 PAID_LEAVE, 8h OT, 30m fine)
      const emp101AttendanceRows = [
        ...Array.from({ length: 20 }, (_, i) => ({
          work_date: `2026-01-${String(i + 1).padStart(2, "0")}`,
          status: "PRESENT",
          overtime_hours: i === 0 ? 8 : 0,
          fine_minutes: i === 0 ? 30 : 0,
        })),
        { work_date: "2026-01-21", status: "HALF_DAY", overtime_hours: 0, fine_minutes: 0 },
        { work_date: "2026-01-22", status: "HALF_DAY", overtime_hours: 0, fine_minutes: 0 },
        { work_date: "2026-01-23", status: "PAID_LEAVE", overtime_hours: 0, fine_minutes: 0 },
      ];
      mockClientQuery.mockResolvedValueOnce({
        rowCount: emp101AttendanceRows.length,
        rows: emp101AttendanceRows,
      });

      // 6. INSERT payroll
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [],
      });
      mockClientQuery.mockResolvedValueOnce({ command: "COMMIT" });

      await generatePayroll(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(201);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          generatedCount: 1,
          skippedCount: 0,
        }),
      );

      // Verify salary structure query passed month-start date (Jan 2026 -> 2026-01-01) without LIMIT 1
      const salaryCall = mockClientQuery.mock.calls.find((call) =>
        typeof call[0] === "string" && call[0].includes("FROM salary_structures"),
      );
      expect(salaryCall).toBeDefined();
      expect(salaryCall![0]).toContain("effective_from <= $2::date");
      expect(salaryCall![0]).toContain("effective_to IS NULL");
      expect(salaryCall![0]).not.toContain("LIMIT 1");
      expect(salaryCall![1]).toEqual([101, "2026-01-01"]);

      const insertCall = mockClientQuery.mock.calls.find((call) =>
        typeof call[0] === "string" && call[0].includes("INSERT INTO payroll"),
      );

      expect(insertCall).toBeDefined();
      const params = insertCall![1];
      expect(params).toHaveLength(33);

      expect(params[0]).toBe(101);
      expect(params[1]).toBe(1);
      expect(params[2]).toBe(2026);
      expect(params[3]).toBe(33000);
      expect(params[4]).toBe(22);
      expect(params[5]).toBe(20);
      expect(params[6]).toBe(2);
      expect(params[7]).toBe(1);
      expect(params[8]).toBe(0);
      expect(params[9]).toBe(8);
      expect(params[10]).toBe(24000);
      expect(params[11]).toBe(6000);
      expect(params[12]).toBe(3000);
      expect(params[13]).toBe(774.19);
      expect(params[21]).toBe(0);
      expect(params[29]).toBe(17032.26);
      expect(params[30]).toBe(4258.06);
      expect(params[31]).toBe(2129.03);
      expect(params[23]).toBe(25393.54);
    });

    it("skips employees with no payable attendance and returns 400 if none generated", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { month: 1, year: 2026 },
      };

      mockPoolQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: 102,
            employee_code: "EMP102",
            full_name: "Jane Smith",
            joining_date: "2025-01-01",
            leaving_date: null,
          },
        ],
      });

      // Client queries inside per-employee transaction
      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] }); // SAVEPOINT
      mockClientQuery.mockResolvedValueOnce({ rows: [] }); // advisory lock
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 0,
        rows: [],
      });

      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            basic_salary: "20000",
            hra: "5000",
            allowance: "2000",
          },
        ],
      });

      mockClientQuery.mockResolvedValueOnce({
        rowCount: 0,
        rows: [],
      });

      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            present_days: 0,
            half_days: 0,
            paid_leaves: 0,
            overtime_hours: 0,
            fine_minutes: 0,
          },
        ],
      });
      mockClientQuery.mockResolvedValueOnce({ command: "ROLLBACK" });

      await generatePayroll(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(400);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: "No payroll could be generated for the selected month",
          skippedEmployees: [
            expect.objectContaining({
              employee_id: 102,
              reason: "No payable attendance or paid leave",
            }),
          ],
        }),
      );
    });

    it("skips employee without overwriting when payroll is already FINALIZED for that employee and month", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { month: 1, year: 2026 },
      };

      // 1. Fetch active employees
      mockPoolQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: 101,
            employee_code: "EMP101",
            full_name: "John Doe",
            joining_date: "2025-01-01",
            leaving_date: null,
          },
        ],
      });

      // 2. Client queries inside per-employee transaction:
      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] }); // SAVEPOINT
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 999, status: "FINALIZED" }],
      });
      mockClientQuery.mockResolvedValueOnce({ command: "ROLLBACK" });

      await generatePayroll(req as Request, res as Response);

      expect(mockClientQuery).toHaveBeenCalledWith(
        "SELECT pg_advisory_xact_lock($1, $2)",
        [101, 202601],
      );
      expect(mockClientQuery).toHaveBeenCalledWith(
        expect.stringContaining("FROM payroll"),
        [101, 1, 2026],
      );
      expect(statusMock).toHaveBeenCalledWith(400);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: "No payroll could be generated for the selected month",
          skippedEmployees: [
            expect.objectContaining({
              employee_id: 101,
              reason: "Payroll is already finalized for this employee and month",
            }),
          ],
        }),
      );
    });

    it("rejects cutoff_date for completed historical months with HTTP 400", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { month: 1, year: 2026, cutoff_date: "2026-01-15" },
      };

      await generatePayroll(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(400);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: "Cutoff date cannot be applied to completed historical payroll months.",
        }),
      );
    });

    it("rejects future month payroll generation with HTTP 400", async () => {
      // 2099-12 is certainly in the future
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { month: 12, year: 2099 },
      };

      await generatePayroll(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(400);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: "Cannot generate payroll for a future month.",
        }),
      );
    });

    it("requires cutoff_date when generating payroll for the current month", async () => {
      const now = new Date();
      // IST current month
      const currentYear = now.getFullYear();
      const currentMonth = now.getMonth() + 1;

      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { month: currentMonth, year: currentYear },
      };

      await generatePayroll(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(400);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: "Generating payroll for the ongoing month requires an explicit cutoff_date.",
        }),
      );
    });

    it("correctly applies cutoff date to attendance period and maintains full-month denominator", async () => {
      const now = new Date();
      const currentYear = now.getFullYear();
      const currentMonth = now.getMonth() + 1;
      const todayDay = now.getDate();
      // Cutoff date within ongoing month, on or before today
      const cutoffDayStr = todayDay < 10 ? `0${todayDay}` : `${todayDay}`;
      const monthStr = currentMonth < 10 ? `0${currentMonth}` : `${currentMonth}`;
      const cutoffDate = `${currentYear}-${monthStr}-${cutoffDayStr}`;

      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { month: currentMonth, year: currentYear, cutoff_date: cutoffDate },
      };

      // 1. Fetch active employees
      mockPoolQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: 201,
            employee_code: "EMP201",
            full_name: "Cutoff Test Employee",
            joining_date: `${currentYear}-01-01`,
            leaving_date: null,
          },
        ],
      });

      // 2. Client queries inside per-employee transaction
      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] }); // SAVEPOINT
      mockClientQuery.mockResolvedValueOnce({ rows: [] }); // advisory lock
      // Duplicate check -> not generated
      mockClientQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] });

      // Salary structure
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            basic_salary: "31000",
            hra: "0",
            allowance: "0",
            lic: "0",
            pf: "0",
            pt: "0",
            deduction: "0",
          },
        ],
      });

      // Payroll adjustments
      mockClientQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] });

      // Attendance rows: verify attendance query uses cutoffDate as upper bound ($3 and $5)
      const cutoffAttendanceRows = Array.from({ length: 10 }, (_, i) => ({
        work_date: `${currentYear}-${monthStr}-${String(i + 1).padStart(2, "0")}`,
        status: "PRESENT",
        overtime_hours: i === 0 ? 5 : 0,
        fine_minutes: 0,
      }));
      mockClientQuery.mockResolvedValueOnce({
        rowCount: cutoffAttendanceRows.length,
        rows: cutoffAttendanceRows,
      });

      // INSERT payroll
      mockClientQuery.mockResolvedValueOnce({ rowCount: 1, rows: [] });
      mockClientQuery.mockResolvedValueOnce({ command: "COMMIT" });

      await generatePayroll(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(201);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          generatedCount: 1,
        }),
      );

      // Verify salary structure query passed month-start date ($2) while attendance uses cutoffDate
      const currentMonthStart = `${currentYear}-${monthStr}-01`;
      const salaryCall = mockClientQuery.mock.calls.find((call) =>
        typeof call[0] === "string" && call[0].includes("FROM salary_structures"),
      );
      expect(salaryCall).toBeDefined();
      expect(salaryCall![0]).toContain("effective_from <= $2::date");
      expect(salaryCall![0]).not.toContain("LIMIT 1");
      expect(salaryCall![1]).toEqual([201, currentMonthStart]);

      // Verify attendance query passed cutoffDate as periodEndDateString ($3)
      const attendanceCall = mockClientQuery.mock.calls.find((call) =>
        typeof call[0] === "string" && call[0].includes("FROM attendance"),
      );
      expect(attendanceCall).toBeDefined();
      expect(attendanceCall![1][2]).toBe(cutoffDate); // periodEndDateString is cutoffDate

      // Verify calculation used full calendar month denominator
      const insertCall = mockClientQuery.mock.calls.find((call) =>
        typeof call[0] === "string" && call[0].includes("INSERT INTO payroll"),
      );
      expect(insertCall).toBeDefined();
      const params = insertCall![1];
      // Basic is 31000. Overtime hours is 5.
      // Denominator is calendar days in current month.
      // E.g. in Nov (30 days), per day basic = 31000/30.
      expect(params[0]).toBe(201);
      expect(params[4]).toBe(10); // payable days = 10
    });

    it("skips employee when joining date is after the cutoff date", async () => {
      const now = new Date();
      const currentYear = now.getFullYear();
      const currentMonth = now.getMonth() + 1;
      const todayDay = now.getDate();
      const cutoffDayStr = todayDay < 10 ? `0${todayDay}` : `${todayDay}`;
      const monthStr = currentMonth < 10 ? `0${currentMonth}` : `${currentMonth}`;
      const cutoffDate = `${currentYear}-${monthStr}-${cutoffDayStr}`;

      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { month: currentMonth, year: currentYear, cutoff_date: cutoffDate },
      };

      // Employee joined after cutoff
      const futureJoiningDate = new Date(`${cutoffDate}T12:00:00Z`);
      futureJoiningDate.setDate(futureJoiningDate.getDate() + 2);
      const joiningDateStr = futureJoiningDate.toISOString().split("T")[0];

      mockPoolQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: 202,
            employee_code: "EMP202",
            full_name: "Late Joiner",
            joining_date: joiningDateStr,
            leaving_date: null,
          },
        ],
      });

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] }); // SAVEPOINT
      mockClientQuery.mockResolvedValueOnce({ rows: [] }); // advisory lock
      mockClientQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // duplicate check
      mockClientQuery.mockResolvedValueOnce({ command: "ROLLBACK" });

      await generatePayroll(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(400);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          skippedEmployees: [
            expect.objectContaining({
              employee_id: 202,
              reason: "Employee joined after the selected cutoff date",
            }),
          ],
        }),
      );
    });
  });

  describe("updatePayrollForEmployee controller", () => {
    const samplePayrollRow = {
      id: 501,
      employee_id: 101,
      payroll_month: 4,
      payroll_year: 2026,
      gross_salary: 33000,
      payable_days: 22,
      present_days: 20,
      half_days: 2,
      paid_leaves: 1,
      fine_minutes: 30,
      overtime_hours: 8,
      basic: 24000,
      hra: 6000,
      other_allowance: 3000,
      system_overtime: 800,
      bonus: 500,
      special_allowance: 100,
      electricity_bill: 20,
      lic: 100,
      pf: 200,
      advance_amount: 300,
      pt: 50,
      system_fine: 206.25,
      salary_structure_deduction: 0,
      total_earnings: 25600,
      total_deductions: 876.25,
      net_pay_amount: 24723.75,
      minus_hra: 150,
      plus_ot_difference: 75,
      net_salary: 24648.75,
      earned_basic: 17600,
      earned_hra: 4400,
      earned_allowance: 2200,
    };

    const sampleAdjustmentRow = {
      id: 901,
      employee_id: 101,
      payroll_month: 4,
      payroll_year: 2026,
      electricity_bill: "80.00",
      advance_amount: "600.00",
      bonus: "1200.00",
      special_allowance: "300.00",
    };

    it("returns 400 for invalid employee ID, month, or year", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: "invalid", month: 4, year: 2026 },
      };

      await updatePayrollForEmployee(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(400);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: "Invalid employee ID, month, or year",
        }),
      );
      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it("successfully recalculates payroll using shared calculation service and transactions", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: 101, month: 4, year: 2026 },
      };

      // 1. BEGIN
      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      // 2. pg_advisory_xact_lock
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      // 3. SELECT FROM payroll FOR UPDATE
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [samplePayrollRow],
      });
      // 4. SELECT FROM payroll_adjustments FOR UPDATE
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [sampleAdjustmentRow],
      });
      // 5. UPDATE payroll
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [],
      });
      // 6. COMMIT
      mockClientQuery.mockResolvedValueOnce({ command: "COMMIT" });

      await updatePayrollForEmployee(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(200);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          message: "Payroll recalculated successfully",
        }),
      );

      // Verify transaction queries
      expect(mockClientQuery).toHaveBeenNthCalledWith(1, "BEGIN");
      expect(mockClientQuery).toHaveBeenNthCalledWith(
        2,
        "SELECT pg_advisory_xact_lock($1, $2)",
        [101, 202604],
      );
      expect(mockClientQuery).toHaveBeenNthCalledWith(
        3,
        expect.stringContaining("FOR UPDATE"),
        [101, 4, 2026],
      );
      expect(mockClientQuery).toHaveBeenNthCalledWith(
        4,
        expect.stringContaining("FOR UPDATE"),
        [101, 4, 2026],
      );

      // Verify UPDATE statement
      const updateCall = mockClientQuery.mock.calls.find((call) =>
        typeof call[0] === "string" && call[0].includes("UPDATE payroll"),
      );
      expect(updateCall).toBeDefined();

      const params = updateCall![1];
      // $1: bonus = 1200
      expect(params[0]).toBe(1200);
      // $2: specialAllowance = 300
      expect(params[1]).toBe(300);
      // $3: electricityBill = 80
      expect(params[2]).toBe(80);
      // $4: advanceAmount = 600
      expect(params[3]).toBe(600);
      // $5: systemOvertime (April 30 days: 24000/30/8 = 100/hr * 8 = 800)
      expect(params[4]).toBe(800);
      // $6: systemFine is retired and must be 0 even when historical fine_minutes > 0
      expect(params[5]).toBe(0);
      // $10: minusHra preserved = 150
      expect(params[9]).toBe(150);
      // $11: plusOtDifference preserved = 75
      expect(params[10]).toBe(75);

      // Net salary = netPayAmount - 150 + 75
      expect(params[11]).toBe(params[8] - 150 + 75);

      // Verify COMMIT and client.release
      expect(mockClientQuery).toHaveBeenLastCalledWith("COMMIT");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("preserves existing minus_hra and plus_ot_difference values in calculation", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: 101, month: 4, year: 2026 },
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{
          ...samplePayrollRow,
          minus_hra: 250.50,
          plus_ot_difference: 120.25,
        }],
      });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [sampleAdjustmentRow],
      });
      mockClientQuery.mockResolvedValueOnce({ rowCount: 1, rows: [] });
      mockClientQuery.mockResolvedValueOnce({ command: "COMMIT" });

      await updatePayrollForEmployee(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(200);

      const updateCall = mockClientQuery.mock.calls.find((call) =>
        typeof call[0] === "string" && call[0].includes("UPDATE payroll"),
      );
      const params = updateCall![1];
      expect(params[9]).toBe(250.50);
      expect(params[10]).toBe(120.25);
      expect(params[11]).toBe(Number((params[8] - 250.50 + 120.25).toFixed(2)));
    });

    it("defaults all four adjustments to zero when no adjustment record exists", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: 101, month: 4, year: 2026 },
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [samplePayrollRow],
      });
      // Empty adjustments result
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 0,
        rows: [],
      });
      mockClientQuery.mockResolvedValueOnce({ rowCount: 1, rows: [] });
      mockClientQuery.mockResolvedValueOnce({ command: "COMMIT" });

      await updatePayrollForEmployee(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(200);

      const updateCall = mockClientQuery.mock.calls.find((call) =>
        typeof call[0] === "string" && call[0].includes("UPDATE payroll"),
      );
      const params = updateCall![1];
      expect(params[0]).toBe(0); // bonus
      expect(params[1]).toBe(0); // specialAllowance
      expect(params[2]).toBe(0); // electricityBill
      expect(params[3]).toBe(0); // advanceAmount
    });

    it("returns HTTP 404 and rolls back when payroll record does not exist", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: 999, month: 4, year: 2026 },
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 0,
        rows: [],
      });
      mockClientQuery.mockResolvedValueOnce({ command: "ROLLBACK" });

      await updatePayrollForEmployee(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(404);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: "Payroll record not found",
        }),
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("produces identical totals on repeated recalculation with identical adjustments (idempotency)", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: 101, month: 4, year: 2026 },
      };

      const setupMocks = () => {
        mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
        mockClientQuery.mockResolvedValueOnce({ rows: [] });
        mockClientQuery.mockResolvedValueOnce({
          rowCount: 1,
          rows: [samplePayrollRow],
        });
        mockClientQuery.mockResolvedValueOnce({
          rowCount: 1,
          rows: [sampleAdjustmentRow],
        });
        mockClientQuery.mockResolvedValueOnce({ rowCount: 1, rows: [] });
        mockClientQuery.mockResolvedValueOnce({ command: "COMMIT" });
      };

      // Call 1
      setupMocks();
      await updatePayrollForEmployee(req as Request, res as Response);

      const firstUpdateCall = mockClientQuery.mock.calls.find((call) =>
        typeof call[0] === "string" && call[0].includes("UPDATE payroll"),
      );
      const firstParams = [...firstUpdateCall![1]];

      // Reset calls and execute Call 2
      mockClientQuery.mockReset();
      setupMocks();
      await updatePayrollForEmployee(req as Request, res as Response);

      const secondUpdateCall = mockClientQuery.mock.calls.find((call) =>
        typeof call[0] === "string" && call[0].includes("UPDATE payroll"),
      );
      const secondParams = [...secondUpdateCall![1]];

      expect(firstParams).toEqual(secondParams);
    });

    it("uses historical payroll salary components without querying salary_structures", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: 101, month: 4, year: 2026 },
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{
          ...samplePayrollRow,
          basic: 50000, // Historical basic differs from current
          hra: 10000,
          other_allowance: 5000,
        }],
      });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [sampleAdjustmentRow],
      });
      mockClientQuery.mockResolvedValueOnce({ rowCount: 1, rows: [] });
      mockClientQuery.mockResolvedValueOnce({ command: "COMMIT" });

      await updatePayrollForEmployee(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(200);

      // Verify salary_structures table was never queried
      const queriedSalaryStructure = mockClientQuery.mock.calls.some((call) =>
        typeof call[0] === "string" && call[0].includes("salary_structures"),
      );
      expect(queriedSalaryStructure).toBe(false);

      // Overtime for April (30 days): 50000 / 30 / 8 = 208.33/hr * 8 = 1666.67
      const updateCall = mockClientQuery.mock.calls.find((call) =>
        typeof call[0] === "string" && call[0].includes("UPDATE payroll"),
      );
      expect(updateCall![1][4]).toBe(1666.67);
    });

    it("does not overwrite attendance metrics or salary components in UPDATE statement", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: 101, month: 4, year: 2026 },
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [samplePayrollRow],
      });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [sampleAdjustmentRow],
      });
      mockClientQuery.mockResolvedValueOnce({ rowCount: 1, rows: [] });
      mockClientQuery.mockResolvedValueOnce({ command: "COMMIT" });

      await updatePayrollForEmployee(req as Request, res as Response);

      const updateCall = mockClientQuery.mock.calls.find((call) =>
        typeof call[0] === "string" && call[0].includes("UPDATE payroll"),
      );
      const sql = updateCall![0] as string;

      // Columns that MUST NOT be modified by update:
      expect(sql).not.toMatch(/present_days\s*=/);
      expect(sql).not.toMatch(/half_days\s*=/);
      expect(sql).not.toMatch(/paid_leaves\s*=/);
      expect(sql).not.toMatch(/fine_minutes\s*=/);
      expect(sql).not.toMatch(/overtime_hours\s*=/);
      expect(sql).not.toMatch(/payable_overtime_hours\s*=/);
      expect(sql).not.toMatch(/\bbasic\s*=/);
      expect(sql).not.toMatch(/\bhra\s*=/);
      expect(sql).not.toMatch(/\bother_allowance\s*=/);
      expect(sql).not.toMatch(/gross_salary\s*=/);
      expect(sql).not.toMatch(/earned_basic\s*=/);
      expect(sql).not.toMatch(/earned_hra\s*=/);
      expect(sql).not.toMatch(/earned_allowance\s*=/);
    });

    it("rolls back transaction and releases client on database error", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: 101, month: 4, year: 2026 },
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [samplePayrollRow],
      });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [sampleAdjustmentRow],
      });
      // Simulate UPDATE failure
      mockClientQuery.mockRejectedValueOnce(new Error("Simulated database update failure"));
      mockClientQuery.mockResolvedValueOnce({ command: "ROLLBACK" });

      await updatePayrollForEmployee(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(500);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: "Failed to recalculate payroll",
        }),
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("handles rollback error gracefully when rollback also fails", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: 101, month: 4, year: 2026 },
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [samplePayrollRow],
      });
      // Simulate SELECT adjustments failure
      mockClientQuery.mockRejectedValueOnce(new Error("DB failure during adjustment query"));
      // Simulate ROLLBACK also failing
      mockClientQuery.mockRejectedValueOnce(new Error("Rollback connection lost"));

      await updatePayrollForEmployee(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(500);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: "Failed to recalculate payroll",
        }),
      );
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("rejects recalculation with 409 Conflict when payroll is already FINALIZED", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: 101, month: 4, year: 2026 },
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ ...samplePayrollRow, status: "FINALIZED" }],
      });
      mockClientQuery.mockResolvedValueOnce({ command: "ROLLBACK" });

      await updatePayrollForEmployee(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(409);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: expect.stringContaining("already finalized"),
        }),
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });
  });

  describe("finalizePayroll controller", () => {
    it("returns 400 for invalid month, year, or employee ID", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: "invalid", month: 13, year: 2026 },
      };

      await finalizePayroll(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(400);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: "Invalid employee ID, month, or year",
        }),
      );
      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it("returns 404 when payroll record is not found", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: 101, month: 4, year: 2026 },
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] }); // advisory lock
      mockClientQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // SELECT FOR UPDATE
      mockClientQuery.mockResolvedValueOnce({ command: "ROLLBACK" });

      await finalizePayroll(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(404);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: expect.stringContaining("Payroll record not found"),
        }),
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("returns 409 when payroll record is already FINALIZED", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: 101, month: 4, year: 2026 },
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 50, status: "FINALIZED" }],
      });
      mockClientQuery.mockResolvedValueOnce({ command: "ROLLBACK" });

      await finalizePayroll(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(409);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: expect.stringContaining("Payroll is already finalized"),
        }),
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("returns 409 when employee has MISSING_CHECKOUT attendance exception", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: 101, month: 4, year: 2026 },
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 50, status: "GENERATED" }],
      });
      // 1. Missing checkout query returns 1 row
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 10, attendance_date: "2026-04-05", status: "MISSING_CHECKOUT" }],
      });
      // 2. has_machine_conflict column check -> empty
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 0,
        rows: [],
      });
      // 3. attendance_processing_jobs check -> exists
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ regclass: "attendance_processing_jobs" }],
      });
      // 4. queue anomalies query -> 0
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 0,
        rows: [],
      });
      // ROLLBACK
      mockClientQuery.mockResolvedValueOnce({ command: "ROLLBACK" });

      await finalizePayroll(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(409);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: expect.stringContaining("unresolved attendance exception"),
          unresolved_exceptions_count: 1,
        }),
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("returns 409 when employee has machine conflict (has_machine_conflict = TRUE)", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: 101, month: 4, year: 2026 },
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 50, status: "GENERATED" }],
      });
      // 1. Missing checkout count = 0
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 0,
        rows: [],
      });
      // 2. has_machine_conflict column check -> exists
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ column_name: "has_machine_conflict" }],
      });
      // 3. machine conflict query -> 1 conflict
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 11, attendance_date: "2026-04-06", conflict_details: "Conflict" }],
      });
      // 4. attendance_processing_jobs check -> exists
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ regclass: "attendance_processing_jobs" }],
      });
      // 5. queue anomalies query -> 0
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 0,
        rows: [],
      });
      // ROLLBACK
      mockClientQuery.mockResolvedValueOnce({ command: "ROLLBACK" });

      await finalizePayroll(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(409);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: expect.stringContaining("unresolved attendance exception"),
          unresolved_exceptions_count: 1,
        }),
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("returns 409 when employee has queued anomalous attendance jobs", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: 101, month: 4, year: 2026 },
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 50, status: "GENERATED" }],
      });
      // 1. Missing checkout count = 0
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 0,
        rows: [],
      });
      // 2. has_machine_conflict column check -> empty
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 0,
        rows: [],
      });
      // 3. attendance_processing_jobs check -> exists
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ regclass: "attendance_processing_jobs" }],
      });
      // 4. anomalous jobs query -> 1 failed job
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 12, work_date: "2026-04-07", status: "FAILED", last_error: "Sync error" }],
      });
      // ROLLBACK
      mockClientQuery.mockResolvedValueOnce({ command: "ROLLBACK" });

      await finalizePayroll(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(409);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: expect.stringContaining("unresolved attendance exception"),
          unresolved_exceptions_count: 1,
        }),
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("successfully finalizes payroll when all checks pass and sets finalized_at/finalized_by", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: 101, month: 4, year: 2026 },
        user: { id: 7, employee_id: 7, role: "ADMIN", email: "admin@hospital.com" },
      } as unknown as Request;

      const finalizedRow = {
        id: 50,
        employee_id: 101,
        payroll_month: 4,
        payroll_year: 2026,
        status: "FINALIZED",
        finalized_at: new Date().toISOString(),
        finalized_by: 7,
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      // Advisory lock
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      // SELECT FOR UPDATE
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 50, status: "GENERATED" }],
      });
      // 1. Missing checkout count = 0
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 0,
        rows: [],
      });
      // 2. has_machine_conflict column check -> exists
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ column_name: "has_machine_conflict" }],
      });
      // 3. machine conflict query -> 0
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 0,
        rows: [],
      });
      // 4. attendance_processing_jobs check -> exists
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ regclass: "attendance_processing_jobs" }],
      });
      // 5. anomalous jobs query -> 0
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 0,
        rows: [],
      });
      // 6. Check finalized columns exist
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 2,
        rows: [{ column_name: "finalized_at" }, { column_name: "finalized_by" }],
      });
      // 7. UPDATE payroll
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [finalizedRow],
      });
      // 8. COMMIT
      mockClientQuery.mockResolvedValueOnce({ command: "COMMIT" });

      await finalizePayroll(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(200);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          message: "Payroll finalized successfully",
          data: expect.objectContaining({
            payroll_id: 50,
            employee_id: 101,
            payroll_month: 4,
            payroll_year: 2026,
            status: "FINALIZED",
          }),
        }),
      );

      // Verify advisory lock was acquired with employeeId = 101, lockPeriod = 202604
      expect(mockClientQuery).toHaveBeenNthCalledWith(
        2,
        "SELECT pg_advisory_xact_lock($1, $2)",
        [101, 202604],
      );

      expect(mockClientQuery).toHaveBeenLastCalledWith("COMMIT");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("confirms individual employee finalization: employee A exception does not block employee B", async () => {
      // 1. Employee A (101) has an exception and fails
      const reqA = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: 101, month: 4, year: 2026 },
      };
      const resA = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] }); // lock for 101
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 50, status: "GENERATED" }],
      });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 10, attendance_date: "2026-04-05", status: "MISSING_CHECKOUT" }], // missing checkout
      });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 0,
        rows: [], // col conflict
      });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ regclass: "attendance_processing_jobs" }], // jobs table exists
      });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 0,
        rows: [], // no anomalous jobs
      });
      mockClientQuery.mockResolvedValueOnce({ command: "ROLLBACK" });

      await finalizePayroll(reqA as Request, resA as unknown as Response);
      expect(resA.status).toHaveBeenCalledWith(409);

      // 2. Employee B (102) has NO exceptions and succeeds independently
      const reqB = {
        body: { employee_id: 102, month: 4, year: 2026 },
        user: { id: 7, employee_id: 7, role: "ADMIN", email: "admin@hospital.com" },
      };
      const resB = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
      };

      const finalizedRowB = {
        id: 51,
        employee_id: 102,
        payroll_month: 4,
        payroll_year: 2026,
        status: "FINALIZED",
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] }); // lock for 102
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 51, status: "GENERATED" }],
      });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 0,
        rows: [], // no missing checkout
      });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 0,
        rows: [], // no machine conflict
      });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ regclass: "attendance_processing_jobs" }], // jobs table exists
      });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 0,
        rows: [], // no anomalous jobs
      });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 2,
        rows: [{ column_name: "finalized_at" }, { column_name: "finalized_by" }],
      });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [finalizedRowB],
      });
      mockClientQuery.mockResolvedValueOnce({ command: "COMMIT" });

      await finalizePayroll(reqB as Request, resB as unknown as Response);
      expect(resB.status).toHaveBeenCalledWith(200);
      expect(resB.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          message: "Payroll finalized successfully",
        }),
      );
    });

    it("rejects finalization with HTTP 500 and rolls back when attendance_processing_jobs is missing", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: 101, month: 4, year: 2026 },
        user: { id: 7, employee_id: 7, role: "ADMIN", email: "admin@hospital.com" },
      } as unknown as Request;

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] }); // lock
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 50, status: "GENERATED" }],
      });
      // 1. Missing checkout count = 0
      mockClientQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] });
      // 2. Machine conflict check
      mockClientQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] });
      // 3. attendance_processing_jobs check -> table missing (regclass: null)
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ regclass: null }],
      });
      // Transaction must be rolled back immediately
      mockClientQuery.mockResolvedValueOnce({ command: "ROLLBACK" });

      await finalizePayroll(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(500);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: expect.stringContaining("Required table 'attendance_processing_jobs' is missing"),
        }),
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("rejects finalization with HTTP 500 when audit columns (finalized_at, finalized_by) are missing from schema", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: 101, month: 4, year: 2026 },
        user: { id: 7, employee_id: 7, role: "ADMIN", email: "admin@hospital.com" },
      } as unknown as Request;

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] }); // lock
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 50, status: "GENERATED" }],
      });
      // Exceptions pass
      mockClientQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // missing checkout
      mockClientQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ column_name: "has_machine_conflict" }] });
      mockClientQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // machine conflict
      mockClientQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ regclass: "attendance_processing_jobs" }] });
      mockClientQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // anomalous jobs
      // Column check returns 0 columns found
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 0,
        rows: [],
      });
      mockClientQuery.mockResolvedValueOnce({ command: "ROLLBACK" });

      await finalizePayroll(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(500);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: expect.stringContaining("Required audit columns (finalized_at, finalized_by) are missing"),
        }),
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
    });

    it("rejects finalization with HTTP 403 when user is missing or not ADMIN", async () => {
      req = {
        body: { employee_id: 101, month: 4, year: 2026 },
        user: { id: 101, employee_id: 101, role: "EMPLOYEE", email: "emp@hospital.com" },
      } as unknown as Request;

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] }); // lock
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 50, status: "GENERATED" }],
      });
      // Exceptions pass
      mockClientQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] });
      mockClientQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] });
      mockClientQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ regclass: "attendance_processing_jobs" }] });
      mockClientQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // queue anomalies
      // Column check
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 2,
        rows: [{ column_name: "finalized_at" }, { column_name: "finalized_by" }],
      });
      mockClientQuery.mockResolvedValueOnce({ command: "ROLLBACK" });

      await finalizePayroll(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(403);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: expect.stringContaining("Forbidden"),
        }),
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
    });

    it("rolls back transaction and releases client on unexpected database error", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: 101, month: 4, year: 2026 },
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      mockClientQuery.mockRejectedValueOnce(new Error("Unexpected DB crash during row lock"));
      mockClientQuery.mockResolvedValueOnce({ command: "ROLLBACK" });

      await finalizePayroll(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(500);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: "Failed to finalize payroll",
        }),
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });
  });

  describe("Batch 2B: overtime eligibility & payable_overtime_hours", () => {
    function setupSingleEmployeeGen(
      attendanceRows: Array<{ work_date: string; status: string; overtime_hours: unknown; fine_minutes: unknown }>,
      employees = [
        {
          id: 101,
          employee_code: "EMP101",
          full_name: "Test Employee",
          joining_date: "2025-01-01",
          leaving_date: null,
        },
      ]
    ) {
      mockPoolQuery.mockResolvedValueOnce({ rowCount: employees.length, rows: employees });
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT sp_emp_0
        .mockResolvedValueOnce({ rows: [] }) // advisory lock
        .mockResolvedValueOnce({ rowCount: 0, rows: [] }) // duplicate payroll check
        .mockResolvedValueOnce({
          rowCount: 1,
          rows: [{ basic_salary: "24800", hra: "0", allowance: "0", lic: "0", pf: "0", pt: "0", deduction: "0" }],
        }) // salary structure
        .mockResolvedValueOnce({ rowCount: 0, rows: [] }) // payroll_adjustments
        .mockResolvedValueOnce({ rowCount: attendanceRows.length, rows: attendanceRows }) // attendance rows
        .mockResolvedValueOnce({ rowCount: 1, rows: [] }) // INSERT payroll
        .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT sp_emp_0
        .mockResolvedValueOnce({ rows: [] }) // audit log
        .mockResolvedValueOnce({ command: "COMMIT" });
    }

    it("stores actual overtime_hours and payable_overtime_hours separately for eligible employee", async () => {
      req = { user: { id: 1, role: "ADMIN" } as any, body: { month: 1, year: 2026 } };
      setupSingleEmployeeGen([
        { work_date: "2026-01-05", status: "PRESENT", overtime_hours: 8, fine_minutes: 0 },
      ]);

      await generatePayroll(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(201);
      expect(mockResolveOvertimeEligibility).toHaveBeenCalledWith(mockClient, 101, "2026-01-05");
      const insertCall = mockClientQuery.mock.calls.find(
        (c) => typeof c[0] === "string" && c[0].includes("INSERT INTO payroll")
      );
      const params = insertCall![1];
      expect(params[9]).toBe(8); // overtime_hours
      expect(params[32]).toBe(8); // payable_overtime_hours
      expect(params[13]).toBe(800); // 24800 / 31 / 8 * 8 = 800
    });

    it("stores actual overtime_hours > 0, payable_overtime_hours = 0, and system_overtime = 0 when ineligible", async () => {
      req = { user: { id: 1, role: "ADMIN" } as any, body: { month: 1, year: 2026 } };
      mockResolveOvertimeEligibility.mockResolvedValueOnce({
        eligible: false,
        reason: "CATEGORY_NOT_ELIGIBLE",
        message: "Category ineligible",
        shift: null,
        category: null,
      });
      setupSingleEmployeeGen([
        { work_date: "2026-01-06", status: "PRESENT", overtime_hours: 6.5, fine_minutes: 0 },
      ]);

      await generatePayroll(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(201);
      const insertCall = mockClientQuery.mock.calls.find(
        (c) => typeof c[0] === "string" && c[0].includes("INSERT INTO payroll")
      );
      const params = insertCall![1];
      expect(params[9]).toBe(6.5); // overtime_hours preserved
      expect(params[32]).toBe(0); // explicit non-NULL zero payable_overtime_hours
      expect(params[13]).toBe(0); // system_overtime = 0
    });

    it("aggregates mixed eligible/ineligible days and ignores negative, NaN, and excluded statuses", async () => {
      req = { user: { id: 1, role: "ADMIN" } as any, body: { month: 1, year: 2026 } };
      mockResolveOvertimeEligibility
        .mockResolvedValueOnce({ eligible: true, reason: "ELIGIBLE", message: "OK", shift: null, category: null })
        .mockResolvedValueOnce({ eligible: false, reason: "SHIFT_NOT_ALLOWED", message: "No", shift: null, category: null });

      setupSingleEmployeeGen([
        { work_date: "2026-01-02", status: "PRESENT", overtime_hours: 3, fine_minutes: 0 },
        { work_date: "2026-01-03", status: "PRESENT", overtime_hours: 5, fine_minutes: 0 },
        { work_date: "2026-01-04", status: "PRESENT", overtime_hours: -2, fine_minutes: 0 },
        { work_date: "2026-01-05", status: "PRESENT", overtime_hours: "NaN", fine_minutes: 0 },
        { work_date: "2026-01-06", status: "MISSING_CHECKOUT", overtime_hours: 4, fine_minutes: 0 },
        { work_date: "2026-01-07", status: "FUTURE", overtime_hours: 6, fine_minutes: 0 },
        { work_date: "2026-01-08", status: "UNMARKED", overtime_hours: 7, fine_minutes: 0 },
      ]);

      await generatePayroll(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(201);
      expect(mockResolveOvertimeEligibility).toHaveBeenNthCalledWith(1, mockClient, 101, "2026-01-02");
      expect(mockResolveOvertimeEligibility).toHaveBeenNthCalledWith(2, mockClient, 101, "2026-01-03");
      expect(mockResolveOvertimeEligibility).toHaveBeenCalledTimes(2);

      const updateAttendanceCalls = mockClientQuery.mock.calls.filter(
        (c) => typeof c[0] === "string" && /UPDATE\s+attendance/i.test(c[0])
      );
      expect(updateAttendanceCalls).toHaveLength(0);

      const insertCall = mockClientQuery.mock.calls.find(
        (c) => typeof c[0] === "string" && c[0].includes("INSERT INTO payroll")
      );
      const params = insertCall![1];
      expect(params[9]).toBe(8); // actual = 3 + 5
      expect(params[32]).toBe(3); // payable = 3 only
      expect(params[13]).toBe(300); // 24800 / 31 / 8 * 3 = 300
    });

    it("rolls back only employee savepoint and skips employee on LOOKUP_ERROR", async () => {
      req = { user: { id: 1, role: "ADMIN" } as any, body: { month: 1, year: 2026 } };
      mockPoolQuery.mockResolvedValueOnce({
        rowCount: 2,
        rows: [
          { id: 101, employee_code: "EMP101", full_name: "Err Emp", joining_date: "2025-01-01", leaving_date: null },
          { id: 102, employee_code: "EMP102", full_name: "Ok Emp", joining_date: "2025-01-01", leaving_date: null },
        ],
      });

      mockResolveOvertimeEligibility
        .mockResolvedValueOnce({
          eligible: false,
          reason: "LOOKUP_ERROR",
          message: "DB error",
          shift: null,
          category: null,
          error: "timeout",
        })
        .mockResolvedValueOnce({
          eligible: true,
          reason: "ELIGIBLE",
          message: "OK",
          shift: null,
          category: null,
        });

      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        // Emp 101
        .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT sp_emp_0
        .mockResolvedValueOnce({ rows: [] }) // lock
        .mockResolvedValueOnce({ rowCount: 0, rows: [] }) // dup
        .mockResolvedValueOnce({ rowCount: 1, rows: [{ basic_salary: "24800", hra: "0", allowance: "0" }] })
        .mockResolvedValueOnce({ rowCount: 0, rows: [] }) // adj
        .mockResolvedValueOnce({
          rowCount: 1,
          rows: [{ work_date: "2026-01-05", status: "PRESENT", overtime_hours: 2, fine_minutes: 0 }],
        })
        .mockResolvedValueOnce({ rows: [] }) // ROLLBACK TO SAVEPOINT sp_emp_0
        .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT sp_emp_0
        // Emp 102
        .mockResolvedValueOnce({ rows: [] }) // SAVEPOINT sp_emp_1
        .mockResolvedValueOnce({ rows: [] }) // lock
        .mockResolvedValueOnce({ rowCount: 0, rows: [] }) // dup
        .mockResolvedValueOnce({ rowCount: 1, rows: [{ basic_salary: "24800", hra: "0", allowance: "0" }] })
        .mockResolvedValueOnce({ rowCount: 0, rows: [] }) // adj
        .mockResolvedValueOnce({
          rowCount: 1,
          rows: [{ work_date: "2026-01-05", status: "PRESENT", overtime_hours: 2, fine_minutes: 0 }],
        })
        .mockResolvedValueOnce({ rowCount: 1, rows: [] }) // INSERT
        .mockResolvedValueOnce({ rows: [] }) // RELEASE SAVEPOINT sp_emp_1
        .mockResolvedValueOnce({ rows: [] }) // audit
        .mockResolvedValueOnce({ command: "COMMIT" });

      await generatePayroll(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(201);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          generatedCount: 1,
          skippedCount: 1,
          skippedEmployees: [
            expect.objectContaining({
              employee_id: 101,
              reason: "Overtime eligibility lookup failed",
            }),
          ],
        })
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK TO SAVEPOINT sp_emp_0");
      expect(mockClientQuery).toHaveBeenCalledWith("RELEASE SAVEPOINT sp_emp_0");
      const insertCalls = mockClientQuery.mock.calls.filter(
        (c) => typeof c[0] === "string" && c[0].includes("INSERT INTO payroll")
      );
      expect(insertCalls).toHaveLength(1);
      expect(insertCalls[0][1][0]).toBe(102);
    });

    it("recalculates using explicit payable_overtime_hours=0 without falling back to overtime_hours and keeps plus_ot_difference independent", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: 101, month: 1, year: 2026 },
      };

      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [] }) // lock
        .mockResolvedValueOnce({
          rowCount: 1,
          rows: [
            {
              id: 50,
              employee_id: 101,
              payroll_month: 1,
              payroll_year: 2026,
              status: "GENERATED",
              present_days: 31,
              half_days: 0,
              paid_leaves: 0,
              fine_minutes: 0,
              overtime_hours: "10.00",
              payable_overtime_hours: "0.00",
              basic: "24800",
              hra: "0",
              other_allowance: "0",
              lic: "0",
              pf: "0",
              pt: "0",
              salary_structure_deduction: "0",
              minus_hra: "0",
              plus_ot_difference: "250",
            },
          ],
        })
        .mockResolvedValueOnce({ rowCount: 0, rows: [] }) // adjustments
        .mockResolvedValueOnce({ rowCount: 1, rows: [] }) // UPDATE payroll
        .mockResolvedValueOnce({ rows: [] }) // audit
        .mockResolvedValueOnce({ command: "COMMIT" });

      await updatePayrollForEmployee(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(200);
      const updateCall = mockClientQuery.mock.calls.find(
        (c) => typeof c[0] === "string" && c[0].includes("UPDATE payroll")
      );
      const params = updateCall![1];
      expect(params[4]).toBe(0); // system_overtime = 0 (did not fall back to overtime_hours=10)
      expect(params[10]).toBe(250); // plus_ot_difference preserved independently
      expect(params[11]).toBe(25050); // 24800 + 250
    });

    it("recalculates using positive payable_overtime_hours rather than actual overtime_hours", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: 101, month: 1, year: 2026 },
      };

      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({
          rowCount: 1,
          rows: [
            {
              id: 51,
              employee_id: 101,
              payroll_month: 1,
              payroll_year: 2026,
              status: "GENERATED",
              present_days: 31,
              half_days: 0,
              paid_leaves: 0,
              fine_minutes: 0,
              overtime_hours: "10.00",
              payable_overtime_hours: "4.00",
              basic: "24800",
              hra: "0",
              other_allowance: "0",
              lic: "0",
              pf: "0",
              pt: "0",
              salary_structure_deduction: "0",
              minus_hra: "0",
              plus_ot_difference: "0",
            },
          ],
        })
        .mockResolvedValueOnce({ rowCount: 0, rows: [] })
        .mockResolvedValueOnce({ rowCount: 1, rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      await updatePayrollForEmployee(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(200);
      const updateCall = mockClientQuery.mock.calls.find(
        (c) => typeof c[0] === "string" && c[0].includes("UPDATE payroll")
      );
      expect(updateCall![1][4]).toBe(400); // 24800 / 31 / 8 * 4 = 400
    });

    it("preserves legacy NULL payable_overtime_hours basis on recalculation and blocks FINALIZED payroll", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: { employee_id: 101, month: 1, year: 2026 },
      };

      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({
          rowCount: 1,
          rows: [
            {
              id: 52,
              employee_id: 101,
              payroll_month: 1,
              payroll_year: 2026,
              status: "GENERATED",
              present_days: 31,
              half_days: 0,
              paid_leaves: 0,
              fine_minutes: 0,
              overtime_hours: "5.00",
              payable_overtime_hours: null,
              basic: "24800",
              hra: "0",
              other_allowance: "0",
              lic: "0",
              pf: "0",
              pt: "0",
              salary_structure_deduction: "0",
              minus_hra: "0",
              plus_ot_difference: "0",
            },
          ],
        })
        .mockResolvedValueOnce({ rowCount: 0, rows: [] })
        .mockResolvedValueOnce({ rowCount: 1, rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      await updatePayrollForEmployee(req as Request, res as Response);
      expect(statusMock).toHaveBeenCalledWith(200);
      const updateCall = mockClientQuery.mock.calls.find(
        (c) => typeof c[0] === "string" && c[0].includes("UPDATE payroll")
      );
      expect(updateCall![1][4]).toBe(500); // legacy NULL falls back to overtime_hours=5 -> 500

      // FINALIZED payroll remains protected (409)
      vi.clearAllMocks();
      mockPoolConnect.mockResolvedValue(mockClient);
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 52, status: "FINALIZED" }] })
        .mockResolvedValueOnce({ command: "ROLLBACK" });

      await updatePayrollForEmployee(req as Request, res as Response);
      expect(statusMock).toHaveBeenCalledWith(409);
    });
  });
});
