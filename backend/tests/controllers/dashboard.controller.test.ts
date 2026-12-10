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

import { getDashboardStats } from "../../src/controllers/dashboard.controller";

interface TodayMockCounts {
  not_marked_yet?: number;
  present?: number;
  half_day?: number;
  absent?: number;
  missing_checkout?: number;
  paid_leave?: number;
  unmarked?: number;
}

function mockDashboardQueries({
  totalEmployees = 55,
  activeEmployees = 52,
  today = {} as TodayMockCounts,
  trend = [
    { attendance_date: "2026-12-05", present: 0, half_day: 0, absent: 0 },
  ],
  monthlyPayroll = 0,
}: {
  totalEmployees?: number;
  activeEmployees?: number;
  today?: TodayMockCounts;
  trend?: Array<{
    attendance_date: string;
    present: number;
    half_day: number;
    absent: number;
  }>;
  monthlyPayroll?: number;
}) {
  mockPoolQuery
    // 1. totalEmployeesResult
    .mockResolvedValueOnce({ rows: [{ count: String(totalEmployees) }] })
    // 2. activeEmployeesResult
    .mockResolvedValueOnce({ rows: [{ count: String(activeEmployees) }] })
    // 3. todayAttendanceResult
    .mockResolvedValueOnce({
      rows: [
        {
          not_marked_yet: String(today.not_marked_yet ?? 0),
          present: String(today.present ?? 0),
          half_day: String(today.half_day ?? 0),
          absent: String(today.absent ?? 0),
          missing_checkout: String(today.missing_checkout ?? 0),
          paid_leave: String(today.paid_leave ?? 0),
          unmarked: String(today.unmarked ?? 0),
        },
      ],
    })
    // 4. attendanceTrendResult
    .mockResolvedValueOnce({ rows: trend })
    // 5. monthlyPayrollResult
    .mockResolvedValueOnce({ rows: [{ total: String(monthlyPayroll) }] });
}

describe("dashboard controller — getDashboardStats", () => {
  let req: Partial<Request>;
  let res: Partial<Response>;
  let statusMock: ReturnType<typeof vi.fn>;
  let jsonMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    req = {};
    statusMock = vi.fn().mockReturnThis();
    jsonMock = vi.fn().mockReturnThis();
    res = {
      status: statusMock as unknown as Response["status"],
      json: jsonMock as unknown as Response["json"],
    };
  });

  it("returns presentToday = 0, absentToday = 0, and notMarkedYet = activeEmployees when no attendance records exist today", async () => {
    mockDashboardQueries({
      totalEmployees: 55,
      activeEmployees: 52,
      today: { not_marked_yet: 52 },
    });

    await getDashboardStats(req as Request, res as Response);

    expect(statusMock).toHaveBeenCalledWith(200);
    expect(jsonMock).toHaveBeenCalledWith({
      success: true,
      data: expect.objectContaining({
        totalEmployees: 55,
        activeEmployees: 52,
        presentToday: 0,
        halfDayToday: 0,
        absentToday: 0,
        notMarkedYet: 52,
        missingCheckoutToday: 0,
        paidLeaveToday: 0,
        unmarkedToday: 0,
        attendancePercentage: 0,
      }),
    });
  });

  it("counts an employee with ABSENT in absentToday and reduces notMarkedYet by 1", async () => {
    mockDashboardQueries({
      activeEmployees: 52,
      today: { not_marked_yet: 51, absent: 1 },
    });

    await getDashboardStats(req as Request, res as Response);

    expect(statusMock).toHaveBeenCalledWith(200);
    expect(jsonMock).toHaveBeenCalledWith({
      success: true,
      data: expect.objectContaining({
        absentToday: 1,
        notMarkedYet: 51,
      }),
    });
  });

  it("counts an employee with PRESENT in presentToday", async () => {
    mockDashboardQueries({
      activeEmployees: 52,
      today: { not_marked_yet: 51, present: 1 },
    });

    await getDashboardStats(req as Request, res as Response);

    expect(statusMock).toHaveBeenCalledWith(200);
    expect(jsonMock).toHaveBeenCalledWith({
      success: true,
      data: expect.objectContaining({
        presentToday: 1,
        absentToday: 0,
        notMarkedYet: 51,
      }),
    });
  });

  it("counts HALF_DAY in halfDayToday and not in absentToday or notMarkedYet", async () => {
    mockDashboardQueries({
      activeEmployees: 10,
      today: { not_marked_yet: 9, half_day: 1 },
    });

    await getDashboardStats(req as Request, res as Response);

    expect(statusMock).toHaveBeenCalledWith(200);
    expect(jsonMock).toHaveBeenCalledWith({
      success: true,
      data: expect.objectContaining({
        presentToday: 0,
        halfDayToday: 1,
        absentToday: 0,
        notMarkedYet: 9,
        attendancePercentage: 10,
      }),
    });
  });

  it("counts MISSING_CHECKOUT in missingCheckoutToday and not in absentToday or notMarkedYet", async () => {
    mockDashboardQueries({
      activeEmployees: 10,
      today: { not_marked_yet: 9, missing_checkout: 1 },
    });

    await getDashboardStats(req as Request, res as Response);

    expect(statusMock).toHaveBeenCalledWith(200);
    expect(jsonMock).toHaveBeenCalledWith({
      success: true,
      data: expect.objectContaining({
        missingCheckoutToday: 1,
        absentToday: 0,
        notMarkedYet: 9,
      }),
    });
  });

  it("counts PAID_LEAVE in paidLeaveToday and not in absentToday or notMarkedYet", async () => {
    mockDashboardQueries({
      activeEmployees: 10,
      today: { not_marked_yet: 9, paid_leave: 1 },
    });

    await getDashboardStats(req as Request, res as Response);

    expect(statusMock).toHaveBeenCalledWith(200);
    expect(jsonMock).toHaveBeenCalledWith({
      success: true,
      data: expect.objectContaining({
        paidLeaveToday: 1,
        absentToday: 0,
        notMarkedYet: 9,
      }),
    });
  });

  it("includes active employee without attendance row in notMarkedYet and not absentToday", async () => {
    mockDashboardQueries({
      activeEmployees: 2,
      today: { not_marked_yet: 1, present: 1 },
    });

    await getDashboardStats(req as Request, res as Response);

    expect(statusMock).toHaveBeenCalledWith(200);
    expect(jsonMock).toHaveBeenCalledWith({
      success: true,
      data: expect.objectContaining({
        presentToday: 1,
        notMarkedYet: 1,
        absentToday: 0,
      }),
    });
  });

  it("excludes inactive employees with attendance rows via WHERE e.status = 'ACTIVE'", async () => {
    mockDashboardQueries({
      totalEmployees: 3,
      activeEmployees: 2,
      today: { not_marked_yet: 2 },
    });

    await getDashboardStats(req as Request, res as Response);

    const todaySql = mockPoolQuery.mock.calls[2][0] as string;
    expect(todaySql).toContain("FROM employees e");
    expect(todaySql).toContain("LEFT JOIN attendance a");
    expect(todaySql).toContain("WHERE e.status = 'ACTIVE'");

    expect(jsonMock).toHaveBeenCalledWith({
      success: true,
      data: expect.objectContaining({
        totalEmployees: 3,
        activeEmployees: 2,
        notMarkedYet: 2,
        presentToday: 0,
      }),
    });
  });

  it("uses Asia/Kolkata IST date for today attendance, 7-day trend, and current-month payroll", async () => {
    mockDashboardQueries({
      activeEmployees: 10,
      today: { present: 8, half_day: 1, not_marked_yet: 1 },
      monthlyPayroll: 250000,
    });

    await getDashboardStats(req as Request, res as Response);

    const todaySql = mockPoolQuery.mock.calls[2][0] as string;
    const trendSql = mockPoolQuery.mock.calls[3][0] as string;
    const payrollSql = mockPoolQuery.mock.calls[4][0] as string;

    expect(todaySql).toContain("(NOW() AT TIME ZONE 'Asia/Kolkata')::date");
    expect(todaySql).not.toContain("CURRENT_DATE");

    expect(trendSql).toContain("(NOW() AT TIME ZONE 'Asia/Kolkata')::date");
    expect(trendSql).not.toContain("CURRENT_DATE");

    expect(payrollSql).toContain("(NOW() AT TIME ZONE 'Asia/Kolkata')::date");
    expect(payrollSql).not.toContain("CURRENT_DATE");

    expect(jsonMock).toHaveBeenCalledWith({
      success: true,
      data: expect.objectContaining({
        monthlyPayroll: 250000,
        attendancePercentage: 90,
      }),
    });
  });

  it("seven-day trend uses actual ABSENT records without subtraction from activeEmployees", async () => {
    mockDashboardQueries({
      activeEmployees: 52,
      today: { not_marked_yet: 52 },
      trend: [
        { attendance_date: "2026-12-04", present: 40, half_day: 2, absent: 1 },
        { attendance_date: "2026-12-05", present: 0, half_day: 0, absent: 0 },
      ],
    });

    await getDashboardStats(req as Request, res as Response);

    const trendSql = mockPoolQuery.mock.calls[3][0] as string;
    expect(trendSql).toContain("WHERE a.status = 'ABSENT'");
    expect(trendSql).toContain("COALESCE(\n            daily_attendance.recorded_absent,\n            0\n          ) AS absent");
    expect(trendSql).not.toContain("GREATEST(");

    expect(jsonMock).toHaveBeenCalledWith({
      success: true,
      data: expect.objectContaining({
        attendanceTrend: [
          { date: "2026-12-04", present: 40, halfDay: 2, absent: 1 },
          { date: "2026-12-05", present: 0, halfDay: 0, absent: 0 },
        ],
      }),
    });
  });

  it("returns attendancePercentage = 0 when activeEmployees is 0", async () => {
    mockDashboardQueries({
      totalEmployees: 2,
      activeEmployees: 0,
      today: { not_marked_yet: 0 },
    });

    await getDashboardStats(req as Request, res as Response);

    expect(statusMock).toHaveBeenCalledWith(200);
    expect(jsonMock).toHaveBeenCalledWith({
      success: true,
      data: expect.objectContaining({
        activeEmployees: 0,
        attendancePercentage: 0,
      }),
    });
  });

  it("returns 500 when a database query fails", async () => {
    mockPoolQuery.mockRejectedValueOnce(new Error("Simulated DB failure"));

    await getDashboardStats(req as Request, res as Response);

    expect(statusMock).toHaveBeenCalledWith(500);
    expect(jsonMock).toHaveBeenCalledWith({
      success: false,
      message: "Failed to fetch dashboard stats",
    });
  });
});
