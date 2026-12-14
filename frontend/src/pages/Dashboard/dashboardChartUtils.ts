import type { AttendanceTrend, DashboardStats } from "../../services/dashboardService";

export interface SevenDayChartPoint {
  date: string;
  Present: number;
  "Half Day": number;
  Absent: number;
}

export const formatChartDateIST = (rawDate: string): string => {
  const datePart = String(rawDate).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
    return rawDate;
  }
  const parsed = new Date(`${datePart}T00:00:00+05:30`);
  if (Number.isNaN(parsed.getTime())) {
    return rawDate;
  }
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
  }).format(parsed);
};

export const buildSevenDayChartData = (
  attendanceTrend?: AttendanceTrend[] | null,
): SevenDayChartPoint[] => {
  if (!attendanceTrend) return [];
  return attendanceTrend.map((item) => ({
    date: formatChartDateIST(item.date),
    Present: item.present,
    "Half Day": item.halfDay,
    Absent: item.absent,
  }));
};

export const hasMarkedAttendanceInTrend = (
  chartData: SevenDayChartPoint[],
): boolean =>
  chartData.some(
    (point) => point.Present > 0 || point["Half Day"] > 0 || point.Absent > 0,
  );

export const shouldShowSevenDayEmptyMessage = ({
  loading,
  statsError,
  stats,
  chartData,
}: {
  loading: boolean;
  statsError: string | null;
  stats: DashboardStats | null;
  chartData: SevenDayChartPoint[];
}): boolean =>
  !loading &&
  !statsError &&
  stats !== null &&
  chartData.length > 0 &&
  !hasMarkedAttendanceInTrend(chartData);
