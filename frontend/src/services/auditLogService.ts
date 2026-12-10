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

export interface AuditLogsResponse {
  success: boolean;
  count: number;
  data: AuditLog[];
}

export const getAuditLogs =
  async (): Promise<AuditLogsResponse> => {
    const response = await api.get("/audit-logs");
    return response.data;
  };