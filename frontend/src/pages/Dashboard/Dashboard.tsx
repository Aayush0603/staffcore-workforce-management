import { useEffect, useState } from "react";

import {
  Box,
  Paper,
  Typography,
  Button,
} from "@mui/material";

import PeopleIcon from "@mui/icons-material/People";
import EventAvailableIcon from "@mui/icons-material/EventAvailable";
import EventBusyIcon from "@mui/icons-material/EventBusy";
import AddIcon from "@mui/icons-material/Add";
import CalculateIcon from "@mui/icons-material/Calculate";

import { useNavigate } from "react-router-dom";

import { getDashboardStats } from "../../services/dashboardService";

import AdminLayout from "../../layouts/AdminLayout/AdminLayout";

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

interface AttendanceTrend {
  date: string;
  present: number;
  halfDay: number;
  absent: number;
}

interface DashboardStats {
  totalEmployees: number;
  activeEmployees: number;
  presentToday: number;
  absentToday: number;
  attendancePercentage: number;
  monthlyPayroll: number;
  attendanceTrend: AttendanceTrend[];
}

const Dashboard = () => {
  const [stats, setStats] =
    useState<DashboardStats | null>(null);

  const navigate = useNavigate();

  useEffect(() => {
    const fetchStats = async () => {
      try {
        const response =
          await getDashboardStats();

        setStats(response.data);
      } catch (error) {
        console.error(
          "Failed to fetch dashboard stats:",
          error
        );
      }
    };

    fetchStats();
  }, []);

  if (!stats) {
    return (
      <AdminLayout>
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            minHeight: "300px",
          }}
        >
          <Typography
            variant="body1"
            color="text.secondary"
          >
            Loading dashboard...
          </Typography>
        </Box>
      </AdminLayout>
    );
  }

  /*
   * Format database date into a readable
   * dashboard date.
   *
   * Example:
   * 2026-08-21 → 21 Aug
   */
  const formatChartDate = (
    date: string
  ) => {
    const parsedDate = new Date(
      `${date}T00:00:00`
    );

    return parsedDate.toLocaleDateString(
      "en-IN",
      {
        day: "2-digit",
        month: "short",
      }
    );
  };

  const chartData =
    stats.attendanceTrend.map(
      (item) => ({
        date: formatChartDate(
          item.date
        ),
        Present: item.present,
        "Half Day": item.halfDay,
        Absent: item.absent,
      })
    );

  /*
   * Dashboard cards
   */
  const cards = [
    {
      title: "TOTAL EMPLOYEES",
      value: stats.totalEmployees,
      icon: (
        <PeopleIcon
          sx={{
            color: "#ffffff",
            fontSize: 20,
          }}
        />
      ),
    },
    {
      title: "TOTAL PRESENT TODAY",
      value: stats.presentToday,
      icon: (
        <EventAvailableIcon
          sx={{
            color: "#ffffff",
            fontSize: 20,
          }}
        />
      ),
    },
    {
      title: "TOTAL ABSENT TODAY",
      value: stats.absentToday,
      icon: (
        <EventBusyIcon
          sx={{
            color: "#ffffff",
            fontSize: 20,
          }}
        />
      ),
    },
  ];

  return (
    <AdminLayout>
      <Box
        sx={{
          display: "flex",
          flexDirection: "column",
          width: "100%",
          minHeight: 0,
        }}
      >
        {/* =====================================================
            KPI CARDS
        ===================================================== */}

        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: {
              xs: "1fr",
              sm: "1fr 1fr",
              lg: "repeat(3, 1fr)",
            },
            gap: 2.5,
            mb: 2,
          }}
        >
          {cards.map((card) => (
            <Paper
              key={card.title}
              elevation={0}
              sx={{
                p: 2.5,
                borderRadius: 3,
                backgroundColor:
                  "rgba(255, 255, 255, 0.45)",
                backdropFilter:
                  "blur(12px)",
                border:
                  "1px solid rgba(255, 255, 255, 0.6)",
                boxShadow:
                  "0 4px 24px rgba(0,0,0,0.05)",
                display: "flex",
                flexDirection: "column",
                position: "relative",
              }}
            >
              <Typography
                variant="overline"
                sx={{
                  fontWeight: 700,
                  color: "#4b5563",
                  mb: 0,
                  letterSpacing: "0.5px",
                  lineHeight: 1.5,
                }}
              >
                {card.title}
              </Typography>

              <Typography
                variant="h4"
                sx={{
                  fontWeight: 700,
                  color: "#111827",
                }}
              >
                {card.value}
              </Typography>

              <Box
                sx={{
                  position: "absolute",
                  top: 16,
                  right: 16,
                  backgroundColor: "#115e59",
                  borderRadius: 2,
                  p: 0.8,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {card.icon}
              </Box>
            </Paper>
          ))}
        </Box>

        {/* =====================================================
            QUICK ACTIONS
        ===================================================== */}

        <Box sx={{ mb: 2 }}>
          <Typography
            variant="subtitle1"
            sx={{
              fontWeight: 700,
              mb: 1,
              color: "#111827",
            }}
          >
            Quick Actions
          </Typography>

          <Box
            sx={{
              display: "flex",
              gap: 1.5,
              flexWrap: "wrap",
            }}
          >
            <Button
              variant="outlined"
              startIcon={
                <AddIcon fontSize="small" />
              }
              onClick={() =>
                navigate("/employees")
              }
              sx={{
                backgroundColor:
                  "rgba(17, 94, 89, 0.85)",
                backdropFilter:
                  "blur(8px)",
                border:
                  "1px solid rgba(17, 94, 89, 0.3)",
                color: "#ffffff",
                borderRadius: 2,
                px: 2.5,
                py: 1.2,
                fontSize: "0.85rem",
                textTransform: "none",
                fontWeight: 600,
                boxShadow:
                  "0 4px 12px rgba(17, 94, 89, 0.2)",
                "&:hover": {
                  backgroundColor:
                    "rgba(17, 94, 89, 0.95)",
                  borderColor:
                    "rgba(17, 94, 89, 0.5)",
                  boxShadow:
                    "0 6px 16px rgba(17, 94, 89, 0.3)",
                },
              }}
            >
              Add New Employee
            </Button>

            <Button
              variant="outlined"
              startIcon={
                <CalculateIcon fontSize="small" />
              }
              onClick={() =>
                navigate("/payroll")
              }
              sx={{
                backgroundColor:
                  "rgba(17, 94, 89, 0.85)",
                backdropFilter:
                  "blur(8px)",
                border:
                  "1px solid rgba(17, 94, 89, 0.3)",
                color: "#ffffff",
                borderRadius: 2,
                px: 2.5,
                py: 1.2,
                fontSize: "0.85rem",
                textTransform: "none",
                fontWeight: 600,
                boxShadow:
                  "0 4px 12px rgba(17, 94, 89, 0.2)",
                "&:hover": {
                  backgroundColor:
                    "rgba(17, 94, 89, 0.95)",
                  borderColor:
                    "rgba(17, 94, 89, 0.5)",
                  boxShadow:
                    "0 6px 16px rgba(17, 94, 89, 0.3)",
                },
              }}
            >
              Generate Payroll
            </Button>
          </Box>
        </Box>

        {/* =====================================================
            DAILY ATTENDANCE
        ===================================================== */}

        <Paper
          elevation={0}
          sx={{
            p: 2.5,
            borderRadius: 3,
            backgroundColor:
              "rgba(255, 255, 255, 0.45)",
            backdropFilter:
              "blur(12px)",
            border:
              "1px solid rgba(255, 255, 255, 0.6)",
            boxShadow:
              "0 4px 24px rgba(0,0,0,0.05)",
            position: "relative",
            display: "flex",
            flexDirection: "column",
            minHeight: 420,
          }}
        >
          <Typography
            variant="subtitle2"
            sx={{
              fontWeight: 700,
              mb: 1.5,
              color: "#111827",
              flexShrink: 0,
            }}
          >
            Daily Attendance
          </Typography>

          <Typography
            variant="body2"
            sx={{
              color: "#6b7280",
              mb: 2,
            }}
          >
            Attendance for the last 7 days
          </Typography>

          <Box
            sx={{
              width: "100%",
              flexGrow: 1,
              minHeight: 320,
            }}
          >
            <ResponsiveContainer
              width="100%"
              height="100%"
            >
              <BarChart
                data={chartData}
                margin={{
                  top: 20,
                  right: 20,
                  left: 0,
                  bottom: 10,
                }}
                barGap={4}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="#e5e7eb"
                />

                <XAxis
                  dataKey="date"
                  axisLine={false}
                  tickLine={false}
                  tick={{
                    fill: "#6b7280",
                    fontSize: 13,
                  }}
                  dy={10}
                />

                <YAxis
                  allowDecimals={false}
                  axisLine={false}
                  tickLine={false}
                  tick={{
                    fill: "#6b7280",
                    fontSize: 13,
                  }}
                  dx={-10}
                />

                <Tooltip
                  cursor={{
                    fill: "rgba(0,0,0,0.05)",
                  }}
                  contentStyle={{
                    borderRadius: 8,
                    border:
                      "1px solid #e5e7eb",
                    boxShadow:
                      "0 4px 12px rgba(0,0,0,0.1)",
                  }}
                />

                <Legend
                  verticalAlign="top"
                  align="right"
                  iconType="square"
                  wrapperStyle={{
                    top: -45,
                    right: 0,
                  }}
                />

                <Bar
                  dataKey="Present"
                  fill="#115e59"
                  radius={[
                    4,
                    4,
                    0,
                    0,
                  ]}
                  maxBarSize={35}
                />

                <Bar
                  dataKey="Half Day"
                  fill="#0d9488"
                  radius={[
                    4,
                    4,
                    0,
                    0,
                  ]}
                  maxBarSize={35}
                />

                <Bar
                  dataKey="Absent"
                  fill="#86efac"
                  radius={[
                    4,
                    4,
                    0,
                    0,
                  ]}
                  maxBarSize={35}
                />
              </BarChart>
            </ResponsiveContainer>
          </Box>
        </Paper>
      </Box>
    </AdminLayout>
  );
};

export default Dashboard;