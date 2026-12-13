import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

vi.hoisted(() => {
  process.env.JWT_SECRET =
    process.env.JWT_SECRET || "vitest-only-test-secret-not-for-production";
});

const {
  mockPoolQuery,
  mockPoolConnect,
  mockClientQuery,
  mockClientRelease,
  mockHash,
  mockCompare,
} = vi.hoisted(() => ({
  mockPoolQuery: vi.fn(),
  mockPoolConnect: vi.fn(),
  mockClientQuery: vi.fn(),
  mockClientRelease: vi.fn(),
  mockHash: vi.fn(),
  mockCompare: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    query: mockPoolQuery,
    connect: mockPoolConnect,
  },
}));

vi.mock("bcryptjs", () => ({
  default: {
    hash: mockHash,
    compare: mockCompare,
  },
}));

import {
  createUser,
  deleteUser,
  resetUserPassword,
  updateUserStatus,
} from "../../src/controllers/user.controller";
import { changePassword } from "../../src/controllers/auth.controller";
import {
  finalizePayroll,
  generatePayroll,
  updatePayrollForEmployee,
} from "../../src/controllers/payroll.controller";
import {
  createPayrollAdjustment,
  updatePayrollAdjustment,
} from "../../src/controllers/payrollAdjustment.controller";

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

describe("F1-04 Group 2A — Transactional Audit Logging (Mocked Unit Tests)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPoolConnect.mockResolvedValue({
      query: mockClientQuery,
      release: mockClientRelease,
    });
    mockHash.mockResolvedValue("hashed-secret");
    mockCompare.mockResolvedValue(true);
  });

  describe("User audit cleanup", () => {
    it("createUser writes exactly one CREATE audit row and rolls back on audit failure", async () => {
      mockPoolQuery.mockResolvedValueOnce({ rows: [] });
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({
          rows: [{ id: 12, username: "owner2", role: "ADMIN", employee_id: null, is_active: true }],
        })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const ok = createReqRes({ username: "owner2", password: "Password123!" });
      await createUser(ok.req as any, ok.res);
      expect(ok.res.status).toHaveBeenCalledWith(201);
      expect(getAuditCalls()).toHaveLength(1);
      expect(getAuditCalls()[0][1]).toEqual([
        1,
        "CREATE",
        "USERS",
        12,
        'Created owner account "owner2"',
      ]);

      vi.clearAllMocks();
      mockPoolConnect.mockResolvedValue({ query: mockClientQuery, release: mockClientRelease });
      mockPoolQuery.mockResolvedValueOnce({ rows: [] });
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({
          rows: [{ id: 13, username: "owner3", role: "ADMIN" }],
        })
        .mockRejectedValueOnce(new Error("Audit failure"))
        .mockResolvedValueOnce({ command: "ROLLBACK" });

      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const fail = createReqRes({ username: "owner3", password: "Password123!" });
        await createUser(fail.req as any, fail.res);
        expect(fail.res.status).toHaveBeenCalledWith(500);
        expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
        expect(mockClientQuery).not.toHaveBeenCalledWith("COMMIT");
      } finally {
        consoleSpy.mockRestore();
      }
    });

    it("resetUserPassword writes exactly one PASSWORD_RESET audit row and rolls back on audit failure", async () => {
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [{ id: 5, username: "admin2", role: "ADMIN" }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const ok = createReqRes({ newPassword: "NewPassword123!", confirmPassword: "NewPassword123!" }, { id: "5" });
      await resetUserPassword(ok.req as any, ok.res);
      expect(ok.res.status).toHaveBeenCalledWith(200);
      expect(getAuditCalls()).toHaveLength(1);
      expect(getAuditCalls()[0][1]).toEqual([
        1,
        "PASSWORD_RESET",
        "USERS",
        5,
        'Reset password for owner account "admin2"',
      ]);

      vi.clearAllMocks();
      mockPoolConnect.mockResolvedValue({ query: mockClientQuery, release: mockClientRelease });
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [{ id: 5, username: "admin2", role: "ADMIN" }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockRejectedValueOnce(new Error("Audit failure"))
        .mockResolvedValueOnce({ command: "ROLLBACK" });

      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const fail = createReqRes({ newPassword: "NewPassword123!", confirmPassword: "NewPassword123!" }, { id: "5" });
        await resetUserPassword(fail.req as any, fail.res);
        expect(fail.res.status).toHaveBeenCalledWith(500);
        expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
        expect(mockClientQuery).not.toHaveBeenCalledWith("COMMIT");
      } finally {
        consoleSpy.mockRestore();
      }
    });

    it("updateUserStatus and deleteUser each write exactly one audit row", async () => {
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [{ id: 2, username: "u2", role: "ADMIN", is_active: true }] })
        .mockResolvedValueOnce({ rows: [{ count: "2" }] })
        .mockResolvedValueOnce({ rows: [{ id: 2, username: "u2", is_active: false }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const st = createReqRes({ is_active: false }, { id: "2" });
      await updateUserStatus(st.req as any, st.res);
      expect(st.res.status).toHaveBeenCalledWith(200);
      expect(getAuditCalls()).toHaveLength(1);
      expect(getAuditCalls()[0][1][1]).toBe("DEACTIVATE");

      vi.clearAllMocks();
      mockPoolConnect.mockResolvedValue({ query: mockClientQuery, release: mockClientRelease });
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [] }) // pg_advisory_xact_lock
        .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 2, username: "u2", role: "ADMIN", is_active: false }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const del = createReqRes({}, { id: "2" });
      await deleteUser(del.req as any, del.res);
      expect(del.res.status).toHaveBeenCalledWith(200);
      expect(getAuditCalls()).toHaveLength(1);
      expect(getAuditCalls()[0][1][1]).toBe("DELETE");
    });
  });

  describe("changePassword audit", () => {
    it("does not write audit on wrong current password and rolls back on audit failure", async () => {
      mockPoolQuery.mockResolvedValueOnce({ rows: [{ password_hash: "old-hash" }] });
      mockCompare.mockResolvedValueOnce(false);

      const badPw = createReqRes({
        currentPassword: "wrong",
        newPassword: "NewPassword123!",
        confirmPassword: "NewPassword123!",
      });
      await changePassword(badPw.req as any, badPw.res);
      expect(badPw.res.status).toHaveBeenCalledWith(400);
      expect(mockPoolConnect).not.toHaveBeenCalled();

      mockPoolQuery.mockResolvedValueOnce({ rows: [{ password_hash: "old-hash" }] });
      mockCompare.mockResolvedValueOnce(true);
      mockClientQuery.mockReset();
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [] })
        .mockRejectedValueOnce(new Error("Audit insert failed"))
        .mockResolvedValueOnce({ command: "ROLLBACK" });

      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const fail = createReqRes({
          currentPassword: "old-password",
          newPassword: "NewPassword123!",
          confirmPassword: "NewPassword123!",
        });
        await changePassword(fail.req as any, fail.res);
        expect(fail.res.status).toHaveBeenCalledWith(500);
        expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
        expect(mockClientQuery).not.toHaveBeenCalledWith("COMMIT");
      } finally {
        consoleSpy.mockRestore();
      }
    });
  });

  describe("Payroll generation, recalculation & finalization audits", () => {
    it("rejects missing req.user.id with 401 before opening DB connections", async () => {
      const g = createReqRes({ month: 1, year: 2026 }, {}, null);
      await generatePayroll(g.req, g.res);
      expect(g.res.status).toHaveBeenCalledWith(401);

      const r = createReqRes({ employee_id: 1, month: 1, year: 2026 }, {}, null);
      await updatePayrollForEmployee(r.req, r.res);
      expect(r.res.status).toHaveBeenCalledWith(401);

      const f = createReqRes({ employee_id: 1, month: 1, year: 2026 }, {}, null);
      await finalizePayroll(f.req, f.res);
      expect(f.res.status).toHaveBeenCalledWith(401);

      expect(mockPoolQuery).not.toHaveBeenCalled();
      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it("generatePayroll skips failed employee via SAVEPOINT, logs one summary GENERATE row, and rolls back all if audit fails", async () => {
      const employees = [
        { id: 101, employee_code: "E101", full_name: "Skip Emp", joining_date: "2025-01-01", leaving_date: null },
        { id: 102, employee_code: "E102", full_name: "Good Emp", joining_date: "2025-01-01", leaving_date: null },
      ];

      mockPoolQuery.mockResolvedValueOnce({ rows: employees });
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        // Emp 101: savepoint -> lock -> dup check -> no salary -> rollback to savepoint -> release
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        // Emp 102: savepoint -> lock -> dup -> salary -> adj -> att -> insert -> release
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ basic_salary: "31000", hra: "0", allowance: "0" }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({
          rows: Array.from({ length: 31 }, (_, i) => ({
            work_date: `2026-01-${String(i + 1).padStart(2, "0")}`,
            status: "PRESENT",
            overtime_hours: 0,
            fine_minutes: 0,
          })),
        })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        // Summary audit + COMMIT
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const ok = createReqRes({ month: 1, year: 2026 });
      await generatePayroll(ok.req, ok.res);

      expect(ok.res.status).toHaveBeenCalledWith(201);
      expect(ok.res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          generatedCount: 1,
          skippedCount: 1,
        }),
      );
      expect(mockClientQuery).toHaveBeenCalledWith("SAVEPOINT sp_emp_0");
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK TO SAVEPOINT sp_emp_0");
      expect(mockClientQuery).toHaveBeenCalledWith("RELEASE SAVEPOINT sp_emp_0");
      expect(mockClientQuery).toHaveBeenCalledWith("SAVEPOINT sp_emp_1");
      expect(mockClientQuery).toHaveBeenCalledWith("RELEASE SAVEPOINT sp_emp_1");

      const audits = getAuditCalls();
      expect(audits).toHaveLength(1);
      expect(audits[0][1]).toEqual([
        1,
        "GENERATE",
        "PAYROLL",
        null,
        JSON.stringify({
          payroll_month: 1,
          payroll_year: 2026,
          generated_count: 1,
          skipped_count: 1,
        }),
      ]);

      // Rollback entire batch when summary audit fails
      vi.clearAllMocks();
      mockPoolConnect.mockResolvedValue({ query: mockClientQuery, release: mockClientRelease });
      mockPoolQuery.mockResolvedValueOnce({ rows: [employees[1]] });
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ basic_salary: "31000", hra: "0", allowance: "0" }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({
          rows: Array.from({ length: 31 }, (_, i) => ({
            work_date: `2026-01-${String(i + 1).padStart(2, "0")}`,
            status: "PRESENT",
            overtime_hours: 0,
            fine_minutes: 0,
          })),
        })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockRejectedValueOnce(new Error("Summary audit failed"))
        .mockResolvedValueOnce({ command: "ROLLBACK" });

      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const fail = createReqRes({ month: 1, year: 2026 });
        await generatePayroll(fail.req, fail.res);
        expect(fail.res.status).toHaveBeenCalledWith(500);
        expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
        expect(mockClientQuery).not.toHaveBeenCalledWith("COMMIT");
      } finally {
        consoleSpy.mockRestore();
      }
    });

    it("updatePayrollForEmployee and finalizePayroll each write one audit row without monetary values and roll back on audit failure", async () => {
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({
          rows: [{ id: 88, employee_id: 101, payroll_month: 4, payroll_year: 2026, status: "GENERATED", basic: "30000", hra: "0", other_allowance: "0", lic: "0", pf: "0", pt: "0", salary_structure_deduction: "0", present_days: 30, half_days: 0, paid_leaves: 0, fine_minutes: 0, overtime_hours: 0 }],
        })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const recalc = createReqRes({ employee_id: 101, month: 4, year: 2026 });
      await updatePayrollForEmployee(recalc.req, recalc.res);
      expect(recalc.res.status).toHaveBeenCalledWith(200);
      expect(getAuditCalls()).toHaveLength(1);
      expect(getAuditCalls()[0][1]).toEqual([
        1,
        "RECALCULATE",
        "PAYROLL",
        88,
        JSON.stringify({ employee_id: 101, payroll_month: 4, payroll_year: 2026 }),
      ]);

      vi.clearAllMocks();
      mockPoolConnect.mockResolvedValue({ query: mockClientQuery, release: mockClientRelease });
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ id: 50, status: "GENERATED" }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ regclass: "attendance_processing_jobs" }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ column_name: "finalized_at" }, { column_name: "finalized_by" }] })
        .mockResolvedValueOnce({ rows: [{ id: 50, employee_id: 101, payroll_month: 4, payroll_year: 2026, status: "FINALIZED" }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const fin = createReqRes({ employee_id: 101, month: 4, year: 2026 });
      await finalizePayroll(fin.req, fin.res);
      expect(fin.res.status).toHaveBeenCalledWith(200);
      expect(getAuditCalls()).toHaveLength(1);
      expect(getAuditCalls()[0][1]).toEqual([
        1,
        "FINALIZE",
        "PAYROLL",
        50,
        JSON.stringify({ employee_id: 101, payroll_month: 4, payroll_year: 2026 }),
      ]);
    });
  });

  describe("Payroll adjustment audits", () => {
    it("createPayrollAdjustment logs CREATE on insert and UPDATE on conflict without amounts or remarks text", async () => {
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ id: 70, employee_id: 101, is_inserted: true }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const ins = createReqRes({
        employee_id: 101,
        payroll_month: 4,
        payroll_year: 2026,
        bonus: 500,
        remarks: "Secret bonus note",
      });
      await createPayrollAdjustment(ins.req, ins.res);
      expect(ins.res.status).toHaveBeenCalledWith(201);
      expect(ins.res.json).toHaveBeenCalledWith({
        success: true,
        data: { id: 70, employee_id: 101 },
      });
      expect(getAuditCalls()[0][1]).toEqual([
        1,
        "CREATE",
        "PAYROLL_ADJUSTMENT",
        70,
        JSON.stringify({
          employee_id: 101,
          payroll_month: 4,
          payroll_year: 2026,
          updated_fields: ["bonus", "remarks"],
        }),
      ]);
      expect(getAuditCalls()[0][1][4]).not.toContain("500");
      expect(getAuditCalls()[0][1][4]).not.toContain("Secret bonus note");

      vi.clearAllMocks();
      mockPoolConnect.mockResolvedValue({ query: mockClientQuery, release: mockClientRelease });
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ id: 70, employee_id: 101, is_inserted: false }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const ups = createReqRes({
        employee_id: 101,
        payroll_month: 4,
        payroll_year: 2026,
        advance_amount: 1000,
      });
      await createPayrollAdjustment(ups.req, ups.res);
      expect(ups.res.status).toHaveBeenCalledWith(201);
      expect(getAuditCalls()[0][1][1]).toBe("UPDATE");
    });

    it("updatePayrollAdjustment logs UPDATE with field names only and rolls back on audit failure", async () => {
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [{ id: 88, employee_id: 105, payroll_month: 5, payroll_year: 2026 }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ id: 88, bonus: 0 }] })
        .mockRejectedValueOnce(new Error("Audit failure"))
        .mockResolvedValueOnce({ command: "ROLLBACK" });

      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const upd = createReqRes({ bonus: 0 }, { id: "88" });
        await updatePayrollAdjustment(upd.req, upd.res);
        expect(upd.res.status).toHaveBeenCalledWith(500);
        expect(getAuditCalls()[0][1]).toEqual([
          1,
          "UPDATE",
          "PAYROLL_ADJUSTMENT",
          88,
          JSON.stringify({
            employee_id: 105,
            payroll_month: 5,
            payroll_year: 2026,
            updated_fields: ["bonus"],
          }),
        ]);
        expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
        expect(mockClientQuery).not.toHaveBeenCalledWith("COMMIT");
      } finally {
        consoleSpy.mockRestore();
      }
    });
  });
});
