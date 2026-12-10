import { useEffect, useState } from "react";

import {
  AppBar,
  Toolbar,
  Typography,
  Box,
  Avatar,
  IconButton,
  Badge,
  Paper,
  Divider,
  CircularProgress,
  ClickAwayListener,
} from "@mui/material";

import NotificationsNoneIcon from "@mui/icons-material/NotificationsNone";
import PersonOutlineOutlinedIcon from "@mui/icons-material/PersonOutlineOutlined";
import LogoutOutlinedIcon from "@mui/icons-material/LogoutOutlined";
import WarningAmberRoundedIcon from "@mui/icons-material/WarningAmberRounded";
import AccessTimeOutlinedIcon from "@mui/icons-material/AccessTimeOutlined";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import MenuIcon from "@mui/icons-material/Menu";

import { useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { DRAWER_WIDTH } from "../Sidebar/Sidebar";

import {
  getNotifications,
  type NotificationItem,
} from "../../services/notificationService";

interface NavbarProps {
  onMenuClick?: () => void;
}

const Navbar = ({ onMenuClick }: NavbarProps) => {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const isAdmin = user?.role === "ADMIN";

  const displayName = user?.full_name?.trim() || user?.username || "User";
  const displayRole =
    user?.role === "ADMIN"
      ? "Administrator"
      : user?.role || "Staff";
  const avatarInitials =
    displayName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || "")
      .join("") || "U";

  const [notifications, setNotifications] =
    useState<NotificationItem[]>([]);

  const [notificationOpen, setNotificationOpen] =
    useState(false);

  const [profileOpen, setProfileOpen] =
    useState(false);

  const [loadingNotifications, setLoadingNotifications] =
    useState(false);

  /*
   * ---------------------------------------------------------
   * FETCH NOTIFICATIONS
   * ---------------------------------------------------------
   */

  const fetchNotifications = async () => {
    if (!isAdmin) {
      setNotifications([]);
      return;
    }

    try {
      setLoadingNotifications(true);

      const response =
        await getNotifications();

      if (response.success) {
        setNotifications(
          response.data || []
        );
      } else {
        setNotifications([]);
      }
    } catch (error) {
      console.error(
        "Failed to fetch notifications:",
        error
      );

      setNotifications([]);
    } finally {
      setLoadingNotifications(false);
    }
  };

  /*
   * ---------------------------------------------------------
   * LOAD NOTIFICATIONS
   * ---------------------------------------------------------
   */

  useEffect(() => {
    if (!isAdmin) {
      return;
    }

    let cancelled = false;

    const loadNotifications = async () => {
      try {
        setLoadingNotifications(true);
        const response = await getNotifications();
        if (!cancelled) {
          setNotifications(response.success ? response.data || [] : []);
        }
      } catch (error) {
        console.error("Failed to fetch notifications:", error);
        if (!cancelled) {
          setNotifications([]);
        }
      } finally {
        if (!cancelled) {
          setLoadingNotifications(false);
        }
      }
    };

    void loadNotifications();

    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  /*
   * ---------------------------------------------------------
   * FORMAT TIME
   * ---------------------------------------------------------
   */

  const formatTime = (
    value: string
  ) => {
    if (!value) {
      return "—";
    }

    const date =
      new Date(value);

    if (Number.isNaN(date.getTime())) {
      return "—";
    }

    return date.toLocaleTimeString(
      "en-IN",
      {
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      }
    );
  };

  /*
   * ---------------------------------------------------------
   * FORMAT DATE
   * ---------------------------------------------------------
   */

  const formatDate = (
    value: string
  ) => {
    if (!value) {
      return "—";
    }

    /*
     * PostgreSQL DATE values should be
     * displayed without timezone conversion.
     */

    const dateOnly =
      value.includes("T")
        ? value.split("T")[0]
        : value;

    const parts =
      dateOnly.split("-");

    if (parts.length !== 3) {
      return value;
    }

    const [
      year,
      month,
      day,
    ] = parts;

    return `${day}/${month}/${year}`;
  };

  /*
   * ---------------------------------------------------------
   * PROFILE MENU
   * ---------------------------------------------------------
   */

  const handleProfileClick = () => {
    setNotificationOpen(false);

    setProfileOpen(
      (previous) => !previous
    );
  };

  /*
   * ---------------------------------------------------------
   * NOTIFICATION MENU
   * ---------------------------------------------------------
   */

  const handleNotificationClick =
    () => {
      setProfileOpen(false);

      setNotificationOpen(
        (previous) => !previous
      );

      /*
       * Refresh when opening the
       * notification panel so the
       * information is current.
       */

      fetchNotifications();
    };

  /*
   * ---------------------------------------------------------
   * PROFILE NAVIGATION
   * ---------------------------------------------------------
   */

  const handleProfile = () => {
    setProfileOpen(false);

    navigate("/profile");
  };

  /*
   * ---------------------------------------------------------
   * LOGOUT
   * ---------------------------------------------------------
   */

  const handleLogout = async () => {
    await logout();
    setProfileOpen(false);
    navigate("/");
  };

  /*
   * ---------------------------------------------------------
   * NOTIFICATION CLICK
   * ---------------------------------------------------------
   */

  const handleNotificationItemClick = (
    notification: NotificationItem
  ) => {
    setNotificationOpen(false);

    /*
     * For now, take the user to the
     * Attendance page.
     *
     * Later we can navigate directly
     * to the employee attendance record.
     */

    if (
      notification.type ===
      "MISSING_CHECKOUT"
    ) {
      navigate("/attendance");
    }
  };

  /*
   * ---------------------------------------------------------
   * UI
   * ---------------------------------------------------------
   */

  return (
    <AppBar
      position="fixed"
      elevation={0}
      sx={{
        bgcolor: "#FFFFFF",
        color: "#263746",
        width: {
          md: `calc(100% - ${DRAWER_WIDTH}px)`,
          xs: "100%",
        },
        ml: {
          md: `${DRAWER_WIDTH}px`,
          xs: 0,
        },
        borderRadius: 0,
        border: "none",
        borderBottom: "1px solid #E2E8F0",
        zIndex: (theme) => theme.zIndex.drawer + 1,
      }}
    >
      <Toolbar
        sx={{
          minHeight: "64px",
          px: { xs: 2, sm: 3 },
        }}
      >
        <IconButton
          color="inherit"
          aria-label="open navigation menu"
          edge="start"
          onClick={onMenuClick}
          sx={{
            display: { xs: "inline-flex", md: "none" },
            mr: 1.5,
            color: "#123B50",
          }}
        >
          <MenuIcon />
        </IconButton>

        {/* =================================================
            BRAND
        ================================================= */}

        <Box
          sx={{
            flexGrow: 1,
          }}
        >
          <Typography
            variant="h6"
            sx={{
              fontWeight: 700,
              color: "#123B50",
              lineHeight: 1.2,
            }}
          >
            StaffCore
          </Typography>

          <Typography
            variant="body2"
            sx={{
              color: "#5A6B7B",
              fontWeight: 500,
              fontSize: "0.75rem",
            }}
          >
            Workforce Management System
          </Typography>
        </Box>

        {/* =================================================
            NOTIFICATION BUTTON (ADMIN ONLY)
        ================================================= */}

        {isAdmin && (
        <Box
          sx={{
            position: "relative",
          }}
        >
          <IconButton
            onClick={
              handleNotificationClick
            }
            sx={{
              border:
                "1px solid #E5E7EB",

              borderRadius: 2,

              color: "#374151",

              backgroundColor:
                "rgba(255,255,255,0.35)",

              "&:hover": {
                backgroundColor:
                  "rgba(255,255,255,0.65)",
              },
            }}
          >
            <Badge
              badgeContent={
                notifications.length
              }
              color="error"
              max={99}
              invisible={
                notifications.length ===
                0
              }
              sx={{
                "& .MuiBadge-badge": {
                  fontSize:
                    "0.65rem",
                  minWidth: 18,
                  height: 18,
                  fontWeight: 700,
                },
              }}
            >
              <NotificationsNoneIcon />
            </Badge>
          </IconButton>

          {/* =================================================
              NOTIFICATION DROPDOWN
          ================================================= */}

          {notificationOpen && (
            <ClickAwayListener
              onClickAway={() =>
                setNotificationOpen(
                  false
                )
              }
            >
              <Paper
                elevation={8}
                sx={{
                  position: "absolute",
                  top: 52,
                  right: 0,
                  width: {
                    xs: 320,
                    sm: 380,
                  },
                  maxWidth:
                    "calc(100vw - 32px)",
                  borderRadius: 3,
                  overflow: "hidden",
                  border:
                    "1px solid #E5E7EB",
                  boxShadow:
                    "0 12px 40px rgba(0,0,0,0.14)",
                  zIndex: 1500,
                }}
              >
                {/* Header */}

                <Box
                  sx={{
                    px: 2,
                    py: 1.75,
                    display: "flex",
                    alignItems:
                      "center",
                    justifyContent:
                      "space-between",
                  }}
                >
                  <Box>
                    <Typography
                      variant="subtitle1"
                      sx={{
                        fontWeight: 700,
                        color:
                          "#111827",
                      }}
                    >
                      Notifications
                    </Typography>

                    <Typography
                      variant="caption"
                      sx={{
                        color:
                          "#6B7280",
                      }}
                    >
                      {notifications.length ===
                      0
                        ? "You're all caught up"
                        : `${notifications.length} ${
                            notifications.length ===
                            1
                              ? "notification"
                              : "notifications"
                          }`}
                    </Typography>
                  </Box>

                  <IconButton
                    size="small"
                    onClick={
                      fetchNotifications
                    }
                    disabled={
                      loadingNotifications
                    }
                    sx={{
                      color:
                        "#0F766E",
                    }}
                  >
                    {loadingNotifications ? (
                      <CircularProgress
                        size={18}
                        sx={{
                          color:
                            "#0F766E",
                        }}
                      />
                    ) : (
                      <NotificationsNoneIcon fontSize="small" />
                    )}
                  </IconButton>
                </Box>

                <Divider />

                {/* Loading */}

                {loadingNotifications &&
                  notifications.length ===
                    0 && (
                    <Box
                      sx={{
                        py: 5,
                        display:
                          "flex",
                        flexDirection:
                          "column",
                        alignItems:
                          "center",
                        justifyContent:
                          "center",
                        gap: 1,
                      }}
                    >
                      <CircularProgress
                        size={28}
                        sx={{
                          color:
                            "#0F766E",
                        }}
                      />

                      <Typography
                        variant="body2"
                        sx={{
                          color:
                            "#6B7280",
                        }}
                      >
                        Loading notifications...
                      </Typography>
                    </Box>
                  )}

                {/* Empty state */}

                {!loadingNotifications &&
                  notifications.length ===
                    0 && (
                    <Box
                      sx={{
                        py: 5,
                        px: 2,
                        display:
                          "flex",
                        flexDirection:
                          "column",
                        alignItems:
                          "center",
                        justifyContent:
                          "center",
                        textAlign:
                          "center",
                      }}
                    >
                      <Box
                        sx={{
                          width: 52,
                          height: 52,
                          borderRadius:
                            "50%",
                          backgroundColor:
                            "#DCFCE7",
                          display:
                            "flex",
                          alignItems:
                            "center",
                          justifyContent:
                            "center",
                          mb: 1.5,
                        }}
                      >
                        <CheckCircleIcon
                          sx={{
                            color:
                              "#15803D",
                            fontSize: 28,
                          }}
                        />
                      </Box>

                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 700,
                          color:
                            "#111827",
                          mb: 0.5,
                        }}
                      >
                        No new notifications
                      </Typography>

                      <Typography
                        variant="caption"
                        sx={{
                          color:
                            "#6B7280",
                        }}
                      >
                        Everything looks good
                        right now.
                      </Typography>
                    </Box>
                  )}

                {/* Notifications */}

                {!loadingNotifications &&
                  notifications.length >
                    0 && (
                    <Box
                      sx={{
                        maxHeight: 420,
                        overflowY:
                          "auto",
                      }}
                    >
                      {notifications.map(
                        (
                          notification,
                          index
                        ) => (
                          <Box
                            key={
                              notification.id
                            }
                            onClick={() =>
                              handleNotificationItemClick(
                                notification
                              )
                            }
                            sx={{
                              px: 2,
                              py: 1.75,
                              cursor:
                                "pointer",
                              backgroundColor:
                                "#FFFFFF",

                              "&:hover": {
                                backgroundColor:
                                  "#F8FAFC",
                              },

                              borderBottom:
                                index <
                                notifications.length -
                                  1
                                  ? "1px solid #F1F5F9"
                                  : "none",
                            }}
                          >
                            <Box
                              sx={{
                                display:
                                  "flex",
                                gap: 1.5,
                              }}
                            >
                              {/* Notification icon */}

                              <Box
                                sx={{
                                  flexShrink: 0,
                                  width: 38,
                                  height: 38,
                                  borderRadius: 2,
                                  backgroundColor:
                                    "#FEF2F2",
                                  display:
                                    "flex",
                                  alignItems:
                                    "center",
                                  justifyContent:
                                    "center",
                                }}
                              >
                                <WarningAmberRoundedIcon
                                  sx={{
                                    color:
                                      "#DC2626",
                                    fontSize:
                                      21,
                                  }}
                                />
                              </Box>

                              {/* Content */}

                              <Box
                                sx={{
                                  minWidth: 0,
                                  flexGrow: 1,
                                }}
                              >
                                <Box
                                  sx={{
                                    display:
                                      "flex",
                                    alignItems:
                                      "center",
                                    justifyContent:
                                      "space-between",
                                    gap: 1,
                                    mb: 0.3,
                                  }}
                                >
                                  <Typography
                                    variant="body2"
                                    sx={{
                                      fontWeight:
                                        700,
                                      color:
                                        "#111827",
                                    }}
                                  >
                                    {
                                      notification.title
                                    }
                                  </Typography>

                                  <Typography
                                    variant="caption"
                                    sx={{
                                      color:
                                        "#9CA3AF",
                                      whiteSpace:
                                        "nowrap",
                                    }}
                                  >
                                    {
                                      notification.priority
                                    }
                                  </Typography>
                                </Box>

                                <Typography
                                  variant="body2"
                                  sx={{
                                    color:
                                      "#4B5563",
                                    lineHeight:
                                      1.4,
                                    mb: 1,
                                  }}
                                >
                                  {
                                    notification.message
                                  }
                                </Typography>

                                {/* Employee */}

                                <Box
                                  sx={{
                                    display:
                                      "flex",
                                    flexDirection:
                                      "column",
                                    gap: 0.5,
                                  }}
                                >
                                  <Box
                                    sx={{
                                      display:
                                        "flex",
                                      alignItems:
                                        "center",
                                      gap: 0.5,
                                    }}
                                  >
                                    <PersonOutlineOutlinedIcon
                                      sx={{
                                        fontSize:
                                          15,
                                        color:
                                          "#6B7280",
                                      }}
                                    />

                                    <Typography
                                      variant="caption"
                                      sx={{
                                        color:
                                          "#6B7280",
                                        fontWeight:
                                          600,
                                      }}
                                    >
                                      {
                                        notification.employeeCode
                                      }
                                    </Typography>

                                    <Typography
                                      variant="caption"
                                      sx={{
                                        color:
                                          "#9CA3AF",
                                      }}
                                    >
                                      •
                                    </Typography>

                                    <Typography
                                      variant="caption"
                                      sx={{
                                        color:
                                          "#6B7280",
                                      }}
                                    >
                                      {
                                        notification.shiftName ||
                                        "No shift"
                                      }
                                    </Typography>
                                  </Box>

                                  {/* Expected checkout */}

                                  <Box
                                    sx={{
                                      display:
                                        "flex",
                                      alignItems:
                                        "center",
                                      gap: 0.5,
                                    }}
                                  >
                                    <AccessTimeOutlinedIcon
                                      sx={{
                                        fontSize:
                                          15,
                                        color:
                                          "#6B7280",
                                      }}
                                    />

                                    <Typography
                                      variant="caption"
                                      sx={{
                                        color:
                                          "#6B7280",
                                      }}
                                    >
                                      Expected checkout:
                                    </Typography>

                                    <Typography
                                      variant="caption"
                                      sx={{
                                        color:
                                          "#111827",
                                        fontWeight:
                                          700,
                                      }}
                                    >
                                      {formatTime(
                                        notification.expectedCheckout
                                      )}
                                    </Typography>
                                  </Box>

                                  {/* Date */}

                                  <Typography
                                    variant="caption"
                                    sx={{
                                      color:
                                        "#9CA3AF",
                                    }}
                                  >
                                    Attendance date:{" "}
                                    {formatDate(
                                      notification.attendanceDate
                                    )}
                                  </Typography>
                                </Box>
                              </Box>
                            </Box>
                          </Box>
                        )
                      )}
                    </Box>
                  )}
              </Paper>
            </ClickAwayListener>
          )}
        </Box>
        )}

        {/* =================================================
            PROFILE
        ================================================= */}

        <Box
          sx={{
            position: "relative",
          }}
        >
          <Box
            onClick={
              handleProfileClick
            }
            sx={{
              display: "flex",
              alignItems: "center",
              ml: 2,
              gap: 1.5,
              cursor: "pointer",
              p: 1,
              borderRadius: 2,

              "&:hover": {
                backgroundColor:
                  "#F8FAFC",
              },
            }}
          >
            <Avatar
              sx={{
                bgcolor: "#087F75",
                color: "#FFFFFF",
                width: 38,
                height: 38,
                fontSize: "0.875rem",
                fontWeight: 600,
              }}
            >
              {avatarInitials}
            </Avatar>

            <Box sx={{ display: { xs: "none", sm: "block" } }}>
              <Typography
                variant="body2"
                sx={{
                  fontWeight: 600,
                  color: "#263746",
                  lineHeight: 1.2,
                }}
              >
                {displayName}
              </Typography>

              <Typography
                variant="caption"
                sx={{
                  color: "#5A6B7B",
                }}
              >
                {displayRole}
              </Typography>
            </Box>
          </Box>

          {/* =================================================
              PROFILE DROPDOWN
          ================================================= */}

          {profileOpen && (
            <ClickAwayListener
              onClickAway={() =>
                setProfileOpen(false)
              }
            >
              <Paper
                elevation={8}
                sx={{
                  position: "absolute",
                  top: 58,
                  right: 0,
                  width: 230,
                  borderRadius: 3,
                  overflow: "hidden",
                  border:
                    "1px solid #E5E7EB",
                  boxShadow:
                    "0 12px 40px rgba(0,0,0,0.14)",
                  zIndex: 1500,
                }}
              >
                {/* Profile */}

                <Box
                  onClick={
                    handleProfile
                  }
                  sx={{
                    px: 2,
                    py: 1.5,
                    display:
                      "flex",
                    alignItems:
                      "center",
                    gap: 1.5,
                    cursor:
                      "pointer",

                    "&:hover": {
                      backgroundColor:
                        "#F8FAFC",
                    },
                  }}
                >
                  <PersonOutlineOutlinedIcon
                    sx={{
                      color:
                        "#0F766E",
                    }}
                  />

                  <Box>
                    <Typography
                      variant="body2"
                      sx={{
                        fontWeight:
                          600,
                        color:
                          "#111827",
                      }}
                    >
                      My Profile
                    </Typography>

                    <Typography
                      variant="caption"
                      sx={{
                        color:
                          "#6B7280",
                      }}
                    >
                      View your account
                    </Typography>
                  </Box>
                </Box>

                <Divider />


                {/* Logout */}

                <Box
                  onClick={
                    handleLogout
                  }
                  sx={{
                    px: 2,
                    py: 1.5,
                    display:
                      "flex",
                    alignItems:
                      "center",
                    gap: 1.5,
                    cursor:
                      "pointer",

                    "&:hover": {
                      backgroundColor:
                        "#FEF2F2",
                    },
                  }}
                >
                  <LogoutOutlinedIcon
                    sx={{
                      color:
                        "#DC2626",
                    }}
                  />

                  <Box>
                    <Typography
                      variant="body2"
                      sx={{
                        fontWeight:
                          600,
                        color:
                          "#DC2626",
                      }}
                    >
                      Logout
                    </Typography>

                    <Typography
                      variant="caption"
                      sx={{
                        color:
                          "#9CA3AF",
                      }}
                    >
                      Sign out of StaffCore
                    </Typography>
                  </Box>
                </Box>
              </Paper>
            </ClickAwayListener>
          )}
        </Box>
      </Toolbar>
    </AppBar>
  );
};

export default Navbar;
