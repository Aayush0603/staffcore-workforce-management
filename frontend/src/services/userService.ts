import api from "./api";

export interface ManagedUser {
  id: number;
  username: string;
  role: string;
  employee_id: number | null;
  is_active: boolean;
  created_at: string;
}

export interface CreateUserPayload {
  username: string;
  password: string;
}

export interface UserResponse {
  success: boolean;
  message: string;
  data?: ManagedUser;
}

export interface UsersResponse {
  success: boolean;
  data: ManagedUser[];
}

export const getUsers = async (): Promise<UsersResponse> => {
  const response = await api.get("/users");
  return response.data;
};

export const createUser = async (
  payload: CreateUserPayload
): Promise<UserResponse> => {
  const response = await api.post("/users", payload);
  return response.data;
};

export const updateUserStatus = async (
  id: number,
  isActive: boolean
): Promise<UserResponse> => {
  const response = await api.patch(`/users/${id}/status`, {
    is_active: isActive,
  });

  return response.data;
};

export const resetUserPassword = async (
  id: number,
  newPassword: string,
  confirmPassword: string
): Promise<UserResponse> => {
  const response = await api.patch(
    `/users/${id}/password`,
    {
      newPassword,
      confirmPassword,
    }
  );

  return response.data;
};

export const deleteUser = async (
  id: number
): Promise<UserResponse> => {
  const response = await api.delete(`/users/${id}`);
  return response.data;
};