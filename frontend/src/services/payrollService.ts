import api from "./api";

export const getPayrolls = async (
  month: number,
  year: number
) => {
  const response = await api.get(
    `/payroll?month=${month}&year=${year}`
  );

  return response.data;
};

export const generatePayroll = async (
  month: number,
  year: number,
  cutoffDate?: string
) => {
  const payload: { month: number; year: number; cutoff_date?: string } = {
    month,
    year,
  };

  if (cutoffDate && cutoffDate.trim()) {
    payload.cutoff_date = cutoffDate.trim();
  }

  const response = await api.post("/payroll/generate", payload);

  return response.data;
};

export const finalizePayroll = async (
  employeeId: number,
  month: number,
  year: number
) => {
  const response = await api.post("/payroll/finalize", {
    employee_id: employeeId,
    month,
    year,
  });

  return response.data;
};

export const downloadPayrollExcel =
  async (
    month: number,
    year: number
  ) => {

    const response =
      await api.get(
        "/payroll/export/excel",
        {
          params: {
            month,
            year,
          },
          responseType: "blob",
        }
      );

    return response.data;
};

export const downloadPayrollPdf =
  async (
    month: number,
    year: number
  ) => {

    const response =
      await api.get(
        "/payroll/export/pdf",
        {
          params: {
            month,
            year,
          },
          responseType: "blob",
        }
      );

    return response.data;
};