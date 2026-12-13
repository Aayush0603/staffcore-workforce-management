import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PoolClient } from "pg";

const { mockQuery } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    query: mockQuery,
  },
}));

import {
  resolveEmployeeShift,
  resolveEmployeeShiftWithClient,
} from "../../src/services/attendanceMachine/shiftResolution.service";

const dailyDutyShift = {
  employee_id: 10,
  shift_id: 2,
  shift_name: "Evening Shift",
  start_time: "15:00:00",
  end_time: "23:00:00",
  required_hours: 8,
};

const regularShift = {
  employee_id: 10,
  shift_id: 1,
  shift_name: "General Shift",
  start_time: "07:00:00",
  end_time: "15:00:00",
  required_hours: 8,
};

const fakeClient = {
  query: mockQuery,
} as unknown as PoolClient;

describe("shift resolution service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("prioritizes a daily duty over a regular assignment", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [dailyDutyShift],
    });

    const result = await resolveEmployeeShiftWithClient(
      fakeClient,
      10,
      "2026-10-12",
    );

    expect(result.status).toBe("SHIFT_FOUND");
    expect(result.shift?.shiftId).toBe(2);
    expect(result.shift?.shiftName).toBe("Evening Shift");
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("falls back to the regular assignment when no daily duty exists", async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [],
      })
      .mockResolvedValueOnce({
        rows: [regularShift],
      });

    const result = await resolveEmployeeShiftWithClient(
      fakeClient,
      10,
      "2026-10-12",
    );

    expect(result.status).toBe("SHIFT_FOUND");
    expect(result.shift?.shiftId).toBe(1);
    expect(result.shift?.shiftName).toBe("General Shift");
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it("returns ambiguous when multiple daily duties exist", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [dailyDutyShift, regularShift],
    });

    const result = await resolveEmployeeShiftWithClient(
      fakeClient,
      10,
      "2026-10-12",
    );

    expect(result.status).toBe("AMBIGUOUS_SHIFT_ASSIGNMENT");
    expect(result.shift).toBeNull();
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("returns ambiguous when multiple regular assignments apply", async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [],
      })
      .mockResolvedValueOnce({
        rows: [regularShift, dailyDutyShift],
      });

    const result = await resolveEmployeeShiftWithClient(
      fakeClient,
      10,
      "2026-10-12",
    );

    expect(result.status).toBe("AMBIGUOUS_SHIFT_ASSIGNMENT");
    expect(result.shift).toBeNull();
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it("returns no shift when neither daily duty nor regular assignment exists", async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [],
      })
      .mockResolvedValueOnce({
        rows: [],
      });

    const result = await resolveEmployeeShiftWithClient(
      fakeClient,
      10,
      "2026-10-12",
    );

    expect(result.status).toBe("NO_SHIFT_ASSIGNMENT");
    expect(result.shift).toBeNull();
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it("uses the pool-based resolver for non-transactional callers", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [dailyDutyShift],
    });

    const result = await resolveEmployeeShift(
      10,
      "2026-10-12",
    );

    expect(result.status).toBe("SHIFT_FOUND");
    expect(result.shift?.shiftId).toBe(2);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("exposes strict boolean overtimeAllowed for daily duty and regular shifts", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ ...dailyDutyShift, overtime_allowed: true }],
    });
    const dailyTrue = await resolveEmployeeShiftWithClient(fakeClient, 10, "2026-10-12");
    expect(dailyTrue.shift?.overtimeAllowed).toBe(true);

    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ ...regularShift, overtime_allowed: false }],
      });
    const regularFalse = await resolveEmployeeShiftWithClient(fakeClient, 10, "2026-10-12");
    expect(regularFalse.shift?.overtimeAllowed).toBe(false);

    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ ...regularShift, overtime_allowed: null }],
      });
    const regularNull = await resolveEmployeeShiftWithClient(fakeClient, 10, "2026-10-12");
    expect(regularNull.shift?.overtimeAllowed).toBe(false);
  });
});