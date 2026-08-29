import {
  createContext,
  useContext,
  useEffect,
  useState,
} from "react";

import {
  getCurrentUser,
} from "../services/authService";

import type {
  AuthUser,
} from "../services/authService";

interface AuthContextType {
  isAuthenticated: boolean;
  user: AuthUser | null;
  loading: boolean;
  login: (
    token: string
  ) => Promise<void>;
  logout: () => void;
  refreshUser: () => Promise<void>;
}

const AuthContext =
  createContext<AuthContextType | undefined>(
    undefined
  );

export const AuthProvider = ({
  children,
}: {
  children: React.ReactNode;
}) => {
  const [isAuthenticated, setIsAuthenticated] =
    useState(
      !!localStorage.getItem("token")
    );

  const [user, setUser] =
    useState<AuthUser | null>(null);

  const [loading, setLoading] =
    useState(true);

  /*
   * Load current user whenever an existing
   * JWT token is found.
   */
  const loadCurrentUser =
    async () => {
      const token =
        localStorage.getItem("token");

      if (!token) {
        setUser(null);
        setIsAuthenticated(false);
        setLoading(false);
        return;
      }

      try {
        const response =
          await getCurrentUser();

        setUser(response.data);
        setIsAuthenticated(true);
      } catch (error) {
        console.error(
          "Failed to load current user:",
          error
        );

        localStorage.removeItem(
          "token"
        );

        setUser(null);
        setIsAuthenticated(false);
      } finally {
        setLoading(false);
      }
    };

  useEffect(() => {
    loadCurrentUser();
  }, []);

  /*
   * Login
   */
  const login = async (
    token: string
  ) => {
    localStorage.setItem(
      "token",
      token
    );

    setIsAuthenticated(true);

    /*
     * Fetch the complete profile
     * immediately after login.
     */
    try {
      const response =
        await getCurrentUser();

      setUser(response.data);
    } catch (error) {
      console.error(
        "Failed to load user after login:",
        error
      );
    }
  };

  /*
   * Refresh user information.
   */
  const refreshUser = async () => {
    try {
      const response =
        await getCurrentUser();

      setUser(response.data);
      setIsAuthenticated(true);
    } catch (error) {
      console.error(
        "Failed to refresh user:",
        error
      );
    }
  };

  /*
   * Logout
   */
  const logout = () => {
    localStorage.removeItem(
      "token"
    );

    setUser(null);
    setIsAuthenticated(false);
  };

  return (
    <AuthContext.Provider
      value={{
        isAuthenticated,
        user,
        loading,
        login,
        logout,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context =
    useContext(AuthContext);

  if (!context) {
    throw new Error(
      "useAuth must be used within AuthProvider"
    );
  }

  return context;
};