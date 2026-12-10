
import {
  createContext,
  useContext,
  useEffect,
  useState,
} from "react";

import { getCurrentUser, logoutUser } from "../services/authService";
import type { AuthUser } from "../services/authService";

interface AuthContextType {
  isAuthenticated: boolean;
  user: AuthUser | null;
  loading: boolean;
  login: (token: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(
  undefined
);

export const AuthProvider = ({
  children,
}: {
  children: React.ReactNode;
}) => {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  /*
   * Verify an existing session on application startup.
   * A stored token alone does not establish authentication.
   */
  useEffect(() => {
    let cancelled = false;

    const loadCurrentUser = async () => {
      const token = localStorage.getItem("token");

      if (!token) {
        if (!cancelled) {
          setUser(null);
          setIsAuthenticated(false);
          setLoading(false);
        }
        return;
      }

      try {
        const response = await getCurrentUser();

        if (!cancelled) {
          setUser(response.data);
          setIsAuthenticated(true);
        }
      } catch (error) {
        console.error("Failed to verify current user:", error);

        if (!cancelled) {
          /*
           * The Axios interceptor clears the token on 401.
           * For network/server errors, retain the token but
           * do not grant access without a verified profile.
           */
          setUser(null);
          setIsAuthenticated(false);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadCurrentUser();

    return () => {
      cancelled = true;
    };
  }, []);

  /*
   * Complete login only after the profile is verified.
   */
  const login = async (token: string): Promise<void> => {
    localStorage.setItem("token", token);
    setUser(null);
    setIsAuthenticated(false);

    try {
      const response = await getCurrentUser();

      setUser(response.data);
      setIsAuthenticated(true);
    } catch (error) {
      localStorage.removeItem("token");
      localStorage.removeItem("user");
      setUser(null);
      setIsAuthenticated(false);

      throw error;
    }
  };

  /*
   * Refresh the current user's profile.
   */
  const refreshUser = async (): Promise<void> => {
    const response = await getCurrentUser();

    setUser(response.data);
    setIsAuthenticated(true);
  };

  /*
   * Logout.
   */
  const logout = async (): Promise<void> => {
    try {
      if (localStorage.getItem("token")) {
        await logoutUser();
      }
    } catch (error) {
      // Stale/expired tokens (401) or network errors still clear local session state.
      console.warn("Logout request failed; clearing local session:", error);
    } finally {
      localStorage.removeItem("token");
      localStorage.removeItem("user");

      setUser(null);
      setIsAuthenticated(false);
    }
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
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error(
      "useAuth must be used within AuthProvider"
    );
  }

  return context;
};
