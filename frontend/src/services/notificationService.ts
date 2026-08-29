import api from "./api";

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  message: string;

  employeeId: number;
  employeeCode: string;
  employeeName: string;

  attendanceId: number;
  attendanceDate: string;

  checkIn: string;
  expectedCheckout: string;

  shiftName: string;
  priority: string;

  createdAt: string;
}

export interface NotificationsResponse {
  success: boolean;
  count: number;
  data: NotificationItem[];
}

export const getNotifications =
  async (): Promise<NotificationsResponse> => {
    const response =
      await api.get(
        "/notifications"
      );

    return response.data;
  };