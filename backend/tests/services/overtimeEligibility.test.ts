import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PoolClient } from "pg";

const { mockClientQuery, mockPoolConnect, mockClientRelease } = vi.hoisted(() => ({
  mockClientQuery: vi.fn(),
  mockPoolConnect: vi.fn(),
  mockClientRelease: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    connect: mockPoolConnect,
    query: mockClientQuery,
  },
}));

import {
  resolveEmployeeOvertimeEligibility,
  resolveEmployeeOvertimeEligibilityWithClient,
} from "../../src/services/overtimeEligibility.service";

interface ShiftTimelineRow {
  employee_id: number;
  shift_id: number;
  shift_name: string;
  start_time: string;
  end_time: string;
  required_hours: number;
  overtime_allowed: boolean | null;
  effective_from: string;
  effective_to: string | null;
}

interface DailyDutyRow {
  employee_id: number;
  shift_id: number;
  shift_name: string;
  start_time: string;
  end_time: string;
  required_hours: number;
  overtime_allowed: boolean | null;
  duty_date: string;
}

interface CategoryAssignmentRow {
  assignment_id: number;
  employee_id: number;
  category_id: number;
  category_code: string;
  is_overtime_eligible: boolean | null;
  is_active: boolean;
  effective_from: string;
  effective_to: string | null;
}

const timelineState = {
  dailyDuties: [] as DailyDutyRow[],
  shiftAssignments: [] as ShiftTimelineRow[],
  categoryAssignments: [] as CategoryAssignmentRow[],
  executedSql: [] as string[],
};

const fakeClient = {
  query: mockClientQuery,
  release: mockClientRelease,
} as unknown as PoolClient;

function installTimelineQueryMock() {
  mockClientQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
    const normalized = sql.replace(/\s+/g, " ").trim();
    timelineState.executedSql.push(normalized);

    const employeeId = Number(params[0]);
    const workDate = String(params[1] ?? "");

    if (normalized.includes("FROM employee_daily_duties")) {
      const rows = timelineState.dailyDuties.filter(
        (d) => d.employee_id === employeeId && d.duty_date === workDate
      );
      return { rows, rowCount: rows.length };
    }

    if (normalized.includes("FROM employee_shift_assignments")) {
      const rows = timelineState.shiftAssignments.filter(
        (s) =>
          s.employee_id === employeeId &&
          s.effective_from <= workDate &&
          (s.effective_to === null || s.effective_to >= workDate)
      );
      return { rows, rowCount: rows.length };
    }

    if (normalized.includes("FROM employee_category_assignments")) {
      const rows = timelineState.categoryAssignments.filter(
        (c) =>
          c.employee_id === employeeId &&
          c.effective_from <= workDate &&
          (c.effective_to === null || c.effective_to >= workDate)
      );
      return { rows, rowCount: rows.length };
    }

    throw new Error(`Unexpected SQL in overtimeEligibility test: ${normalized}`);
  });
}

describe("overtimeEligibility.service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    timelineState.dailyDuties = [];
    timelineState.shiftAssignments = [];
    timelineState.categoryAssignments = [];
    timelineState.executedSql = [];
    installTimelineQueryMock();
    mockPoolConnect.mockResolvedValue(fakeClient);
  });

  describe("eligibility truth table", () => {
    it.each([
      { shiftAllowed: true, categoryEligible: true, expectedEligible: true, expectedReason: "ELIGIBLE" },
      { shiftAllowed: true, categoryEligible: false, expectedEligible: false, expectedReason: "CATEGORY_NOT_ELIGIBLE" },
      { shiftAllowed: false, categoryEligible: true, expectedEligible: false, expectedReason: "SHIFT_NOT_ALLOWED" },
      { shiftAllowed: false, categoryEligible: false, expectedEligible: false, expectedReason: "SHIFT_NOT_ALLOWED" },
    ])(
      "shift=$shiftAllowed, category=$categoryEligible -> eligible=$expectedEligible ($expectedReason)",
      async ({ shiftAllowed, categoryEligible, expectedEligible, expectedReason }) => {
        timelineState.shiftAssignments.push({
          employee_id: 10,
          shift_id: 1,
          shift_name: "General",
          start_time: "08:00:00",
          end_time: "16:00:00",
          required_hours: 8,
          overtime_allowed: shiftAllowed,
          effective_from: "2026-12-01",
          effective_to: null,
        });
        timelineState.categoryAssignments.push({
          assignment_id: 1,
          employee_id: 10,
          category_id: 1,
          category_code: "CAT_A",
          is_overtime_eligible: categoryEligible,
          is_active: true,
          effective_from: "2026-12-01",
          effective_to: null,
        });

        const result = await resolveEmployeeOvertimeEligibilityWithClient(fakeClient, 10, "2026-12-11");
        expect(result.eligible).toBe(expectedEligible);
        expect(result.reason).toBe(expectedReason);
      }
    );
  });

  describe("default-deny edge cases", () => {
    it("denies when shift assignment is missing", async () => {
      const result = await resolveEmployeeOvertimeEligibilityWithClient(fakeClient, 10, "2026-12-11");
      expect(result.eligible).toBe(false);
      expect(result.reason).toBe("MISSING_SHIFT");
    });

    it("denies when shift assignment is ambiguous", async () => {
      timelineState.shiftAssignments.push(
        {
          employee_id: 10,
          shift_id: 1,
          shift_name: "S1",
          start_time: "08:00:00",
          end_time: "16:00:00",
          required_hours: 8,
          overtime_allowed: true,
          effective_from: "2026-12-01",
          effective_to: null,
        },
        {
          employee_id: 10,
          shift_id: 2,
          shift_name: "S2",
          start_time: "16:00:00",
          end_time: "00:00:00",
          required_hours: 8,
          overtime_allowed: true,
          effective_from: "2026-12-01",
          effective_to: null,
        }
      );

      const result = await resolveEmployeeOvertimeEligibilityWithClient(fakeClient, 10, "2026-12-11");
      expect(result.eligible).toBe(false);
      expect(result.reason).toBe("AMBIGUOUS_ASSIGNMENT");
    });

    it("denies when category assignment is missing", async () => {
      timelineState.shiftAssignments.push({
        employee_id: 10,
        shift_id: 1,
        shift_name: "General",
        start_time: "08:00:00",
        end_time: "16:00:00",
        required_hours: 8,
        overtime_allowed: true,
        effective_from: "2026-12-01",
        effective_to: null,
      });

      const result = await resolveEmployeeOvertimeEligibilityWithClient(fakeClient, 10, "2026-12-11");
      expect(result.eligible).toBe(false);
      expect(result.reason).toBe("MISSING_CATEGORY");
    });

    it("denies when multiple category assignments match", async () => {
      timelineState.shiftAssignments.push({
        employee_id: 10,
        shift_id: 1,
        shift_name: "General",
        start_time: "08:00:00",
        end_time: "16:00:00",
        required_hours: 8,
        overtime_allowed: true,
        effective_from: "2026-12-01",
        effective_to: null,
      });
      timelineState.categoryAssignments.push(
        {
          assignment_id: 1,
          employee_id: 10,
          category_id: 1,
          category_code: "CAT_1",
          is_overtime_eligible: true,
          is_active: true,
          effective_from: "2026-12-01",
          effective_to: null,
        },
        {
          assignment_id: 2,
          employee_id: 10,
          category_id: 2,
          category_code: "CAT_2",
          is_overtime_eligible: true,
          is_active: true,
          effective_from: "2026-12-05",
          effective_to: null,
        }
      );

      const result = await resolveEmployeeOvertimeEligibilityWithClient(fakeClient, 10, "2026-12-11");
      expect(result.eligible).toBe(false);
      expect(result.reason).toBe("AMBIGUOUS_ASSIGNMENT");
    });

    it("denies when shift overtime_allowed is NULL or category is_overtime_eligible is NULL", async () => {
      timelineState.shiftAssignments.push({
        employee_id: 10,
        shift_id: 1,
        shift_name: "NullShift",
        start_time: "08:00:00",
        end_time: "16:00:00",
        required_hours: 8,
        overtime_allowed: null,
        effective_from: "2026-12-01",
        effective_to: null,
      });
      timelineState.categoryAssignments.push({
        assignment_id: 1,
        employee_id: 10,
        category_id: 1,
        category_code: "CAT_NULL",
        is_overtime_eligible: true,
        is_active: true,
        effective_from: "2026-12-01",
        effective_to: null,
      });

      const nullShift = await resolveEmployeeOvertimeEligibilityWithClient(fakeClient, 10, "2026-12-11");
      expect(nullShift.eligible).toBe(false);
      expect(nullShift.reason).toBe("SHIFT_NOT_ALLOWED");

      timelineState.shiftAssignments[0].overtime_allowed = true;
      timelineState.categoryAssignments[0].is_overtime_eligible = null;

      const nullCat = await resolveEmployeeOvertimeEligibilityWithClient(fakeClient, 10, "2026-12-11");
      expect(nullCat.eligible).toBe(false);
      expect(nullCat.reason).toBe("CATEGORY_NOT_ELIGIBLE");
    });

    it("denies and preserves error diagnostic on database lookup error", async () => {
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        mockClientQuery.mockRejectedValueOnce(new Error("connection terminated unexpectedly"));
        const result = await resolveEmployeeOvertimeEligibilityWithClient(fakeClient, 10, "2026-12-11");
        expect(result.eligible).toBe(false);
        expect(result.reason).toBe("LOOKUP_ERROR");
        expect(result.error).toContain("connection terminated unexpectedly");
      } finally {
        consoleSpy.mockRestore();
      }
    });

    it("denies invalid work dates and non-positive employee IDs without querying DB", async () => {
      const invalidCases = [
        await resolveEmployeeOvertimeEligibilityWithClient(fakeClient, 10, "2026-02-30"),
        await resolveEmployeeOvertimeEligibilityWithClient(fakeClient, 10, "not-a-date"),
        await resolveEmployeeOvertimeEligibilityWithClient(fakeClient, -5, "2026-12-11"),
        await resolveEmployeeOvertimeEligibilityWithClient(fakeClient, 0, "2026-12-11"),
      ];

      for (const r of invalidCases) {
        expect(r.eligible).toBe(false);
        expect(r.reason).toBe("LOOKUP_ERROR");
      }
      expect(mockClientQuery).not.toHaveBeenCalled();
    });
  });

  describe("historical, boundary, overnight, and daily-duty behavior", () => {
    it("allows historical attendance when assigned category is now deactivated (is_active=false)", async () => {
      timelineState.shiftAssignments.push({
        employee_id: 10,
        shift_id: 1,
        shift_name: "General",
        start_time: "08:00:00",
        end_time: "16:00:00",
        required_hours: 8,
        overtime_allowed: true,
        effective_from: "2026-10-01",
        effective_to: null,
      });
      timelineState.categoryAssignments.push({
        assignment_id: 1,
        employee_id: 10,
        category_id: 5,
        category_code: "LEGACY_OT",
        is_overtime_eligible: true,
        is_active: false,
        effective_from: "2026-10-01",
        effective_to: "2026-10-31",
      });

      const result = await resolveEmployeeOvertimeEligibilityWithClient(fakeClient, 10, "2026-10-15");
      expect(result.eligible).toBe(true);
      expect(result.reason).toBe("ELIGIBLE");
      expect(result.category?.isActive).toBe(false);
      expect(
        timelineState.executedSql.some((s) => s.includes("is_active = TRUE"))
      ).toBe(false);
    });

    it("enforces exact category effective_from, effective_to, and day-before boundaries", async () => {
      timelineState.shiftAssignments.push({
        employee_id: 10,
        shift_id: 1,
        shift_name: "General",
        start_time: "08:00:00",
        end_time: "16:00:00",
        required_hours: 8,
        overtime_allowed: true,
        effective_from: "2026-12-01",
        effective_to: null,
      });
      timelineState.categoryAssignments.push({
        assignment_id: 1,
        employee_id: 10,
        category_id: 1,
        category_code: "BOUNDED",
        is_overtime_eligible: true,
        is_active: true,
        effective_from: "2026-12-10",
        effective_to: "2026-12-14",
      });

      const dayBefore = await resolveEmployeeOvertimeEligibilityWithClient(fakeClient, 10, "2026-12-09");
      expect(dayBefore.eligible).toBe(false);
      expect(dayBefore.reason).toBe("MISSING_CATEGORY");

      const onFrom = await resolveEmployeeOvertimeEligibilityWithClient(fakeClient, 10, "2026-12-10");
      expect(onFrom.eligible).toBe(true);

      const onTo = await resolveEmployeeOvertimeEligibilityWithClient(fakeClient, 10, "2026-12-14");
      expect(onTo.eligible).toBe(true);

      const dayAfter = await resolveEmployeeOvertimeEligibilityWithClient(fakeClient, 10, "2026-12-15");
      expect(dayAfter.eligible).toBe(false);
      expect(dayAfter.reason).toBe("MISSING_CATEGORY");
    });

    it("handles mid-month category and shift changes accurately", async () => {
      timelineState.shiftAssignments.push(
        {
          employee_id: 10,
          shift_id: 1,
          shift_name: "Day",
          start_time: "08:00:00",
          end_time: "16:00:00",
          required_hours: 8,
          overtime_allowed: true,
          effective_from: "2026-12-01",
          effective_to: "2026-12-14",
        },
        {
          employee_id: 10,
          shift_id: 2,
          shift_name: "NightNoOT",
          start_time: "20:00:00",
          end_time: "08:00:00",
          required_hours: 12,
          overtime_allowed: false,
          effective_from: "2026-12-15",
          effective_to: null,
        }
      );
      timelineState.categoryAssignments.push(
        {
          assignment_id: 1,
          employee_id: 10,
          category_id: 1,
          category_code: "OT_YES",
          is_overtime_eligible: true,
          is_active: true,
          effective_from: "2026-12-01",
          effective_to: "2026-12-11",
        },
        {
          assignment_id: 2,
          employee_id: 10,
          category_id: 2,
          category_code: "OT_NO",
          is_overtime_eligible: false,
          is_active: true,
          effective_from: "2026-12-12",
          effective_to: null,
        }
      );

      const dec11 = await resolveEmployeeOvertimeEligibilityWithClient(fakeClient, 10, "2026-12-11");
      expect(dec11.eligible).toBe(true);

      const dec12 = await resolveEmployeeOvertimeEligibilityWithClient(fakeClient, 10, "2026-12-12");
      expect(dec12.eligible).toBe(false);
      expect(dec12.reason).toBe("CATEGORY_NOT_ELIGIBLE");

      const dec15 = await resolveEmployeeOvertimeEligibilityWithClient(fakeClient, 10, "2026-12-15");
      expect(dec15.eligible).toBe(false);
      expect(dec15.reason).toBe("SHIFT_NOT_ALLOWED");
    });

    it("resolves overnight shift using work_date (start date) and daily-duty precedence", async () => {
      timelineState.shiftAssignments.push({
        employee_id: 10,
        shift_id: 1,
        shift_name: "RegularNoOT",
        start_time: "08:00:00",
        end_time: "16:00:00",
        required_hours: 8,
        overtime_allowed: false,
        effective_from: "2026-12-01",
        effective_to: null,
      });
      timelineState.dailyDuties.push({
        employee_id: 10,
        shift_id: 3,
        shift_name: "OvernightOT",
        start_time: "20:00:00",
        end_time: "08:00:00",
        required_hours: 12,
        overtime_allowed: true,
        duty_date: "2026-12-11",
      });
      timelineState.categoryAssignments.push({
        assignment_id: 1,
        employee_id: 10,
        category_id: 1,
        category_code: "NURSE_OT",
        is_overtime_eligible: true,
        is_active: true,
        effective_from: "2026-12-01",
        effective_to: null,
      });

      const startDay = await resolveEmployeeOvertimeEligibilityWithClient(fakeClient, 10, "2026-12-11");
      expect(startDay.eligible).toBe(true);
      expect(startDay.shift?.shiftName).toBe("OvernightOT");

      const nextDay = await resolveEmployeeOvertimeEligibilityWithClient(fakeClient, 10, "2026-12-12");
      expect(nextDay.eligible).toBe(false);
      expect(nextDay.reason).toBe("SHIFT_NOT_ALLOWED");
    });

    it("never uses CURRENT_DATE in any SQL query and supports pool wrapper", async () => {
      timelineState.shiftAssignments.push({
        employee_id: 10,
        shift_id: 1,
        shift_name: "General",
        start_time: "08:00:00",
        end_time: "16:00:00",
        required_hours: 8,
        overtime_allowed: true,
        effective_from: "2026-12-01",
        effective_to: null,
      });
      timelineState.categoryAssignments.push({
        assignment_id: 1,
        employee_id: 10,
        category_id: 1,
        category_code: "NURSE_OT",
        is_overtime_eligible: true,
        is_active: true,
        effective_from: "2026-12-01",
        effective_to: null,
      });

      const res = await resolveEmployeeOvertimeEligibility(10, "2026-12-11");
      expect(res.eligible).toBe(true);
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
      for (const sql of timelineState.executedSql) {
        expect(sql).not.toMatch(/\bCURRENT_DATE\b/i);
      }
    });
  });
});
