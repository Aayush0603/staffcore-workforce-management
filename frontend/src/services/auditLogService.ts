import api from "./api";

export interface AuditLog {
  id: number;
  created_at: string;
  performed_by: string | null;
  action: string;
  module: string;
  record_id: number | null;
  details: string | null;
}

export interface AuditLogPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface AuditLogsResponse {
  success: boolean;
  count: number;
  data: AuditLog[];
  pagination?: AuditLogPagination;
}

export interface AuditLogQueryParams {
  page?: number;
  limit?: number;
  module?: string;
  action?: string;
  user_id?: number | string;
  start_date?: string;
  end_date?: string;
}

export const getAuditLogs = async (
  params: AuditLogQueryParams = {}
): Promise<AuditLogsResponse> => {
  const cleanParams: Record<string, string | number> = {};

  if (params.page !== undefined) cleanParams.page = params.page;
  if (params.limit !== undefined) cleanParams.limit = params.limit;
  if (params.module?.trim()) cleanParams.module = params.module.trim();
  if (params.action?.trim()) cleanParams.action = params.action.trim();
  if (params.user_id !== undefined && String(params.user_id).trim() !== "") {
    cleanParams.user_id = params.user_id;
  }
  if (params.start_date?.trim()) cleanParams.start_date = params.start_date.trim();
  if (params.end_date?.trim()) cleanParams.end_date = params.end_date.trim();

  const response = await api.get("/audit-logs", { params: cleanParams });
  return response.data;
};
