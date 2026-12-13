import api from "./api";

export interface EmployeeCategory {
  id: number;
  code: string;
  name: string;
  description: string | null;
  is_overtime_eligible: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface EmployeeCategoriesPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface EmployeeCategoriesResponse {
  success: boolean;
  count: number;
  data: EmployeeCategory[];
  pagination?: EmployeeCategoriesPagination;
}

export interface CreateEmployeeCategoryPayload {
  code: string;
  name: string;
  description?: string | null;
  is_overtime_eligible: boolean;
  is_active?: boolean;
}

export interface UpdateEmployeeCategoryPayload {
  name?: string;
  description?: string | null;
  is_active?: boolean;
}

export interface UnassignedEmployee {
  employee_id: number;
  employee_code: string;
  full_name: string;
  department_id: number | null;
  department_name: string | null;
  designation: string | null;
  employee_status: string;
  joining_date: string | null;
}

export interface UnassignedEmployeesResponse {
  success: boolean;
  count: number;
  data: UnassignedEmployee[];
}

export interface EmployeeCategoryAssignment {
  id: number;
  employee_id: number;
  category_id: number;
  effective_from: string;
  effective_to: string | null;
  assigned_by: number;
  created_at: string;
  category_code?: string;
  category_name?: string;
  is_overtime_eligible?: boolean;
  category_is_active?: boolean;
}

export interface EmployeeCategoryAssignmentsResponse {
  success: boolean;
  data: {
    current: EmployeeCategoryAssignment | null;
    future: EmployeeCategoryAssignment[];
    historical: EmployeeCategoryAssignment[];
    assignments: EmployeeCategoryAssignment[];
  };
}

export interface AssignEmployeeCategoryPayload {
  employee_id: number;
  category_id: number;
  effective_from: string;
  effective_to?: string | null;
}

export function getCategoryApiErrorMessage(
  error: unknown,
  fallback: string
): string {
  if (typeof error === "object" && error !== null && "response" in error) {
    const resp = (
      error as {
        response?: { status?: number; data?: { message?: unknown } };
      }
    ).response;

    if (typeof resp?.data?.message === "string" && resp.data.message.trim()) {
      return resp.data.message;
    }

    switch (resp?.status) {
      case 400:
        return "Invalid request. Please check the entered fields.";
      case 401:
        return "Session expired. Please log in again.";
      case 403:
        return "Administrator access is required for this action.";
      case 404:
        return "The requested employee or category record was not found.";
      case 409:
        return "This action conflicts with an existing or immutable record.";
      default:
        break;
    }
  }
  return fallback;
}

export const getEmployeeCategories = async (params?: {
  active_only?: boolean;
  page?: number;
  limit?: number;
}): Promise<EmployeeCategoriesResponse> => {
  const queryParams: Record<string, string | number> = {};
  if (params?.active_only !== undefined) {
    queryParams.active_only = String(params.active_only);
  }
  if (params?.page !== undefined) {
    queryParams.page = params.page;
  }
  if (params?.limit !== undefined) {
    queryParams.limit = params.limit;
  }
  const response = await api.get("/employee-categories", { params: queryParams });
  return response.data;
};

export const createEmployeeCategory = async (
  payload: CreateEmployeeCategoryPayload
): Promise<{ success: boolean; data: EmployeeCategory }> => {
  const response = await api.post("/employee-categories", payload);
  return response.data;
};

export const updateEmployeeCategory = async (
  id: number,
  payload: UpdateEmployeeCategoryPayload
): Promise<{ success: boolean; data: EmployeeCategory }> => {
  const response = await api.put(`/employee-categories/${id}`, payload);
  return response.data;
};

export const getUnassignedEmployees =
  async (): Promise<UnassignedEmployeesResponse> => {
    const response = await api.get("/employee-categories/unassigned");
    return response.data;
  };

export const getEmployeeCategoryAssignments = async (
  employeeId: number
): Promise<EmployeeCategoryAssignmentsResponse> => {
  const response = await api.get(
    `/employee-categories/assignments/${employeeId}`
  );
  return response.data;
};

export const assignEmployeeCategory = async (
  payload: AssignEmployeeCategoryPayload
): Promise<{ success: boolean; data: EmployeeCategoryAssignment }> => {
  const response = await api.post("/employee-categories/assignments", payload);
  return response.data;
};
