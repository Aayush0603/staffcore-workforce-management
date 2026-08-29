import { useEffect, useState } from "react";

import {
  Avatar,
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  Divider,
  Grid,
  Typography,
} from "@mui/material";

import PersonOutlineOutlinedIcon from "@mui/icons-material/PersonOutlineOutlined";
import AdminPanelSettingsOutlinedIcon from "@mui/icons-material/AdminPanelSettingsOutlined";
import SecurityOutlinedIcon from "@mui/icons-material/SecurityOutlined";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";

import AdminLayout from "../../layouts/AdminLayout/AdminLayout";

import { getCurrentUser } from "../../services/authService";

import type { AuthUser } from "../../services/authService";

import ChangePasswordDialog from "../../components/ChangePasswordDialog/ChangePasswordDialog";

const Profile = () => {
  const [user, setUser] =
    useState<AuthUser | null>(null);

  const [loading, setLoading] =
    useState(true);

  const [error, setError] =
    useState("");

  const [
    changePasswordOpen,
    setChangePasswordOpen,
  ] = useState(false);

  /*
   * ---------------------------------------------------------
   * FETCH CURRENT USER
   * ---------------------------------------------------------
   */

  useEffect(() => {
    const fetchUser = async () => {
      try {
        const response =
          await getCurrentUser();

        setUser(response.data);
      } catch (error) {
        console.error(
          "Failed to load profile:",
          error
        );

        setError(
          "Failed to load profile information."
        );
      } finally {
        setLoading(false);
      }
    };

    fetchUser();
  }, []);

  /*
   * ---------------------------------------------------------
   * ROLE DISPLAY
   * ---------------------------------------------------------
   */

  const getRoleLabel = (
    role?: string | null
  ) => {
    if (!role) {
      return "Administrator";
    }

    switch (
      role.toUpperCase()
    ) {
      case "ADMIN":
        return "Administrator";

      case "HR":
        return "HR";

      case "MANAGER":
        return "Manager";

      case "SUPERVISOR":
        return "Supervisor";

      case "EMPLOYEE":
        return "Employee";

      default:
        return role
          .toLowerCase()
          .replace(
            /\b\w/g,
            (letter) =>
              letter.toUpperCase()
          );
    }
  };

  /*
   * ---------------------------------------------------------
   * DISPLAY VALUE
   * ---------------------------------------------------------
   */

  const displayValue = (
    value: string | null | undefined
  ) => {
    return value || "—";
  };

  /*
   * ---------------------------------------------------------
   * AVATAR
   * ---------------------------------------------------------
   */

  const avatarLetter =
    user?.username
      ?.charAt(0)
      .toUpperCase() || "A";

  /*
   * ---------------------------------------------------------
   * LOADING
   * ---------------------------------------------------------
   */

  if (loading) {
    return (
      <AdminLayout>
        <Box
          sx={{
            minHeight: 400,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <CircularProgress
            sx={{
              color: "#0F766E",
            }}
          />
        </Box>
      </AdminLayout>
    );
  }

  /*
   * ---------------------------------------------------------
   * PAGE
   * ---------------------------------------------------------
   */

  return (
    <AdminLayout>
      <Box
        sx={{
          width: "100%",
          maxWidth: 1100,
          mx: "auto",
          pb: 4,
        }}
      >
        {/* =================================================
            PAGE HEADER
        ================================================= */}

        <Box
          sx={{
            mb: 3,
          }}
        >
          <Typography
            variant="h5"
            sx={{
              fontWeight: 700,
              color: "#111827",
            }}
          >
            My Profile
          </Typography>

          <Typography
            variant="body2"
            sx={{
              color: "#6B7280",
              mt: 0.5,
            }}
          >
            Manage your account information
            and security settings.
          </Typography>
        </Box>

        {/* =================================================
            ERROR MESSAGE
        ================================================= */}

        {error && (
          <Card
            elevation={0}
            sx={{
              mb: 3,
              borderRadius: 3,
              border:
                "1px solid #FECACA",
              backgroundColor:
                "#FEF2F2",
            }}
          >
            <CardContent>
              <Typography
                variant="body2"
                sx={{
                  color: "#B91C1C",
                }}
              >
                {error}
              </Typography>
            </CardContent>
          </Card>
        )}

        {/* =================================================
            PROFILE HEADER
        ================================================= */}

        <Card
          elevation={0}
          sx={{
            borderRadius: 3,
            backgroundColor:
              "rgba(255,255,255,0.7)",
            backdropFilter:
              "blur(12px)",
            border:
              "1px solid rgba(255,255,255,0.8)",
            boxShadow:
              "0 4px 24px rgba(0,0,0,0.05)",
            mb: 3,
          }}
        >
          <CardContent
            sx={{
              p: {
                xs: 2.5,
                sm: 4,
              },
            }}
          >
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                gap: 2.5,
              }}
            >
              {/* Avatar */}

              <Avatar
                sx={{
                  width: 84,
                  height: 84,
                  bgcolor: "#0F766E",
                  fontSize: "2rem",
                  fontWeight: 700,
                  boxShadow:
                    "0 4px 12px rgba(15,118,110,0.2)",
                }}
              >
                {avatarLetter}
              </Avatar>

              {/* User information */}

              <Box>
                <Typography
                  variant="h5"
                  sx={{
                    fontWeight: 700,
                    color: "#111827",
                    mb: 0.5,
                  }}
                >
                  {displayValue(
                    user?.username
                  )}
                </Typography>

                <Typography
                  variant="body1"
                  sx={{
                    color: "#6B7280",
                    mb: 1,
                  }}
                >
                  {getRoleLabel(
                    user?.role
                  )}
                </Typography>

                {/* Active badge */}

                <Box
                  sx={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 0.6,
                    px: 1.2,
                    py: 0.5,
                    borderRadius: 10,
                    backgroundColor:
                      "#DCFCE7",
                  }}
                >
                  <CheckCircleIcon
                    sx={{
                      fontSize: 16,
                      color: "#15803D",
                    }}
                  />

                  <Typography
                    variant="caption"
                    sx={{
                      color: "#15803D",
                      fontWeight: 700,
                    }}
                  >
                    Active Account
                  </Typography>
                </Box>
              </Box>
            </Box>
          </CardContent>
        </Card>

        {/* =================================================
            ACCOUNT INFORMATION
        ================================================= */}

        <Card
          elevation={0}
          sx={{
            borderRadius: 3,
            backgroundColor:
              "rgba(255,255,255,0.7)",
            backdropFilter:
              "blur(12px)",
            border:
              "1px solid rgba(255,255,255,0.8)",
            boxShadow:
              "0 4px 24px rgba(0,0,0,0.05)",
            mb: 3,
          }}
        >
          <CardContent
            sx={{
              p: {
                xs: 2.5,
                sm: 3,
              },
            }}
          >
            {/* Section title */}

            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                gap: 1,
                mb: 1.5,
              }}
            >
              <PersonOutlineOutlinedIcon
                sx={{
                  color: "#0F766E",
                }}
              />

              <Typography
                variant="h6"
                sx={{
                  fontWeight: 700,
                  color: "#111827",
                }}
              >
                Account Information
              </Typography>
            </Box>

            <Typography
              variant="body2"
              sx={{
                color: "#6B7280",
                mb: 2,
              }}
            >
              Your StaffCore account
              information.
            </Typography>

            <Divider
              sx={{
                mb: 2.5,
              }}
            />

            <Grid
              container
              spacing={2}
            >
              {/* Username */}

              <Grid
                size={{
                  xs: 12,
                  sm: 6,
                }}
              >
                <ProfileField
                  icon={
                    <PersonOutlineOutlinedIcon />
                  }
                  label="Username"
                  value={displayValue(
                    user?.username
                  )}
                />
              </Grid>

              {/* Role */}

              <Grid
                size={{
                  xs: 12,
                  sm: 6,
                }}
              >
                <ProfileField
                  icon={
                    <AdminPanelSettingsOutlinedIcon />
                  }
                  label="Role"
                  value={getRoleLabel(
                    user?.role
                  )}
                />
              </Grid>

              {/* Account Status */}

              <Grid
                size={{
                  xs: 12,
                  sm: 6,
                }}
              >
                <ProfileField
                  icon={
                    <CheckCircleIcon />
                  }
                  label="Account Status"
                  value="Active"
                />
              </Grid>

              {/* Account Type */}

              <Grid
                size={{
                  xs: 12,
                  sm: 6,
                }}
              >
                <ProfileField
                  icon={
                    <AdminPanelSettingsOutlinedIcon />
                  }
                  label="Account Type"
                  value={
                    user?.role?.toUpperCase() ===
                    "ADMIN"
                      ? "System Administrator"
                      : "Staff Account"
                  }
                />
              </Grid>
            </Grid>
          </CardContent>
        </Card>

        {/* =================================================
            SECURITY
        ================================================= */}

        <Card
          elevation={0}
          sx={{
            borderRadius: 3,
            backgroundColor:
              "rgba(255,255,255,0.7)",
            backdropFilter:
              "blur(12px)",
            border:
              "1px solid rgba(255,255,255,0.8)",
            boxShadow:
              "0 4px 24px rgba(0,0,0,0.05)",
          }}
        >
          <CardContent
            sx={{
              p: {
                xs: 2.5,
                sm: 3,
              },
            }}
          >
            {/* Section title */}

            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                gap: 1,
                mb: 1.5,
              }}
            >
              <SecurityOutlinedIcon
                sx={{
                  color: "#0F766E",
                }}
              />

              <Typography
                variant="h6"
                sx={{
                  fontWeight: 700,
                  color: "#111827",
                }}
              >
                Security
              </Typography>
            </Box>

            <Typography
              variant="body2"
              sx={{
                color: "#6B7280",
                mb: 2,
              }}
            >
              Keep your account secure by
              regularly updating your
              password.
            </Typography>

            <Divider
              sx={{
                mb: 2.5,
              }}
            />

            {/* Password */}

            <Box
              sx={{
                display: "flex",
                alignItems: {
                  xs: "flex-start",
                  sm: "center",
                },
                justifyContent:
                  "space-between",
                gap: 2,
                p: 2,
                borderRadius: 2,
                backgroundColor:
                  "#F8FAFC",
                flexDirection: {
                  xs: "column",
                  sm: "row",
                },
              }}
            >
              <Box
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: 1.5,
                }}
              >
                <Box
                  sx={{
                    width: 40,
                    height: 40,
                    borderRadius: 2,
                    backgroundColor:
                      "#CCFBF1",
                    display: "flex",
                    alignItems:
                      "center",
                    justifyContent:
                      "center",
                  }}
                >
                  <LockOutlinedIcon
                    sx={{
                      color: "#0F766E",
                    }}
                  />
                </Box>

                <Box>
                  <Typography
                    variant="body2"
                    sx={{
                      fontWeight: 700,
                      color: "#111827",
                    }}
                  >
                    Password
                  </Typography>

                  <Typography
                    variant="caption"
                    sx={{
                      color: "#6B7280",
                    }}
                  >
                    Your password is
                    securely protected.
                  </Typography>
                </Box>
              </Box>

              {/* Change Password */}

              <Button
                variant="outlined"
                startIcon={
                  <LockOutlinedIcon />
                }
                onClick={() =>
                  setChangePasswordOpen(
                    true
                  )
                }
                sx={{
                  borderColor:
                    "#0F766E",
                  color: "#0F766E",
                  textTransform:
                    "none",
                  fontWeight: 600,
                  borderRadius: 2,

                  "&:hover": {
                    borderColor:
                      "#115E59",
                    backgroundColor:
                      "#F0FDFA",
                  },
                }}
              >
                Change Password
              </Button>
            </Box>
          </CardContent>
        </Card>
      </Box>

      {/* =================================================
          CHANGE PASSWORD DIALOG
      ================================================= */}

      <ChangePasswordDialog
        open={
          changePasswordOpen
        }
        onClose={() =>
          setChangePasswordOpen(
            false
          )
        }
      />
    </AdminLayout>
  );
};

/*
 * ============================================================
 * PROFILE FIELD
 * ============================================================
 */

interface ProfileFieldProps {
  icon: React.ReactNode;
  label: string;
  value: string;
}

const ProfileField = ({
  icon,
  label,
  value,
}: ProfileFieldProps) => {
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "flex-start",
        gap: 1.5,
        p: 1.75,
        borderRadius: 2,
        backgroundColor:
          "#F8FAFC",
        border:
          "1px solid #F1F5F9",
      }}
    >
      <Box
        sx={{
          color: "#6B7280",
          display: "flex",
          alignItems: "center",
          pt: 0.2,
        }}
      >
        {icon}
      </Box>

      <Box
        sx={{
          minWidth: 0,
        }}
      >
        <Typography
          variant="caption"
          sx={{
            display: "block",
            color: "#6B7280",
            fontWeight: 500,
            mb: 0.3,
          }}
        >
          {label}
        </Typography>

        <Typography
          variant="body2"
          sx={{
            color: "#111827",
            fontWeight: 600,
            wordBreak:
              "break-word",
          }}
        >
          {value}
        </Typography>
      </Box>
    </Box>
  );
};

export default Profile;