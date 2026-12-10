import { useState } from "react";

import {
  Alert,
  Avatar,
  Box,
  Button,
  CircularProgress,
  Divider,
  Grid,
  Typography,
} from "@mui/material";

import PersonOutlineOutlinedIcon from "@mui/icons-material/PersonOutlineOutlined";
import AdminPanelSettingsOutlinedIcon from "@mui/icons-material/AdminPanelSettingsOutlined";
import SecurityOutlinedIcon from "@mui/icons-material/SecurityOutlined";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import EmailOutlinedIcon from "@mui/icons-material/EmailOutlined";
import PhoneOutlinedIcon from "@mui/icons-material/PhoneOutlined";
import BadgeOutlinedIcon from "@mui/icons-material/BadgeOutlined";
import RefreshIcon from "@mui/icons-material/Refresh";

import AdminLayout from "../../layouts/AdminLayout/AdminLayout";
import { PageHeader } from "../../components/common/PageHeader";
import { SectionCard } from "../../components/common/SectionCard";
import { StatusChip } from "../../components/common/StatusChip";
import ChangePasswordDialog from "../../components/ChangePasswordDialog/ChangePasswordDialog";
import { useAuth } from "../../context/AuthContext";

const getRoleLabel = (role?: string | null): string => {
  if (!role) return "Staff";

  switch (role.toUpperCase()) {
    case "ADMIN":
      return "Administrator";
    default:
      return role
        .toLowerCase()
        .replace(/\b\w/g, (letter) => letter.toUpperCase());
  }
};

const getInitials = (name: string): string => {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || "")
    .join("");
  return initials || "U";
};

const Profile = () => {
  const { user, loading, refreshUser } = useAuth();
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);

  if (loading) {
    return (
      <AdminLayout>
        <PageHeader
          title="My Profile"
          subtitle="View your StaffCore account details and manage your password"
        />
        <Box
          sx={{
            minHeight: 320,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 1.5,
          }}
        >
          <CircularProgress size={32} color="primary" />
          <Typography variant="body2" color="text.secondary">
            Loading profile...
          </Typography>
        </Box>
      </AdminLayout>
    );
  }

  if (!user) {
    return (
      <AdminLayout>
        <PageHeader
          title="My Profile"
          subtitle="View your StaffCore account details and manage your password"
        />
        <Alert
          severity="error"
          action={
            <Button
              color="inherit"
              size="small"
              startIcon={<RefreshIcon fontSize="small" />}
              onClick={() => void refreshUser()}
            >
              Retry
            </Button>
          }
        >
          Failed to load profile information. Please refresh or sign in again.
        </Alert>
      </AdminLayout>
    );
  }

  const displayName = user.full_name?.trim() || user.username;
  const roleLabel = getRoleLabel(user.role);
  const avatarInitials = getInitials(displayName);

  return (
    <AdminLayout>
      <PageHeader
        title="My Profile"
        subtitle="View your StaffCore account details and manage your password"
      />

      <Box sx={{ display: "flex", flexDirection: "column", gap: 3, maxWidth: 960 }}>
        {/* Profile Header */}
        <SectionCard>
          <Box
            sx={{
              display: "flex",
              flexDirection: { xs: "column", sm: "row" },
              alignItems: { xs: "flex-start", sm: "center" },
              justifyContent: "space-between",
              gap: 2,
            }}
          >
            <Box
              sx={{
                display: "flex",
                flexDirection: { xs: "column", sm: "row" },
                alignItems: { xs: "flex-start", sm: "center" },
                gap: 2,
              }}
            >
              <Avatar
                sx={{
                  width: 60,
                  height: 60,
                  bgcolor: "#087F75",
                  color: "#FFFFFF",
                  fontSize: "1.25rem",
                  fontWeight: 700,
                }}
              >
                {avatarInitials}
              </Avatar>

              <Box>
                <Typography variant="h6" sx={{ fontWeight: 700, color: "primary.main" }}>
                  {displayName}
                </Typography>
                {user.full_name && (
                  <Typography variant="body2" color="text.secondary">
                    @{user.username}
                  </Typography>
                )}
                <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.25 }}>
                  {roleLabel}
                </Typography>
              </Box>
            </Box>

            <StatusChip
              label={roleLabel}
              tone={user.role === "ADMIN" ? "info" : "neutral"}
            />
          </Box>
        </SectionCard>

        {/* Account Information */}
        <SectionCard
          title="Account Information"
          subtitle="Verified details from your StaffCore account"
        >
          <Divider sx={{ mb: 2.5 }} />

          <Grid container spacing={2.5}>
            <Grid size={{ xs: 12, sm: 6 }}>
              <ProfileField
                icon={<BadgeOutlinedIcon fontSize="small" />}
                label="Full Name"
                value={user.full_name?.trim() || "—"}
              />
            </Grid>

            <Grid size={{ xs: 12, sm: 6 }}>
              <ProfileField
                icon={<PersonOutlineOutlinedIcon fontSize="small" />}
                label="Username"
                value={user.username}
              />
            </Grid>

            <Grid size={{ xs: 12, sm: 6 }}>
              <ProfileField
                icon={<AdminPanelSettingsOutlinedIcon fontSize="small" />}
                label="Role"
                value={roleLabel}
              />
            </Grid>

            {user.email && (
              <Grid size={{ xs: 12, sm: 6 }}>
                <ProfileField
                  icon={<EmailOutlinedIcon fontSize="small" />}
                  label="Email"
                  value={user.email}
                />
              </Grid>
            )}

            {user.phone && (
              <Grid size={{ xs: 12, sm: 6 }}>
                <ProfileField
                  icon={<PhoneOutlinedIcon fontSize="small" />}
                  label="Phone"
                  value={user.phone}
                />
              </Grid>
            )}
          </Grid>
        </SectionCard>

        {/* Security */}
        <SectionCard
          title="Security"
          subtitle="Keep your account protected with a strong password"
        >
          <Divider sx={{ mb: 2.5 }} />

          <Box
            sx={{
              display: "flex",
              flexDirection: { xs: "column", sm: "row" },
              alignItems: { xs: "flex-start", sm: "center" },
              justifyContent: "space-between",
              gap: 2,
              p: 2,
              borderRadius: 2,
              border: "1px solid #E2E8F0",
              backgroundColor: "#F8FAFC",
            }}
          >
            <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
              <Box
                sx={{
                  width: 38,
                  height: 38,
                  borderRadius: 1.5,
                  bgcolor: "#FFFFFF",
                  border: "1px solid #E2E8F0",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "#123B50",
                  flexShrink: 0,
                }}
              >
                <SecurityOutlinedIcon fontSize="small" />
              </Box>
              <Box>
                <Typography variant="body2" sx={{ fontWeight: 600, color: "text.primary" }}>
                  Password
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Change your StaffCore account password
                </Typography>
              </Box>
            </Box>

            <Button
              variant="contained"
              color="primary"
              startIcon={<LockOutlinedIcon fontSize="small" />}
              onClick={() => setChangePasswordOpen(true)}
            >
              Change Password
            </Button>
          </Box>
        </SectionCard>
      </Box>

      <ChangePasswordDialog
        open={changePasswordOpen}
        onClose={() => setChangePasswordOpen(false)}
      />
    </AdminLayout>
  );
};

interface ProfileFieldProps {
  icon: React.ReactNode;
  label: string;
  value: string;
}

const ProfileField = ({ icon, label, value }: ProfileFieldProps) => {
  return (
    <Box
      sx={{
        p: 2,
        borderRadius: 2,
        border: "1px solid #E2E8F0",
        backgroundColor: "#F8FAFC",
        display: "flex",
        alignItems: "center",
        gap: 1.5,
      }}
    >
      <Box
        sx={{
          width: 36,
          height: 36,
          borderRadius: 1.5,
          bgcolor: "#FFFFFF",
          border: "1px solid #E2E8F0",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "#087F75",
          flexShrink: 0,
        }}
      >
        {icon}
      </Box>

      <Box sx={{ minWidth: 0 }}>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
          {label}
        </Typography>
        <Typography
          variant="body2"
          sx={{
            fontWeight: 600,
            color: "text.primary",
            wordBreak: "break-word",
          }}
        >
          {value}
        </Typography>
      </Box>
    </Box>
  );
};

export default Profile;
