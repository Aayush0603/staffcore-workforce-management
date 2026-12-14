import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  buildSevenDayChartData,
  hasMarkedAttendanceInTrend,
  shouldShowSevenDayEmptyMessage,
} from "../src/pages/Dashboard/dashboardChartUtils.ts";
import type { DashboardStats } from "../src/services/dashboardService.ts";

function makeStats(
  attendanceTrend: DashboardStats["attendanceTrend"],
): DashboardStats {
  return {
    totalEmployees: 52,
    activeEmployees: 52,
    presentToday: 0,
    halfDayToday: 0,
    absentToday: 0,
    notMarkedYet: 52,
    missingCheckoutToday: 0,
    paidLeaveToday: 0,
    unmarkedToday: 0,
    attendancePercentage: 0,
    monthlyPayroll: 0,
    attendanceTrend,
  };
}

const SEVEN_ZERO_DAYS: DashboardStats["attendanceTrend"] = [
  { date: "2026-12-08", present: 0, halfDay: 0, absent: 0 },
  { date: "2026-12-09", present: 0, halfDay: 0, absent: 0 },
  { date: "2026-12-10", present: 0, halfDay: 0, absent: 0 },
  { date: "2026-12-11", present: 0, halfDay: 0, absent: 0 },
  { date: "2026-12-12", present: 0, halfDay: 0, absent: 0 },
  { date: "2026-12-13", present: 0, halfDay: 0, absent: 0 },
  { date: "2026-12-14", present: 0, halfDay: 0, absent: 0 },
];

describe("Dashboard Seven-Day Attendance Overview empty-state logic", () => {
  it("shows empty-state message when all seven days have zero counts while preserving all 7 IST dates", () => {
    const chartData = buildSevenDayChartData(SEVEN_ZERO_DAYS);
    assert.equal(chartData.length, 7);
    assert.deepEqual(
      chartData.map((d) => d.date),
      ["08 Dec", "09 Dec", "10 Dec", "11 Dec", "12 Dec", "13 Dec", "14 Dec"],
    );
    assert.equal(hasMarkedAttendanceInTrend(chartData), false);

    const showEmpty = shouldShowSevenDayEmptyMessage({
      loading: false,
      statsError: null,
      stats: makeStats(SEVEN_ZERO_DAYS),
      chartData,
    });
    assert.equal(showEmpty, true);
  });

  it("hides empty-state message when at least one day has Present attendance", () => {
    const trend = SEVEN_ZERO_DAYS.map((d, i) =>
      i === 6 ? { ...d, present: 12 } : d,
    );
    const chartData = buildSevenDayChartData(trend);
    assert.equal(hasMarkedAttendanceInTrend(chartData), true);
    assert.equal(
      shouldShowSevenDayEmptyMessage({
        loading: false,
        statsError: null,
        stats: makeStats(trend),
        chartData,
      }),
      false,
    );
  });

  it("does not show empty-state message during loading", () => {
    const chartData = buildSevenDayChartData(SEVEN_ZERO_DAYS);
    assert.equal(
      shouldShowSevenDayEmptyMessage({
        loading: true,
        statsError: null,
        stats: makeStats(SEVEN_ZERO_DAYS),
        chartData,
      }),
      false,
    );
  });

  it("does not show empty-state message when statsError is present, stats is null, or chartData is empty", () => {
    const zeroChart = buildSevenDayChartData(SEVEN_ZERO_DAYS);
    assert.equal(
      shouldShowSevenDayEmptyMessage({
        loading: false,
        statsError: "Unable to load dashboard statistics. Please try again.",
        stats: null,
        chartData: zeroChart,
      }),
      false,
    );
    assert.equal(
      shouldShowSevenDayEmptyMessage({
        loading: false,
        statsError: null,
        stats: null,
        chartData: zeroChart,
      }),
      false,
    );
    assert.equal(
      shouldShowSevenDayEmptyMessage({
        loading: false,
        statsError: null,
        stats: makeStats([]),
        chartData: [],
      }),
      false,
    );
  });

  it("treats a day with only ABSENT or only HALF_DAY as marked attendance data", () => {
    const onlyAbsent = SEVEN_ZERO_DAYS.map((d, i) =>
      i === 2 ? { ...d, absent: 1 } : d,
    );
    const absentChart = buildSevenDayChartData(onlyAbsent);
    assert.equal(hasMarkedAttendanceInTrend(absentChart), true);
    assert.equal(
      shouldShowSevenDayEmptyMessage({
        loading: false,
        statsError: null,
        stats: makeStats(onlyAbsent),
        chartData: absentChart,
      }),
      false,
    );

    const onlyHalfDay = SEVEN_ZERO_DAYS.map((d, i) =>
      i === 4 ? { ...d, halfDay: 1 } : d,
    );
    const halfDayChart = buildSevenDayChartData(onlyHalfDay);
    assert.equal(hasMarkedAttendanceInTrend(halfDayChart), true);
    assert.equal(
      shouldShowSevenDayEmptyMessage({
        loading: false,
        statsError: null,
        stats: makeStats(onlyHalfDay),
        chartData: halfDayChart,
      }),
      false,
    );
  });

  it("Dashboard.tsx renders the exact empty-state notice guarded by showEmptyTrendNotice", () => {
    const dashboardPath = path.resolve(
      import.meta.dirname,
      "../src/pages/Dashboard/Dashboard.tsx",
    );
    const source = fs.readFileSync(dashboardPath, "utf8");
    assert.match(source, /showEmptyTrendNotice/);
    assert.match(source, /No marked attendance records in the last 7 days\./);
  });
});
