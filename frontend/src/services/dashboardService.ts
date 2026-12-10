import api from "./api";

export interface AttendanceTrend {
  date: string;
  present: number;
  halfDay: number;
  absent: number;
}

export interface DashboardStats {
  totalEmployees: number;
  activeEmployees: number;
  presentToday: number;
  halfDayToday: number;
  absentToday: number;
  notMarkedYet: number;
  missingCheckoutToday: number;
  paidLeaveToday: number;
  unmarkedToday: number;
  attendancePercentage: number;
  monthlyPayroll: number;
  attendanceTrend: AttendanceTrend[];
}

export interface DashboardStatsResponse {
  success: boolean;
  data: DashboardStats;
}

export const getDashboardStats = async (): Promise<DashboardStatsResponse> => {
  const response = await api.get<DashboardStatsResponse>("/dashboard/stats");
  return response.data;
};
