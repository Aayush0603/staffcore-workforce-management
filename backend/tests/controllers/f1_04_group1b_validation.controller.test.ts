import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Request, Response } from "express";

const { mockQuery, mockClientQuery, mockClientRelease, mockPoolConnect } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockClientQuery: vi.fn(),
  mockClientRelease: vi.fn(),
  mockPoolConnect: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    query: mockQuery,
    connect: mockPoolConnect,
  },
}));

import * as employeeCtrl from "../../src/controllers/employee.controller";
import * as personalCtrl from "../../src/controllers/employeePersonalController";
import * as addressCtrl from "../../src/controllers/employeeAddressController";
import * as employmentCtrl from "../../src/controllers/employeeEmploymentController";
import * as bankCtrl from "../../src/controllers/employeeBankController";
import * as shiftCtrl from "../../src/controllers/shift.controller";
import * as salaryCtrl from "../../src/controllers/salaryStructure.controller";
import * as adjCtrl from "../../src/controllers/payrollAdjustment.controller";

function createReqRes(body: unknown = {}, params: Record<string, string> = {}) {
  const req = { body, params, user: { id: 1, role: "ADMIN" } } as unknown as Request;
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  } as unknown as Response;
  return { req, res };
}

describe("F1-04 Group 1B — Employee, Shift, Salary Structure & Adjustment Validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPoolConnect.mockResolvedValue({
      query: mockClientQuery,
      release: mockClientRelease,
    });
  });

  describe("Employee CRUD validation", () => {
    it("accepts valid AddEmployee.tsx create payload with null optional fields & numeric-string department_id", async () => {
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [{ id: 10, employee_code: "EMP-10" }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });
      const { req, res } = createReqRes({
        employee_code: " EMP-10 ",
        full_name: " Jane Doe ",
        email: null,
        phone: null,
        department_id: "3",
        designation: null,
        joining_date: "2026-12-01",
        leaving_date: null,
        joining_letter_url: null,
        status: "ACTIVE",
      });

      await employeeCtrl.createEmployee(req, res);
      expect(res.status).toHaveBeenCalledWith(201);
      expect(mockClientQuery).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining("INSERT INTO employees"),
        ["EMP-10", "Jane Doe", null, null, 3, null, "2026-12-01", null, null, "ACTIVE"],
      );
      expect(mockClientQuery).toHaveBeenNthCalledWith(
        3,
        expect.stringContaining("INSERT INTO audit_logs"),
        expect.any(Array),
      );
      expect(mockClientQuery).toHaveBeenLastCalledWith("COMMIT");
    });

    it("rejects blank employee_code, invalid date, and invalid status before DB", async () => {
      const r1 = createReqRes({ employee_code: "  ", full_name: "Jane" });
      await employeeCtrl.createEmployee(r1.req, r1.res);
      expect(r1.res.status).toHaveBeenCalledWith(400);

      const r2 = createReqRes({
        employee_code: "E1",
        full_name: "Jane",
        joining_date: "2026-02-30",
      });
      await employeeCtrl.createEmployee(r2.req, r2.res);
      expect(r2.res.status).toHaveBeenCalledWith(400);

      const r3 = createReqRes({
        employee_code: "E1",
        full_name: "Jane",
        status: "SUSPENDED",
      });
      await employeeCtrl.createEmployee(r3.req, r3.res);
      expect(r3.res.status).toHaveBeenCalledWith(400);

      expect(mockQuery).not.toHaveBeenCalled();
    });

    it("accepts employee_code in updateEmployee PUT payload and returns 404 when employee not found", async () => {
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rowCount: 0, rows: [] })
        .mockResolvedValueOnce({ command: "ROLLBACK" });
      const { req, res } = createReqRes(
        {
          employee_code: "EMP-10",
          full_name: "Jane Doe",
          email: null,
          phone: null,
          department_id: null,
          designation: "Nurse",
          joining_date: null,
          leaving_date: null,
          joining_letter_url: null,
          status: "ACTIVE",
        },
        { id: "999" },
      );

      await employeeCtrl.updateEmployee(req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(mockClientQuery).toHaveBeenLastCalledWith("ROLLBACK");
    });

    it("returns 400 for invalid delete ID, 404 when missing, and 409 on 23503 FK conflict", async () => {
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const bad = createReqRes({}, { id: "abc" });
        await employeeCtrl.deleteEmployee(bad.req, bad.res);
        expect(bad.res.status).toHaveBeenCalledWith(400);

        mockClientQuery
          .mockResolvedValueOnce({ command: "BEGIN" })
          .mockResolvedValueOnce({ rowCount: 0, rows: [] })
          .mockResolvedValueOnce({ command: "ROLLBACK" });
        const missing = createReqRes({}, { id: "999" });
        await employeeCtrl.deleteEmployee(missing.req, missing.res);
        expect(missing.res.status).toHaveBeenCalledWith(404);

        mockClientQuery
          .mockResolvedValueOnce({ command: "BEGIN" })
          .mockRejectedValueOnce(Object.assign(new Error("FK"), { code: "23503" }))
          .mockResolvedValueOnce({ command: "ROLLBACK" });
        const fk = createReqRes({}, { id: "10" });
        await employeeCtrl.deleteEmployee(fk.req, fk.res);
        expect(fk.res.status).toHaveBeenCalledWith(409);
      } finally {
        consoleSpy.mockRestore();
      }
    });
  });

  describe("Employee sub-details validation & GET preservation", () => {
    it("preserves HTTP 200 with undefined data on missing GET sub-details", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] });
      const { req, res } = createReqRes({}, { id: "101" });
      await personalCtrl.getPersonalDetails(req, res);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({ success: true, data: undefined });
    });

    it("rejects invalid employee ID, invalid date_of_birth, non-boolean physically_challenged, and bad address_type", async () => {
      const pBadId = createReqRes({}, { id: "0" });
      await personalCtrl.getPersonalDetails(pBadId.req, pBadId.res);
      expect(pBadId.res.status).toHaveBeenCalledWith(400);

      const pBadDob = createReqRes({ date_of_birth: "2026-02-29", physically_challenged: false }, { id: "10" });
      await personalCtrl.createPersonalDetails(pBadDob.req, pBadDob.res);
      expect(pBadDob.res.status).toHaveBeenCalledWith(400);

      const pBadBool = createReqRes({ physically_challenged: "yes" }, { id: "10" });
      await personalCtrl.createPersonalDetails(pBadBool.req, pBadBool.res);
      expect(pBadBool.res.status).toHaveBeenCalledWith(400);

      const addrBadType = createReqRes({ address_type: "OFFICE" }, { id: "10" });
      await addressCtrl.createAddress(addrBadType.req, addrBadType.res);
      expect(addrBadType.res.status).toHaveBeenCalledWith(400);

      expect(mockQuery).not.toHaveBeenCalled();
    });

    it("preserves leading zeros in employment & bank identifiers as strings", async () => {
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [{ id: 1, employee_id: 10, uan_number: "001234567890" }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });
      const empReq = createReqRes(
        {
          uan_number: "001234567890",
          pan_number: "ABCDE1234F",
          aadhaar_number: "000011112222",
          pf_number: null,
          pf_joining_date: "2026-01-15",
          esi_number: null,
        },
        { id: "10" },
      );
      await employmentCtrl.createEmploymentDetails(empReq.req, empReq.res);
      expect(empReq.res.status).toHaveBeenCalledWith(201);
      expect(mockClientQuery).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining("INSERT INTO employee_employment_details"),
        [10, "001234567890", "ABCDE1234F", "000011112222", null, "2026-01-15", null],
      );

      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [{ id: 2, employee_id: 10, account_number: "000987654321" }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });
      const bankReq = createReqRes(
        {
          bank_name: "SBI",
          ifsc_code: "SBIN0000123",
          account_number: "000987654321",
          account_holder_name: "Jane Doe",
          upi_id: null,
        },
        { id: "10" },
      );
      await bankCtrl.createBankDetails(bankReq.req, bankReq.res);
      expect(bankReq.res.status).toHaveBeenCalledWith(201);
      expect(mockClientQuery).toHaveBeenNthCalledWith(
        6,
        expect.stringContaining("INSERT INTO employee_bank_details"),
        [10, "SBI", "SBIN0000123", "000987654321", "Jane Doe", null],
      );
    });
  });

  describe("Shift validation", () => {
    it("creates valid shift, maps 23505 to 409, and rejects invalid times/hours/grace/overtime", async () => {
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        mockClientQuery
          .mockResolvedValueOnce({ command: "BEGIN" })
          .mockResolvedValueOnce({ rows: [] }) // duplicate shift_name check
          .mockResolvedValueOnce({ rows: [{ id: 1, shift_name: "Day", required_hours: 8, overtime_allowed: true }] })
          .mockResolvedValueOnce({ rows: [] })
          .mockResolvedValueOnce({ command: "COMMIT" });
        const ok = createReqRes({
          shift_name: "Day",
          start_time: "08:00:00",
          end_time: "16:00:00",
          grace_minutes: 10,
          overtime_allowed: true,
          required_hours: 8,
        });
        await shiftCtrl.createShift(ok.req, ok.res);
        expect(ok.res.status).toHaveBeenCalledWith(201);

        mockClientQuery
          .mockResolvedValueOnce({ command: "BEGIN" })
          .mockResolvedValueOnce({ rows: [] }) // duplicate shift_name check
          .mockRejectedValueOnce(Object.assign(new Error("dup"), { code: "23505" }))
          .mockResolvedValueOnce({ command: "ROLLBACK" });
        await shiftCtrl.createShift(ok.req, ok.res);
        expect(ok.res.status).toHaveBeenCalledWith(409);

        const badTime = createReqRes({
          shift_name: "X",
          start_time: "25:00",
          end_time: "16:00",
          required_hours: 8,
        });
        await shiftCtrl.createShift(badTime.req, badTime.res);
        expect(badTime.res.status).toHaveBeenCalledWith(400);

        const badHours = createReqRes({
          shift_name: "X",
          start_time: "08:00",
          end_time: "16:00",
          required_hours: 0,
        });
        await shiftCtrl.createShift(badHours.req, badHours.res);
        expect(badHours.res.status).toHaveBeenCalledWith(400);

        const badBool = createReqRes({
          shift_name: "X",
          start_time: "08:00",
          end_time: "16:00",
          required_hours: 8,
          overtime_allowed: "yes",
        });
        await shiftCtrl.createShift(badBool.req, badBool.res);
        expect(badBool.res.status).toHaveBeenCalledWith(400);
      } finally {
        consoleSpy.mockRestore();
      }
    });

    it("rejects invalid assignShift IDs and impossible effective_from before pool.connect", async () => {
      const r1 = createReqRes({ employee_id: "abc", shift_id: 1, effective_from: "2026-12-01" });
      await shiftCtrl.assignShift(r1.req, r1.res);
      expect(r1.res.status).toHaveBeenCalledWith(400);

      const r2 = createReqRes({ employee_id: 1, shift_id: 1, effective_from: "2026-02-30" });
      await shiftCtrl.assignShift(r2.req, r2.res);
      expect(r2.res.status).toHaveBeenCalledWith(400);

      expect(mockPoolConnect).not.toHaveBeenCalled();
    });
  });

  describe("Salary structure validation", () => {
    it("accepts exact SalaryStructure.tsx numeric-string payload and normalizes empty optional strings to 0", async () => {
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [{ id: 101 }] }) // employee exists FOR UPDATE
        .mockResolvedValueOnce({ rows: [] }) // existing salary_structures FOR UPDATE
        .mockResolvedValueOnce({ rows: [] }) // affected payroll lock_periods
        .mockResolvedValueOnce({ rows: [] }) // finalized payroll check
        .mockResolvedValueOnce({ rows: [{ id: 1, employee_id: 101 }] }) // INSERT
        .mockResolvedValueOnce({ rows: [] }) // audit
        .mockResolvedValueOnce({ command: "COMMIT" });

      const { req, res } = createReqRes({
        employee_id: "101",
        basic_salary: "25000",
        hra: "",
        allowance: "",
        overtime_rate: "",
        pf: "",
        pt: "",
        lic: "",
        deduction: "",
        effective_from: "2026-12-01",
      });

      await salaryCtrl.createSalaryStructure(req, res);
      expect(res.status).toHaveBeenCalledWith(201);
      expect(mockClientQuery).toHaveBeenNthCalledWith(
        6,
        expect.stringContaining("INSERT INTO salary_structures"),
        [101, 25000, 0, 0, 0, 0, 0, 0, 0, "2026-12-01", null],
      );
      expect(mockClientQuery).toHaveBeenLastCalledWith("COMMIT");
    });

    it("rejects negative, NaN, malformed numeric strings, and impossible effective_from", async () => {
      const r1 = createReqRes({
        employee_id: "101",
        basic_salary: "-100",
        effective_from: "2026-12-01",
      });
      await salaryCtrl.createSalaryStructure(r1.req, r1.res);
      expect(r1.res.status).toHaveBeenCalledWith(400);

      const r2 = createReqRes({
        employee_id: "101",
        basic_salary: "25000",
        hra: "not-a-number",
        effective_from: "2026-12-01",
      });
      await salaryCtrl.createSalaryStructure(r2.req, r2.res);
      expect(r2.res.status).toHaveBeenCalledWith(400);

      const r3 = createReqRes({
        employee_id: "101",
        basic_salary: "25000",
        effective_from: "2026-02-29",
      });
      await salaryCtrl.createSalaryStructure(r3.req, r3.res);
      expect(r3.res.status).toHaveBeenCalledWith(400);

      const r4 = createReqRes({}, { employeeId: "bad" });
      await salaryCtrl.getSalaryHistory(r4.req, r4.res);
      expect(r4.res.status).toHaveBeenCalledWith(400);

      expect(mockQuery).not.toHaveBeenCalled();
    });
  });

  describe("Payroll adjustment validation", () => {
    it("accepts valid Payroll.tsx payload with zero amounts", async () => {
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({}) // advisory lock
        .mockResolvedValueOnce({ rows: [] }) // payroll check
        .mockResolvedValueOnce({ rows: [{ id: 1 }] }) // upsert
        .mockResolvedValueOnce({}); // COMMIT

      const { req, res } = createReqRes({
        employee_id: 101,
        payroll_month: 12,
        payroll_year: 2026,
        electricity_bill: 0,
        advance_amount: 0,
        bonus: 0,
        special_allowance: 0,
        remarks: "",
      });

      await adjCtrl.createPayrollAdjustment(req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it("rejects negative or non-finite adjustment values before pool.connect", async () => {
      const r1 = createReqRes({
        employee_id: 101,
        payroll_month: 12,
        payroll_year: 2026,
        electricity_bill: -50,
      });
      await adjCtrl.createPayrollAdjustment(r1.req, r1.res);
      expect(r1.res.status).toHaveBeenCalledWith(400);

      const r2 = createReqRes({ bonus: Number.NaN }, { id: "10" });
      await adjCtrl.updatePayrollAdjustment(r2.req, r2.res);
      expect(r2.res.status).toHaveBeenCalledWith(400);

      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it("preserves omitted fields via COALESCE in updatePayrollAdjustment", async () => {
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({
          rows: [{ id: 10, employee_id: 101, payroll_month: 12, payroll_year: 2026 }],
        })
        .mockResolvedValueOnce({}) // advisory lock
        .mockResolvedValueOnce({ rows: [] }) // payroll check
        .mockResolvedValueOnce({ rows: [{ id: 10, bonus: 500 }] }) // UPDATE
        .mockResolvedValueOnce({}); // COMMIT

      const { req, res } = createReqRes({ bonus: 500 }, { id: "10" });
      await adjCtrl.updatePayrollAdjustment(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(mockClientQuery).toHaveBeenNthCalledWith(
        5,
        expect.stringContaining("COALESCE($1, electricity_bill)"),
        [null, null, 500, null, null, 10],
      );
    });
  });
});
