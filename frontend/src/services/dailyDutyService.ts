import api from "./api";

export interface DailyDutyRecord {
  id: number;
  employee_id: number;
  shift_id: number;
  duty_date: string;
  remarks?: string | null;
  employee_code?: string;
  full_name?: string;
  department_name?: string;
  shift_name?: string;
  start_time?: string;
  end_time?: string;
  required_hours?: number;
  grace_minutes?: number;
  overtime_allowed?: boolean;
  created_at?: string;
  updated_at?: string;
}

export const getDailyDuties = async (params?: {
  duty_date?: string;
  start_date?: string;
  end_date?: string;
  employee_id?: number;
}) => {
  const response = await api.get("/daily-duties", { params });
  return response.data;
};

export const assignDailyDuty = async (payload: {
  employee_id: number;
  shift_id: number;
  duty_date?: string;
  start_date?: string;
  end_date?: string;
  remarks?: string;
}) => {
  const response = await api.post("/daily-duties", payload);
  return response.data;
};

export const bulkAssignDailyDuty = async (payload: {
  duty_date: string;
  assignments: Array<{
    employee_id: number;
    shift_id: number;
    remarks?: string;
  }>;
}) => {
  const response = await api.post("/daily-duties/bulk", payload);
  return response.data;
};

export const updateDailyDuty = async (
  employeeId: number,
  dutyDate: string,
  payload: {
    shift_id: number;
    remarks?: string;
  }
) => {
  const response = await api.put(
    `/daily-duties/${employeeId}/${dutyDate}`,
    payload
  );
  return response.data;
};

export const deleteDailyDuty = async (
  employeeId: number,
  dutyDate: string
) => {
  const response = await api.delete(
    `/daily-duties/${employeeId}/${dutyDate}`
  );
  return response.data;
};
