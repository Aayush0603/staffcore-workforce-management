import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

const { mockPoolQuery, mockPoolConnect, mockClientQuery, mockClientRelease } = vi.hoisted(() => ({
  mockPoolQuery: vi.fn(),
  mockPoolConnect: vi.fn(),
  mockClientQuery: vi.fn(),
  mockClientRelease: vi.fn(),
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

import {
  createPayrollAdjustment,
  updatePayrollAdjustment,
} from "../../src/controllers/payrollAdjustment.controller";

describe("payrollAdjustment controller", () => {
  let req: Partial<Request>;
  let res: Partial<Response>;
  let statusMock: ReturnType<typeof vi.fn>;
  let jsonMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockPoolConnect.mockResolvedValue(mockClient);
    statusMock = vi.fn().mockReturnThis();
    jsonMock = vi.fn().mockReturnThis();
    res = {
      status: statusMock as unknown as Response["status"],
      json: jsonMock as unknown as Response["json"],
    };
  });

  describe("createPayrollAdjustment", () => {
    it("returns 400 for invalid employee ID, month, or year", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: {
          employee_id: "invalid",
          payroll_month: 4,
          payroll_year: 2026,
        },
      };

      await createPayrollAdjustment(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(400);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: "Invalid employee ID, month, or year",
        }),
      );
      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it("acquires matching advisory lock, executes upsert, commits transaction, and releases client", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: {
          employee_id: 101,
          payroll_month: 4,
          payroll_year: 2026,
          electricity_bill: 50,
          advance_amount: 500,
          bonus: 1000,
          special_allowance: 200,
          remarks: "Monthly incentive",
        },
      };

      const createdRow = {
        id: 77,
        employee_id: 101,
        payroll_month: 4,
        payroll_year: 2026,
        electricity_bill: "50.00",
        advance_amount: "500.00",
        bonus: "1000.00",
        special_allowance: "200.00",
        remarks: "Monthly incentive",
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      // Advisory lock
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      // Payroll status check (unfinalized/generated)
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 10, status: "GENERATED" }],
      });
      // INSERT ON CONFLICT
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [createdRow],
      });
      // INSERT INTO audit_logs
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      // COMMIT
      mockClientQuery.mockResolvedValueOnce({ command: "COMMIT" });

      await createPayrollAdjustment(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(201);
      expect(jsonMock).toHaveBeenCalledWith({
        success: true,
        data: createdRow,
      });

      // Verify lock key matches recalculation formula: employeeId = 101, lockPeriod = 2026 * 100 + 4 = 202604
      expect(mockClientQuery).toHaveBeenNthCalledWith(1, "BEGIN");
      expect(mockClientQuery).toHaveBeenNthCalledWith(
        2,
        "SELECT pg_advisory_xact_lock($1, $2)",
        [101, 202604],
      );

      // Verify payroll status check was performed with FOR UPDATE
      expect(mockClientQuery).toHaveBeenNthCalledWith(
        3,
        expect.stringContaining("SELECT id, status"),
        [101, 4, 2026],
      );

      // Verify INSERT was called with client
      expect(mockClientQuery).toHaveBeenNthCalledWith(
        4,
        expect.stringContaining("INSERT INTO payroll_adjustments"),
        [101, 4, 2026, 50, 500, 1000, 200, "Monthly incentive"],
      );

      expect(mockClientQuery).toHaveBeenLastCalledWith("COMMIT");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("rejects creation with 409 Conflict when payroll is already FINALIZED", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: {
          employee_id: 101,
          payroll_month: 4,
          payroll_year: 2026,
          electricity_bill: 50,
        },
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      // Advisory lock
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      // Payroll status check returns FINALIZED
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 10, status: "FINALIZED" }],
      });
      mockClientQuery.mockResolvedValueOnce({ command: "ROLLBACK" });

      await createPayrollAdjustment(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(409);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: expect.stringContaining("already been finalized"),
        }),
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("allows creation when no payroll record exists yet", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: {
          employee_id: 101,
          payroll_month: 4,
          payroll_year: 2026,
          bonus: 500,
        },
      };

      const createdRow = {
        id: 78,
        employee_id: 101,
        payroll_month: 4,
        payroll_year: 2026,
        bonus: "500.00",
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      // No existing payroll row
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 0,
        rows: [],
      });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [createdRow],
      });
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      mockClientQuery.mockResolvedValueOnce({ command: "COMMIT" });

      await createPayrollAdjustment(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(201);
      expect(jsonMock).toHaveBeenCalledWith({
        success: true,
        data: createdRow,
      });
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("rolls back transaction and releases client on database error", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: {
          employee_id: 101,
          payroll_month: 4,
          payroll_year: 2026,
          electricity_bill: 50,
        },
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      // Simulate INSERT failure
      mockClientQuery.mockRejectedValueOnce(new Error("Simulated insertion failure"));
      mockClientQuery.mockResolvedValueOnce({ command: "ROLLBACK" });

      await createPayrollAdjustment(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(500);
      expect(jsonMock).toHaveBeenCalledWith({
        success: false,
        message: "Failed to create adjustment",
      });
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("handles rollback error gracefully when rollback also fails during creation", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        body: {
          employee_id: 101,
          payroll_month: 4,
          payroll_year: 2026,
        },
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockRejectedValueOnce(new Error("Advisory lock acquisition timeout"));
      mockClientQuery.mockRejectedValueOnce(new Error("Rollback network dropped"));

      await createPayrollAdjustment(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(500);
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });
  });

  describe("updatePayrollAdjustment", () => {
    it("returns 400 for invalid adjustment ID", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        params: { id: "invalid" },
        body: { bonus: 500 },
      };

      await updatePayrollAdjustment(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(400);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: "Invalid adjustment ID",
        }),
      );
      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it("returns 404 and rolls back when adjustment record is not found", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        params: { id: "88" },
        body: { bonus: 500 },
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      // Target lookup returns empty
      mockClientQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] });
      mockClientQuery.mockResolvedValueOnce({ command: "ROLLBACK" });

      await updatePayrollAdjustment(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(404);
      expect(jsonMock).toHaveBeenCalledWith({
        success: false,
        message: "Payroll adjustment not found",
      });
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("acquires shared advisory lock in consistent order before updating", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        params: { id: "88" },
        body: {
          electricity_bill: 100,
          advance_amount: 400,
          bonus: 1500,
          special_allowance: 250,
          remarks: "Updated incentive",
        },
      };

      const existingAdjustment = {
        id: 88,
        employee_id: 105,
        payroll_month: 5,
        payroll_year: 2026,
      };

      const updatedRow = {
        ...existingAdjustment,
        electricity_bill: "100.00",
        advance_amount: "400.00",
        bonus: "1500.00",
        special_allowance: "250.00",
        remarks: "Updated incentive",
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      // 1. Lookup adjustment record without row lock
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [existingAdjustment],
      });
      // 2. Acquire advisory lock with key: employeeId = 105, lockPeriod = 2026 * 100 + 5 = 202605
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      // 3. Check payroll status (GENERATED)
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 99, status: "GENERATED" }],
      });
      // 4. UPDATE payroll_adjustments
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [updatedRow],
      });
      // 5. INSERT INTO audit_logs
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      // 6. COMMIT
      mockClientQuery.mockResolvedValueOnce({ command: "COMMIT" });

      await updatePayrollAdjustment(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(200);
      expect(jsonMock).toHaveBeenCalledWith({
        success: true,
        data: updatedRow,
      });

      // Verify lock order: advisory lock is acquired BEFORE the UPDATE
      expect(mockClientQuery).toHaveBeenNthCalledWith(
        3,
        "SELECT pg_advisory_xact_lock($1, $2)",
        [105, 202605],
      );
      expect(mockClientQuery).toHaveBeenNthCalledWith(
        4,
        expect.stringContaining("SELECT id, status"),
        [105, 5, 2026],
      );
      expect(mockClientQuery).toHaveBeenNthCalledWith(
        5,
        expect.stringContaining("UPDATE payroll_adjustments"),
        [100, 400, 1500, 250, "Updated incentive", 88],
      );

      expect(mockClientQuery).toHaveBeenLastCalledWith("COMMIT");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("rejects update with 409 Conflict when payroll is already FINALIZED", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        params: { id: "88" },
        body: { bonus: 500 },
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 88, employee_id: 105, payroll_month: 5, payroll_year: 2026 }],
      });
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      // Payroll is FINALIZED
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 99, status: "FINALIZED" }],
      });
      mockClientQuery.mockResolvedValueOnce({ command: "ROLLBACK" });

      await updatePayrollAdjustment(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(409);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: expect.stringContaining("already been finalized"),
        }),
      );
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("rolls back transaction and releases client on database update error", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        params: { id: "88" },
        body: { bonus: 500 },
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 88, employee_id: 105, payroll_month: 5, payroll_year: 2026 }],
      });
      mockClientQuery.mockResolvedValueOnce({ rows: [] });
      // Payroll status check (GENERATED)
      mockClientQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 99, status: "GENERATED" }],
      });
      // Simulate UPDATE error
      mockClientQuery.mockRejectedValueOnce(new Error("Simulated database update error"));
      mockClientQuery.mockResolvedValueOnce({ command: "ROLLBACK" });

      await updatePayrollAdjustment(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(500);
      expect(jsonMock).toHaveBeenCalledWith({
        success: false,
        message: "Failed to update adjustment",
      });
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("handles rollback error gracefully when rollback also fails during update", async () => {
      req = {
        user: { id: 1, role: "ADMIN" } as any,
        params: { id: "88" },
        body: { bonus: 500 },
      };

      mockClientQuery.mockResolvedValueOnce({ command: "BEGIN" });
      mockClientQuery.mockRejectedValueOnce(new Error("Lookup query failed"));
      mockClientQuery.mockRejectedValueOnce(new Error("Rollback failed"));

      await updatePayrollAdjustment(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(500);
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });
  });
});
