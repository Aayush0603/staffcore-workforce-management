import api from "./api";

export const getAttendance = async () => {
  const response = await api.get("/attendance");
  return response.data;
};

export const checkIn = async (
  employee_id: number
) => {
  const response = await api.post(
    "/attendance/check-in",
    { employee_id }
  );

  return response.data;
};

export const checkOut = async (
  employee_id: number
) => {
  const response = await api.post(
    "/attendance/check-out",
    { employee_id }
  );

  return response.data;
};

export const getMonthlyAttendance =
  async (
    month: number,
    year: number
  ) => {

    const response =
      await api.get(
        `/attendance/monthly?month=${month}&year=${year}`
      );

    return response.data;
  };

  export const getAttendanceDashboard =
  async () => {

    const response =
      await api.get(
        "/attendance/dashboard"
      );

    return response.data;
  };

  export const updateAttendance =
  async (
    id: number,
    data: {
      status?: string;
      remarks: string;
      overtime_hours?: number;
      fine_minutes?: number;
      override_reason?: string;
      check_out?: string;
    }
  ) => {

    const response =
      await api.put(
        `/attendance/${id}`,
        data
      );

    return response.data;
  };

  export const bulkMarkAttendance =
  async (
    attendance_date: string,
    records: any[]
  ) => {

    const response =
      await api.post(
        "/attendance/bulk",
        {
          attendance_date,
          records
        }
      );

    return response.data;
  };

  export const deleteAttendance =
  async (id: number) => {

    const response =
      await api.delete(
        `/attendance/${id}`
      );

    return response.data;
  };

  export const syncAttendanceMachine = async () => {
  const response = await api.post(
    "/attendance-machine/sync"
  );

  return response.data;
};

export const clearAttendanceOverride = async (
  id: number | string,
  clear_reason: string
) => {
  const response = await api.post(
    `/attendance/${id}/clear-override`,
    { clear_reason }
  );

  return response.data;
};

export interface QuarantinedJobRecord {
  id: number;
  employee_id: number | null;
  employee_name: string | null;
  employee_code: string | null;
  device_serial: string | null;
  machine_employee_code: string | null;
  work_date: string;
  status: string;
  retry_count: number;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface RequeueQuarantinedResult {
  requeued: number;
  skipped_finalized: number;
  skipped_no_shift: number;
  skipped_unresolved_mapping: number;
}

export const getQuarantinedJobs = async (params?: {
  page?: number;
  limit?: number;
  start_date?: string;
  end_date?: string;
  employee_id?: number;
}) => {
  const response = await api.get("/attendance-machine/quarantined-jobs", {
    params,
  });
  return response.data;
};

export const requeueQuarantinedJobs = async (payload: {
  start_date: string;
  end_date: string;
  employee_id?: number;
}) => {
  const response = await api.post(
    "/attendance-machine/requeue-quarantined",
    payload
  );
  return response.data;
};
