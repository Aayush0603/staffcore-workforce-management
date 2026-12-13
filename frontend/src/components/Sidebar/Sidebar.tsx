import type { SVGProps } from "react";
import {
  Drawer,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Typography,
  Box,
  Divider,
} from "@mui/material";
import DashboardIcon from "@mui/icons-material/Dashboard";
import PeopleIcon from "@mui/icons-material/People";
import AccessTimeIcon from "@mui/icons-material/AccessTime";
import PaymentsIcon from "@mui/icons-material/Payments";
import GroupsIcon from "@mui/icons-material/Groups";
import DescriptionIcon from "@mui/icons-material/Description";
import ScheduleIcon from "@mui/icons-material/Schedule";
import AccountBalanceWalletIcon from "@mui/icons-material/AccountBalanceWallet";
import SettingsIcon from "@mui/icons-material/Settings";
import ManageAccountsIcon from "@mui/icons-material/ManageAccounts";
import HistoryIcon from "@mui/icons-material/History";

import { useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";

export const DRAWER_WIDTH = 256;

const ExitIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    {...props}
  >
    <circle cx="12" cy="12" r="10" />
    <g className="exit-arrow" style={{ transition: "transform 0.2s ease-in-out" }}>
      <polyline points="12 8 8 12 12 16" />
      <line x1="16" y1="12" x2="8" y2="12" />
    </g>
  </svg>
);

interface SidebarProps {
  mobileOpen?: boolean;
  onClose?: () => void;
}

const Sidebar = ({ mobileOpen = false, onClose }: SidebarProps) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, logout } = useAuth();

  const menuItems = [
    {
      text: "Dashboard",
      icon: <DashboardIcon />,
      path: "/dashboard",
      roles: ["ADMIN"],
    },
    {
      text: "Employees",
      icon: <PeopleIcon />,
      path: "/employees",
      roles: ["ADMIN"],
    },
    {
      text: "Employee Categories",
      icon: <GroupsIcon />,
      path: "/employee-categories",
      roles: ["ADMIN"],
    },
    {
      text: "Shift Management",
      icon: <ScheduleIcon />,
      path: "/shift-management",
      roles: ["ADMIN"],
    },
    {
      text: "Attendance Log",
      icon: <AccessTimeIcon />,
      path: "/attendance",
      roles: ["ADMIN"],
    },
    {
      text: "Monthly Attendance",
      icon: <AccessTimeIcon />,
      path: "/attendance/monthly",
      roles: ["ADMIN"],
    },
    {
      text: "Salary Structure",
      path: "/salary-structure",
      icon: <AccountBalanceWalletIcon />,
      roles: ["ADMIN"],
    },
    {
      text: "Payroll",
      icon: <PaymentsIcon />,
      path: "/payroll",
      roles: ["ADMIN"],
    },
    {
      text: "Salary Slips",
      icon: <DescriptionIcon />,
      path: "/salary-slips",
      roles: ["ADMIN"],
    },
    {
      text: "Organization Settings",
      icon: <SettingsIcon />,
      path: "/organization-settings",
      roles: ["ADMIN"],
    },
    {
      text: "User Management",
      icon: <ManageAccountsIcon />,
      path: "/user-management",
      roles: ["ADMIN"],
    },
    {
      text: "Audit Logs",
      icon: <HistoryIcon />,
      path: "/audit-logs",
      roles: ["ADMIN"],
    },
  ];

  const visibleMenuItems = menuItems.filter((item) => {
    if (!user?.role) return false;
    return item.roles.includes(user.role);
  });

  const handleNavigate = (path: string) => {
    navigate(path);
    if (onClose) {
      onClose();
    }
  };

  const handleLogout = async () => {
    await logout();
    if (onClose) {
      onClose();
    }
    navigate("/");
  };

  const drawerContent = (
    <Box
      sx={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        backgroundColor: "#123B50",
        color: "#FFFFFF",
      }}
    >
      {/* Brand Header */}
      <Box
        sx={{
          px: 2.5,
          py: 2.5,
          display: "flex",
          alignItems: "center",
          gap: 1.5,
          minHeight: "64px",
        }}
      >
        <Box
          sx={{
            width: 36,
            height: 36,
            borderRadius: 2,
            backgroundColor: "#087F75",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "#FFFFFF",
            flexShrink: 0,
          }}
        >
          <GroupsIcon sx={{ fontSize: 22 }} />
        </Box>
        <Box>
          <Typography
            variant="h6"
            sx={{
              fontWeight: 700,
              fontSize: "1.125rem",
              color: "#FFFFFF",
              letterSpacing: "-0.01em",
              lineHeight: 1.2,
            }}
          >
            StaffCore
          </Typography>
          <Typography
            variant="caption"
            sx={{
              color: "rgba(255, 255, 255, 0.7)",
              fontWeight: 500,
              fontSize: "0.72rem",
              display: "block",
            }}
          >
            Workforce Management
          </Typography>
        </Box>
      </Box>

      <Divider sx={{ borderColor: "rgba(255, 255, 255, 0.12)" }} />

      {/* Navigation Items */}
      <Box
        sx={{
          flexGrow: 1,
          overflowY: "auto",
          py: 1.5,
          px: 1.5,
          "&::-webkit-scrollbar": { width: 4 },
          "&::-webkit-scrollbar-thumb": {
            backgroundColor: "rgba(255, 255, 255, 0.2)",
            borderRadius: 2,
          },
        }}
      >
        <List disablePadding>
          {visibleMenuItems.map((item) => {
            const isSelected = location.pathname === item.path;
            return (
              <ListItemButton
                key={item.text}
                selected={isSelected}
                onClick={() => handleNavigate(item.path)}
                sx={{
                  borderRadius: 2,
                  mb: 0.5,
                  px: 1.5,
                  py: 1,
                  color: "rgba(255, 255, 255, 0.85)",
                  transition: "background-color 0.15s ease, color 0.15s ease",
                  "&:hover": {
                    backgroundColor: "rgba(255, 255, 255, 0.1)",
                    color: "#FFFFFF",
                  },
                  "&.Mui-selected": {
                    backgroundColor: "#087F75",
                    color: "#FFFFFF",
                    "&:hover": {
                      backgroundColor: "#06635B",
                    },
                  },
                }}
              >
                <ListItemIcon
                  sx={{
                    minWidth: 36,
                    color: isSelected ? "#FFFFFF" : "rgba(255, 255, 255, 0.8)",
                  }}
                >
                  {item.icon}
                </ListItemIcon>
                <ListItemText
                  primary={item.text}
                  slotProps={{
                    primary: {
                      sx: {
                        fontSize: "0.9rem",
                        fontWeight: isSelected ? 600 : 500,
                      },
                    },
                  }}
                />
              </ListItemButton>
            );
          })}
        </List>
      </Box>

      <Divider sx={{ borderColor: "rgba(255, 255, 255, 0.12)" }} />

      {/* Logout */}
      <Box sx={{ p: 1.5 }}>
        <ListItemButton
          onClick={handleLogout}
          sx={{
            borderRadius: 2,
            px: 1.5,
            py: 1,
            color: "#FCA5A5",
            backgroundColor: "rgba(239, 68, 68, 0.12)",
            border: "1px solid rgba(239, 68, 68, 0.28)",
            transition: "all 0.2s ease",
            "&:hover": {
              backgroundColor: "#DC2626",
              borderColor: "#DC2626",
              color: "#FFFFFF",
              "& .exit-arrow": {
                transform: "translateX(-2px)",
              },
            },
          }}
        >
          <ListItemIcon sx={{ minWidth: 36, color: "inherit" }}>
            <ExitIcon />
          </ListItemIcon>
          <ListItemText
            primary="Logout"
            slotProps={{
              primary: {
                sx: {
                  fontSize: "0.9rem",
                  fontWeight: 600,
                },
              },
            }}
          />
        </ListItemButton>
      </Box>
    </Box>
  );

  return (
    <Box
      component="nav"
      sx={{ width: { md: DRAWER_WIDTH }, flexShrink: { md: 0 } }}
      aria-label="sidebar navigation"
    >
      {/* Mobile / Tablet Temporary Drawer */}
      <Drawer
        variant="temporary"
        open={mobileOpen}
        onClose={onClose}
        ModalProps={{ keepMounted: true }}
        sx={{
          display: { xs: "block", md: "none" },
          "& .MuiDrawer-paper": {
            width: DRAWER_WIDTH,
            boxSizing: "border-box",
            border: "none",
            borderRadius: 0,
            backgroundColor: "#123B50",
          },
        }}
      >
        {drawerContent}
      </Drawer>

      {/* Desktop Permanent Drawer */}
      <Drawer
        variant="permanent"
        open
        sx={{
          display: { xs: "none", md: "block" },
          "& .MuiDrawer-paper": {
            width: DRAWER_WIDTH,
            boxSizing: "border-box",
            borderRight: "1px solid rgba(255, 255, 255, 0.08)",
            borderRadius: 0,
            backgroundColor: "#123B50",
          },
        }}
      >
        {drawerContent}
      </Drawer>
    </Box>
  );
};

export default Sidebar;
