import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import * as XLSX from "xlsx";
import { saveAs } from "file-saver";

import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  InputAdornment,
  Menu,
  MenuItem,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";

import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

import AccessTimeOutlinedIcon from "@mui/icons-material/AccessTimeOutlined";
import ArrowDropDownIcon from "@mui/icons-material/ArrowDropDown";
import CheckCircleOutlineOutlinedIcon from "@mui/icons-material/CheckCircleOutlineOutlined";
import DownloadOutlinedIcon from "@mui/icons-material/DownloadOutlined";
import EventBusyOutlinedIcon from "@mui/icons-material/EventBusyOutlined";
import GroupOutlinedIcon from "@mui/icons-material/GroupOutlined";
import SearchIcon from "@mui/icons-material/Search";

import AdminLayout from "../../layouts/AdminLayout/AdminLayout";
import { PageHeader } from "../../components/common/PageHeader";
import { SectionCard } from "../../components/common/SectionCard";
import { StatCard } from "../../components/common/StatCard";
import { getMonthlyAttendance } from "../../services/attendanceService";

interface AttendanceRow {
  id: number | null;
  employee_code: string;
  full_name: string;
  designation: string;
  attendance_date: string;
  status: string;
  check_in: string | null;
  check_out: string | null;
  total_hours: number | string;
  overtime_hours: number | string;
  fine_minutes: number | string;
  remarks: string | null;
}

interface Employee {
  employee_code: string;
  full_name: string;
  designation: string;
}

interface EmployeeSummary {
  totalHours: number;
  present: number;
  absent: number;
  halfDay: number;
  paidLeave: number;
  unmarked: number;
  missingCheckout: number;
  overtime: number;
  fine: number;
}

type DayAttendance = {
  code: string;
  status: string | null;
};

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const STATUS_LEGEND = [
  {
    code: "P",
    label: "P = Present",
    color: "#15803D",
    backgroundColor: "#ECFDF5",
    borderColor: "#A7F3D0",
  },
  {
    code: "A",
    label: "A = Absent",
    color: "#B91C1C",
    backgroundColor: "#FEF2F2",
    borderColor: "#FECACA",
  },
  {
    code: "HD",
    label: "HD = Half Day",
    color: "#C2410C",
    backgroundColor: "#FFF7ED",
    borderColor: "#FED7AA",
  },
  {
    code: "PL",
    label: "PL = Paid Leave",
    color: "#1D4ED8",
    backgroundColor: "#EFF6FF",
    borderColor: "#BFDBFE",
  },
  {
    code: "UM",
    label: "UM = Unmarked",
    color: "#475569",
    backgroundColor: "#F1F5F9",
    borderColor: "#CBD5E1",
  },
  {
    code: "MC",
    label: "MC = Missing Checkout",
    color: "#B91C1C",
    backgroundColor: "#FEF2F2",
    borderColor: "#FCA5A5",
  },
] as const;

const STICKY_COL_WIDTHS = {
  sr: 56,
  code: 112,
  name: 196,
  type: 148,
} as const;

const STICKY_COL_LEFT = {
  sr: 0,
  code: STICKY_COL_WIDTHS.sr,
  name: STICKY_COL_WIDTHS.sr + STICKY_COL_WIDTHS.code,
  type:
    STICKY_COL_WIDTHS.sr + STICKY_COL_WIDTHS.code + STICKY_COL_WIDTHS.name,
} as const;

const getErrorMessage = (error: unknown, fallback: string): string => {
  const err = error as {
    response?: {
      data?: {
        message?: string;
      };
    };
  };
  return err?.response?.data?.message || fallback;
};

const getDayCellStyle = (status: string | null) => {
  switch (status) {
    case "PRESENT":
      return {
        color: "#15803D",
        backgroundColor: "#F0FDF4",
      };

    case "ABSENT":
      return {
        color: "#DC2626",
        backgroundColor: "#FEF2F2",
      };

    case "HALF_DAY":
      return {
        color: "#C2410C",
        backgroundColor: "#FFF7ED",
      };

    case "PAID_LEAVE":
      return {
        color: "#1D4ED8",
        backgroundColor: "#EFF6FF",
      };

    case "UNMARKED":
    case "FUTURE":
      return {
        color: "#64748B",
        backgroundColor: "#F8FAFC",
      };

    case "MISSING_CHECKOUT":
      return {
        color: "#B91C1C",
        backgroundColor: "#FEF2F2",
      };

    default:
      return {
        color: "#94A3B8",
        backgroundColor: "transparent",
      };
  }
};

const MonthlyAttendance = () => {
  const currentDate = new Date();
  const currentYear = currentDate.getFullYear();

  const [month, setMonth] = useState(currentDate.getMonth() + 1);
  const [year, setYear] = useState(currentYear);
  const [search, setSearch] = useState("");

  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState("");
  const [attendance, setAttendance] = useState<AttendanceRow[]>([]);
  const [reloadCount, setReloadCount] = useState(0);
  const [exporting, setExporting] = useState<"excel" | "pdf" | null>(null);

  const [anchorEl, setAnchorEl] = useState<null | HTMLElement>(null);
  const openMenu = Boolean(anchorEl);

  const requestIdRef = useRef(0);

  const yearOptions = useMemo(() => {
    const startYear = Math.min(2020, currentYear - 5);
    const endYear = currentYear + 2;
    const years: number[] = [];
    for (let y = endYear; y >= startYear; y--) {
      years.push(y);
    }
    if (!years.includes(year)) {
      years.push(year);
      years.sort((a, b) => b - a);
    }
    return years;
  }, [currentYear, year]);

  useEffect(() => {
    const requestId = ++requestIdRef.current;

    const runFetch = async () => {
      try {
        const response = await getMonthlyAttendance(month, year);
        if (requestId !== requestIdRef.current) return;

        setAttendance(response.data || []);
        setFetchError("");
      } catch (error) {
        if (requestId !== requestIdRef.current) return;

        console.error("Failed to fetch monthly attendance:", error);
        setAttendance([]);
        setFetchError(
          getErrorMessage(
            error,
            "Failed to load monthly attendance records. Please try again."
          )
        );
      } finally {
        if (requestId === requestIdRef.current) {
          setLoading(false);
        }
      }
    };

    void runFetch();

    return () => {
      requestIdRef.current += 1;
    };
  }, [month, year, reloadCount]);

  const handleMonthChange = (newMonth: number) => {
    setLoading(true);
    setFetchError("");
    setMonth(newMonth);
  };

  const handleYearChange = (newYear: number) => {
    setLoading(true);
    setFetchError("");
    setYear(newYear);
  };

  const handleRetry = () => {
    setLoading(true);
    setFetchError("");
    setReloadCount((prev) => prev + 1);
  };

  const daysInMonth = new Date(year, month, 0).getDate();

  const employees = useMemo<Employee[]>(() => {
    return Array.from(
      new Map(
        attendance.map((item) => [
          item.employee_code,
          {
            employee_code: item.employee_code,
            full_name: item.full_name,
            designation: item.designation,
          },
        ])
      ).values()
    );
  }, [attendance]);

  const filteredEmployees = useMemo<Employee[]>(() => {
    const searchValue = search.trim().toLowerCase();
    if (!searchValue) {
      return employees;
    }

    return employees.filter(
      (employee) =>
        employee.employee_code?.toLowerCase().includes(searchValue) ||
        employee.full_name?.toLowerCase().includes(searchValue) ||
        employee.designation?.toLowerCase().includes(searchValue)
    );
  }, [employees, search]);

  const attendanceMap = useMemo(() => {
    const map = new Map<string, AttendanceRow>();

    attendance.forEach((item) => {
      const date = item.attendance_date.split("T")[0];
      map.set(`${item.employee_code}_${date}`, item);
    });

    return map;
  }, [attendance]);

  const recordsByEmployee = useMemo(() => {
    const map = new Map<string, AttendanceRow[]>();
    attendance.forEach((item) => {
      const existing = map.get(item.employee_code);
      if (existing) {
        existing.push(item);
      } else {
        map.set(item.employee_code, [item]);
      }
    });
    return map;
  }, [attendance]);

  const getDateKey = useCallback(
    (day: number) => {
      return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(
        2,
        "0"
      )}`;
    },
    [month, year]
  );

  const getDayAttendance = useCallback(
    (employeeCode: string, day: number): DayAttendance => {
      const record = attendanceMap.get(`${employeeCode}_${getDateKey(day)}`);

      if (!record) {
        return {
          code: "UM",
          status: "UNMARKED",
        };
      }

      /*
       * Check-in exists but checkout is missing.
       *
       * This takes priority over the stored status
       * because the actual attendance situation is
       * more important for the monthly display.
       */
      if (record.check_in && !record.check_out) {
        return {
          code: "MC",
          status: "MISSING_CHECKOUT",
        };
      }

      switch (record.status) {
        case "PRESENT":
          return {
            code: "P",
            status: "PRESENT",
          };

        case "ABSENT":
          return {
            code: "A",
            status: "ABSENT",
          };

        case "HALF_DAY":
          return {
            code: "HD",
            status: "HALF_DAY",
          };

        case "PAID_LEAVE":
          return {
            code: "PL",
            status: "PAID_LEAVE",
          };

        case "UNMARKED":
          return {
            code: "UM",
            status: "UNMARKED",
          };

        /*
         * Future dates are displayed as UM.
         *
         * The backend uses FUTURE internally so that
         * future dates are not treated as ABSENT.
         */
        case "FUTURE":
          return {
            code: "UM",
            status: "FUTURE",
          };

        default:
          return {
            code: "UM",
            status: record.status,
          };
      }
    },
    [attendanceMap, getDateKey]
  );

  const getEmployeeRecords = useCallback(
    (employeeCode: string) => {
      return recordsByEmployee.get(employeeCode) || [];
    },
    [recordsByEmployee]
  );

  const getEmployeeSummary = useCallback(
    (employeeCode: string): EmployeeSummary => {
      const records = getEmployeeRecords(employeeCode);

      return {
        totalHours: records.reduce(
          (sum, item) => sum + Number(item.total_hours || 0),
          0
        ),

        present: records.filter((item) => item.status === "PRESENT").length,

        absent: records.filter((item) => item.status === "ABSENT").length,

        halfDay: records.filter((item) => item.status === "HALF_DAY").length,

        paidLeave: records.filter((item) => item.status === "PAID_LEAVE")
          .length,

        /*
         * FUTURE dates are counted as UM
         * until the actual date arrives.
         *
         * Example:
         * Today = Aug 22
         * Aug 23-31 = FUTURE
         * Therefore those 9 days are included in UM.
         */
        unmarked: records.filter(
          (item) => item.status === "UNMARKED" || item.status === "FUTURE"
        ).length,

        /*
         * Missing checkout is counted separately.
         */
        missingCheckout: records.filter(
          (item) =>
            item.status === "MISSING_CHECKOUT" ||
            (Boolean(item.check_in) && !item.check_out)
        ).length,

        overtime: records.reduce(
          (sum, item) => sum + Number(item.overtime_hours || 0),
          0
        ),

        fine: records.reduce(
          (sum, item) => sum + Number(item.fine_minutes || 0),
          0
        ),
      };
    },
    [getEmployeeRecords]
  );

  const monthlyTotals = useMemo(() => {
    return employees.reduce(
      (acc, employee) => {
        const s = getEmployeeSummary(employee.employee_code);
        acc.totalHours += s.totalHours;
        acc.present += s.present;
        acc.absent += s.absent;
        acc.halfDay += s.halfDay;
        acc.paidLeave += s.paidLeave;
        acc.missingCheckout += s.missingCheckout;
        acc.overtime += s.overtime;
        acc.fine += s.fine;
        return acc;
      },
      {
        totalHours: 0,
        present: 0,
        absent: 0,
        halfDay: 0,
        paidLeave: 0,
        missingCheckout: 0,
        overtime: 0,
        fine: 0,
      }
    );
  }, [employees, getEmployeeSummary]);

  const handleMenuOpen = (event: React.MouseEvent<HTMLButtonElement>) => {
    setAnchorEl(event.currentTarget);
  };

  const handleMenuClose = () => {
    setAnchorEl(null);
  };

  const exportToExcel = () => {
    setExporting("excel");
    handleMenuClose();

    window.setTimeout(() => {
      try {
        const excelData = employees.map((employee, index) => {
          const summary = getEmployeeSummary(employee.employee_code);

          const row: Record<string, string | number> = {};

          row["Sr"] = index + 1;
          row["Staff Code"] = employee.employee_code;
          row["Staff Name"] = employee.full_name;
          row["Staff Type"] = employee.designation;

          for (let day = 1; day <= daysInMonth; day++) {
            row[String(day).padStart(2, "0")] = getDayAttendance(
              employee.employee_code,
              day
            ).code;
          }

          row["Total Hours"] = Number(summary.totalHours.toFixed(2));
          row["Present"] = summary.present;
          row["Absent"] = summary.absent;
          row["Half Day"] = summary.halfDay;
          row["Paid Leave"] = summary.paidLeave;
          row["Unmarked"] = summary.unmarked;
          row["Missing Checkout"] = summary.missingCheckout;
          row["OT Hours"] = Number(summary.overtime.toFixed(2));
          row["Fine Minutes"] = summary.fine;
          row["Remarks"] = getEmployeeRecords(employee.employee_code)
            .map((item) => item.remarks || "")
            .filter(Boolean)
            .join(", ");

          return row;
        });

        const headers = [
          "Sr",
          "Staff Code",
          "Staff Name",
          "Staff Type",
          ...Array.from({ length: daysInMonth }, (_, i) =>
            String(i + 1).padStart(2, "0")
          ),
          "Total Hours",
          "Present",
          "Absent",
          "Half Day",
          "Paid Leave",
          "Unmarked",
          "Missing Checkout",
          "OT Hours",
          "Fine Minutes",
          "Remarks",
        ];

        const worksheet = XLSX.utils.json_to_sheet(excelData, {
          header: headers,
        });

        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "Attendance");

        const excelBuffer = XLSX.write(workbook, {
          bookType: "xlsx",
          type: "array",
        });

        const fileData = new Blob([excelBuffer], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        });

        saveAs(fileData, `Attendance_${month}_${year}.xlsx`);
      } finally {
        setExporting(null);
      }
    }, 0);
  };

  const exportToPDF = () => {
    setExporting("pdf");
    handleMenuClose();

    window.setTimeout(() => {
      try {
        const doc = new jsPDF("landscape");

        doc.setFontSize(16);
        doc.text("Hospital Attendance Report", 14, 15);

        doc.setFontSize(10);
        doc.text(`Month: ${MONTHS[month - 1]} ${year}`, 14, 22);

        const tableData = employees.map((employee, index) => {
          const summary = getEmployeeSummary(employee.employee_code);

          return [
            index + 1,
            employee.employee_code,
            employee.full_name,
            employee.designation,
            summary.present,
            summary.absent,
            summary.halfDay,
            summary.paidLeave,
            summary.unmarked,
            summary.missingCheckout,
            summary.overtime.toFixed(2),
            summary.fine,
          ];
        });

        autoTable(doc, {
          startY: 30,
          head: [
            [
              "Sr",
              "Code",
              "Name",
              "Type",
              "Present",
              "Absent",
              "Half Day",
              "Paid Leave",
              "Unmarked",
              "Missing Checkout",
              "OT",
              "Fine",
            ],
          ],
          body: tableData,
        });

        doc.save(`Attendance_${month}_${year}.pdf`);
      } finally {
        setExporting(null);
      }
    }, 0);
  };

  const selectedPeriodLabel = `${MONTHS[month - 1]} ${year}`;
  const isSearchFiltered = search.trim().length > 0;

  return (
    <AdminLayout>
      <PageHeader
        title="Monthly Attendance"
        subtitle="Review the monthly staff attendance register, daily status codes, and export full-month reports."
        actions={
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              gap: 1.5,
              flexWrap: "wrap",
              width: { xs: "100%", sm: "auto" },
            }}
          >
            <TextField
              select
              size="small"
              label="Month"
              value={month}
              onChange={(e) => handleMonthChange(Number(e.target.value))}
              sx={{ minWidth: { xs: "100%", sm: 150 } }}
            >
              {MONTHS.map((monthName, index) => (
                <MenuItem key={monthName} value={index + 1}>
                  {monthName}
                </MenuItem>
              ))}
            </TextField>

            <TextField
              select
              size="small"
              label="Year"
              value={year}
              onChange={(e) => handleYearChange(Number(e.target.value))}
              sx={{ minWidth: { xs: "100%", sm: 108 } }}
            >
              {yearOptions.map((y) => (
                <MenuItem key={y} value={y}>
                  {y}
                </MenuItem>
              ))}
            </TextField>

            <Button
              variant="contained"
              startIcon={
                exporting ? (
                  <CircularProgress size={16} color="inherit" />
                ) : (
                  <DownloadOutlinedIcon />
                )
              }
              endIcon={<ArrowDropDownIcon />}
              onClick={handleMenuOpen}
              disabled={
                loading ||
                Boolean(fetchError) ||
                employees.length === 0 ||
                exporting !== null
              }
              sx={{
                backgroundColor: "primary.main",
                "&:hover": {
                  backgroundColor: "secondary.main",
                },
                whiteSpace: "nowrap",
              }}
            >
              {exporting === "excel"
                ? "Exporting Excel..."
                : exporting === "pdf"
                  ? "Exporting PDF..."
                  : "Export"}
            </Button>

            <Menu
              anchorEl={anchorEl}
              open={openMenu}
              onClose={handleMenuClose}
            >
              <MenuItem onClick={exportToExcel}>Excel (.xlsx)</MenuItem>
              <MenuItem onClick={exportToPDF}>PDF (.pdf)</MenuItem>
            </Menu>
          </Box>
        }
      />

      {/* Monthly Summary Metrics */}
      {!loading && !fetchError && employees.length > 0 && (
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: {
              xs: "1fr",
              sm: "repeat(2, 1fr)",
              lg: "repeat(4, 1fr)",
            },
            gap: 2,
            mb: 3,
          }}
        >
          <StatCard
            label="Employees in Register"
            value={employees.length}
            accentColor="#123B50"
            icon={<GroupOutlinedIcon />}
            helperText={
              isSearchFiltered
                ? `${filteredEmployees.length} matching current search`
                : selectedPeriodLabel
            }
          />
          <StatCard
            label="Present Days"
            value={monthlyTotals.present}
            accentColor="#15803D"
            icon={<CheckCircleOutlineOutlinedIcon />}
            helperText={`${monthlyTotals.halfDay} half day · ${monthlyTotals.paidLeave} paid leave`}
          />
          <StatCard
            label="Absent Days"
            value={monthlyTotals.absent}
            accentColor="#B91C1C"
            icon={<EventBusyOutlinedIcon />}
            helperText={`${monthlyTotals.missingCheckout} missing checkout`}
          />
          <StatCard
            label="Total Logged Hours"
            value={monthlyTotals.totalHours.toFixed(2)}
            accentColor="#087F75"
            icon={<AccessTimeOutlinedIcon />}
            helperText={`${monthlyTotals.overtime.toFixed(2)} OT hrs · ${monthlyTotals.fine} fine min`}
          />
        </Box>
      )}

      {/* Search & Status Legend */}
      <SectionCard sx={{ mb: 3 }}>
        <Box
          sx={{
            display: "flex",
            gap: 2,
            alignItems: { xs: "stretch", sm: "center" },
            flexDirection: { xs: "column", sm: "row" },
            justifyContent: "space-between",
          }}
        >
          <TextField
            size="small"
            placeholder="Search by staff code, name, or designation..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            sx={{ flex: 1, maxWidth: { sm: 440 } }}
            slotProps={{
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon sx={{ color: "text.secondary", fontSize: 20 }} />
                  </InputAdornment>
                ),
              },
            }}
          />

          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              gap: 1.5,
              justifyContent: { xs: "space-between", sm: "flex-end" },
            }}
          >
            {!loading && !fetchError && employees.length > 0 && (
              <Typography variant="caption" sx={{ color: "text.secondary" }}>
                Showing {filteredEmployees.length} of {employees.length} staff
                {isSearchFiltered ? " (exports include all staff)" : ""}
              </Typography>
            )}

            {isSearchFiltered && (
              <Button
                variant="outlined"
                size="small"
                onClick={() => setSearch("")}
                sx={{ whiteSpace: "nowrap" }}
              >
                Clear Search
              </Button>
            )}
          </Box>
        </Box>

        {/* Status Legend */}
        <Box
          sx={{
            mt: 2,
            pt: 2,
            borderTop: "1px solid",
            borderColor: "divider",
            display: "flex",
            gap: 1,
            flexWrap: "wrap",
            alignItems: "center",
          }}
        >
          <Typography
            variant="caption"
            sx={{ color: "text.secondary", fontWeight: 600, mr: 0.5 }}
          >
            Status Legend:
          </Typography>

          {STATUS_LEGEND.map((item) => (
            <Chip
              key={item.code}
              label={item.label}
              size="small"
              sx={{
                color: item.color,
                backgroundColor: item.backgroundColor,
                border: `1px solid ${item.borderColor}`,
                fontWeight: 600,
              }}
            />
          ))}
        </Box>
      </SectionCard>

      {/* Fetch Error Banner */}
      {fetchError && (
        <Alert
          severity="error"
          sx={{ mb: 3 }}
          action={
            <Button color="inherit" size="small" onClick={handleRetry}>
              Retry
            </Button>
          }
        >
          {fetchError}
        </Alert>
      )}

      {/* Monthly Attendance Matrix */}
      <SectionCard
        title={`Attendance Matrix — ${selectedPeriodLabel}`}
        subtitle={
          !loading && !fetchError && employees.length > 0
            ? `${daysInMonth} days · Daily status codes and monthly totals`
            : undefined
        }
        noPadding
      >
        {loading ? (
          <Box
            sx={{
              py: 8,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 1.5,
            }}
          >
            <CircularProgress size={30} color="secondary" />
            <Typography variant="body2" color="text.secondary">
              Loading monthly attendance for {selectedPeriodLabel}...
            </Typography>
          </Box>
        ) : fetchError ? (
          <Box sx={{ py: 6, px: 3, textAlign: "center" }}>
            <Typography variant="body1" sx={{ fontWeight: 600, mb: 0.5 }}>
              Unable to load attendance data
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Please check your connection or try reloading {selectedPeriodLabel}.
            </Typography>
            <Button variant="outlined" size="small" onClick={handleRetry}>
              Retry
            </Button>
          </Box>
        ) : employees.length === 0 ? (
          <Box sx={{ py: 7, px: 3, textAlign: "center" }}>
            <Typography variant="body1" sx={{ fontWeight: 600, mb: 0.5 }}>
              No attendance records found
            </Typography>
            <Typography variant="body2" color="text.secondary">
              There are no attendance records available for {selectedPeriodLabel}.
            </Typography>
          </Box>
        ) : filteredEmployees.length === 0 ? (
          <Box sx={{ py: 7, px: 3, textAlign: "center" }}>
            <Typography variant="body1" sx={{ fontWeight: 600, mb: 0.5 }}>
              No matching staff members
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              No employees match &ldquo;{search.trim()}&rdquo; in{" "}
              {selectedPeriodLabel}.
            </Typography>
            <Button
              size="small"
              variant="outlined"
              onClick={() => setSearch("")}
            >
              Clear Search
            </Button>
          </Box>
        ) : (
          <TableContainer
            sx={{
              overflowX: "auto",
              maxWidth: "100%",
              maxHeight: { md: "calc(100vh - 320px)" },
              borderTop: "1px solid",
              borderColor: "divider",
            }}
          >
            <Table
              stickyHeader
              size="small"
              sx={{
                minWidth: 1400,
                borderCollapse: "separate",
                borderSpacing: 0,
              }}
            >
              <TableHead>
                <TableRow>
                  <TableCell
                    sx={{
                      position: { xs: "static", md: "sticky" },
                      left: { md: STICKY_COL_LEFT.sr },
                      backgroundColor: "#F8FAFC",
                      zIndex: { xs: 2, md: 5 },
                      width: STICKY_COL_WIDTHS.sr,
                      minWidth: STICKY_COL_WIDTHS.sr,
                      maxWidth: STICKY_COL_WIDTHS.sr,
                      boxSizing: "border-box",
                      borderRight: "1px solid #E2E8F0",
                    }}
                  >
                    Sr
                  </TableCell>

                  <TableCell
                    sx={{
                      position: { xs: "static", md: "sticky" },
                      left: { md: STICKY_COL_LEFT.code },
                      backgroundColor: "#F8FAFC",
                      zIndex: { xs: 2, md: 5 },
                      width: STICKY_COL_WIDTHS.code,
                      minWidth: STICKY_COL_WIDTHS.code,
                      maxWidth: STICKY_COL_WIDTHS.code,
                      boxSizing: "border-box",
                      borderRight: "1px solid #E2E8F0",
                    }}
                  >
                    Staff Code
                  </TableCell>

                  <TableCell
                    sx={{
                      position: { xs: "static", md: "sticky" },
                      left: { md: STICKY_COL_LEFT.name },
                      backgroundColor: "#F8FAFC",
                      zIndex: { xs: 2, md: 5 },
                      width: STICKY_COL_WIDTHS.name,
                      minWidth: STICKY_COL_WIDTHS.name,
                      maxWidth: STICKY_COL_WIDTHS.name,
                      boxSizing: "border-box",
                      borderRight: "1px solid #E2E8F0",
                    }}
                  >
                    Staff Name
                  </TableCell>

                  <TableCell
                    sx={{
                      position: { xs: "static", md: "sticky" },
                      left: { md: STICKY_COL_LEFT.type },
                      backgroundColor: "#F8FAFC",
                      zIndex: { xs: 2, md: 5 },
                      width: STICKY_COL_WIDTHS.type,
                      minWidth: STICKY_COL_WIDTHS.type,
                      maxWidth: STICKY_COL_WIDTHS.type,
                      boxSizing: "border-box",
                      borderRight: "2px solid #CBD5E1",
                    }}
                  >
                    Staff Type
                  </TableCell>

                  {Array.from({ length: daysInMonth }, (_, i) => (
                    <TableCell
                      key={i + 1}
                      align="center"
                      sx={{
                        minWidth: 44,
                        fontWeight: 700,
                        backgroundColor: "#F8FAFC",
                        px: 0.75,
                      }}
                    >
                      {i + 1}
                    </TableCell>
                  ))}

                  <TableCell
                    sx={{
                      fontWeight: 700,
                      whiteSpace: "nowrap",
                      backgroundColor: "#F8FAFC",
                      borderLeft: "2px solid #CBD5E1",
                    }}
                  >
                    Total Hrs
                  </TableCell>

                  <TableCell sx={{ fontWeight: 700, backgroundColor: "#F8FAFC" }}>
                    P
                  </TableCell>

                  <TableCell sx={{ fontWeight: 700, backgroundColor: "#F8FAFC" }}>
                    A
                  </TableCell>

                  <TableCell sx={{ fontWeight: 700, backgroundColor: "#F8FAFC" }}>
                    HD
                  </TableCell>

                  <TableCell sx={{ fontWeight: 700, backgroundColor: "#F8FAFC" }}>
                    PL
                  </TableCell>

                  <TableCell sx={{ fontWeight: 700, backgroundColor: "#F8FAFC" }}>
                    UM
                  </TableCell>

                  <TableCell
                    sx={{
                      fontWeight: 700,
                      backgroundColor: "#F8FAFC",
                      whiteSpace: "nowrap",
                    }}
                  >
                    MC
                  </TableCell>

                  <TableCell sx={{ fontWeight: 700, backgroundColor: "#F8FAFC" }}>
                    OT
                  </TableCell>

                  <TableCell sx={{ fontWeight: 700, backgroundColor: "#F8FAFC" }}>
                    Fine
                  </TableCell>
                </TableRow>
              </TableHead>

              <TableBody>
                {filteredEmployees.map((employee, index) => {
                  const summary = getEmployeeSummary(employee.employee_code);

                  return (
                    <TableRow
                      key={employee.employee_code}
                      hover
                      sx={{
                        "&:hover .sticky-col": {
                          backgroundColor: "#F8FAFC",
                        },
                      }}
                    >
                      <TableCell
                        className="sticky-col"
                        sx={{
                          position: { xs: "static", md: "sticky" },
                          left: { md: STICKY_COL_LEFT.sr },
                          backgroundColor: "#FFFFFF",
                          zIndex: { md: 3 },
                          width: STICKY_COL_WIDTHS.sr,
                          minWidth: STICKY_COL_WIDTHS.sr,
                          maxWidth: STICKY_COL_WIDTHS.sr,
                          boxSizing: "border-box",
                          borderRight: "1px solid #EEF2F6",
                          color: "text.secondary",
                        }}
                      >
                        {index + 1}
                      </TableCell>

                      <TableCell
                        className="sticky-col"
                        sx={{
                          position: { xs: "static", md: "sticky" },
                          left: { md: STICKY_COL_LEFT.code },
                          backgroundColor: "#FFFFFF",
                          zIndex: { md: 3 },
                          width: STICKY_COL_WIDTHS.code,
                          minWidth: STICKY_COL_WIDTHS.code,
                          maxWidth: STICKY_COL_WIDTHS.code,
                          boxSizing: "border-box",
                          borderRight: "1px solid #EEF2F6",
                          fontWeight: 600,
                          color: "primary.main",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {employee.employee_code}
                      </TableCell>

                      <TableCell
                        className="sticky-col"
                        sx={{
                          position: { xs: "static", md: "sticky" },
                          left: { md: STICKY_COL_LEFT.name },
                          backgroundColor: "#FFFFFF",
                          zIndex: { md: 3 },
                          width: STICKY_COL_WIDTHS.name,
                          minWidth: STICKY_COL_WIDTHS.name,
                          maxWidth: STICKY_COL_WIDTHS.name,
                          fontWeight: 500,
                          boxSizing: "border-box",
                          borderRight: "1px solid #EEF2F6",
                        }}
                      >
                        {employee.full_name}
                      </TableCell>

                      <TableCell
                        className="sticky-col"
                        sx={{
                          position: { xs: "static", md: "sticky" },
                          left: { md: STICKY_COL_LEFT.type },
                          backgroundColor: "#FFFFFF",
                          zIndex: { md: 3 },
                          width: STICKY_COL_WIDTHS.type,
                          minWidth: STICKY_COL_WIDTHS.type,
                          maxWidth: STICKY_COL_WIDTHS.type,
                          boxSizing: "border-box",
                          borderRight: "2px solid #CBD5E1",
                          color: "text.secondary",
                        }}
                      >
                        {employee.designation}
                      </TableCell>

                      {Array.from({ length: daysInMonth }, (_, i) => {
                        const day = i + 1;
                        const dateKey = getDateKey(day);
                        const dayAttendance = getDayAttendance(
                          employee.employee_code,
                          day
                        );
                        const style = getDayCellStyle(dayAttendance.status);
                        const tooltipText = `${dateKey} — ${
                          dayAttendance.status || "No attendance record"
                        }`;

                        return (
                          <Tooltip key={day} title={tooltipText} arrow>
                            <TableCell
                              align="center"
                              sx={{
                                fontWeight: 700,
                                fontSize: "0.75rem",
                                color: style.color,
                                backgroundColor: style.backgroundColor,
                                minWidth: 44,
                                px: 0.75,
                                borderBottom: "1px solid #EEF2F6",
                                borderRight: "1px solid #F1F5F9",
                              }}
                            >
                              {dayAttendance.code}
                            </TableCell>
                          </Tooltip>
                        );
                      })}

                      <TableCell
                        sx={{
                          fontWeight: 600,
                          whiteSpace: "nowrap",
                          borderLeft: "2px solid #CBD5E1",
                        }}
                      >
                        {summary.totalHours.toFixed(2)}
                      </TableCell>

                      <TableCell sx={{ color: "#15803D", fontWeight: 700 }}>
                        {summary.present}
                      </TableCell>

                      <TableCell sx={{ color: "#DC2626", fontWeight: 700 }}>
                        {summary.absent}
                      </TableCell>

                      <TableCell sx={{ color: "#C2410C", fontWeight: 700 }}>
                        {summary.halfDay}
                      </TableCell>

                      <TableCell sx={{ color: "#1D4ED8", fontWeight: 700 }}>
                        {summary.paidLeave}
                      </TableCell>

                      <TableCell sx={{ color: "#64748B", fontWeight: 700 }}>
                        {summary.unmarked}
                      </TableCell>

                      <TableCell sx={{ color: "#B91C1C", fontWeight: 700 }}>
                        {summary.missingCheckout}
                      </TableCell>

                      <TableCell
                        sx={{
                          fontWeight: 700,
                          color: summary.overtime > 0 ? "#087F75" : "#64748B",
                        }}
                      >
                        {summary.overtime.toFixed(2)}
                      </TableCell>

                      <TableCell
                        sx={{
                          fontWeight: 700,
                          color: summary.fine > 0 ? "#B45309" : "#64748B",
                        }}
                      >
                        {summary.fine}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </SectionCard>
    </AdminLayout>
  );
};

export default MonthlyAttendance;
