import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

const { mockPoolQuery } = vi.hoisted(() => ({
  mockPoolQuery: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    query: mockPoolQuery,
  },
}));

import { getQuarantinedJobsController } from "../../src/controllers/attendanceMachine.controller";

function createMockReqRes(
  query: Record<string, unknown> = {},
  user?: { id?: number; role?: string }
) {
  const req = {
    query,
    user,
  } as unknown as Request;
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  } as unknown as Response;
  return { req, res };
}

describe("GET /api/attendance-machine/quarantined-jobs", () => {
  beforeEach(() => {
    mockPoolQuery.mockReset();
  });

  it("rejects unauthenticated requests with 401", async () => {
    const { req, res } = createMockReqRes();
    await getQuarantinedJobsController(req, res);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(mockPoolQuery).not.toHaveBeenCalled();
  });

  it("rejects non-ADMIN users with 403", async () => {
    const { req, res } = createMockReqRes({}, { id: 5, role: "EMPLOYEE" });
    await getQuarantinedJobsController(req, res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(mockPoolQuery).not.toHaveBeenCalled();
  });

  it("returns paginated QUARANTINED jobs with filters for ADMIN", async () => {
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ total: "1" }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: 11,
            employee_id: 4,
            employee_name: "Nurse Asha",
            employee_code: "EMP004",
            device_serial: "DEV01",
            machine_employee_code: "4",
            work_date: "2026-12-10",
            status: "QUARANTINED",
            retry_count: 0,
            last_error: "NO_SHIFT_ASSIGNMENT",
            created_at: "2026-12-10T10:00:00.000Z",
            updated_at: "2026-12-10T10:00:00.000Z",
          },
        ],
      });

    const { req, res } = createMockReqRes(
      {
        page: "1",
        limit: "10",
        start_date: "2026-12-01",
        end_date: "2026-12-31",
        employee_id: "4",
      },
      { id: 1, role: "ADMIN" }
    );

    await getQuarantinedJobsController(req, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(mockPoolQuery).toHaveBeenCalledTimes(2);
    const countSql = String(mockPoolQuery.mock.calls[0][0]);
    expect(countSql).toContain("j.status = 'QUARANTINED'");
    expect(mockPoolQuery.mock.calls[0][1]).toEqual(["2026-12-01", "2026-12-31", 4]);
    expect(mockPoolQuery.mock.calls[1][1]).toEqual(["2026-12-01", "2026-12-31", 4, 10, 0]);
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      data: expect.arrayContaining([
        expect.objectContaining({ id: 11, status: "QUARANTINED" }),
      ]),
      pagination: {
        page: 1,
        limit: 10,
        total: 1,
        totalPages: 1,
      },
    });
  });

  it("rejects invalid pagination or date range with 400", async () => {
    const { req, res } = createMockReqRes(
      { start_date: "2026-12-15", end_date: "2026-12-10" },
      { id: 1, role: "ADMIN" }
    );
    await getQuarantinedJobsController(req, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockPoolQuery).not.toHaveBeenCalled();
  });

  it("returns 500 when database query fails", async () => {
    mockPoolQuery.mockRejectedValueOnce(new Error("DB error"));
    const { req, res } = createMockReqRes({}, { id: 1, role: "ADMIN" });
    await getQuarantinedJobsController(req, res);
    expect(res.status).toHaveBeenCalledWith(500);
  });
});
