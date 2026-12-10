import { useState, useEffect, type FormEvent } from "react";
import {
  Box,
  Paper,
  Typography,
  FormControl,
  InputLabel,
  OutlinedInput,
  Button,
  Alert,
  InputAdornment,
  IconButton,
  CircularProgress,
} from "@mui/material";
import LocalHospitalIcon from "@mui/icons-material/LocalHospital";
import PersonOutlineIcon from "@mui/icons-material/PersonOutlined";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import Visibility from "@mui/icons-material/Visibility";
import VisibilityOff from "@mui/icons-material/VisibilityOff";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { loginUser } from "../../services/authService";

const Login = () => {
  const { login, isAuthenticated, user, loading: authLoading } = useAuth();
  const navigate = useNavigate();

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    if (isAuthenticated && !authLoading && user?.role === "ADMIN") {
      navigate("/dashboard", { replace: true });
    }
  }, [isAuthenticated, authLoading, user, navigate]);

  const handleLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!username.trim() || !password) {
      setError("Please enter both username and password.");
      return;
    }

    try {
      setError("");
      setLoading(true);

      const data = await loginUser(username, password);

      // Preserve the existing visual delay.
      await new Promise((resolve) => setTimeout(resolve, 800));

      // Wait until the current user's profile has loaded.
      await login(data.token);

      if (data.user?.role === "ADMIN") {
        navigate("/dashboard");
      } else {
        setError("Administrator access is required to use this application.");
      }
    } catch (err: unknown) {
      const error = err as {
        response?: {
          data?: {
            message?: string;
          };
        };
      };

      setError(
        error.response?.data?.message ||
          "Unable to complete login. Please check your connection and try again."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <Box
      sx={{
        minHeight: "100dvh",
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        alignItems: "center",
        backgroundColor: "#F4F7F9",
        px: 2,
        py: 4,
      }}
    >
      <Paper
        elevation={0}
        sx={{
          width: "100%",
          maxWidth: 420,
          p: { xs: 3, sm: 4.5 },
          borderRadius: 3,
          backgroundColor: "#FFFFFF",
          border: "1px solid #E2E8F0",
          boxShadow: "0 8px 24px rgba(18, 59, 80, 0.08)",
        }}
      >
        {/* Brand Header */}
        <Box
          sx={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            mb: 3.5,
          }}
        >
          <Box
            sx={{
              width: 56,
              height: 56,
              borderRadius: 2.5,
              backgroundColor: "#123B50",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              mb: 2,
              boxShadow: "0 4px 12px rgba(18, 59, 80, 0.16)",
              position: "relative",
            }}
          >
            <LocalHospitalIcon sx={{ color: "#FFFFFF", fontSize: 30 }} />
            <Box
              sx={{
                position: "absolute",
                bottom: -3,
                right: -3,
                width: 14,
                height: 14,
                borderRadius: "50%",
                backgroundColor: "#087F75",
                border: "2px solid #FFFFFF",
              }}
            />
          </Box>

          <Typography
            variant="h4"
            align="center"
            sx={{
              fontWeight: 700,
              color: "#123B50",
              letterSpacing: "-0.02em",
            }}
          >
            StaffCore
          </Typography>

          <Typography
            variant="body2"
            align="center"
            sx={{
              color: "#5A6B7B",
              mt: 0.75,
              fontSize: "0.9375rem",
              fontWeight: 500,
            }}
          >
            Hospital Workforce &amp; Payroll Portal
          </Typography>
        </Box>

        {/* Error Alert */}
        {error && (
          <Alert severity="error" sx={{ mb: 3, borderRadius: 2 }}>
            {error}
          </Alert>
        )}

        {/* Login Form */}
        <Box
          component="form"
          onSubmit={handleLogin}
          noValidate
          sx={{ display: "flex", flexDirection: "column", gap: 2.25 }}
        >
          <FormControl fullWidth variant="outlined" required>
            <InputLabel htmlFor="login-username">Username</InputLabel>
            <OutlinedInput
              id="login-username"
              label="Username"
              autoComplete="username"
              autoFocus
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              startAdornment={
                <InputAdornment position="start">
                  <PersonOutlineIcon sx={{ color: "#5A6B7B", fontSize: 20 }} />
                </InputAdornment>
              }
            />
          </FormControl>

          <FormControl fullWidth variant="outlined" required>
            <InputLabel htmlFor="login-password">Password</InputLabel>
            <OutlinedInput
              id="login-password"
              label="Password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              startAdornment={
                <InputAdornment position="start">
                  <LockOutlinedIcon sx={{ color: "#5A6B7B", fontSize: 20 }} />
                </InputAdornment>
              }
              endAdornment={
                <InputAdornment position="end">
                  <IconButton
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    onClick={() => setShowPassword((prev) => !prev)}
                    edge="end"
                    sx={{ color: "#5A6B7B" }}
                  >
                    {showPassword ? <Visibility /> : <VisibilityOff />}
                  </IconButton>
                </InputAdornment>
              }
            />
          </FormControl>

          <Button
            type="submit"
            variant="contained"
            fullWidth
            size="large"
            disabled={loading}
            startIcon={
              loading ? <CircularProgress size={18} color="inherit" /> : undefined
            }
            sx={{
              mt: 1,
              py: 1.35,
              backgroundColor: "#123B50",
              color: "#FFFFFF",
              fontWeight: 600,
              fontSize: "0.95rem",
              "&:hover": {
                backgroundColor: "#087F75",
              },
            }}
          >
            {loading ? "Authenticating..." : "Sign In"}
          </Button>
        </Box>
      </Paper>
    </Box>
  );
};

export default Login;
