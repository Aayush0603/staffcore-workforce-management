import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  CircularProgress,
  LinearProgress,
  Typography,
} from "@mui/material";
import PeopleIcon from "@mui/icons-material/People";
import EventAvailableIcon from "@mui/icons-material/EventAvailable";
import EventBusyIcon from "@mui/icons-material/EventBusy";
import WarningAmberRoundedIcon from "@mui/icons-material/WarningAmberRounded";
import HourglassEmptyIcon from "@mui/icons-material/HourglassEmpty";
import ScheduleIcon from "@mui/icons-material/Schedule";
import BeachAccessIcon from "@mui/icons-material/BeachAccess";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import AddIcon from "@mui/icons-material/Add";
import CalculateIcon from "@mui/icons-material/Calculate";
import AccessTimeIcon from "@mui/icons-material/AccessTime";
import BadgeIcon from "@mui/icons-material/Badge";
import RefreshIcon from "@mui/icons-material/Refresh";

import { useNavigate } from "react-router-dom";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";

import AdminLayout from "../../layouts/AdminLayout/AdminLayout";
import { PageHeader } from "../../components/common/PageHeader";
import { StatCard } from "../../components/common/StatCard";
import { SectionCard } from "../../components/common/SectionCard";
import { StatusChip } from "../../components/common/StatusChip";

import {
  getDashboardStats,
  type DashboardStats,
} from "../../services/dashboardService";
import { getEmployees } from "../../services/employeeService";
import {
  getNotifications,
  type NotificationItem,
} from "../../services/notificationService";

interface EmployeeSummaryItem {
  id: number;
  status?: string;
  department_name?: string | null;
}

import {
  buildSevenDayChartData,
  shouldShowSevenDayEmptyMessage,
} from "./dashboardChartUtils";

const formatIstTimestamp = (rawValue: string): string => {
  if (!rawValue) return "—";
  const parsed = new Date(rawValue);
  if (Number.isNaN(parsed.getTime())) {
    return rawValue;
  }
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(parsed);
};

const Dashboard = () => {
  const navigate = useNavigate();
  const isMountedRef = useRef(true);

  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [statsError, setStatsError] = useState<string | null>(null);

  const [employees, setEmployees] = useState<EmployeeSummaryItem[] | null>(null);
  const [employeesError, setEmployeesError] = useState<string | null>(null);

  const [notifications, setNotifications] = useState<NotificationItem[] | null>(null);
  const [notificationsError, setNotificationsError] = useState<string | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadDashboard = useCallback(async () => {
    if (!isMountedRef.current) return;
    setLoading(true);
    setStatsError(null);
    setEmployeesError(null);
    setNotificationsError(null);

    const [statsRes, employeesRes, notificationsRes] = await Promise.allSettled([
      getDashboardStats(),
      getEmployees(),
      getNotifications(),
    ]);

    if (!isMountedRef.current) return;

    if (statsRes.status === "fulfilled" && statsRes.value?.data) {
      setStats(statsRes.value.data);
    } else {
      setStats(null);
      setStatsError("Unable to load dashboard statistics. Please try again.");
    }

    if (employeesRes.status === "fulfilled") {
      const list = Array.isArray(employeesRes.value?.data)
        ? employeesRes.value.data
        : [];
      setEmployees(list);
    } else {
      setEmployees(null);
      setEmployeesError("Unable to load department distribution.");
    }

    if (notificationsRes.status === "fulfilled") {
      const list = Array.isArray(notificationsRes.value?.data)
        ? notificationsRes.value.data
        : [];
      setNotifications(list);
    } else {
      setNotifications(null);
      setNotificationsError("Unable to load overdue checkout alerts.");
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadDashboard();
    }, 0);
    return () => {
      clearTimeout(timer);
    };
  }, [loadDashboard]);

  const departmentDistribution = useMemo(() => {
    if (!employees) return [];
    const activeOnly = employees.filter((emp) => emp.status === "ACTIVE");
    const counts = new Map<string, number>();
    for (const emp of activeOnly) {
      const dept = emp.department_name?.trim() || "Unassigned";
      counts.set(dept, (counts.get(dept) || 0) + 1);
    }
    const totalActive = activeOnly.length;
    return Array.from(counts.entries())
      .map(([department, count]) => ({
        department,
        count,
        percentage: totalActive > 0 ? Math.round((count / totalActive) * 100) : 0,
      }))
      .sort((a, b) => b.count - a.count || a.department.localeCompare(b.department));
  }, [employees]);

  const chartData = useMemo(
    () => buildSevenDayChartData(stats?.attendanceTrend),
    [stats],
  );

  const showEmptyTrendNotice = shouldShowSevenDayEmptyMessage({
    loading,
    statsError,
    stats,
    chartData,
  });

  const headerActions = (
    <>
      <Button
        variant="contained"
        color="primary"
        size="small"
        startIcon={<AddIcon fontSize="small" />}
        onClick={() => navigate("/employees/add")}
      >
        Add Employee
      </Button>
      <Button
        variant="contained"
        color="secondary"
        size="small"
        startIcon={<CalculateIcon fontSize="small" />}
        onClick={() => navigate("/payroll")}
      >
        Generate Payroll
      </Button>
      <Button
        variant="outlined"
        color="primary"
        size="small"
        startIcon={<AccessTimeIcon fontSize="small" />}
        onClick={() => navigate("/attendance")}
      >
        Attendance Log
      </Button>
      <Button
        variant="outlined"
        color="primary"
        size="small"
        startIcon={<BadgeIcon fontSize="small" />}
        onClick={() => navigate("/employees")}
      >
        Employee Directory
      </Button>
    </>
  );

  if (loading && !stats && !statsError) {
    return (
      <AdminLayout>
        <PageHeader
          title="Dashboard"
          subtitle="Daily hospital workforce & attendance overview"
          actions={headerActions}
        />
        <Box
          sx={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            minHeight: "320px",
            gap: 1.5,
          }}
        >
          <CircularProgress size={32} color="primary" />
          <Typography variant="body2" color="text.secondary">
            Loading dashboard...
          </Typography>
        </Box>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout>
      <PageHeader
        title="Dashboard"
        subtitle="Daily hospital workforce & attendance overview"
        actions={headerActions}
      />

      {statsError && (
        <Alert
          severity="error"
          sx={{ mb: 3 }}
          action={
            <Button
              color="inherit"
              size="small"
              startIcon={<RefreshIcon fontSize="small" />}
              onClick={() => void loadDashboard()}
            >
              Retry
            </Button>
          }
        >
          {statsError}
        </Alert>
      )}

      {stats && (
        <Box sx={{ display: "flex", flexDirection: "column", gap: 3 }}>
          {/* Primary KPI Cards */}
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: {
                xs: "1fr",
                sm: "1fr 1fr",
                lg: "repeat(4, 1fr)",
              },
              gap: 2.5,
            }}
          >
            <StatCard
              label="Active Employees"
              value={stats.activeEmployees}
              accentColor="#123B50"
              icon={<PeopleIcon />}
            />
            <StatCard
              label="Present Today"
              value={stats.presentToday}
              accentColor="#087F75"
              helperText={`${stats.attendancePercentage}% attendance`}
              icon={<EventAvailableIcon />}
            />
            <StatCard
              label="Absent Today"
              value={stats.absentToday}
              accentColor="#DC2626"
              helperText="Confirmed absent records"
              icon={<EventBusyIcon />}
            />
            <StatCard
              label="Missing Checkouts"
              value={stats.missingCheckoutToday}
              accentColor="#B45309"
              helperText={
                notifications !== null
                  ? `${notifications.length} overdue notification${notifications.length === 1 ? "" : "s"}`
                  : "Open check-ins today"
              }
              icon={<WarningAmberRoundedIcon />}
            />
          </Box>

          {/* Secondary Attendance Summary */}
          <SectionCard
            title="Today's Attendance Breakdown"
            subtitle="Active employees not yet marked or in other attendance states"
          >
            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: {
                  xs: "1fr 1fr",
                  md: "repeat(4, 1fr)",
                },
                gap: 2,
              }}
            >
              {[
                {
                  label: "Not Marked Yet",
                  value: stats.notMarkedYet,
                  icon: <HourglassEmptyIcon fontSize="small" />,
                },
                {
                  label: "Half Day",
                  value: stats.halfDayToday,
                  icon: <ScheduleIcon fontSize="small" />,
                },
                {
                  label: "Paid Leave",
                  value: stats.paidLeaveToday,
                  icon: <BeachAccessIcon fontSize="small" />,
                },
                {
                  label: "Unmarked",
                  value: stats.unmarkedToday,
                  icon: <InfoOutlinedIcon fontSize="small" />,
                },
              ].map((item) => (
                <Box
                  key={item.label}
                  sx={{
                    p: 1.75,
                    borderRadius: 2,
                    backgroundColor: "#F8FAFC",
                    border: "1px solid #E2E8F0",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 1.5,
                  }}
                >
                  <Box>
                    <Typography variant="caption" sx={{ color: "text.secondary", fontWeight: 600 }}>
                      {item.label}
                    </Typography>
                    <Typography variant="h6" sx={{ fontWeight: 700, color: "text.primary", mt: 0.25 }}>
                      {item.value}
                    </Typography>
                  </Box>
                  <Box sx={{ color: "#5A6B7B", display: "flex", alignItems: "center" }}>
                    {item.icon}
                  </Box>
                </Box>
              ))}
            </Box>
          </SectionCard>

          {/* Main Content: 7-Day Trend + Department Distribution */}
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: {
                xs: "1fr",
                lg: "7fr 5fr",
              },
              gap: 2.5,
              alignItems: "stretch",
            }}
          >
            <SectionCard
              title="Seven-Day Attendance Overview"
              subtitle="Daily attendance counts (Asia/Kolkata)"
            >
              {chartData.length === 0 ? (
                <Box
                  sx={{
                    height: 280,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Typography variant="body2" color="text.secondary">
                    No attendance trend data available for the last 7 days.
                  </Typography>
                </Box>
              ) : (
                <Box sx={{ width: "100%", minWidth: 0 }}>
                  <Box sx={{ width: "100%", height: 290, minWidth: 0 }}>
                    <ResponsiveContainer
                      width="100%"
                      height={290}
                      minWidth={0}
                      initialDimension={{ width: 520, height: 290 }}
                    >
                      <BarChart
                        data={chartData}
                        margin={{ top: 12, right: 16, left: -12, bottom: 4 }}
                        barGap={4}
                      >
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                        <XAxis
                          dataKey="date"
                          axisLine={false}
                          tickLine={false}
                          tick={{ fill: "#5A6B7B", fontSize: 12 }}
                        />
                        <YAxis
                          allowDecimals={false}
                          axisLine={false}
                          tickLine={false}
                          tick={{ fill: "#5A6B7B", fontSize: 12 }}
                        />
                        <Tooltip
                          cursor={{ fill: "rgba(18, 59, 80, 0.04)" }}
                          contentStyle={{
                            borderRadius: 8,
                            border: "1px solid #E2E8F0",
                            boxShadow: "0 4px 12px rgba(18, 59, 80, 0.08)",
                          }}
                        />
                        <Legend verticalAlign="top" align="right" iconType="square" />
                        <Bar dataKey="Present" fill="#087F75" radius={[4, 4, 0, 0]} maxBarSize={28} />
                        <Bar dataKey="Half Day" fill="#123B50" radius={[4, 4, 0, 0]} maxBarSize={28} />
                        <Bar dataKey="Absent" fill="#DC2626" radius={[4, 4, 0, 0]} maxBarSize={28} />
                      </BarChart>
                    </ResponsiveContainer>
                  </Box>
                  {showEmptyTrendNotice && (
                    <Typography
                      variant="body2"
                      color="text.secondary"
                      sx={{ mt: 1, textAlign: "center", fontSize: "0.8125rem" }}
                    >
                      No marked attendance records in the last 7 days.
                    </Typography>
                  )}
                </Box>
              )}
            </SectionCard>

            <SectionCard
              title="Department Distribution"
              subtitle="Active employees by department"
            >
              {employeesError ? (
                <Alert severity="warning">{employeesError}</Alert>
              ) : departmentDistribution.length === 0 ? (
                <Box
                  sx={{
                    py: 6,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Typography variant="body2" color="text.secondary">
                    No active employees found.
                  </Typography>
                </Box>
              ) : (
                <Box sx={{ display: "flex", flexDirection: "column", gap: 1.75 }}>
                  {departmentDistribution.map((dept) => (
                    <Box key={dept.department}>
                      <Box
                        sx={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          mb: 0.5,
                        }}
                      >
                        <Typography variant="body2" sx={{ fontWeight: 600, color: "text.primary" }}>
                          {dept.department}
                        </Typography>
                        <Typography variant="caption" sx={{ color: "text.secondary", fontWeight: 600 }}>
                          {dept.count} ({dept.percentage}%)
                        </Typography>
                      </Box>
                      <LinearProgress
                        variant="determinate"
                        value={dept.percentage}
                        sx={{
                          height: 8,
                          borderRadius: 4,
                          backgroundColor: "#E2E8F0",
                          "& .MuiLinearProgress-bar": {
                            borderRadius: 4,
                            backgroundColor: "#087F75",
                          },
                        }}
                      />
                    </Box>
                  ))}
                </Box>
              )}
            </SectionCard>
          </Box>

          {/* Bottom Content: Attention Needed */}
          <SectionCard
            title="Attention Needed"
            subtitle="Overdue missing-checkout alerts"
            actions={
              <Button size="small" variant="outlined" onClick={() => navigate("/attendance")}>
                View Attendance
              </Button>
            }
          >
            {notificationsError ? (
              <Alert severity="warning">{notificationsError}</Alert>
            ) : !notifications || notifications.length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
                No overdue missing-checkout alerts.
              </Typography>
            ) : (
              <Box sx={{ display: "flex", flexDirection: "column", gap: 1.25 }}>
                {notifications.map((item) => (
                  <ButtonBase
                    key={item.id}
                    onClick={() => navigate("/attendance")}
                    sx={{
                      width: "100%",
                      textAlign: "left",
                      p: 1.75,
                      borderRadius: 2,
                      border: "1px solid #E2E8F0",
                      backgroundColor: "#FFFFFF",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: { xs: "flex-start", sm: "center" },
                      flexDirection: { xs: "column", sm: "row" },
                      gap: 1.5,
                      cursor: "pointer",
                      transition: "background-color 0.15s ease, border-color 0.15s ease",
                      "&:hover": {
                        backgroundColor: "#F8FAFC",
                        borderColor: "#CBD5E1",
                      },
                      "&:focus-visible": {
                        outline: "2px solid #123B50",
                        outlineOffset: 2,
                      },
                    }}
                  >
                    <Box>
                      <Typography variant="body2" sx={{ fontWeight: 600, color: "text.primary" }}>
                        {item.employeeName}{" "}
                        <Typography component="span" variant="caption" color="text.secondary">
                          ({item.employeeCode})
                        </Typography>
                      </Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.25 }}>
                        Date: {item.attendanceDate} · Shift: {item.shiftName || "—"} · Expected Checkout:{" "}
                        {formatIstTimestamp(item.expectedCheckout)}
                      </Typography>
                      {item.message && (
                        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.25 }}>
                          {item.message}
                        </Typography>
                      )}
                    </Box>
                    <StatusChip
                      label={item.priority ? item.priority.toUpperCase() : "MISSING CHECKOUT"}
                      tone="warning"
                    />
                  </ButtonBase>
                ))}
              </Box>
            )}
          </SectionCard>
        </Box>
      )}
    </AdminLayout>
  );
};

export default Dashboard;
