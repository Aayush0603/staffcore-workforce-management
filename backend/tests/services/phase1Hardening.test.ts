import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { Request, Response } from "express";
import type { PoolClient } from "pg";

const { mockPoolQuery, mockPoolConnect, mockClientQuery, mockClientRelease } = vi.hoisted(() => ({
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
  acquirePayrollAdvisoryLocks,
  lockAndCheckFinalizedPayroll,
} from "../../src/services/payrollLock.service";
import {
  checkIn,
  checkOut,
  updateAttendance,
  clearAttendanceOverride,
  bulkMarkAttendance,
  deleteAttendance,
} from "../../src/controllers/attendance.controller";
import { syncAttendanceToDatabaseWithClient } from "../../src/services/attendanceMachine/attendanceSync.service";
import { processClaimedJob } from "../../src/services/attendanceMachine/attendanceQueueWorker.service";
import { requeueQuarantinedController } from "../../src/controllers/attendanceMachine.controller";
import { createShift, getCurrentShift } from "../../src/controllers/shift.controller";
import { resolveEmployeeShiftWithClient } from "../../src/services/attendanceMachine/shiftResolution.service";

function makeRes() {
  const status = vi.fn().mockReturnThis();
  const json = vi.fn().mockReturnThis();
  return { status, json } as unknown as Response & {
    status: ReturnType<typeof vi.fn>;
    json: ReturnType<typeof vi.fn>;
  };
}

describe("Phase 1 Backend Hardening", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPoolConnect.mockResolvedValue({
      query: mockClientQuery,
      release: mockClientRelease,
    });
  });

  describe("payrollLock.service", () => {
    it("acquires advisory locks in sorted ascending (employeeId, lockPeriod) order without duplicates", async () => {
      const fakeClient = { query: vi.fn().mockResolvedValue({ rows: [] }) } as unknown as PoolClient;
      await acquirePayrollAdvisoryLocks(fakeClient, [
        { employeeId: 20, year: 2026, month: 12 },
        { employeeId: 5, year: 2027, month: 1 },
        { employeeId: 5, year: 2026, month: 11 },
        { employeeId: 5, year: 2026, month: 11 },
      ]);

      expect((fakeClient.query as ReturnType<typeof vi.fn>).mock.calls).toEqual([
        ["SELECT pg_advisory_xact_lock($1, $2)", [5, 202611]],
        ["SELECT pg_advisory_xact_lock($1, $2)", [5, 202701]],
        ["SELECT pg_advisory_xact_lock($1, $2)", [20, 202612]],
      ]);
    });

    it("detects FINALIZED payroll across multi-employee targets", async () => {
      const fakeClient = {
        query: vi.fn().mockImplementation(async (sql: string, params?: unknown[]) => {
          if (sql.includes("FROM payroll") && params?.[0] === 12) {
            return { rows: [{ id: 99, payroll_month: 12, payroll_year: 2026 }] };
          }
          return { rows: [] };
        }),
      } as unknown as PoolClient;

      const conflict = await lockAndCheckFinalizedPayroll(fakeClient, [
        { employeeId: 12, startDate: "2026-12-10" },
        { employeeId: 8, startDate: "2026-12-10" },
      ]);

      expect(conflict).toEqual({
        id: 99,
        employeeId: 12,
        payroll_month: 12,
        payroll_year: 2026,
      });
    });
  });

  describe("All attendance write paths block FINALIZED payroll", () => {
    it("checkIn returns 409 when payroll is FINALIZED", async () => {
      const req = { body: { employee_id: 10 }, user: { id: 1, role: "ADMIN" } } as any;
      const res = makeRes();

      mockPoolQuery
        .mockResolvedValueOnce({ rows: [{ attendance_date: "2026-12-15" }] })
        .mockResolvedValueOnce({ rows: [{ id: 10 }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ id: 1, payroll_month: 12, payroll_year: 2026 }] });

      await checkIn(req, res);
      expect(res.status).toHaveBeenCalledWith(409);
    });

    it("checkOut returns 409 when payroll is FINALIZED", async () => {
      const req = { body: { employee_id: 10 }, user: { id: 1, role: "ADMIN" } } as any;
      const res = makeRes();

      mockPoolQuery
        .mockResolvedValueOnce({ rows: [{ attendance_date: "2026-12-15" }] })
        .mockResolvedValueOnce({ rows: [{ id: 5, check_in: new Date().toISOString(), check_out: null }] })
        .mockResolvedValueOnce({ rows: [{ id: 1, payroll_month: 12, payroll_year: 2026 }] });

      await checkOut(req, res);
      expect(res.status).toHaveBeenCalledWith(409);
    });

    it("updateAttendance returns 409 when payroll is FINALIZED", async () => {
      const req = {
        params: { id: "5" },
        body: { status: "PRESENT", overtime_hours: 0, fine_minutes: 0, override_reason: "Valid reason" },
        user: { id: 1, role: "ADMIN" },
      } as any;
      const res = makeRes();

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [{ id: 5, employee_id: 10, attendance_date: "2026-12-15" }] })
        .mockResolvedValueOnce({}) // advisory lock
        .mockResolvedValueOnce({ rows: [{ id: 9, payroll_month: 12, payroll_year: 2026 }] })
        .mockResolvedValueOnce({}); // ROLLBACK

      await updateAttendance(req, res);
      expect(res.status).toHaveBeenCalledWith(409);
    });

    it("clearAttendanceOverride returns 409 when payroll is FINALIZED", async () => {
      const req = {
        params: { id: "5" },
        body: { clear_reason: "Restore machine attendance" },
        user: { id: 1, role: "ADMIN" },
      } as any;
      const res = makeRes();

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [{ id: 5, employee_id: 10, attendance_date: "2026-12-15", is_manual_override: true }] })
        .mockResolvedValueOnce({}) // advisory lock
        .mockResolvedValueOnce({ rows: [{ id: 9, payroll_month: 12, payroll_year: 2026 }] })
        .mockResolvedValueOnce({}); // ROLLBACK

      await clearAttendanceOverride(req, res);
      expect(res.status).toHaveBeenCalledWith(409);
    });

    it("bulkMarkAttendance returns 409 when payroll is FINALIZED", async () => {
      const req = {
        body: { attendance_date: "2026-12-15", records: [{ employee_id: 10, status: "PRESENT" }] },
        user: { id: 1, role: "ADMIN" },
      } as any;
      const res = makeRes();

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({}) // advisory lock
        .mockResolvedValueOnce({ rows: [{ id: 9, payroll_month: 12, payroll_year: 2026 }] })
        .mockResolvedValueOnce({}); // ROLLBACK

      await bulkMarkAttendance(req, res);
      expect(res.status).toHaveBeenCalledWith(409);
    });

    it("deleteAttendance returns 409 when payroll is FINALIZED", async () => {
      const req = { params: { id: "5" }, user: { id: 1, role: "ADMIN" } } as any;
      const res = makeRes();

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [{ id: 5, employee_id: 10, attendance_date: "2026-12-15" }] })
        .mockResolvedValueOnce({}) // advisory lock
        .mockResolvedValueOnce({ rows: [{ id: 9, payroll_month: 12, payroll_year: 2026 }] })
        .mockResolvedValueOnce({}); // ROLLBACK

      await deleteAttendance(req, res);
      expect(res.status).toHaveBeenCalledWith(409);
    });

    it("syncAttendanceToDatabaseWithClient blocks FINALIZED payroll and preserves non-machine primary columns", async () => {
      const clientFinalized = {
        query: vi.fn().mockImplementation(async (sql: string) => {
          if (sql.includes("FROM payroll")) return { rows: [{ id: 9, payroll_month: 12, payroll_year: 2026 }] };
          return { rows: [] };
        }),
      } as unknown as PoolClient;

      const blockedRes = await syncAttendanceToDatabaseWithClient(
        clientFinalized,
        [
          {
            employeeId: 10,
            machineUserId: "101",
            workDate: "2026-12-15",
            checkIn: "2026-12-15T09:00:00+05:30",
            checkOut: "2026-12-15T17:00:00+05:30",
            totalHours: 8,
            overtimeHours: 0,
            requiredHours: 8,
            attendanceStatus: "PRESENT",
          },
        ],
        { enforcePayrollLock: true },
      );
      expect(blockedRes.errors).toBe(1);

      const updateCalls: Array<{ sql: string; params: unknown[] }> = [];
      const clientNonMachine = {
        query: vi.fn().mockImplementation(async (sql: string, params: unknown[] = []) => {
          if (sql.includes("FROM payroll")) return { rows: [] };
          if (sql.includes("FROM attendance") && sql.includes("FOR UPDATE")) {
            return {
              rows: [
                {
                  id: 77,
                  employee_id: 10,
                  attendance_date: "2026-12-15",
                  status: "ABSENT",
                  is_manual_override: false,
                  machine_status: null,
                  machine_total_hours: null,
                },
              ],
            };
          }
          if (sql.includes("UPDATE attendance")) {
            updateCalls.push({ sql, params });
          }
          return { rows: [] };
        }),
      } as unknown as PoolClient;

      const nonMachineRes = await syncAttendanceToDatabaseWithClient(clientNonMachine, [
        {
          employeeId: 10,
          machineUserId: "101",
          workDate: "2026-12-15",
          checkIn: "2026-12-15T09:00:00+05:30",
          checkOut: "2026-12-15T17:00:00+05:30",
          totalHours: 8,
          overtimeHours: 0,
          requiredHours: 8,
          attendanceStatus: "PRESENT",
        },
      ]);

      expect(nonMachineRes.updated).toBe(1);
      expect(updateCalls[0].sql).not.toContain("SET\n                check_in");
      expect(updateCalls[0].sql).toContain("has_machine_conflict = $6");
      expect(updateCalls[0].params[5]).toBe(true);
    });

    it("processClaimedJob fences job as QUARANTINED when payroll is FINALIZED", async () => {
      const txClient = {
        query: vi.fn().mockImplementation(async (sql: string) => {
          if (sql.includes("FROM employee_daily_duties")) {
            return {
              rows: [{ employee_id: 10, shift_id: 2, shift_name: "General", start_time: "09:00:00", end_time: "17:00:00", required_hours: "8.00", overtime_allowed: true }],
            };
          }
          if (sql.includes("attendance_processing_jobs") && sql.includes("FOR UPDATE")) {
            return { rows: [{ id: 55 }] };
          }
          if (sql.includes("FROM payroll")) {
            return { rows: [{ id: 9, payroll_month: 12, payroll_year: 2026 }] };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      };

      const fakePool = { connect: vi.fn().mockResolvedValue(txClient) } as any;
      const result = await processClaimedJob(
        {
          id: 55,
          employeeId: 10,
          workDate: "2026-12-15",
          status: "PROCESSING",
          version: 1,
          retryCount: 0,
          claimToken: "00000000-0000-0000-0000-000000000001",
          claimedAt: new Date(),
          leaseExpiresAt: new Date(Date.now() + 60000),
        },
        fakePool,
      );

      expect(result.outcome).toBe("QUARANTINED");
      expect(txClient.query).toHaveBeenCalledWith(
        expect.stringContaining("SET status = 'QUARANTINED'"),
        expect.arrayContaining([55]),
      );
    });
  });

  describe("POST /api/attendance-machine/requeue-quarantined", () => {
    it("rejects non-ADMIN with 403", async () => {
      const req = {
        user: { id: 2, role: "EMPLOYEE" },
        body: { start_date: "2026-12-01", end_date: "2026-12-15" },
      } as any;
      const res = makeRes();

      await requeueQuarantinedController(req, res);
      expect(res.status).toHaveBeenCalledWith(403);
    });

    it("requeues only eligible QUARANTINED jobs and skips FINALIZED or NO_SHIFT_ASSIGNMENT", async () => {
      const req = {
        user: { id: 1, role: "ADMIN" },
        body: { start_date: "2026-12-01", end_date: "2026-12-15" },
      } as any;
      const res = makeRes();

      const requeuedUpdates: unknown[] = [];
      mockClientQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
        if (sql.includes("employee_id IS NULL")) return { rows: [] };
        if (sql.includes("employee_id IS NOT NULL") && !sql.includes("FOR UPDATE")) {
          return {
            rows: [
              { id: 101, employee_id: 10, work_date: "2026-12-10" }, // eligible
              { id: 102, employee_id: 11, work_date: "2026-11-20" }, // finalized
              { id: 103, employee_id: 12, work_date: "2026-12-10" }, // no shift
            ],
          };
        }
        if (sql.includes("attendance_processing_jobs") && sql.includes("FOR UPDATE") && !sql.includes("employee_id IS NULL")) {
          return { rows: [{ id: params[0] }] };
        }
        if (sql.includes("FROM payroll")) {
          if (params[0] === 11) return { rows: [{ id: 88, payroll_month: 11, payroll_year: 2026 }] };
          return { rows: [] };
        }
        if (sql.includes("FROM employee_daily_duties")) {
          if (params[0] === 10) {
            return {
              rows: [{ employee_id: 10, shift_id: 2, shift_name: "General", start_time: "09:00:00", end_time: "17:00:00", required_hours: "8.00", overtime_allowed: true }],
            };
          }
          return { rows: [] };
        }
        if (sql.includes("FROM employee_shift_assignments")) return { rows: [] };
        if (sql.includes("SET status = 'PENDING'")) {
          requeuedUpdates.push(params[0]);
        }
        return { rows: [] };
      });

      await requeueQuarantinedController(req, res);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          data: expect.objectContaining({
            requeued: 1,
            skipped_finalized: 1,
            skipped_no_shift: 1,
            requeued_job_ids: [101],
          }),
        }),
      );
      expect(requeuedUpdates).toEqual([101]);
    });
  });

  describe("Shift & shiftResolution hardening", () => {
    it("createShift rejects duplicate normalized shift_name with 409", async () => {
      const req = {
        user: { id: 1, role: "ADMIN" },
        body: { shift_name: "  general ", start_time: "09:00", end_time: "17:00", required_hours: 8 },
      } as any;
      const res = makeRes();

      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [{ id: 1 }] })
        .mockResolvedValueOnce({}); // ROLLBACK

      await createShift(req, res);
      expect(res.status).toHaveBeenCalledWith(409);
    });

    it("getCurrentShift returns data: null when no assignment is active", async () => {
      const req = { user: { id: 1, role: "ADMIN" }, params: { employeeId: "10" } } as any;
      const res = makeRes();
      mockPoolQuery.mockResolvedValueOnce({ rows: [] });

      await getCurrentShift(req, res);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({ success: true, data: null });
    });

    it("resolveEmployeeShiftWithClient rejects NULL required_hours instead of coercing to 0", async () => {
      const client = {
        query: vi.fn().mockResolvedValueOnce({
          rows: [{ employee_id: 10, shift_id: 2, shift_name: "Broken", start_time: "09:00:00", end_time: "17:00:00", required_hours: null, overtime_allowed: true }],
        }),
      } as unknown as PoolClient;

      const resolved = await resolveEmployeeShiftWithClient(client, 10, "2026-12-15");
      expect(resolved.status).toBe("NO_SHIFT_ASSIGNMENT");
    });
  });

  describe("Migration 009 static verification", () => {
    it("installs btree_gist WITH SCHEMA public, schema-qualifies gist_int4_ops, preserves trigger fallback, and has matching down migration", () => {
      const sql = fs.readFileSync(
        path.resolve(__dirname, "../../migrations/009_daily_duty_and_shift_hardening.sql"),
        "utf8",
      );

      expect(sql).toContain("CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;");
      expect(sql).toContain("%I.gist_int4_ops WITH =");
      expect(sql).toContain("WHEN insufficient_privilege OR undefined_file THEN");
      expect(sql).toContain("fn_prevent_shift_assignment_overlap");
      expect(sql).toContain("trg_prevent_shift_assignment_overlap");
      expect(sql).toContain("DROP TRIGGER IF EXISTS trg_prevent_shift_assignment_overlap");
      expect(sql).toContain("DROP FUNCTION IF EXISTS public.fn_prevent_shift_assignment_overlap()");
      expect(sql).toContain("DROP CONSTRAINT IF EXISTS excl_emp_shift_assign_no_overlap");
    });
  });
});
