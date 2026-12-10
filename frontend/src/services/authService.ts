import api from "./api";

export interface AuthUser {
  id: number;
  username: string;
  role: string;
  employee_id: number | null;
  full_name: string | null;
  email: string | null;
  phone: string | null;
}

export interface LoginResponse {
  success: boolean;
  token: string;
  user: {
    id: number;
    username: string;
    role: string;
  };
}

export interface CurrentUserResponse {
  success: boolean;
  data: AuthUser;
}

export interface ChangePasswordResponse {
  success: boolean;
  message: string;
}

export interface LogoutResponse {
  success: boolean;
  message: string;
}

export const loginUser = async (
  username: string,
  password: string
): Promise<LoginResponse> => {
  const response = await api.post(
    "/auth/login",
    {
      username,
      password,
    }
  );

  return response.data;
};

export const logoutUser = async (): Promise<LogoutResponse> => {
  const response = await api.post("/auth/logout");
  return response.data;
};

export const getCurrentUser =
  async (): Promise<CurrentUserResponse> => {
    const response =
      await api.get("/auth/me");

    return response.data;
  };

export const changePassword = async (
  currentPassword: string,
  newPassword: string,
  confirmPassword: string
): Promise<ChangePasswordResponse> => {
  const response =
    await api.post(
      "/auth/change-password",
      {
        currentPassword,
        newPassword,
        confirmPassword,
      }
    );

  return response.data;
};