import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { PoolClient } from "pg";

const { mockPoolQuery, mockPoolConnect, mockClientQuery } = vi.hoisted(() => ({
  mockPoolQuery: vi.fn(),
  mockPoolConnect: vi.fn(),
  mockClientQuery: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    query: mockPoolQuery,
    connect: mockPoolConnect,
  },
}));

import {
  createAuditLog,
  insertAuditLogInTransaction,
  validateAuditLogParams,
} from "../../src/services/audit.service";

describe("Audit Service — Transaction-Compatible Helper", () => {
  const mockClient = {
    query: mockClientQuery,
  } as unknown as PoolClient;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("insertAuditLogInTransaction", () => {
    it("1. successful insertion uses the exact supplied transaction client with correct SQL and params", async () => {
      mockClientQuery.mockResolvedValueOnce({ rowCount: 1 });

      await insertAuditLogInTransaction(mockClient, {
        userId: 1,
        action: "ATTENDANCE_OVERRIDE",
        module: "ATTENDANCE",
        recordId: 42,
        details: JSON.stringify({ reason: "Emergency surgery duty" }),
      });

      expect(mockClientQuery).toHaveBeenCalledTimes(1);
      const [sql, values] = mockClientQuery.mock.calls[0];

      expect(sql).toContain("INSERT INTO audit_logs");
      expect(sql).toContain("user_id");
      expect(sql).toContain("action");
      expect(sql).toContain("module");
      expect(sql).toContain("record_id");
      expect(sql).toContain("details");

      expect(values).toEqual([
        1,
        "ATTENDANCE_OVERRIDE",
        "ATTENDANCE",
        42,
        JSON.stringify({ reason: "Emergency surgery duty" }),
      ]);
    });

    it("2. supports object details and auto-serializes to JSON string", async () => {
      mockClientQuery.mockResolvedValueOnce({ rowCount: 1 });

      await insertAuditLogInTransaction(mockClient, {
        userId: 2,
        action: "ATTENDANCE_OVERRIDE_CLEARED",
        module: "ATTENDANCE",
        recordId: 99,
        details: { previousStatus: "PRESENT", restoredStatus: "HALF_DAY" },
      });

      expect(mockClientQuery).toHaveBeenCalledTimes(1);
      const [, values] = mockClientQuery.mock.calls[0];
      expect(values[4]).toBe(
        JSON.stringify({ previousStatus: "PRESENT", restoredStatus: "HALF_DAY" })
      );
    });

    it("3. accepts null recordId and null details", async () => {
      mockClientQuery.mockResolvedValueOnce({ rowCount: 1 });

      await insertAuditLogInTransaction(mockClient, {
        userId: 1,
        action: "SYSTEM_SYNC",
        module: "ATTENDANCE",
      });

      expect(mockClientQuery).toHaveBeenCalledTimes(1);
      const [, values] = mockClientQuery.mock.calls[0];
      expect(values[3]).toBeNull();
      expect(values[4]).toBeNull();
    });

    it("4. no separate pool connection is acquired (pool.connect and pool.query never called)", async () => {
      mockClientQuery.mockResolvedValueOnce({ rowCount: 1 });

      await insertAuditLogInTransaction(mockClient, {
        userId: 5,
        action: "ATTENDANCE_UPDATED",
        module: "ATTENDANCE",
        recordId: 10,
        details: "Manual correction",
      });

      expect(mockPoolConnect).not.toHaveBeenCalled();
      expect(mockPoolQuery).not.toHaveBeenCalled();
      expect(mockClientQuery).toHaveBeenCalledTimes(1);
    });

    it("5. database insertion errors propagate directly to the caller", async () => {
      const dbError = new Error("connection terminated unexpectedly");
      mockClientQuery.mockRejectedValueOnce(dbError);

      await expect(
        insertAuditLogInTransaction(mockClient, {
          userId: 1,
          action: "ATTENDANCE_OVERRIDE",
          module: "ATTENDANCE",
          recordId: 100,
        })
      ).rejects.toThrow("connection terminated unexpectedly");
    });

    it("6. the helper does not execute BEGIN, COMMIT or ROLLBACK (leaves transaction ownership to caller)", async () => {
      mockClientQuery.mockResolvedValueOnce({ rowCount: 1 });

      await insertAuditLogInTransaction(mockClient, {
        userId: 1,
        action: "ATTENDANCE_OVERRIDE",
        module: "ATTENDANCE",
      });

      // Assert that the only query executed was the INSERT INTO audit_logs
      expect(mockClientQuery).toHaveBeenCalledTimes(1);
      const [sql] = mockClientQuery.mock.calls[0];
      expect(sql).not.toMatch(/\bBEGIN\b/i);
      expect(sql).not.toMatch(/\bCOMMIT\b/i);
      expect(sql).not.toMatch(/\bROLLBACK\b/i);
    });

    it("7. rejects invalid transaction client", async () => {
      await expect(
        insertAuditLogInTransaction(null as unknown as PoolClient, {
          userId: 1,
          action: "TEST",
          module: "TEST",
        })
      ).rejects.toThrow("Invalid database transaction client provided for audit logging");

      await expect(
        insertAuditLogInTransaction({} as unknown as PoolClient, {
          userId: 1,
          action: "TEST",
          module: "TEST",
        })
      ).rejects.toThrow("Invalid database transaction client provided for audit logging");
    });

    describe("validation of required audit data", () => {
      it("rejects invalid userId (not a number, negative, zero, float)", async () => {
        const base = { action: "ACT", module: "MOD" };

        await expect(
          insertAuditLogInTransaction(mockClient, { ...base, userId: 0 })
        ).rejects.toThrow("Invalid userId for audit log: must be a positive safe integer");

        await expect(
          insertAuditLogInTransaction(mockClient, { ...base, userId: -1 })
        ).rejects.toThrow("Invalid userId for audit log: must be a positive safe integer");

        await expect(
          insertAuditLogInTransaction(mockClient, { ...base, userId: 1.5 })
        ).rejects.toThrow("Invalid userId for audit log: must be a positive safe integer");

        await expect(
          insertAuditLogInTransaction(mockClient, { ...base, userId: "1" as unknown as number })
        ).rejects.toThrow("Invalid userId for audit log: must be a positive safe integer");
      });

      it("rejects invalid action (missing, whitespace, too long)", async () => {
        const base = { userId: 1, module: "MOD" };

        await expect(
          insertAuditLogInTransaction(mockClient, { ...base, action: "" })
        ).rejects.toThrow("Invalid action for audit log: action is required");

        await expect(
          insertAuditLogInTransaction(mockClient, { ...base, action: "   " })
        ).rejects.toThrow("Invalid action for audit log: action is required");

        const longAction = "A".repeat(51);
        await expect(
          insertAuditLogInTransaction(mockClient, { ...base, action: longAction })
        ).rejects.toThrow("Invalid action for audit log: action exceeds maximum length of 50 characters");
      });

      it("rejects invalid module (missing, whitespace, too long)", async () => {
        const base = { userId: 1, action: "ACT" };

        await expect(
          insertAuditLogInTransaction(mockClient, { ...base, module: "" })
        ).rejects.toThrow("Invalid module for audit log: module is required");

        await expect(
          insertAuditLogInTransaction(mockClient, { ...base, module: "   " })
        ).rejects.toThrow("Invalid module for audit log: module is required");

        const longModule = "M".repeat(101);
        await expect(
          insertAuditLogInTransaction(mockClient, { ...base, module: longModule })
        ).rejects.toThrow("Invalid module for audit log: module exceeds maximum length of 100 characters");
      });

      it("rejects invalid recordId (non-integer)", async () => {
        await expect(
          insertAuditLogInTransaction(mockClient, {
            userId: 1,
            action: "ACT",
            module: "MOD",
            recordId: 4.5,
          })
        ).rejects.toThrow("Invalid recordId for audit log: must be an integer or null");
      });
    });
  });

  describe("createAuditLog (compatibility preservation)", () => {
    it("executes pool.query and succeeds", async () => {
      mockPoolQuery.mockResolvedValueOnce({ rowCount: 1 });

      await createAuditLog({
        userId: 1,
        action: "USER_LOGIN",
        module: "AUTH",
        recordId: 10,
        details: "User logged in",
      });

      expect(mockPoolQuery).toHaveBeenCalledTimes(1);
      const [sql, values] = mockPoolQuery.mock.calls[0];
      expect(sql).toContain("INSERT INTO audit_logs");
      expect(values).toEqual([1, "USER_LOGIN", "AUTH", 10, "User logged in"]);
    });

    it("suppresses database errors with console.error without throwing (preserving existing fire-and-forget callers)", async () => {
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      mockPoolQuery.mockRejectedValueOnce(new Error("Database offline"));

      await expect(
        createAuditLog({
          userId: 1,
          action: "USER_LOGIN",
          module: "AUTH",
        })
      ).resolves.toBeUndefined();

      expect(consoleErrorSpy).toHaveBeenCalledWith(
        "AUDIT LOG ERROR:",
        expect.any(Error)
      );

      consoleErrorSpy.mockRestore();
    });
  });
});
