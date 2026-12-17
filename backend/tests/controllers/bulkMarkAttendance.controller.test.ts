import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Response } from "express";

const {
  mockClientQuery,
  mockClientRelease,
  mockPoolConnect,
  mockInsertAuditLogInTransaction,
} = vi.hoisted(() => ({
  mockClientQuery: vi.fn(),
  mockClientRelease: vi.fn(),
  mockPoolConnect: vi.fn(),
  mockInsertAuditLogInTransaction: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    query: vi.fn(),
    connect: mockPoolConnect,
  },
}));

vi.mock("../../src/services/audit.service", () => ({
  insertAuditLogInTransaction: mockInsertAuditLogInTransaction,
}));

vi.mock("../../src/services/attendance/attendanceCalculation.service", () => ({
  calculateAttendance: vi.fn(),
  calculateAttendanceFromHours: vi.fn(),
}));

vi.mock("../../src/services/attendanceMachine/shiftResolution.service", () => ({
  resolveEmployeeShift: vi.fn(),
  resolveEmployeeShiftWithClient: vi.fn(),
}));

vi.mock("../../src/services/attendanceMachine/attendanceSync.service", () => ({
  getTimestampMs: vi.fn(),
}));

let bulkMarkAttendance: typeof import("../../src/controllers/attendance.controller").bulkMarkAttendance;

beforeAll(async () => {
  const controller = await import("../../src/controllers/attendance.controller");
  bulkMarkAttendance = controller.bulkMarkAttendance;
});

function createReqRes(
  body: unknown,
  user: Record<string, unknown> | undefined = { id: 1, username: "admin", role: "ADMIN" },
) {
  const req = { body, user } as unknown as Parameters<typeof bulkMarkAttendance>[0];
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  } as unknown as Response;
  return { req, res };
}

describe("F1-04 Group 1A — bulkMarkAttendance", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPoolConnect.mockResolvedValue({
      query: mockClientQuery,
      release: mockClientRelease,
    });
    mockInsertAuditLogInTransaction.mockResolvedValue(undefined);
  });

  describe("Request validation (before DB connection)", () => {
    it("rejects missing records", async () => {
      const { req, res } = createReqRes({ attendance_date: "2026-11-20" });
      await bulkMarkAttendance(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it("rejects non-array records", async () => {
      const { req, res } = createReqRes({ attendance_date: "2026-11-20", records: "invalid" });
      await bulkMarkAttendance(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it("rejects empty records array", async () => {
      const { req, res } = createReqRes({ attendance_date: "2026-11-20", records: [] });
      await bulkMarkAttendance(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it.each(["", "2026/11/20", "20-11-2026", "2026-11-20T00:00:00Z", 12345])(
      "rejects invalid attendance_date (%s)",
      async (badDate) => {
        const { req, res } = createReqRes({
          attendance_date: badDate,
          records: [{ employee_id: 101, status: "PRESENT" }],
        });
        await bulkMarkAttendance(req, res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(mockPoolConnect).not.toHaveBeenCalled();
      },
    );

    it.each(["2026-02-29", "2026-02-30", "2026-04-31", "2026-13-01", "2026-00-10"])(
      "rejects impossible calendar date (%s)",
      async (impossibleDate) => {
        const { req, res } = createReqRes({
          attendance_date: impossibleDate,
          records: [{ employee_id: 101, status: "PRESENT" }],
        });
        await bulkMarkAttendance(req, res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(mockPoolConnect).not.toHaveBeenCalled();
      },
    );

    it.each([null, undefined, 0, -5, 1.5, "abc", "", "0"])(
      "rejects invalid employee_id (%s)",
      async (badId) => {
        const { req, res } = createReqRes({
          attendance_date: "2026-11-20",
          records: [{ employee_id: badId, status: "PRESENT" }],
        });
        await bulkMarkAttendance(req, res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(mockPoolConnect).not.toHaveBeenCalled();
      },
    );

    it.each(["", "LEAVE", "MISSING_CHECKOUT", "INVALID", 123])(
      "rejects invalid attendance status (%s)",
      async (badStatus) => {
        const { req, res } = createReqRes({
          attendance_date: "2026-11-20",
          records: [{ employee_id: 101, status: badStatus }],
        });
        await bulkMarkAttendance(req, res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(mockPoolConnect).not.toHaveBeenCalled();
      },
    );

    it("rejects duplicate employee_id within the same request", async () => {
      const { req, res } = createReqRes({
        attendance_date: "2026-11-20",
        records: [
          { employee_id: 101, status: "PRESENT" },
          { employee_id: 101, status: "ABSENT" },
        ],
      });
      await bulkMarkAttendance(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it("rejects unexpected properties in record items", async () => {
      const { req, res } = createReqRes({
        attendance_date: "2026-11-20",
        records: [{ employee_id: 101, status: "PRESENT", is_manual_override: true }],
      });
      await bulkMarkAttendance(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it("enforces maximum batch size of 500 records", async () => {
      const records = Array.from({ length: 501 }, (_, i) => ({
        employee_id: i + 1,
        status: "PRESENT",
      }));
      const { req, res } = createReqRes({
        attendance_date: "2026-11-20",
        records,
      });
      await bulkMarkAttendance(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(mockPoolConnect).not.toHaveBeenCalled();
    });
  });

  describe("Transaction, audit logging, and rollback behavior", () => {
    it("commits valid frontend payload, inserts audit log in transaction, and releases client", async () => {
      mockClientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // lock 101
        .mockResolvedValueOnce({ rows: [] }) // lock 102
        .mockResolvedValueOnce({ rows: [] }) // payroll 101
        .mockResolvedValueOnce({ rows: [] }) // payroll 102
        .mockResolvedValueOnce({ rows: [{ id: 10 }] }) // insert emp 101
        .mockResolvedValueOnce({ rows: [] }) // conflict/skip emp 102
        .mockResolvedValueOnce({}); // COMMIT

      const { req, res } = createReqRes({
        attendance_date: "2026-11-20",
        records: [
          { employee_id: 101, status: "PRESENT" },
          { employee_id: 102, status: "ABSENT" },
        ],
      });

      await bulkMarkAttendance(req, res);

      expect(mockClientQuery).toHaveBeenNthCalledWith(1, "BEGIN");
      expect(mockClientQuery).toHaveBeenLastCalledWith("COMMIT");
      expect(mockInsertAuditLogInTransaction).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          userId: 1,
          action: "BULK_MARK",
          module: "ATTENDANCE",
          recordId: null,
          details: {
            attendance_date: "2026-11-20",
            requested_count: 2,
            inserted_count: 1,
            skipped_count: 1,
          },
        }),
      );
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        message: "1 attendance records saved",
      });
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("rolls back complete batch if a later record insert fails and releases client", async () => {
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        mockClientQuery
          .mockResolvedValueOnce({}) // BEGIN
          .mockResolvedValueOnce({ rows: [] }) // lock 101
          .mockResolvedValueOnce({ rows: [] }) // lock 102
          .mockResolvedValueOnce({ rows: [] }) // payroll 101
          .mockResolvedValueOnce({ rows: [] }) // payroll 102
          .mockResolvedValueOnce({ rows: [{ id: 10 }] }) // 1st record succeeds
          .mockRejectedValueOnce(new Error("Simulated insert error")) // 2nd record fails
          .mockResolvedValueOnce({}); // ROLLBACK

        const { req, res } = createReqRes({
          attendance_date: "2026-11-20",
          records: [
            { employee_id: 101, status: "PRESENT" },
            { employee_id: 102, status: "ABSENT" },
          ],
        });

        await bulkMarkAttendance(req, res);

        expect(mockClientQuery).toHaveBeenLastCalledWith("ROLLBACK");
        expect(mockInsertAuditLogInTransaction).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(500);
        expect(res.json).toHaveBeenCalledWith({
          success: false,
          message: "Failed to save attendance",
        });
        expect(mockClientRelease).toHaveBeenCalledTimes(1);
      } finally {
        consoleSpy.mockRestore();
      }
    });

    it("rolls back attendance inserts if audit log insertion fails and releases client", async () => {
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        mockClientQuery
          .mockResolvedValueOnce({}) // BEGIN
          .mockResolvedValueOnce({ rows: [] }) // lock 101
          .mockResolvedValueOnce({ rows: [] }) // payroll 101
          .mockResolvedValueOnce({ rows: [{ id: 10 }] }) // insert emp 101
          .mockResolvedValueOnce({}); // ROLLBACK
        mockInsertAuditLogInTransaction.mockRejectedValueOnce(
          new Error("Audit insert failed"),
        );

        const { req, res } = createReqRes({
          attendance_date: "2026-11-20",
          records: [{ employee_id: 101, status: "PRESENT" }],
        });

        await bulkMarkAttendance(req, res);

        expect(mockClientQuery).toHaveBeenLastCalledWith("ROLLBACK");
        expect(res.status).toHaveBeenCalledWith(500);
        expect(mockClientRelease).toHaveBeenCalledTimes(1);
      } finally {
        consoleSpy.mockRestore();
      }
    });

    it("maps foreign-key violation (23503) to HTTP 400 after rollback", async () => {
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const fkError = Object.assign(new Error("FK violation"), { code: "23503" });
        mockClientQuery
          .mockResolvedValueOnce({}) // BEGIN
          .mockResolvedValueOnce({ rows: [] }) // lock 99999
          .mockResolvedValueOnce({ rows: [] }) // payroll 99999
          .mockRejectedValueOnce(fkError)
          .mockResolvedValueOnce({}); // ROLLBACK

        const { req, res } = createReqRes({
          attendance_date: "2026-11-20",
          records: [{ employee_id: 99999, status: "PRESENT" }],
        });

        await bulkMarkAttendance(req, res);

        expect(mockClientQuery).toHaveBeenLastCalledWith("ROLLBACK");
        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({
          success: false,
          message: "One or more referenced employees do not exist",
        });
        expect(mockClientRelease).toHaveBeenCalledTimes(1);
      } finally {
        consoleSpy.mockRestore();
      }
    });
  });
});
