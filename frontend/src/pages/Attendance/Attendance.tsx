import { useEffect, useState } from "react";

import {
  Box,
  Typography,
  Paper,
  TextField,
  Table,
  TableHead,
  TableRow,
  TableCell,
  TableBody,
  CircularProgress,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  MenuItem,
  IconButton,
  InputAdornment,
  TableContainer,
  Pagination,
  Chip,
  Tooltip,
  Snackbar,
  Alert,
  Tabs,
  Tab,
} from "@mui/material";
import QuarantinedJobsTab from "./QuarantinedJobsTab";

import EditIcon from "@mui/icons-material/Edit";
import SearchIcon from "@mui/icons-material/Search";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import SettingsBackupRestoreIcon from "@mui/icons-material/SettingsBackupRestore";
import RefreshIcon from "@mui/icons-material/Refresh";

import AdminLayout from "../../layouts/AdminLayout/AdminLayout";
import { PageHeader } from "../../components/common/PageHeader";
import { SectionCard } from "../../components/common/SectionCard";
import { StatusChip, type StatusTone } from "../../components/common/StatusChip";
import { useAuth } from "../../context/AuthContext";

import {
  getAttendance,
  updateAttendance,
  syncAttendanceMachine,
  clearAttendanceOverride,
} from "../../services/attendanceService";

interface AttendanceRecord {
  id: number | null;
  attendance_date: string;
  check_in: string | null;
  check_out: string | null;
  total_hours: number | string;
  overtime_hours: number | string;
  fine_minutes: number;
  status: string;
  remarks: string | null;
  employee_code: string;
  full_name: string;
  department_name: string;
  // Admin-only diagnostic and shadow fields:
  is_manual_override?: boolean;
  override_user_id?: number | null;
  override_at?: string | null;
  override_reason?: string | null;
  has_machine_conflict?: boolean;
  conflict_details?: string | null;
  machine_status?: string | null;
  machine_total_hours?: number | string | null;
  machine_overtime_hours?: number | string | null;
  machine_check_in?: string | null;
  machine_check_out?: string | null;
}

interface MachineSyncResult {
  deviceSerial?: string;

  previousCursor?: {
    lastLogDateTime?: string;
    lastEmployeeCode?: string;
  } | null;

  punchesRead?: number;
  punchesStored?: number;

  attendanceProcessed?: number;
  attendanceInserted?: number;
  attendanceUpdated?: number;
  attendanceSkipped?: number;
  attendanceErrors?: number;

  newCursor?: {
    lastLogDateTime?: string;
    lastEmployeeCode?: string;
  } | null;

  status?: string;
  message?: string;
}

const Attendance = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === "ADMIN";

  const [attendance, setAttendance] = useState<
    AttendanceRecord[]
  >([]);

  const [filteredAttendance, setFilteredAttendance] =
    useState<AttendanceRecord[]>([]);

  const [search, setSearch] = useState("");

  const [loading, setLoading] =
    useState(true);

  const [fetchError, setFetchError] =
    useState<string | null>(null);

  const [selectedDate, setSelectedDate] =
    useState("");

  const [page, setPage] =
    useState(1);

  const rowsPerPage = 10;

  /*
   * Attendance correction dialog
   */
  const [openDialog, setOpenDialog] =
    useState(false);

  const [selectedAttendance, setSelectedAttendance] =
    useState<AttendanceRecord | null>(null);

  const [editStatus, setEditStatus] =
    useState("");

  const [editRemarks, setEditRemarks] =
    useState("");

  const [editOvertime, setEditOvertime] =
    useState<number | string>(0);

  const [editReason, setEditReason] =
    useState("");

  const [activeTab, setActiveTab] = useState<"records" | "quarantined">("records");

  const [editCheckOut, setEditCheckOut] =
    useState("");

  /*
   * Attendance machine synchronization
   */
  const [syncingMachine, setSyncingMachine] =
    useState(false);

  const [syncDialogOpen, setSyncDialogOpen] =
    useState(false);

  const [syncResult, setSyncResult] =
    useState<MachineSyncResult | null>(null);

  /*
   * Clear Manual Override Dialog State (Admin only)
   */
  const [openClearDialog, setOpenClearDialog] =
    useState(false);

  const [clearTarget, setClearTarget] =
    useState<AttendanceRecord | null>(null);

  const [clearReason, setClearReason] =
    useState("");

  const [clearLoading, setClearLoading] =
    useState(false);

  const [clearError, setClearError] =
    useState<string | null>(null);

  /*
   * Snackbar notification state
   */
  const [snackbar, setSnackbar] =
    useState<{
      open: boolean;
      message: string;
      severity: "success" | "error" | "info" | "warning";
    }>({
      open: false,
      message: "",
      severity: "success",
    });

  /*
   * Fetch attendance
   */
  useEffect(() => {
    fetchAttendance();
  }, []);

  const fetchAttendance = async () => {
    try {
      setLoading(true);
      setFetchError(null);

      const data =
        await getAttendance();

      const records =
        data?.data || data || [];

      setAttendance(records);
      setFilteredAttendance(records);
    } catch (error) {
      console.error(
        "Failed to fetch attendance:",
        error
      );
      setFetchError("Failed to load attendance records. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  /*
   * Machine synchronization
   */
  const handleMachineSync = async () => {
    try {
      setSyncingMachine(true);

      const response =
        await syncAttendanceMachine();

      const result =
        response?.data || response;

      setSyncResult(result);

      setSyncDialogOpen(true);

      /*
       * Refresh attendance after
       * successful synchronization.
       */
      await fetchAttendance();
    } catch (error: any) {
      console.error(
        "Attendance machine sync failed:",
        error
      );

      setSyncResult({
        status: "ERROR",

        message:
          error?.response?.data?.message ||
          "Attendance machine synchronization failed.",
      });

      setSyncDialogOpen(true);
    } finally {
      setSyncingMachine(false);
    }
  };

  /*
   * Search and date filtering
   */
  useEffect(() => {
    const normalizedSearch =
      isAdmin ? search.trim().toLowerCase() : "";

    const filtered =
      attendance.filter((item) => {
        const matchesSearch =
          !normalizedSearch ||
          item.full_name
            ?.toLowerCase()
            .includes(
              normalizedSearch
            ) ||
          item.employee_code
            ?.toLowerCase()
            .includes(
              normalizedSearch
            ) ||
          item.department_name
            ?.toLowerCase()
            .includes(
              normalizedSearch
            );

        const matchesDate =
          !selectedDate ||
          item.attendance_date?.split(
            "T"
          )[0] === selectedDate;

        return (
          matchesSearch &&
          matchesDate
        );
      });

    setFilteredAttendance(filtered);
    setPage(1);
  }, [
    search,
    selectedDate,
    attendance,
    isAdmin,
  ]);

  /*
   * Format hours
   */
  const formatHours = (
    hours:
      | number
      | string
      | null
      | undefined
  ) => {
    const value =
      Number(hours);

    if (
      !Number.isFinite(value) ||
      value <= 0
    ) {
      return "0h 0m";
    }

    const whole =
      Math.floor(value);

    const mins =
      Math.round(
        (value - whole) * 60
      );

    if (mins === 60) {
      return `${whole + 1}h 0m`;
    }

    return `${whole}h ${mins}m`;
  };

  /*
   * Format time
   */
  const formatTime = (
    value: string | null | undefined
  ) => {
    if (!value) return "-";

    if (typeof value === "string" && value.includes(" ")) {
      const parts = value.split(" ");
      if (parts[1]) {
        const timeParts = parts[1].split(":");
        if (timeParts.length >= 2) {
          return `${timeParts[0]}:${timeParts[1]}`;
        }
      }
    }

    const dateObj = new Date(value);
    if (!isNaN(dateObj.getTime())) {
      return dateObj.toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      });
    }

    return String(value);
  };

  /*
   * Machine snapshot validation and availability check
   */
  const isSnapshotAvailable = (item: AttendanceRecord): boolean => {
    if (!item.machine_check_in) return false;
    if (
      item.machine_total_hours === null ||
      item.machine_total_hours === undefined ||
      !Number.isFinite(Number(item.machine_total_hours)) ||
      Number(item.machine_total_hours) <= 0
    ) {
      return false;
    }
    if (!item.machine_status) return false;
    const validStatuses = ["PRESENT", "HALF_DAY", "ABSENT"];
    return validStatuses.includes(item.machine_status);
  };

  const getSnapshotUnavailableReason = (item: AttendanceRecord): string => {
    if (!item.machine_check_in) {
      return "No biometric machine check-in punch exists for this record.";
    }
    if (
      item.machine_total_hours === null ||
      item.machine_total_hours === undefined ||
      !Number.isFinite(Number(item.machine_total_hours))
    ) {
      return "Incomplete machine snapshot: total hours are missing or invalid.";
    }
    if (Number(item.machine_total_hours) <= 0) {
      return "Machine total hours must be greater than zero.";
    }
    if (!item.machine_status) {
      return "No machine attendance status recorded.";
    }
    const validStatuses = ["PRESENT", "HALF_DAY", "ABSENT"];
    if (!validStatuses.includes(item.machine_status)) {
      return `Invalid machine status '${item.machine_status}'.`;
    }
    return "Biometric machine snapshot is incomplete or unavailable.";
  };

  /*
   * Clear Override Dialog Handlers
   */
  const handleOpenClearDialog = (record: AttendanceRecord) => {
    setClearTarget(record);
    setClearReason("");
    setClearError(null);
    setOpenClearDialog(true);
  };

  const handleCloseClearDialog = () => {
    if (clearLoading) return;
    setOpenClearDialog(false);
    setClearTarget(null);
    setClearReason("");
    setClearError(null);
  };

  const handleConfirmClearOverride = async () => {
    if (!clearTarget || !clearTarget.id) return;

    const trimmedReason = clearReason.trim();
    if (trimmedReason.length < 5 || trimmedReason.length > 500) {
      setClearError("Clear reason is required and must be between 5 and 500 characters.");
      return;
    }

    if (!isSnapshotAvailable(clearTarget)) {
      setClearError(getSnapshotUnavailableReason(clearTarget));
      return;
    }

    try {
      setClearLoading(true);
      setClearError(null);

      await clearAttendanceOverride(clearTarget.id, trimmedReason);

      setOpenClearDialog(false);
      setClearTarget(null);
      setClearReason("");

      setSnackbar({
        open: true,
        message: "Manual attendance override cleared and machine calculation restored successfully.",
        severity: "success",
      });

      await fetchAttendance();
    } catch (error: unknown) {
      console.error("Failed to clear attendance override:", error);
      let backendMessage = "Failed to clear manual override. Please check the logs.";
      if (
        error &&
        typeof error === "object" &&
        "response" in error &&
        (error as { response?: { data?: { message?: string } } }).response?.data?.message
      ) {
        backendMessage = (error as { response: { data: { message: string } } }).response.data.message;
      }
      setClearError(backendMessage);
    } finally {
      setClearLoading(false);
    }
  };

  /*
   * Format date
   */
  const formatDate = (
    value: string
  ) => {
    if (!value) return "-";

    return value.split("T")[0];
  };

  /*
   * Status color
   */
  const getStatusTone = (status: string): StatusTone => {
    switch (status) {
      case "PRESENT":
        return "success";
      case "ABSENT":
      case "MISSING_CHECKOUT":
        return "error";
      case "HALF_DAY":
        return "warning";
      case "PAID_LEAVE":
        return "info";
      case "FUTURE":
      case "UNMARKED":
      default:
        return "neutral";
    }
  };

  /*
   * Status label
   */
  const getStatusLabel = (
    status: string
  ) => {
    switch (status) {
      case "HALF_DAY":
        return "Half Day";

      case "PAID_LEAVE":
        return "Paid Leave";

      case "PRESENT":
        return "Present";

      case "ABSENT":
        return "Absent";

      case "FUTURE":
        return "–";

      case "MISSING_CHECKOUT":
        return "Missing Checkout";

      case "UNMARKED":
        return "Unmarked";

      default:
        return status || "Unmarked";
    }
  };

  /*
   * Pagination
   */
  const paginatedAttendance =
    filteredAttendance.slice(
      (page - 1) * rowsPerPage,
      page * rowsPerPage
    );

  const totalPages =
    Math.ceil(
      filteredAttendance.length /
        rowsPerPage
    );

  const startEntry =
    filteredAttendance.length > 0
      ? (page - 1) *
          rowsPerPage +
        1
      : 0;

  const endEntry =
    Math.min(
      page * rowsPerPage,
      filteredAttendance.length
    );

  return (
    <AdminLayout>
      <Box sx={{ pb: 4 }}>
        <PageHeader
          title="Attendance Log"
          subtitle={
            isAdmin
              ? "Monitor daily attendance, machine sync, and manual overrides"
              : "View your attendance records and work hours"
          }
          actions={
            isAdmin && activeTab === "records" ? (
              <Button
                variant="contained"
                color="secondary"
                onClick={handleMachineSync}
                disabled={syncingMachine}
                startIcon={
                  syncingMachine ? (
                    <CircularProgress size={18} color="inherit" />
                  ) : null
                }
              >
                {syncingMachine ? "Syncing..." : "Sync Machine"}
              </Button>
            ) : undefined
          }
        />

        {isAdmin && (
          <Box sx={{ borderBottom: 1, borderColor: "divider", mb: 3 }}>
            <Tabs
              value={activeTab}
              onChange={(_, val) => setActiveTab(val)}
              textColor="primary"
              indicatorColor="primary"
            >
              <Tab value="records" label="Attendance Records" sx={{ fontWeight: 600 }} />
              <Tab value="quarantined" label="Quarantined Jobs" sx={{ fontWeight: 600 }} />
            </Tabs>
          </Box>
        )}

        {isAdmin && activeTab === "quarantined" ? (
          <QuarantinedJobsTab />
        ) : (
          <>
        {/* Filters */}
        <SectionCard sx={{ mb: 3 }}>
          <Box
            sx={{
              display: "flex",
              gap: 2,
              flexWrap: "wrap",
              alignItems: "center",
            }}
          >
            {isAdmin && (
              <TextField
                placeholder="Search Employee..."
                value={search}
                onChange={(e) =>
                  setSearch(
                    e.target.value
                  )
                }
                size="small"
                sx={{
                  minWidth: 280,
                  backgroundColor:
                    "#fafafa",
                  "& .MuiOutlinedInput-root":
                    {
                      borderRadius: 2,
                    },
                }}
                slotProps={{
                  input: {
                    startAdornment: (
                      <InputAdornment position="start">
                        <SearchIcon
                          fontSize="small"
                          sx={{
                            color:
                              "#999",
                          }}
                        />
                      </InputAdornment>
                    ),
                  },
                }}
              />
            )}

            <Box
              sx={{
                display: "flex",
                alignItems:
                  "center",
                gap: 1,
                border:
                  "1px solid #c4c4c4",
                borderRadius: 1,
                px: 1.5,
                backgroundColor:
                  "#fff",
                height: 40,
                "&:hover": {
                  borderColor:
                    "#000",
                },
              }}
            >
              <Typography
                variant="body2"
                sx={{
                  color: "#333",
                  fontWeight: 500,
                  whiteSpace:
                    "nowrap",
                }}
              >
                Attendance Date:
              </Typography>

              <TextField
                type="date"
                value={
                  selectedDate
                }
                onChange={(e) =>
                  setSelectedDate(
                    e.target.value
                  )
                }
                variant="standard"
                slotProps={{
                  input: {
                    disableUnderline:
                      true,
                  },
                }}
                sx={{
                  "& input": {
                    p: 0,
                    color: "#333",
                    fontSize:
                      "0.875rem",
                    fontFamily:
                      "inherit",
                  },
                }}
              />
            </Box>

            {((isAdmin && search) ||
              selectedDate) && (
              <Button
                variant="text"
                onClick={() => {
                  setSearch("");
                  setSelectedDate("");
                }}
              >
                Clear Filters
              </Button>
            )}
          </Box>
        </SectionCard>

        {/* Attendance Table */}
        <SectionCard noPadding>
          {loading ? (
            <Box
              sx={{
                display: "flex",
                justifyContent: "center",
                py: 6,
              }}
            >
              <CircularProgress />
            </Box>
          ) : fetchError ? (
            <Box sx={{ p: 3 }}>
              <Alert
                severity="error"
                action={
                  <Button
                    color="inherit"
                    size="small"
                    startIcon={<RefreshIcon fontSize="small" />}
                    onClick={() => void fetchAttendance()}
                  >
                    Retry
                  </Button>
                }
              >
                {fetchError}
              </Alert>
            </Box>
          ) : (
            <>
              <TableContainer sx={{ overflowX: "auto" }}>
                <Table
                  sx={{
                    minWidth: isAdmin ? 1100 : 720,
                  }}
                >
                  <TableHead>
                    <TableRow>
                      {[
                        ...(isAdmin ? ["Employee Code", "Employee Name", "Department"] : []),
                        "Date",
                        "Check In",
                        "Check Out",
                        "Total Hours",
                        "Overtime",
                        "Fine",
                        "Status",
                        "Remarks",
                        ...(isAdmin ? ["Machine Snapshot", "Actions"] : []),
                      ].map(
                        (heading, index) => (
                          <TableCell
                            key={
                              heading || `col-action-${index}`
                            }
                            sx={{
                              whiteSpace: "nowrap",
                            }}
                          >
                            {heading}
                          </TableCell>
                        )
                      )}
                    </TableRow>
                  </TableHead>

                  <TableBody>
                    {paginatedAttendance.map(
                      (
                        item,
                        index
                      ) => {
                        const isMissingCheckout =
                          Boolean(
                            item.check_in &&
                              !item.check_out
                          );

                        return (
                          <TableRow
                            key={
                              item.id
                            }
                            sx={{
                              backgroundColor:
                                index % 2 === 0
                                  ? "#F8FAFC"
                                  : "#FFFFFF",
                              "&:last-child td, &:last-child th":
                                {
                                  border:
                                    0,
                                },
                            }}
                          >
                            {isAdmin && (
                              <>
                                <TableCell
                                  sx={{
                                    borderBottom:
                                      "none",
                                    py: 1.5,
                                    color:
                                      "#444",
                                  }}
                                >
                                  {
                                    item.employee_code
                                  }
                                </TableCell>

                                <TableCell
                                  sx={{
                                    borderBottom:
                                      "none",
                                    py: 1.5,
                                    color:
                                      "#111",
                                    fontWeight:
                                      500,
                                  }}
                                >
                                  {
                                    item.full_name
                                  }
                                </TableCell>

                                <TableCell
                                  sx={{
                                    borderBottom:
                                      "none",
                                    py: 1.5,
                                    color:
                                      "#555",
                                  }}
                                >
                                  {item.department_name ||
                                    "-"}
                                </TableCell>
                              </>
                            )}

                            <TableCell
                              sx={{
                                borderBottom:
                                  "none",
                                py: 1.5,
                                color:
                                  "#555",
                              }}
                            >
                              {formatDate(
                                item.attendance_date
                              )}
                            </TableCell>

                            <TableCell
                              sx={{
                                borderBottom:
                                  "none",
                                py: 1.5,
                                color:
                                  "#222",
                                fontWeight:
                                  500,
                                whiteSpace:
                                  "nowrap",
                              }}
                            >
                              {formatTime(
                                item.check_in
                              )}
                            </TableCell>

                            <TableCell
                              sx={{
                                borderBottom:
                                  "none",
                                py: 1.5,
                                whiteSpace:
                                  "nowrap",
                              }}
                            >
                              {isMissingCheckout ? (
                                <Box
                                  sx={{
                                    display:
                                      "flex",
                                    alignItems:
                                      "center",
                                    gap: 0.75,
                                  }}
                                >
                                  <WarningAmberIcon
                                    sx={{
                                      fontSize:
                                        18,
                                      color:
                                        "#dc2626",
                                    }}
                                  />

                                  <Typography
                                    variant="body2"
                                    sx={{
                                      fontWeight:
                                        700,
                                      color:
                                        "#dc2626",
                                    }}
                                  >
                                    Missing
                                  </Typography>
                                </Box>
                              ) : (
                                <Typography
                                  variant="body2"
                                  sx={{
                                    color:
                                      "#222",
                                    fontWeight:
                                      500,
                                  }}
                                >
                                  {formatTime(
                                    item.check_out
                                  )}
                                </Typography>
                              )}
                            </TableCell>

                            <TableCell
                              sx={{
                                borderBottom:
                                  "none",
                                py: 1.5,
                                color:
                                  "#555",
                                whiteSpace:
                                  "nowrap",
                              }}
                            >
                              {item.status ===
                              "FUTURE"
                                ? "–"
                                : formatHours(
                                    item.total_hours
                                  )}
                            </TableCell>

                            <TableCell
                              sx={{
                                borderBottom:
                                  "none",
                                py: 1.5,
                                color:
                                  Number(
                                    item.overtime_hours
                                  ) > 0
                                    ? "#047857"
                                    : "#555",
                                fontWeight:
                                  Number(
                                    item.overtime_hours
                                  ) > 0
                                    ? 700
                                    : 400,
                                whiteSpace:
                                  "nowrap",
                              }}
                            >
                              {item.status ===
                              "FUTURE"
                                ? "–"
                                : formatHours(
                                    item.overtime_hours
                                  )}
                            </TableCell>

                            <TableCell
                              sx={{
                                borderBottom:
                                  "none",
                                py: 1.5,
                              }}
                            >
                              {item.status ===
                              "FUTURE" ? (
                                <Typography
                                  variant="body2"
                                  sx={{
                                    color:
                                      "#777",
                                  }}
                                >
                                  –
                                </Typography>
                              ) : item.fine_minutes >
                                0 ? (
                                <Typography
                                  variant="body2"
                                  sx={{
                                    color:
                                      "#64748b",
                                    fontWeight:
                                      500,
                                  }}
                                >
                                  {
                                    item.fine_minutes
                                  }{" "}
                                  min (Legacy)
                                </Typography>
                              ) : (
                                <Typography
                                  variant="body2"
                                  sx={{
                                    color:
                                      "#777",
                                  }}
                                >
                                  –
                                </Typography>
                              )}
                            </TableCell>

                            <TableCell
                              sx={{
                                borderBottom:
                                  "none",
                                py: 1.5,
                              }}
                            >
                              <Box
                                sx={{
                                  display: "flex",
                                  flexDirection: "column",
                                  gap: 0.5,
                                  alignItems: "flex-start",
                                }}
                              >
                                <StatusChip
                                  label={getStatusLabel(item.status)}
                                  tone={getStatusTone(item.status)}
                                />

                                {isAdmin && item.is_manual_override && (
                                  <Tooltip
                                    title={
                                      item.override_reason
                                        ? `Manual override: "${item.override_reason}"`
                                        : "Manual override active"
                                    }
                                  >
                                    <Chip
                                      label="Override"
                                      size="small"
                                      sx={{
                                        fontWeight: 700,
                                        fontSize: "0.68rem",
                                        height: 18,
                                        color: "#92400e",
                                        backgroundColor: "#fef3c7",
                                        borderRadius: 1,
                                      }}
                                    />
                                  </Tooltip>
                                )}

                                {isAdmin && item.has_machine_conflict && (
                                  <Tooltip
                                    title={
                                      item.conflict_details
                                        ? `Machine Conflict: ${item.conflict_details}`
                                        : "Machine conflict detected"
                                    }
                                  >
                                    <Chip
                                      label="Conflict"
                                      size="small"
                                      sx={{
                                        fontWeight: 700,
                                        fontSize: "0.68rem",
                                        height: 18,
                                        color: "#991b1b",
                                        backgroundColor: "#fee2e2",
                                        borderRadius: 1,
                                      }}
                                    />
                                  </Tooltip>
                                )}
                              </Box>
                            </TableCell>

                            <TableCell
                              sx={{
                                borderBottom:
                                  "none",
                                py: 1.5,
                                color:
                                  "#555",
                              }}
                            >
                              <Typography
                                variant="body2"
                                sx={{
                                  maxWidth:
                                    150,
                                  whiteSpace:
                                    "nowrap",
                                  overflow:
                                    "hidden",
                                  textOverflow:
                                    "ellipsis",
                                }}
                                title={
                                  item.remarks ||
                                  ""
                                }
                              >
                                {item.remarks ||
                                  "-"}
                              </Typography>
                            </TableCell>

                            {isAdmin && (
                              <TableCell
                                sx={{
                                  borderBottom:
                                    "none",
                                  py: 1.5,
                                  whiteSpace:
                                    "nowrap",
                                }}
                              >
                                {item.status === "FUTURE" ? (
                                  <Typography variant="body2" sx={{ color: "#777" }}>
                                    –
                                  </Typography>
                                ) : item.machine_check_in || item.machine_status ? (
                                  <Box sx={{ display: "flex", flexDirection: "column", gap: 0.5 }}>
                                    <Box sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
                                      {item.machine_status && (
                                        <StatusChip
                                          label={getStatusLabel(item.machine_status)}
                                          tone={getStatusTone(item.machine_status)}
                                        />
                                      )}

                                      {isSnapshotAvailable(item) ? (
                                        <Tooltip title="Complete biometric snapshot available for restoration">
                                          <Chip
                                            label="Snapshot Ready"
                                            size="small"
                                            variant="outlined"
                                            color="success"
                                            sx={{ fontSize: "0.68rem", height: 18 }}
                                          />
                                        </Tooltip>
                                      ) : (
                                        <Tooltip title={getSnapshotUnavailableReason(item)}>
                                          <Chip
                                            label="Snapshot Incomplete"
                                            size="small"
                                            variant="outlined"
                                            color="default"
                                            sx={{ fontSize: "0.68rem", height: 18, color: "#888" }}
                                          />
                                        </Tooltip>
                                      )}
                                    </Box>

                                    <Typography variant="caption" sx={{ color: "#444" }}>
                                      In: {formatTime(item.machine_check_in)} | Out: {formatTime(item.machine_check_out)}
                                    </Typography>

                                    <Typography variant="caption" sx={{ color: "#666" }}>
                                      Worked: {formatHours(item.machine_total_hours)}
                                      {Number(item.machine_overtime_hours) > 0 &&
                                        ` (OT: ${formatHours(item.machine_overtime_hours)})`}
                                    </Typography>
                                  </Box>
                                ) : (
                                  <Typography variant="caption" sx={{ color: "#999" }}>
                                    No biometric data
                                  </Typography>
                                )}
                              </TableCell>
                            )}

                            {isAdmin && (
                              <TableCell
                                sx={{
                                  borderBottom:
                                    "none",
                                  py: 1.5,
                                }}
                              >
                                {item.status !==
                                  "FUTURE" &&
                                item.id ? (
                                  <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                                    <Tooltip title="Manual Attendance Correction">
                                      <IconButton
                                        size="small"
                                        onClick={() => {
                                          setSelectedAttendance(
                                            item
                                          );

                                          setEditStatus(
                                            item.status ||
                                              ""
                                          );

                                          setEditRemarks(
                                            item.remarks ||
                                              ""
                                          );

                                          setEditOvertime(
                                            Number(
                                              item.overtime_hours ||
                                                0
                                            )
                                          );

                                          setEditReason("");

                                          setEditCheckOut("");

                                          setOpenDialog(
                                            true
                                          );
                                        }}
                                        sx={{
                                          color:
                                            "#aaa",
                                          "&:hover":
                                            {
                                              color:
                                                "#1976d2",
                                            },
                                        }}
                                      >
                                        <EditIcon fontSize="small" />
                                      </IconButton>
                                    </Tooltip>

                                    {item.is_manual_override && (
                                      <Tooltip
                                        title={
                                          isSnapshotAvailable(item)
                                            ? "Clear manual override and restore machine attendance"
                                            : `Cannot restore: ${getSnapshotUnavailableReason(item)}`
                                        }
                                      >
                                        <span>
                                          <IconButton
                                            size="small"
                                            disabled={!isSnapshotAvailable(item)}
                                            onClick={() => handleOpenClearDialog(item)}
                                            sx={{
                                              color: isSnapshotAvailable(item) ? "#d97706" : "#ccc",
                                              "&:hover": {
                                                color: isSnapshotAvailable(item) ? "#b45309" : "#ccc",
                                              },
                                            }}
                                          >
                                            <SettingsBackupRestoreIcon fontSize="small" />
                                          </IconButton>
                                        </span>
                                      </Tooltip>
                                    )}
                                  </Box>
                                ) : null}
                              </TableCell>
                            )}
                          </TableRow>
                        );
                      }
                    )}

                    {paginatedAttendance.length ===
                      0 && (
                      <TableRow>
                        <TableCell
                          colSpan={isAdmin ? 13 : 8}
                          align="center"
                          sx={{
                            py: 5,
                            color: "text.secondary",
                          }}
                        >
                          No attendance
                          records
                          found
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </TableContainer>

              {/* Pagination */}
              <Box
                sx={{
                  display: "flex",
                  justifyContent:
                    "space-between",
                  alignItems:
                    "center",
                  p: 2,
                  borderTop:
                    "1px solid #E2E8F0",
                  gap: 2,
                  flexWrap:
                    "wrap",
                }}
              >
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{
                    fontWeight: 500,
                  }}
                >
                  Showing{" "}
                  {startEntry} to{" "}
                  {endEntry} of{" "}
                  {
                    filteredAttendance.length
                  }{" "}
                  entries
                </Typography>

                <Pagination
                  count={
                    totalPages
                  }
                  page={page}
                  onChange={(
                    _,
                    value
                  ) =>
                    setPage(
                      value
                    )
                  }
                  shape="rounded"
                  color="primary"
                  sx={{
                    "& .MuiPaginationItem-root":
                      {
                        fontWeight:
                          600,
                      },
                  }}
                />
              </Box>
            </>
          )}
        </SectionCard>
          </>
        )}
      </Box>

      {/* Attendance Correction Dialog */}
      {isAdmin && (
        <Dialog
          open={openDialog}
          onClose={() =>
            setOpenDialog(
              false
            )
          }
          maxWidth="sm"
          fullWidth
        >
        <DialogTitle
          sx={{
            fontWeight: 700,
          }}
        >
          Attendance Correction
        </DialogTitle>

        <DialogContent>
          {selectedAttendance?.check_in && (
            <TextField
              fullWidth
              type="datetime-local"
              label={
                selectedAttendance.status === "MISSING_CHECKOUT" ||
                !selectedAttendance.check_out
                  ? "Complete Check-Out Time (IST)"
                  : "Update Check-Out Time (IST, optional)"
              }
              value={editCheckOut}
              onChange={(e) => setEditCheckOut(e.target.value)}
              slotProps={{
                inputLabel: { shrink: true },
              }}
              helperText={
                editCheckOut.trim()
                  ? "Total hours, overtime, and status will be recalculated automatically from shift rules."
                  : "Leave blank to keep existing check-out and update status/overtime manually."
              }
              sx={{ mt: 2 }}
            />
          )}

          <TextField
            fullWidth
            select
            label="Status"
            disabled={Boolean(editCheckOut.trim())}
            value={editStatus}
            onChange={(e) =>
              setEditStatus(
                e.target.value
              )
            }
            sx={{ mt: 2 }}
          >
            <MenuItem value="PRESENT">
              PRESENT
            </MenuItem>

            <MenuItem value="ABSENT">
              ABSENT
            </MenuItem>

            <MenuItem value="HALF_DAY">
              HALF DAY
            </MenuItem>

            <MenuItem value="PAID_LEAVE">
              PAID LEAVE
            </MenuItem>

            <MenuItem value="UNMARKED">
              UNMARKED
            </MenuItem>
          </TextField>

          <TextField
            fullWidth
            multiline
            rows={4}
            label="Remarks"
            value={editRemarks}
            onChange={(e) =>
              setEditRemarks(
                e.target.value
              )
            }
            sx={{ mt: 2 }}
          />

          <TextField
            fullWidth
            type="number"
            label="Overtime Hours"
            disabled={Boolean(editCheckOut.trim())}
            value={editOvertime}
            slotProps={{
              htmlInput: {
                min: 0,
                step: 0.01,
              },
            }}
            onChange={(e) =>
              setEditOvertime(
                e.target.value ===
                  ""
                  ? ""
                  : Number(
                      e.target.value
                    )
              )
            }
            sx={{ mt: 2 }}
          />

          <TextField
            fullWidth
            required
            multiline
            rows={3}
            label="Override Reason *"
            placeholder="Reason for manual attendance correction (required for HR audit trail)"
            value={editReason}
            onChange={(e) =>
              setEditReason(
                e.target.value
              )
            }
            slotProps={{
              htmlInput: {
                maxLength: 500,
              },
            }}
            helperText={`${editReason.length}/500 (Required)`}
            sx={{ mt: 2 }}
          />
        </DialogContent>

        <DialogActions
          sx={{
            p: 3,
            pt: 1,
          }}
        >
          <Button
            onClick={() =>
              setOpenDialog(
                false
              )
            }
            sx={{
              fontWeight: 600,
              color: "#666",
            }}
          >
            Cancel
          </Button>

          <Button
            variant="contained"
            disableElevation
            onClick={async () => {
              try {
                if (
                  !selectedAttendance ||
                  selectedAttendance.id ===
                    null
                ) {
                  return;
                }

                if (!editReason.trim()) {
                  setSnackbar({
                    open: true,
                    message: "Override reason is required and cannot be empty.",
                    severity: "error",
                  });
                  return;
                }

                const trimmedCheckOut = editCheckOut.trim();

                await updateAttendance(
                  selectedAttendance.id,
                  trimmedCheckOut
                    ? {
                        check_out: trimmedCheckOut,
                        remarks: editRemarks,
                        override_reason: editReason.trim(),
                      }
                    : {
                        status: editStatus,
                        remarks: editRemarks,
                        overtime_hours: Number(editOvertime || 0),
                        override_reason: editReason.trim(),
                      }
                );

                setOpenDialog(
                  false
                );

                setSnackbar({
                  open: true,
                  message: "Attendance updated successfully.",
                  severity: "success",
                });

                await fetchAttendance();
              } catch (error: any) {
                console.error(
                  error
                );

                const message =
                  error?.response?.data?.message ||
                  "Failed to update attendance";

                setSnackbar({
                  open: true,
                  message,
                  severity: "error",
                });
              }
            }}
            sx={{
              fontWeight: 600,
              borderRadius: 2,
            }}
          >
            Save Changes
          </Button>
        </DialogActions>
      </Dialog>
      )}

      {/* Attendance Machine Sync Result Dialog */}
      {isAdmin && (
        <Dialog
          open={
            syncDialogOpen
          }
          onClose={() =>
            setSyncDialogOpen(
              false
            )
          }
          maxWidth="sm"
          fullWidth
        >
        <DialogTitle
          sx={{
            fontWeight: 700,
          }}
        >
          Attendance Machine Sync
        </DialogTitle>

        <DialogContent>
          {syncResult?.status ===
          "ERROR" ? (
            <Box sx={{ mt: 1 }}>
              <Typography
                sx={{
                  color:
                    "#b91c1c",
                  fontWeight:
                    600,
                }}
              >
                {syncResult.message}
              </Typography>
            </Box>
          ) : (
            <>
              <Box
                sx={{
                  display:
                    "grid",
                  gridTemplateColumns:
                    "1fr 1fr",
                  gap: 2,
                  mt: 1,
                }}
              >
                <Paper
                  variant="outlined"
                  sx={{
                    p: 2,
                  }}
                >
                  <Typography
                    variant="caption"
                    color="text.secondary"
                  >
                    Punches Read
                  </Typography>

                  <Typography
  variant="h6"
  sx={{
    fontWeight: 700,
  }}
>
                    {
                      syncResult?.punchesRead ??
                      0
                    }
                  </Typography>
                </Paper>

                <Paper
                  variant="outlined"
                  sx={{
                    p: 2,
                  }}
                >
                  <Typography
                    variant="caption"
                    color="text.secondary"
                  >
                    Punches Stored
                  </Typography>

                  <Typography
  variant="h6"
  sx={{
    fontWeight: 700,
  }}
>
                    {
                      syncResult?.punchesStored ??
                      0
                    }
                  </Typography>
                </Paper>

                <Paper
                  variant="outlined"
                  sx={{
                    p: 2,
                  }}
                >
                  <Typography
                    variant="caption"
                    color="text.secondary"
                  >
                    Attendance Processed
                  </Typography>

                  <Typography
  variant="h6"
  sx={{
    fontWeight: 700,
  }}
>
                    {
                      syncResult?.attendanceProcessed ??
                      0
                    }
                  </Typography>
                </Paper>

                <Paper
                  variant="outlined"
                  sx={{
                    p: 2,
                  }}
                >
                  <Typography
                    variant="caption"
                    color="text.secondary"
                  >
                    Inserted
                  </Typography>

                  <Typography
  variant="h6"
  sx={{
    fontWeight: 700,
  }}
>
                    {
                      syncResult?.attendanceInserted ??
                      0
                    }
                  </Typography>
                </Paper>

                <Paper
                  variant="outlined"
                  sx={{
                    p: 2,
                  }}
                >
                  <Typography
                    variant="caption"
                    color="text.secondary"
                  >
                    Updated
                  </Typography>

                  <Typography
  variant="h6"
  sx={{
    fontWeight: 700,
  }}
>
                    {
                      syncResult?.attendanceUpdated ??
                      0
                    }
                  </Typography>
                </Paper>

                <Paper
                  variant="outlined"
                  sx={{
                    p: 2,
                  }}
                >
                  <Typography
                    variant="caption"
                    color="text.secondary"
                  >
                    Skipped
                  </Typography>

                 <Typography
  variant="h6"
  sx={{
    fontWeight: 700,
  }}
>
                    {
                      syncResult?.attendanceSkipped ??
                      0
                    }
                  </Typography>
                </Paper>

                <Paper
                  variant="outlined"
                  sx={{
                    p: 2,
                    gridColumn:
                      "1 / -1",
                  }}
                >
                  <Typography
                    variant="caption"
                    color="text.secondary"
                  >
                    Errors
                  </Typography>

                  <Typography
  variant="h6"
  sx={{
    fontWeight: 700,
    color:
      (syncResult?.attendanceErrors ??
        0) > 0
        ? "#b91c1c"
        : "inherit",
  }}
>
                    {
                      syncResult?.attendanceErrors ??
                      0
                    }
                  </Typography>
                </Paper>
              </Box>

              {syncResult?.status && (
                <Box
                  sx={{
                    mt: 2,
                  }}
                >
                  <Typography
                    variant="body2"
                    sx={{
                      fontWeight:
                        600,
                    }}
                  >
                    Status:{" "}
                    {
                      syncResult.status
                    }
                  </Typography>
                </Box>
              )}

              {syncResult?.message && (
                <Typography
                  variant="body2"
                  sx={{
                    mt: 1,
                    color:
                      "text.secondary",
                  }}
                >
                  {
                    syncResult.message
                  }
                </Typography>
              )}
            </>
          )}
        </DialogContent>

        <DialogActions
          sx={{
            p: 2,
          }}
        >
          <Button
            onClick={() =>
              setSyncDialogOpen(
                false
              )
            }
            sx={{
              fontWeight: 600,
              textTransform:
                "none",
            }}
          >
            Close
          </Button>
        </DialogActions>
      </Dialog>
      )}

      {/* Clear Manual Attendance Override Confirmation Dialog (Admin only) */}
      {isAdmin && (
        <Dialog
          open={openClearDialog}
          onClose={handleCloseClearDialog}
          maxWidth="md"
          fullWidth
        >
          <DialogTitle
            sx={{
              fontWeight: 700,
              display: "flex",
              alignItems: "center",
              gap: 1.5,
              color: "#92400e",
            }}
          >
            <SettingsBackupRestoreIcon />
            Clear Manual Attendance Override
          </DialogTitle>

          <DialogContent dividers>
            {clearTarget && (
              <Box sx={{ display: "flex", flexDirection: "column", gap: 2, pt: 1 }}>
                {/* Employee and Date Header Info */}
                <Paper
                  variant="outlined"
                  sx={{
                    p: 2,
                    borderRadius: 2,
                    backgroundColor: "#f8fafc",
                    borderColor: "#e2e8f0",
                  }}
                >
                  <Box
                    sx={{
                      display: "flex",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: 2,
                    }}
                  >
                    <Box>
                      <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                        Employee
                      </Typography>
                      <Typography variant="subtitle1" sx={{ fontWeight: 700, color: "#0f172a" }}>
                        {clearTarget.full_name} ({clearTarget.employee_code})
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        Department: {clearTarget.department_name || "–"}
                      </Typography>
                    </Box>

                    <Box sx={{ textAlign: { sm: "right" } }}>
                      <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                        Attendance Date
                      </Typography>
                      <Typography variant="subtitle1" sx={{ fontWeight: 700, color: "#0f172a" }}>
                        {formatDate(clearTarget.attendance_date)}
                      </Typography>
                      {clearTarget.override_at && (
                        <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                          Overridden on: {formatDate(clearTarget.override_at)}
                        </Typography>
                      )}
                    </Box>
                  </Box>
                </Paper>

                {/* Machine Conflict Warning if active */}
                {clearTarget.has_machine_conflict && (
                  <Alert severity="warning" icon={<WarningAmberIcon />}>
                    <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                      Biometric Machine Conflict Detected
                    </Typography>
                    <Typography variant="body2">
                      {clearTarget.conflict_details ||
                        "A conflict was flagged between this manual record and the biometric machine data."}
                    </Typography>
                  </Alert>
                )}

                {/* Side-by-side comparison between Manual Record and Machine Snapshot */}
                <Box
                  sx={{
                    display: "grid",
                    gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" },
                    gap: 2,
                  }}
                >
                  {/* Current Manual Attendance Card */}
                  <Paper
                    variant="outlined"
                    sx={{
                      p: 2,
                      borderRadius: 2,
                      borderColor: "#fde68a",
                      backgroundColor: "#fffdf5",
                    }}
                  >
                    <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 1.5 }}>
                      <Typography variant="subtitle2" sx={{ fontWeight: 700, color: "#92400e" }}>
                        Current Manual Record
                      </Typography>
                      <Chip
                        size="small"
                        label="To Be Cleared"
                        sx={{
                          fontWeight: 700,
                          fontSize: "0.7rem",
                          height: 20,
                          backgroundColor: "#fef3c7",
                          color: "#92400e",
                        }}
                      />
                    </Box>

                    <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
                      <Box sx={{ display: "flex", justifyContent: "space-between" }}>
                        <Typography variant="body2" color="text.secondary">Status:</Typography>
                        <Typography variant="body2" sx={{ fontWeight: 700 }}>
                          {getStatusLabel(clearTarget.status)}
                        </Typography>
                      </Box>

                      <Box sx={{ display: "flex", justifyContent: "space-between" }}>
                        <Typography variant="body2" color="text.secondary">Check In:</Typography>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          {formatTime(clearTarget.check_in)}
                        </Typography>
                      </Box>

                      <Box sx={{ display: "flex", justifyContent: "space-between" }}>
                        <Typography variant="body2" color="text.secondary">Check Out:</Typography>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          {formatTime(clearTarget.check_out)}
                        </Typography>
                      </Box>

                      <Box sx={{ display: "flex", justifyContent: "space-between" }}>
                        <Typography variant="body2" color="text.secondary">Total Hours:</Typography>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          {formatHours(clearTarget.total_hours)}
                        </Typography>
                      </Box>

                      <Box sx={{ display: "flex", justifyContent: "space-between" }}>
                        <Typography variant="body2" color="text.secondary">Overtime:</Typography>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          {formatHours(clearTarget.overtime_hours)}
                        </Typography>
                      </Box>

                      {(clearTarget.fine_minutes || 0) > 0 && (
                        <Box sx={{ display: "flex", justifyContent: "space-between" }}>
                          <Typography variant="body2" color="text.secondary">Fine Minutes (Legacy):</Typography>
                          <Typography variant="body2" sx={{ fontWeight: 600, color: "#64748b" }}>
                            {clearTarget.fine_minutes} min
                          </Typography>
                        </Box>
                      )}

                      {clearTarget.override_reason && (
                        <Box sx={{ mt: 1, pt: 1, borderTop: "1px dashed #fde68a" }}>
                          <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                            Previous Override Reason:
                          </Typography>
                          <Typography variant="caption" sx={{ fontStyle: "italic", color: "#78350f" }}>
                            "{clearTarget.override_reason}"
                          </Typography>
                        </Box>
                      )}
                    </Box>
                  </Paper>

                  {/* Machine Snapshot to be restored */}
                  <Paper
                    variant="outlined"
                    sx={{
                      p: 2,
                      borderRadius: 2,
                      borderColor: "#a7f3d0",
                      backgroundColor: "#f0fdf4",
                    }}
                  >
                    <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 1.5 }}>
                      <Typography variant="subtitle2" sx={{ fontWeight: 700, color: "#065f46" }}>
                        Machine Snapshot
                      </Typography>
                      <Chip
                        size="small"
                        label="To Be Restored"
                        sx={{
                          fontWeight: 700,
                          fontSize: "0.7rem",
                          height: 20,
                          backgroundColor: "#dcfce7",
                          color: "#166534",
                        }}
                      />
                    </Box>

                    <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
                      <Box sx={{ display: "flex", justifyContent: "space-between" }}>
                        <Typography variant="body2" color="text.secondary">Status:</Typography>
                        <Typography variant="body2" sx={{ fontWeight: 700, color: "#047857" }}>
                          {clearTarget.machine_status ? getStatusLabel(clearTarget.machine_status) : "–"}
                        </Typography>
                      </Box>

                      <Box sx={{ display: "flex", justifyContent: "space-between" }}>
                        <Typography variant="body2" color="text.secondary">Check In:</Typography>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          {formatTime(clearTarget.machine_check_in)}
                        </Typography>
                      </Box>

                      <Box sx={{ display: "flex", justifyContent: "space-between" }}>
                        <Typography variant="body2" color="text.secondary">Check Out:</Typography>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          {formatTime(clearTarget.machine_check_out)}
                        </Typography>
                      </Box>

                      <Box sx={{ display: "flex", justifyContent: "space-between" }}>
                        <Typography variant="body2" color="text.secondary">Total Hours:</Typography>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          {formatHours(clearTarget.machine_total_hours)}
                        </Typography>
                      </Box>

                      <Box sx={{ display: "flex", justifyContent: "space-between" }}>
                        <Typography variant="body2" color="text.secondary">Overtime:</Typography>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          {formatHours(clearTarget.machine_overtime_hours)}
                        </Typography>
                      </Box>

                      <Box sx={{ mt: 1, pt: 1, borderTop: "1px dashed #a7f3d0" }}>
                        <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                          Remarks Notice:
                        </Typography>
                        <Typography variant="caption" sx={{ color: "#065f46" }}>
                          Neutral clearing notice will be appended
                        </Typography>
                      </Box>
                    </Box>
                  </Paper>
                </Box>

                {/* Safety Warning */}
                <Alert severity="info">
                  <Typography variant="body2">
                    Clearing this override will restore the machine-calculated attendance and discard manual modifications. Override status will be cleared.
                  </Typography>
                </Alert>

                {/* Snapshot Unavailability Check */}
                {!isSnapshotAvailable(clearTarget) && (
                  <Alert severity="error">
                    <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                      Restoration Unavailable
                    </Typography>
                    <Typography variant="body2">
                      {getSnapshotUnavailableReason(clearTarget)}
                    </Typography>
                  </Alert>
                )}

                {/* Administrator Clear Reason Input */}
                <TextField
                  fullWidth
                  required
                  multiline
                  rows={3}
                  label="Administrative Clear Reason *"
                  placeholder="State the reason for clearing this manual override (required for HR audit trail, minimum 5 characters)"
                  value={clearReason}
                  onChange={(e) => setClearReason(e.target.value)}
                  disabled={clearLoading || !isSnapshotAvailable(clearTarget)}
                  slotProps={{
                    htmlInput: {
                      maxLength: 500,
                    },
                  }}
                  error={clearReason.length > 0 && clearReason.trim().length < 5}
                  helperText={
                    clearReason.length > 0 && clearReason.trim().length < 5
                      ? "Clear reason must be at least 5 characters long (excluding whitespace)"
                      : `${clearReason.trim().length}/500 (Minimum 5 characters required)`
                  }
                  sx={{ mt: 1 }}
                />

                {/* Backend Error Display */}
                {clearError && (
                  <Alert severity="error">
                    {clearError}
                  </Alert>
                )}
              </Box>
            )}
          </DialogContent>

          <DialogActions sx={{ p: 2.5, px: 3 }}>
            <Button
              onClick={handleCloseClearDialog}
              disabled={clearLoading}
              sx={{ fontWeight: 600, color: "#666" }}
            >
              Cancel
            </Button>

            <Button
              variant="contained"
              disableElevation
              disabled={
                clearLoading ||
                !clearTarget ||
                !isSnapshotAvailable(clearTarget) ||
                clearReason.trim().length < 5 ||
                clearReason.trim().length > 500
              }
              onClick={handleConfirmClearOverride}
              startIcon={
                clearLoading ? (
                  <CircularProgress size={18} color="inherit" />
                ) : (
                  <SettingsBackupRestoreIcon />
                )
              }
              sx={{
                fontWeight: 700,
                borderRadius: 2,
                backgroundColor: "#d97706",
                "&:hover": {
                  backgroundColor: "#b45309",
                },
              }}
            >
              {clearLoading ? "Restoring..." : "Clear Override & Restore"}
            </Button>
          </DialogActions>
        </Dialog>
      )}

      {/* Global Snackbar Notification */}
      <Snackbar
        open={snackbar.open}
        autoHideDuration={6000}
        onClose={() => setSnackbar((prev) => ({ ...prev, open: false }))}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
      >
        <Alert
          severity={snackbar.severity}
          onClose={() => setSnackbar((prev) => ({ ...prev, open: false }))}
          variant="filled"
          sx={{ width: "100%" }}
        >
          {snackbar.message}
        </Alert>
      </Snackbar>
    </AdminLayout>
  );
};

export default Attendance;