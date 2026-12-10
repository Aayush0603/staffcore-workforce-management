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

import { updateOrganization } from "../../src/controllers/organization.controller";
import { getAuditLogs } from "../../src/controllers/auditLog.controller";

function createReqRes(
  body: unknown = {},
  query: Record<string, unknown> = {},
  user: Record<string, unknown> | null = { id: 1, role: "ADMIN" },
) {
  const req = (user ? { body, query, user } : { body, query }) as unknown as Request;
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

describe("F1-04 Group 2C-2 — Organization Audit & Audit-Log Pagination (Mocked Unit Tests)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockClientQuery.mockReset();
    mockPoolConnect.mockResolvedValue({
      query: mockClientQuery,
      release: mockClientRelease,
    });
  });

  describe("Organization settings (updateOrganization)", () => {
    it("rejects missing req.user.id with 401 before opening DB connection", async () => {
      const { req, res } = createReqRes({ organization_name: "City Hospital" }, {}, null);
      await updateOrganization(req, res);
      expect(res.status).toHaveBeenCalledWith(401);
      expect(mockPoolConnect).not.toHaveBeenCalled();
    });

    it("updates organization, writes one UPDATE audit with field names only (no sensitive values), commits, and releases", async () => {
      const updatedRow = {
        id: 1,
        organization_name: "City Hospital",
        gst_number: "29ABCDE1234F1Z5",
        pan_number: "ABCDE1234F",
        phone: "9988776655",
        email: "admin@cityhospital.org",
        address: "100 Health Rd",
        authorized_signatory: "Dr. Rao",
        signature_url: "/uploads/organization/signature/sig.png",
      };

      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [updatedRow] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ command: "COMMIT" });

      const { req, res } = createReqRes({
        organization_name: "City Hospital",
        gst_number: "29ABCDE1234F1Z5",
        pan_number: "ABCDE1234F",
        phone: "9988776655",
        email: "admin@cityhospital.org",
        address: "100 Health Rd",
        authorized_signatory: "Dr. Rao",
        signature_url: "/uploads/organization/signature/sig.png",
        city: "",
        state: null,
      });

      await updateOrganization(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({ success: true, data: updatedRow });
      expect(getAuditCalls()).toHaveLength(1);
      expect(getAuditCalls()[0][1]).toEqual([
        1,
        "UPDATE",
        "ORGANIZATION_SETTINGS",
        1,
        JSON.stringify({
          updated_fields: [
            "organization_name",
            "address",
            "city",
            "state",
            "phone",
            "email",
            "gst_number",
            "pan_number",
            "authorized_signatory",
            "signature_url",
          ],
        }),
      ]);
      const detailsStr = String(getAuditCalls()[0][1][4]);
      for (const secret of [
        "29ABCDE1234F1Z5",
        "ABCDE1234F",
        "9988776655",
        "admin@cityhospital.org",
        "100 Health Rd",
        "Dr. Rao",
        "sig.png",
      ]) {
        expect(detailsStr).not.toContain(secret);
      }
      expect(mockClientQuery).toHaveBeenLastCalledWith("COMMIT");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it("rolls back and releases client when audit insertion fails", async () => {
      mockClientQuery
        .mockResolvedValueOnce({ command: "BEGIN" })
        .mockResolvedValueOnce({ rows: [{ id: 1 }] })
        .mockRejectedValueOnce(new Error("Audit insert failed"))
        .mockResolvedValueOnce({ command: "ROLLBACK" });

      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const { req, res } = createReqRes({ organization_name: "City Hospital" });
        await updateOrganization(req, res);
        expect(res.status).toHaveBeenCalledWith(500);
        expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
        expect(mockClientQuery).not.toHaveBeenCalledWith("COMMIT");
        expect(mockClientRelease).toHaveBeenCalledTimes(1);
      } finally {
        consoleSpy.mockRestore();
      }
    });
  });

  describe("Audit-log pagination & filtering (getAuditLogs)", () => {
    it("uses defaults (page=1, limit=50) and returns backward-compatible data array + pagination metadata", async () => {
      mockPoolQuery
        .mockResolvedValueOnce({ rows: [{ total: 125 }] })
        .mockResolvedValueOnce({ rows: [{ id: 10 }, { id: 9 }] });

      const { req, res } = createReqRes({}, {});
      await getAuditLogs(req as any, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        count: 2,
        data: [{ id: 10 }, { id: 9 }],
        pagination: {
          page: 1,
          limit: 50,
          total: 125,
          totalPages: 3,
        },
      });
      expect(mockPoolQuery).toHaveBeenNthCalledWith(1, expect.stringContaining("COUNT(*)"), []);
      expect(mockPoolQuery).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining("ORDER BY al.created_at DESC, al.id DESC"),
        [50, 0],
      );
    });

    it("accepts explicit page & limit up to 100, and handles empty results & page beyond last page", async () => {
      mockPoolQuery
        .mockResolvedValueOnce({ rows: [{ total: 250 }] })
        .mockResolvedValueOnce({ rows: [{ id: 5 }] });

      const p2 = createReqRes({}, { page: "2", limit: "100" });
      await getAuditLogs(p2.req as any, p2.res);
      expect(p2.res.status).toHaveBeenCalledWith(200);
      expect(p2.res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          count: 1,
          pagination: { page: 2, limit: 100, total: 250, totalPages: 3 },
        }),
      );
      expect(mockPoolQuery).toHaveBeenNthCalledWith(2, expect.stringContaining("LIMIT $1 OFFSET $2"), [100, 100]);

      mockPoolQuery.mockReset();
      mockPoolQuery
        .mockResolvedValueOnce({ rows: [{ total: 0 }] })
        .mockResolvedValueOnce({ rows: [] });
      const empty = createReqRes({}, { page: "1", limit: "50" });
      await getAuditLogs(empty.req as any, empty.res);
      expect(empty.res.json).toHaveBeenCalledWith({
        success: true,
        count: 0,
        data: [],
        pagination: { page: 1, limit: 50, total: 0, totalPages: 0 },
      });

      mockPoolQuery.mockReset();
      mockPoolQuery
        .mockResolvedValueOnce({ rows: [{ total: 10 }] })
        .mockResolvedValueOnce({ rows: [] });
      const beyond = createReqRes({}, { page: "5", limit: "50" });
      await getAuditLogs(beyond.req as any, beyond.res);
      expect(beyond.res.json).toHaveBeenCalledWith({
        success: true,
        count: 0,
        data: [],
        pagination: { page: 5, limit: 50, total: 10, totalPages: 1 },
      });
    });

    it("rejects invalid page, limit > 100, invalid user_id, impossible dates, and inverted date ranges with 400", async () => {
      const badCases: Record<string, unknown>[] = [
        { page: "0" },
        { page: "-2" },
        { page: "1.5" },
        { page: "abc" },
        { limit: "0" },
        { limit: "101" },
        { limit: "abc" },
        { user_id: "0" },
        { user_id: "-1" },
        { start_date: "2026-02-29" },
        { end_date: "2026-04-31" },
        { start_date: "2026-12-10", end_date: "2026-12-01" },
      ];

      for (const query of badCases) {
        const { req, res } = createReqRes({}, query);
        await getAuditLogs(req as any, res);
        expect(res.status).toHaveBeenCalledWith(400);
      }
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("applies identical parameterized filters to both COUNT and data queries", async () => {
      mockPoolQuery
        .mockResolvedValueOnce({ rows: [{ total: 1 }] })
        .mockResolvedValueOnce({ rows: [{ id: 99 }] });

      const { req, res } = createReqRes(
        {},
        {
          module: "PAYROLL",
          action: "FINALIZE",
          user_id: "7",
          start_date: "2026-12-01",
          end_date: "2026-12-09",
          page: "1",
          limit: "25",
        },
      );

      await getAuditLogs(req as any, res);

      expect(res.status).toHaveBeenCalledWith(200);
      const expectedFilterParams = ["PAYROLL", "FINALIZE", 7, "2026-12-01", "2026-12-09"];
      expect(mockPoolQuery).toHaveBeenNthCalledWith(
        1,
        expect.stringContaining("WHERE al.module = $1 AND al.action = $2 AND al.user_id = $3 AND al.created_at >= $4::date AND al.created_at < ($5::date + INTERVAL '1 day')"),
        expectedFilterParams,
      );
      expect(mockPoolQuery).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining("LIMIT $6 OFFSET $7"),
        [...expectedFilterParams, 25, 0],
      );
    });
  });
});
