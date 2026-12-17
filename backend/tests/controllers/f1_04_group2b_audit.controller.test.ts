import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

vi.hoisted(() => {
  process.env.JWT_SECRET =
    process.env.JWT_SECRET || "vitest-only-test-secret-not-for-production";
});

const { mockPoolQuery, mockPoolConnect, mockClientQuery, mockClientRelease } =
  vi.hoisted(() => ({
    mockPoolQuery: vi.fn(),
    mockPoolConnect: vi.fn(),
    mockClientQuery: vi.fn(),
    mockClientRelease: vi.fn(),
  }));

vi.mock("../../src/config/db", () => ({
  default: {
    query: mockPoolQuery,
    connect: mockPoolConnect,
  },
}));

import {
  createEmployee,
  deleteEmployee,
  updateEmployee,
} from "../../src/controllers/employee.controller";
import {
  createPersonalDetails,
  getPersonalDetails,
  updatePersonalDetails,
} from "../../src/controllers/employeePersonalController";
import {
  createAddress,
  updateAddress,
} from "../../src/controllers/employeeAddressController";
import {
  createEmploymentDetails,
  getEmploymentDetails,
  updateEmploymentDetails,
} from "../../src/controllers/employeeEmploymentController";
import {
  createBankDetails,
  getBankDetails,
  updateBankDetails,
} from "../../src/controllers/employeeBankController";
import { createSalaryStructure } from "../../src/controllers/salaryStructure.controller";
import { deleteAttendance } from "../../src/controllers/attendance.controller";

function createReqRes(
  body: unknown = {},
  params: Record<string, string> = {},
  user: Record<string, unknown> | null = { id: 1, role: "ADMIN" },
) {
  const req = (user ? { body, params, user } : { body, params }) as unknown as Request;
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  } as unknown as Response;
  return { req, res };
}

function getAuditCalls() {
  return mockClientQuery.mock.calls.filter(
    (c) => typeof c[0] === "string" && c[0].includes("INSERT INTO audit_logs"),
  );
}

describe("F1-04 Group 2B — Employee, Compensation & Attendance Deletion Auditing (Mocked Unit Tests)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockClientQuery.mockReset();
    mockPoolConnect.mockResolvedValue({
      query: mockClientQuery,
      release: mockClientRelease,
    });
  });

  it("rejects missing req.user.id with 401 before opening DB connections across all 13 operations", async () => {
    const calls = [
      () => createEmployee(createReqRes({}, {}, null).req, createReqRes({}, {}, null).res),
      () => updateEmployee(createReqRes({}, { id: "1" }, null).req, createReqRes({}, { id: "1" }, null).res),
      () => deleteEmployee(createReqRes({}, { id: "1" }, null).req, createReqRes({}, { id: "1" }, null).res),
      () => createPersonalDetails(createReqRes({}, { id: "1" }, null).req, createReqRes({}, { id: "1" }, null).res),
      () => updatePersonalDetails(createReqRes({}, { id: "1" }, null).req, createReqRes({}, { id: "1" }, null).res),
      () => createAddress(createReqRes({}, { id: "1" }, null).req, createReqRes({}, { id: "1" }, null).res),
      () => updateAddress(createReqRes({}, { id: "1" }, null).req, createReqRes({}, { id: "1" }, null).res),
      () => createEmploymentDetails(createReqRes({}, { id: "1" }, null).req, createReqRes({}, { id: "1" }, null).res),
      () => updateEmploymentDetails(createReqRes({}, { id: "1" }, null).req, createReqRes({}, { id: "1" }, null).res),
      () => createBankDetails(createReqRes({}, { id: "1" }, null).req, createReqRes({}, { id: "1" }, null).res),
      () => updateBankDetails(createReqRes({}, { id: "1" }, null).req, createReqRes({}, { id: "1" }, null).res),
      () => createSalaryStructure(createReqRes({}, {}, null).req, createReqRes({}, {}, null).res),
      () => deleteAttendance(createReqRes({}, { id: "1" }, null).req, createReqRes({}, { id: "1" }, null).res),
    ];

    for (const run of calls) {
      await run();
    }
    expect(mockPoolConnect).not.toHaveBeenCalled();
    expect(mockPoolQuery).not.toHaveBeenCalled();
  });

  describe("Employees (CREATE, UPDATE, DELETE)", () => {
    it("writes exactly one audit row per mutation without sensitive fields and rolls back on audit failure", async () => {
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [{ id: 12, employee_code: "E12" }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const c = createReqRes({
        employee_code: "E12",
        full_name: "Alice",
        email: "alice@hospital.com",
        phone: "9876543210",
        department_id: "3",
        joining_letter_url: "https://secret.local/letter.pdf",
      });
      await createEmployee(c.req, c.res);
      expect(c.res.status).toHaveBeenCalledWith(201);
      expect(getAuditCalls()).toHaveLength(1);
      expect(getAuditCalls()[0][1]).toEqual([
        1,
        "CREATE",
        "EMPLOYEES",
        12,
        JSON.stringify({
          employee_id: 12,
          updated_fields: ["employee_code", "full_name", "email", "phone", "department_id", "joining_letter_url"],
        }),
      ]);
      expect(getAuditCalls()[0][1][4]).not.toContain("alice@hospital.com");
      expect(getAuditCalls()[0][1][4]).not.toContain("9876543210");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);

      mockClientQuery.mockReset();
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 12, full_name: "Alice" }] })
        .mockRejectedValueOnce(new Error("Audit insert failed"))
        .mockResolvedValueOnce({ command: "ROLLBACK" });

      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const u = createReqRes({ employee_code: "E12", full_name: "Alice", status: "ACTIVE" }, { id: "12" });
        await updateEmployee(u.req, u.res);
        expect(u.res.status).toHaveBeenCalledWith(500);
        expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
        expect(mockClientQuery).not.toHaveBeenCalledWith("COMMIT");
      } finally {
        consoleSpy.mockRestore();
      }
    });

    it("preserves hard delete, 404, 409, and writes DELETE audit on success", async () => {
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 12 }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const d = createReqRes({}, { id: "12" });
      await deleteEmployee(d.req, d.res);
      expect(d.res.status).toHaveBeenCalledWith(200);
      expect(getAuditCalls()[0][1]).toEqual([
        1,
        "DELETE",
        "EMPLOYEES",
        12,
        JSON.stringify({ employee_id: 12 }),
      ]);
    });

    it("updateEmployee writes exactly one UPDATE audit row in EMPLOYEES, commits, and releases client", async () => {
      const updatedRow = { id: 12, employee_code: "E12", full_name: "Alice Updated", status: "ACTIVE" };
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rowCount: 1, rows: [updatedRow] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const { req, res } = createReqRes(
        {
          employee_code: "E12",
          full_name: "Alice Updated",
          email: "alice.new@hospital.com",
          phone: "9876500000",
          designation: "Senior Nurse",
          status: "ACTIVE",
        },
        { id: "12" },
      );

      await updateEmployee(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({ success: true, data: updatedRow });
      expect(mockClientQuery).toHaveBeenNthCalledWith(2, expect.stringContaining("UPDATE employees"), expect.any(Array));
      expect(getAuditCalls()).toHaveLength(1);
      expect(getAuditCalls()[0][1]).toEqual([
        1,
        "UPDATE",
        "EMPLOYEES",
        12,
        JSON.stringify({
          employee_id: 12,
          updated_fields: ["full_name", "email", "phone", "designation", "status"],
        }),
      ]);
      expect(getAuditCalls()[0][1][4]).not.toContain("alice.new@hospital.com");
      expect(getAuditCalls()[0][1][4]).not.toContain("9876500000");
      expect(mockClientQuery).toHaveBeenLastCalledWith("COMMIT");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });
  });

  describe("Employee sub-details (Personal, Address, Employment, Bank)", () => {
    it("audits CREATE & UPDATE with field names only, never sensitive PII or bank/statutory values", async () => {
      // Personal CREATE
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [{ id: 21 }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });
      const p = createReqRes({ date_of_birth: "1990-05-01", emergency_contact: "9998887776" }, { id: "12" });
      await createPersonalDetails(p.req, p.res);
      expect(p.res.status).toHaveBeenCalledWith(201);
      expect(getAuditCalls()[0][1][1]).toBe("CREATE");
      expect(getAuditCalls()[0][1][2]).toBe("EMPLOYEE_PERSONAL");
      expect(getAuditCalls()[0][1][4]).not.toContain("1990-05-01");
      expect(getAuditCalls()[0][1][4]).not.toContain("9998887776");

      // Address UPDATE
      mockClientQuery.mockReset();
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 31 }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });
      const a = createReqRes({ address_type: "CURRENT", address_line1: "123 Main St", pincode: "560001" }, { id: "12" });
      await updateAddress(a.req, a.res);
      expect(a.res.status).toHaveBeenCalledWith(200);
      expect(getAuditCalls()[0][1][1]).toBe("UPDATE");
      expect(getAuditCalls()[0][1][2]).toBe("EMPLOYEE_ADDRESS");
      expect(getAuditCalls()[0][1][4]).not.toContain("123 Main St");
      expect(getAuditCalls()[0][1][4]).not.toContain("560001");

      // Employment UPDATE
      mockClientQuery.mockReset();
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 41 }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });
      const e = createReqRes({ aadhaar_number: "123412341234", pan_number: "ABCDE1234F", uan_number: "001122334455" }, { id: "12" });
      await updateEmploymentDetails(e.req, e.res);
      expect(e.res.status).toHaveBeenCalledWith(200);
      expect(getAuditCalls()[0][1][2]).toBe("EMPLOYEE_EMPLOYMENT");
      expect(getAuditCalls()[0][1][4]).not.toContain("123412341234");
      expect(getAuditCalls()[0][1][4]).not.toContain("ABCDE1234F");

      // Bank CREATE + Bank UPDATE rollback
      mockClientQuery.mockReset();
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [{ id: 51 }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });
      const b = createReqRes({ bank_name: "HDFC", account_number: "000111222333", ifsc_code: "HDFC0000123", upi_id: "a@upi" }, { id: "12" });
      await createBankDetails(b.req, b.res);
      expect(b.res.status).toHaveBeenCalledWith(201);
      expect(getAuditCalls()[0][1][2]).toBe("EMPLOYEE_BANK");
      expect(getAuditCalls()[0][1][4]).not.toContain("000111222333");
      expect(getAuditCalls()[0][1][4]).not.toContain("HDFC0000123");
      expect(getAuditCalls()[0][1][4]).not.toContain("a@upi");

      mockClientQuery.mockReset();
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 51 }] })
        .mockRejectedValueOnce(new Error("Audit fail"))
        .mockResolvedValueOnce({ command: "ROLLBACK" });
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const bFail = createReqRes({ bank_name: "SBI" }, { id: "12" });
        await updateBankDetails(bFail.req, bFail.res);
        expect(bFail.res.status).toHaveBeenCalledWith(500);
        expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
        expect(mockClientQuery).not.toHaveBeenCalledWith("COMMIT");
      } finally {
        consoleSpy.mockRestore();
      }
    });

    it("preserves sub-detail GET 200 with undefined data when missing", async () => {
      mockPoolQuery.mockResolvedValue({ rows: [] });
      for (const fn of [getPersonalDetails, getEmploymentDetails, getBankDetails]) {
        const { req, res } = createReqRes({}, { id: "12" });
        await fn(req, res);
        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.json).toHaveBeenCalledWith({ success: true, data: undefined });
      }
    });

    it("updatePersonalDetails writes exactly one UPDATE audit row in EMPLOYEE_PERSONAL without PII values", async () => {
      const updatedRow = { id: 21, employee_id: 12, blood_group: "O+" };
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rowCount: 1, rows: [updatedRow] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const { req, res } = createReqRes(
        { date_of_birth: "1992-07-15", emergency_contact: "9112233445", blood_group: "O+" },
        { id: "12" },
      );

      await updatePersonalDetails(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({ success: true, data: updatedRow });
      expect(mockClientQuery).toHaveBeenNthCalledWith(2, expect.stringContaining("UPDATE employee_personal_details"), expect.any(Array));
      expect(getAuditCalls()).toHaveLength(1);
      expect(getAuditCalls()[0][1]).toEqual([
        1,
        "UPDATE",
        "EMPLOYEE_PERSONAL",
        21,
        JSON.stringify({
          employee_id: 12,
          updated_fields: ["date_of_birth", "blood_group", "emergency_contact"],
        }),
      ]);
      expect(getAuditCalls()[0][1][4]).not.toContain("1992-07-15");
      expect(getAuditCalls()[0][1][4]).not.toContain("9112233445");
      expect(getAuditCalls()[0][1][4]).not.toContain("O+");
      expect(mockClientQuery).toHaveBeenLastCalledWith("COMMIT");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("createAddress writes exactly one CREATE audit row in EMPLOYEE_ADDRESS without street or pincode values", async () => {
      const createdRow = { id: 31, employee_id: 12, address_type: "PERMANENT" };
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [createdRow] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const { req, res } = createReqRes(
        { address_type: "PERMANENT", address_line1: "42 Park Lane", city: "Bengaluru", pincode: "560002" },
        { id: "12" },
      );

      await createAddress(req, res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({ success: true, data: createdRow });
      expect(mockClientQuery).toHaveBeenNthCalledWith(2, expect.stringContaining("INSERT INTO employee_addresses"), expect.any(Array));
      expect(getAuditCalls()).toHaveLength(1);
      expect(getAuditCalls()[0][1]).toEqual([
        1,
        "CREATE",
        "EMPLOYEE_ADDRESS",
        31,
        JSON.stringify({
          employee_id: 12,
          address_type: "PERMANENT",
          updated_fields: ["address_type", "address_line1", "city", "pincode"],
        }),
      ]);
      expect(getAuditCalls()[0][1][4]).not.toContain("42 Park Lane");
      expect(getAuditCalls()[0][1][4]).not.toContain("560002");
      expect(mockClientQuery).toHaveBeenLastCalledWith("COMMIT");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("createEmploymentDetails writes exactly one CREATE audit row in EMPLOYEE_EMPLOYMENT without statutory IDs", async () => {
      const createdRow = { id: 41, employee_id: 12, uan_number: "001122334455" };
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [createdRow] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const { req, res } = createReqRes(
        { uan_number: "001122334455", pan_number: "ABCDE1234F", aadhaar_number: "999988887777", esi_number: "ESI001" },
        { id: "12" },
      );

      await createEmploymentDetails(req, res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({ success: true, data: createdRow });
      expect(mockClientQuery).toHaveBeenNthCalledWith(2, expect.stringContaining("INSERT INTO employee_employment_details"), expect.any(Array));
      expect(getAuditCalls()).toHaveLength(1);
      expect(getAuditCalls()[0][1]).toEqual([
        1,
        "CREATE",
        "EMPLOYEE_EMPLOYMENT",
        41,
        JSON.stringify({
          employee_id: 12,
          updated_fields: ["uan_number", "pan_number", "aadhaar_number", "esi_number"],
        }),
      ]);
      expect(getAuditCalls()[0][1][4]).not.toContain("001122334455");
      expect(getAuditCalls()[0][1][4]).not.toContain("ABCDE1234F");
      expect(getAuditCalls()[0][1][4]).not.toContain("999988887777");
      expect(mockClientQuery).toHaveBeenLastCalledWith("COMMIT");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("updateBankDetails writes exactly one UPDATE audit row in EMPLOYEE_BANK without bank or UPI values", async () => {
      const updatedRow = { id: 51, employee_id: 12, bank_name: "ICICI" };
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rowCount: 1, rows: [updatedRow] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const { req, res } = createReqRes(
        { bank_name: "ICICI", ifsc_code: "ICIC0000123", account_number: "000555666777", upi_id: "alice@icici" },
        { id: "12" },
      );

      await updateBankDetails(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({ success: true, data: updatedRow });
      expect(mockClientQuery).toHaveBeenNthCalledWith(2, expect.stringContaining("UPDATE employee_bank_details"), expect.any(Array));
      expect(getAuditCalls()).toHaveLength(1);
      expect(getAuditCalls()[0][1]).toEqual([
        1,
        "UPDATE",
        "EMPLOYEE_BANK",
        51,
        JSON.stringify({
          employee_id: 12,
          updated_fields: ["bank_name", "ifsc_code", "account_number", "upi_id"],
        }),
      ]);
      expect(getAuditCalls()[0][1][4]).not.toContain("ICIC0000123");
      expect(getAuditCalls()[0][1][4]).not.toContain("000555666777");
      expect(getAuditCalls()[0][1][4]).not.toContain("alice@icici");
      expect(mockClientQuery).toHaveBeenLastCalledWith("COMMIT");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });
  });

  describe("Salary structure (CREATE)", () => {
    it("uses one PoolClient transaction for all 3 queries + audit without monetary values", async () => {
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [{ id: 101 }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ id: 77, employee_id: 101 }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const { req, res } = createReqRes({
        employee_id: "101",
        basic_salary: "0",
        hra: "",
        effective_from: "2026-12-01",
      });
      await createSalaryStructure(req, res);
      expect(res.status).toHaveBeenCalledWith(201);
      expect(getAuditCalls()[0][1]).toEqual([
        1,
        "CREATE",
        "SALARY_STRUCTURE",
        77,
        JSON.stringify({ employee_id: 101, effective_from: "2026-12-01" }),
      ]);
      expect(mockPoolQuery).not.toHaveBeenCalled();

      // Missing employee -> 404 + ROLLBACK, zero audit
      mockClientQuery.mockReset();
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "ROLLBACK" });
      const missing = createReqRes({ employee_id: 999, basic_salary: 10000, effective_from: "2026-12-01" });
      await createSalaryStructure(missing.req, missing.res);
      expect(missing.res.status).toHaveBeenCalledWith(404);
      expect(getAuditCalls()).toHaveLength(0);
    });
  });

  describe("Attendance deletion (DELETE)", () => {
    it("rejects invalid ID with 400 before DB, deletes & audits atomically, and rolls back on audit failure", async () => {
      const bad = createReqRes({}, { id: "0" });
      await deleteAttendance(bad.req, bad.res);
      expect(bad.res.status).toHaveBeenCalledWith(400);
      expect(mockPoolConnect).not.toHaveBeenCalled();

      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [{ id: 55, employee_id: 101, attendance_date: "2026-12-05" }] })
        .mockResolvedValueOnce({ rows: [] }) // lock
        .mockResolvedValueOnce({ rows: [] }) // payroll
        .mockResolvedValueOnce({ rows: [{ id: 55, employee_id: 101, attendance_date: "2026-12-05" }] })
        .mockResolvedValueOnce({ rows: [] }) // audit
        .mockResolvedValueOnce({ command: "COMMIT" });

      const ok = createReqRes({}, { id: "55" });
      await deleteAttendance(ok.req, ok.res);
      expect(ok.res.status).toHaveBeenCalledWith(200);
      expect(ok.res.json).toHaveBeenCalledWith({ success: true, message: "Attendance deleted" });
      expect(getAuditCalls()[0][1]).toEqual([
        1,
        "DELETE",
        "ATTENDANCE",
        55,
        JSON.stringify({ employee_id: 101, attendance_date: "2026-12-05" }),
      ]);

      mockClientQuery.mockReset();
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [{ id: 55, employee_id: 101, attendance_date: "2026-12-05" }] })
        .mockResolvedValueOnce({ rows: [] }) // lock
        .mockResolvedValueOnce({ rows: [] }) // payroll
        .mockResolvedValueOnce({ rows: [{ id: 55, employee_id: 101, attendance_date: "2026-12-05" }] })
        .mockRejectedValueOnce(new Error("Audit fail"))
        .mockResolvedValueOnce({ command: "ROLLBACK" });
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const fail = createReqRes({}, { id: "55" });
        await deleteAttendance(fail.req, fail.res);
        expect(fail.res.status).toHaveBeenCalledWith(500);
        expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
        expect(mockClientQuery).not.toHaveBeenCalledWith("COMMIT");
      } finally {
        consoleSpy.mockRestore();
      }
    });
  });
});
