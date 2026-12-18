import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  InputAdornment,
  MenuItem,
  Snackbar,
  Switch,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import EventAvailableIcon from "@mui/icons-material/EventAvailable";
import HistoryIcon from "@mui/icons-material/History";
import NightsStayIcon from "@mui/icons-material/NightsStay";
import PeopleIcon from "@mui/icons-material/People";
import PersonOffIcon from "@mui/icons-material/PersonOff";
import SearchIcon from "@mui/icons-material/Search";

import AdminLayout from "../../layouts/AdminLayout/AdminLayout";
import { PageHeader } from "../../components/common/PageHeader";
import { SectionCard } from "../../components/common/SectionCard";
import { StatCard } from "../../components/common/StatCard";
import { StatusChip } from "../../components/common/StatusChip";
import { getEmployees } from "../../services/employeeService";
import {
  assignShift,
  createShift,
  getShiftHistory,
  getShifts,
} from "../../services/shiftService";
import DailyDutyTab from "./DailyDutyTab";

interface EmployeeRecord {
  id: number;
  employee_code?: string | null;
  full_name?: string | null;
  department_name?: string | null;
  status?: string | null;
  shift_id?: number | null;
  shift_name?: string | null;
}

interface ShiftRecord {
  id: number;
  shift_name: string;
  start_time?: string | null;
  end_time?: string | null;
  required_hours?: number | string | null;
  grace_minutes?: number | null;
  overtime_allowed?: boolean | null;
}

interface ShiftHistoryRecord {
  id: number;
  shift_id?: number | null;
  shift_name?: string | null;
  required_hours?: number | string | null;
  effective_from?: string | null;
  effective_to?: string | null;
}

type AssignmentStatusFilter = "ALL" | "ASSIGNED" | "UNASSIGNED";

const getTodayKolkataDate = (): string =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

const parseTimeToMinutes = (time?: string | null): number | null => {
  if (!time) return null;
  const parts = time.trim().split(":");
  if (parts.length < 2) return null;
  const hours = Number(parts[0]);
  const minutes = Number(parts[1]);
  if (Number.isNaN(hours) || Number.isNaN(minutes)) return null;
  return hours * 60 + minutes;
};

const isOvernightShift = (
  startTime?: string | null,
  endTime?: string | null
): boolean => {
  const startMinutes = parseTimeToMinutes(startTime);
  const endMinutes = parseTimeToMinutes(endTime);
  if (startMinutes === null || endMinutes === null) return false;
  return endMinutes < startMinutes;
};

const formatShiftTime = (time?: string | null): string => {
  if (!time) return "—";
  const parts = time.trim().split(":");
  if (parts.length < 2) return time;
  const hours = Number(parts[0]);
  const minutes = Number(parts[1]);
  if (Number.isNaN(hours) || Number.isNaN(minutes)) return time;

  const period = hours >= 12 ? "PM" : "AM";
  const displayHour = hours % 12 === 0 ? 12 : hours % 12;
  const displayMinutes = String(minutes).padStart(2, "0");
  return `${displayHour}:${displayMinutes} ${period}`;
};

const formatRequiredHours = (
  requiredHours?: number | string | null
): string | null => {
  if (requiredHours === null || requiredHours === undefined || requiredHours === "") {
    return null;
  }
  const num = Number(requiredHours);
  if (Number.isNaN(num)) return null;
  const formatted = Number.isInteger(num) ? String(num) : String(num);
  return `${formatted}h`;
};

const formatDate = (value?: string | null): string => {
  if (!value) return "—";
  const datePart = value.slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datePart);
  if (!match) return value;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcDate = new Date(Date.UTC(year, month - 1, day));

  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(utcDate);
};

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

const ShiftManagement = () => {
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [shifts, setShifts] = useState<ShiftRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState("");

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] =
    useState<AssignmentStatusFilter>("ALL");

  const [openDialog, setOpenDialog] = useState(false);
  const [selectedEmployee, setSelectedEmployee] =
    useState<EmployeeRecord | null>(null);
  const [shiftId, setShiftId] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(getTodayKolkataDate);
  const [dialogError, setDialogError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyEmployee, setHistoryEmployee] =
    useState<EmployeeRecord | null>(null);
  const [shiftHistory, setShiftHistory] = useState<ShiftHistoryRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");

  const [activeTab, setActiveTab] = useState<"assignments" | "daily_duty">("assignments");

  const [createShiftOpen, setCreateShiftOpen] = useState(false);
  const [newShiftName, setNewShiftName] = useState("");
  const [newStartTime, setNewStartTime] = useState("08:00");
  const [newEndTime, setNewEndTime] = useState("16:00");
  const [newRequiredHours, setNewRequiredHours] = useState("8");
  const [newGraceMinutes, setNewGraceMinutes] = useState("0");
  const [newOvertimeAllowed, setNewOvertimeAllowed] = useState(true);
  const [createShiftError, setCreateShiftError] = useState("");
  const [createShiftSubmitting, setCreateShiftSubmitting] = useState(false);

  const [snackbarMessage, setSnackbarMessage] = useState("");

  const fetchPageData = useCallback(async () => {
    try {
      setLoading(true);
      setFetchError("");

      const [employeesResponse, shiftsResponse] = await Promise.all([
        getEmployees(),
        getShifts(),
      ]);

      setEmployees(employeesResponse?.data || []);
      setShifts(shiftsResponse?.data || []);
    } catch (error) {
      console.error("Failed to fetch shift management data:", error);
      setFetchError(
        getErrorMessage(
          error,
          "Failed to load employees and shift schedules. Please try again."
        )
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    const loadInitialData = async () => {
      try {
        const [employeesResponse, shiftsResponse] = await Promise.all([
          getEmployees(),
          getShifts(),
        ]);

        if (!cancelled) {
          setEmployees(employeesResponse?.data || []);
          setShifts(shiftsResponse?.data || []);
          setFetchError("");
        }
      } catch (error) {
        console.error("Failed to fetch shift management data:", error);
        if (!cancelled) {
          setFetchError(
            getErrorMessage(
              error,
              "Failed to load employees and shift schedules. Please try again."
            )
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadInitialData();

    return () => {
      cancelled = true;
    };
  }, []);

  const shiftsById = useMemo(() => {
    const map = new Map<number, ShiftRecord>();
    shifts.forEach((shift) => {
      map.set(shift.id, shift);
    });
    return map;
  }, [shifts]);

  const assignedCount = useMemo(
    () => employees.filter((employee) => Boolean(employee.shift_id)).length,
    [employees]
  );

  const unassignedCount = useMemo(
    () => employees.filter((employee) => !employee.shift_id).length,
    [employees]
  );

  const filteredEmployees = useMemo(() => {
    const searchValue = search.trim().toLowerCase();

    const filtered = employees.filter((employee) => {
      const isAssigned = Boolean(employee.shift_id);

      if (statusFilter === "ASSIGNED" && !isAssigned) {
        return false;
      }
      if (statusFilter === "UNASSIGNED" && isAssigned) {
        return false;
      }

      if (!searchValue) {
        return true;
      }

      return (
        employee.full_name?.toLowerCase().includes(searchValue) ||
        employee.employee_code?.toLowerCase().includes(searchValue) ||
        employee.department_name?.toLowerCase().includes(searchValue) ||
        employee.shift_name?.toLowerCase().includes(searchValue)
      );
    });

    return [...filtered].sort((a, b) => {
      const aAssigned = Boolean(a.shift_id);
      const bAssigned = Boolean(b.shift_id);

      if (aAssigned !== bAssigned) {
        return aAssigned ? -1 : 1;
      }

      return (a.full_name || "").localeCompare(b.full_name || "");
    });
  }, [employees, search, statusFilter]);

  const selectedShift = useMemo(() => {
    if (!shiftId) return null;
    return shiftsById.get(Number(shiftId)) || null;
  }, [shiftId, shiftsById]);

  const hasActiveFilters = search.trim().length > 0 || statusFilter !== "ALL";

  const handleClearFilters = () => {
    setSearch("");
    setStatusFilter("ALL");
  };

  const handleOpenDialog = (employee: EmployeeRecord) => {
    setSelectedEmployee(employee);
    setShiftId(employee.shift_id ? String(employee.shift_id) : "");
    setEffectiveFrom(getTodayKolkataDate());
    setDialogError("");
    setOpenDialog(true);
  };

  const handleCloseDialog = () => {
    if (submitting) return;
    setOpenDialog(false);
    setSelectedEmployee(null);
    setShiftId("");
    setDialogError("");
  };

  const handleAssignShift = async () => {
    if (!selectedEmployee || !shiftId) {
      setDialogError("Please select a shift.");
      return;
    }

    if (!effectiveFrom) {
      setDialogError("Please select an effective date.");
      return;
    }

    try {
      setSubmitting(true);
      setDialogError("");

      await assignShift({
        employee_id: selectedEmployee.id,
        shift_id: Number(shiftId),
        effective_from: effectiveFrom,
      });

      setOpenDialog(false);
      setSelectedEmployee(null);
      setShiftId("");
      setSnackbarMessage("Shift assigned successfully.");
    } catch (error) {
      console.error("Failed to assign shift:", error);
      setDialogError(
        getErrorMessage(error, "Failed to assign shift. Please try again.")
      );
      return;
    } finally {
      setSubmitting(false);
    }

    try {
      const employeesResponse = await getEmployees();
      setEmployees(employeesResponse?.data || []);
      setFetchError("");
    } catch (error) {
      console.error("Failed to refresh employees after shift assignment:", error);
      setFetchError(
        getErrorMessage(
          error,
          "Shift was assigned, but failed to refresh the employee list. Please retry."
        )
      );
    }
  };

  const handleViewHistory = async (employee: EmployeeRecord) => {
    setHistoryEmployee(employee);
    setShiftHistory([]);
    setHistoryError("");
    setHistoryOpen(true);
    setHistoryLoading(true);

    try {
      const response = await getShiftHistory(employee.id);
      setShiftHistory(response?.data || []);
    } catch (error) {
      console.error("Failed to fetch shift history:", error);
      setHistoryError(
        getErrorMessage(error, "Failed to fetch shift history.")
      );
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleCloseHistory = () => {
    setHistoryOpen(false);
    setShiftHistory([]);
    setHistoryEmployee(null);
    setHistoryError("");
  };

  return (
    <AdminLayout>
      <PageHeader
        title="Shift Management"
        subtitle="Assign employee work shifts, review shift timings, and track assignment history."
        actions={
          activeTab === "assignments" ? (
            <Button
              variant="contained"
              startIcon={<AddIcon />}
              onClick={() => {
                setNewShiftName("");
                setNewStartTime("08:00");
                setNewEndTime("16:00");
                setNewRequiredHours("8");
                setNewGraceMinutes("0");
                setNewOvertimeAllowed(true);
                setCreateShiftError("");
                setCreateShiftOpen(true);
              }}
              sx={{
                backgroundColor: "#087F75",
                "&:hover": { backgroundColor: "#06665E" },
              }}
            >
              Create Shift
            </Button>
          ) : undefined
        }
      />

      <Box sx={{ borderBottom: 1, borderColor: "divider", mb: 3 }}>
        <Tabs
          value={activeTab}
          onChange={(_, val) => setActiveTab(val)}
          textColor="primary"
          indicatorColor="primary"
        >
          <Tab value="assignments" label="Shift Assignments" sx={{ fontWeight: 600 }} />
          <Tab value="daily_duty" label="Daily Duty" sx={{ fontWeight: 600 }} />
        </Tabs>
      </Box>

      {activeTab === "daily_duty" ? (
        <DailyDutyTab employees={employees} shifts={shifts} />
      ) : (
        <>

      {/* Summary Cards */}
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: {
            xs: "1fr",
            sm: "repeat(3, 1fr)",
          },
          gap: 2.5,
          mb: 3,
        }}
      >
        <StatCard
          label="Total Employees"
          value={employees.length}
          accentColor="#123B50"
          icon={<PeopleIcon />}
        />
        <StatCard
          label="Assigned Shifts"
          value={assignedCount}
          accentColor="#087F75"
          icon={<EventAvailableIcon />}
        />
        <StatCard
          label="Unassigned Employees"
          value={unassignedCount}
          accentColor="#B91C1C"
          icon={<PersonOffIcon />}
        />
      </Box>

      {/* Search & Filter */}
      <SectionCard sx={{ mb: 3 }}>
        <Box
          sx={{
            display: "flex",
            flexDirection: { xs: "column", sm: "row" },
            gap: 2,
            alignItems: { xs: "stretch", sm: "center" },
          }}
        >
          <TextField
            fullWidth
            size="small"
            placeholder="Search by employee name, code, department, or shift..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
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

          <TextField
            select
            size="small"
            label="Assignment Status"
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as AssignmentStatusFilter)
            }
            sx={{ minWidth: { xs: "100%", sm: 200 } }}
          >
            <MenuItem value="ALL">All Employees</MenuItem>
            <MenuItem value="ASSIGNED">Assigned</MenuItem>
            <MenuItem value="UNASSIGNED">Unassigned</MenuItem>
          </TextField>

          {hasActiveFilters && (
            <Button
              variant="outlined"
              size="small"
              onClick={handleClearFilters}
              sx={{ whiteSpace: "nowrap", flexShrink: 0 }}
            >
              Clear Filters
            </Button>
          )}
        </Box>
      </SectionCard>

      {/* Fetch Error Banner */}
      {fetchError && (
        <Alert
          severity="error"
          sx={{ mb: 3 }}
          action={
            <Button color="inherit" size="small" onClick={() => void fetchPageData()}>
              Retry
            </Button>
          }
        >
          {fetchError}
        </Alert>
      )}

      {/* Employee Shift Table */}
      <SectionCard noPadding>
        {loading ? (
          <Box
            sx={{
              py: 6,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 1.5,
            }}
          >
            <CircularProgress size={28} />
            <Typography variant="body2" color="text.secondary">
              Loading shift assignments...
            </Typography>
          </Box>
        ) : fetchError ? (
          <Box sx={{ py: 5, px: 3, textAlign: "center" }}>
            <Typography variant="body2" color="text.secondary">
              Unable to display employee shift assignments right now.
            </Typography>
          </Box>
        ) : (
          <TableContainer sx={{ overflowX: "auto" }}>
            <Table sx={{ minWidth: 760 }}>
              <TableHead>
                <TableRow>
                  <TableCell>Employee Code</TableCell>
                  <TableCell>Employee Name</TableCell>
                  <TableCell>Department</TableCell>
                  <TableCell>Current Shift</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell align="right">Actions</TableCell>
                </TableRow>
              </TableHead>

              <TableBody>
                {employees.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} align="center" sx={{ py: 6 }}>
                      <Typography variant="body2" color="text.secondary">
                        No employees found.
                      </Typography>
                    </TableCell>
                  </TableRow>
                ) : filteredEmployees.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} align="center" sx={{ py: 6 }}>
                      <Typography
                        variant="body2"
                        color="text.secondary"
                        sx={{ mb: 1.5 }}
                      >
                        No employees match your current search or filter criteria.
                      </Typography>
                      <Button
                        size="small"
                        variant="outlined"
                        onClick={handleClearFilters}
                      >
                        Clear Filters
                      </Button>
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredEmployees.map((employee) => {
                    const isAssigned = Boolean(employee.shift_id);
                    const shiftDetails = employee.shift_id
                      ? shiftsById.get(employee.shift_id)
                      : undefined;
                    const hoursLabel = formatRequiredHours(
                      shiftDetails?.required_hours
                    );
                    const overnight = isOvernightShift(
                      shiftDetails?.start_time,
                      shiftDetails?.end_time
                    );

                    return (
                      <TableRow key={employee.id} hover>
                        <TableCell>
                          <Typography variant="body2" sx={{ fontWeight: 500 }}>
                            {employee.employee_code || "—"}
                          </Typography>
                        </TableCell>

                        <TableCell>
                          <Typography variant="body2" sx={{ fontWeight: 600 }}>
                            {employee.full_name || "—"}
                          </Typography>
                        </TableCell>

                        <TableCell>
                          <Typography variant="body2" color="text.secondary">
                            {employee.department_name || "—"}
                          </Typography>
                        </TableCell>

                        <TableCell>
                          {isAssigned ? (
                            <Box>
                              <Box
                                sx={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 0.75,
                                  flexWrap: "wrap",
                                }}
                              >
                                <Typography
                                  variant="body2"
                                  sx={{ fontWeight: 600 }}
                                >
                                  {shiftDetails?.shift_name ||
                                    employee.shift_name ||
                                    "Assigned"}
                                </Typography>
                                {overnight && (
                                  <Chip
                                    size="small"
                                    icon={
                                      <NightsStayIcon
                                        sx={{ fontSize: "14px !important" }}
                                      />
                                    }
                                    label="Overnight"
                                    sx={{
                                      height: 20,
                                      fontSize: "0.7rem",
                                      backgroundColor: "#EFF6FF",
                                      color: "#1D4ED8",
                                      border: "1px solid #BFDBFE",
                                    }}
                                  />
                                )}
                              </Box>
                              {shiftDetails && (
                                <Typography
                                  variant="caption"
                                  color="text.secondary"
                                  sx={{ display: "block", mt: 0.25 }}
                                >
                                  {formatShiftTime(shiftDetails.start_time)} –{" "}
                                  {formatShiftTime(shiftDetails.end_time)}
                                  {hoursLabel ? ` • ${hoursLabel}` : ""}
                                  {` • Grace: ${shiftDetails.grace_minutes ?? 0}m`}
                                  {` • OT: ${shiftDetails.overtime_allowed !== false ? "Yes" : "No"}`}
                                </Typography>
                              )}
                            </Box>
                          ) : (
                            <Typography variant="body2" color="text.secondary">
                              Not Assigned
                            </Typography>
                          )}
                        </TableCell>

                        <TableCell>
                          <StatusChip
                            label={isAssigned ? "Assigned" : "Unassigned"}
                            tone={isAssigned ? "success" : "error"}
                          />
                        </TableCell>

                        <TableCell align="right">
                          <Box
                            sx={{
                              display: "flex",
                              flexDirection: "row",
                              gap: 1,
                              justifyContent: "flex-end",
                              alignItems: "center",
                              flexWrap: "nowrap",
                            }}
                          >
                            <Button
                              variant="contained"
                              size="small"
                              disabled={Boolean(
                                employee.status &&
                                  employee.status.toUpperCase() !== "ACTIVE"
                              )}
                              onClick={() => handleOpenDialog(employee)}
                              sx={{
                                whiteSpace: "nowrap",
                                backgroundColor: "#123B50",
                                "&:hover": {
                                  backgroundColor: "#087F75",
                                },
                              }}
                            >
                              {isAssigned ? "Change Shift" : "Assign Shift"}
                            </Button>

                            <Button
                              size="small"
                              variant="outlined"
                              startIcon={<HistoryIcon fontSize="small" />}
                              onClick={() => void handleViewHistory(employee)}
                              sx={{ whiteSpace: "nowrap" }}
                            >
                              History
                            </Button>
                          </Box>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </SectionCard>

      {/* Assign / Change Shift Dialog */}
      <Dialog
        open={openDialog}
        onClose={handleCloseDialog}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle sx={{ fontWeight: 700, color: "#123B50" }}>
          {selectedEmployee?.shift_id
            ? "Change Employee Shift"
            : "Assign Employee Shift"}
        </DialogTitle>

        <DialogContent dividers>
          {dialogError && (
            <Alert severity="error" sx={{ mb: 2.5 }}>
              {dialogError}
            </Alert>
          )}

          <TextField
            fullWidth
            label="Employee"
            value={selectedEmployee?.full_name || ""}
            disabled
            sx={{ mt: 0.5, mb: 2.5 }}
          />

          <TextField
            select
            fullWidth
            required
            label="Shift"
            value={shiftId}
            onChange={(e) => {
              setShiftId(e.target.value);
              if (dialogError) setDialogError("");
            }}
            sx={{ mb: selectedShift ? 2 : 2.5 }}
          >
            {shifts.map((shift) => {
              const hoursLabel = formatRequiredHours(shift.required_hours);
              const overnight = isOvernightShift(
                shift.start_time,
                shift.end_time
              );

              return (
                <MenuItem key={shift.id} value={String(shift.id)}>
                  <Box
                    sx={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      width: "100%",
                      gap: 1.5,
                    }}
                  >
                    <Box>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {shift.shift_name}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {formatShiftTime(shift.start_time)} –{" "}
                        {formatShiftTime(shift.end_time)}
                        {hoursLabel ? ` • ${hoursLabel}` : ""}
                      </Typography>
                    </Box>
                    {overnight && (
                      <Chip
                        size="small"
                        icon={
                          <NightsStayIcon
                            sx={{ fontSize: "14px !important" }}
                          />
                        }
                        label="Overnight"
                        sx={{
                          height: 22,
                          fontSize: "0.72rem",
                          backgroundColor: "#EFF6FF",
                          color: "#1D4ED8",
                          border: "1px solid #BFDBFE",
                        }}
                      />
                    )}
                  </Box>
                </MenuItem>
              );
            })}
          </TextField>

          {selectedShift && (
            <Box
              sx={{
                mb: 2.5,
                p: 1.5,
                borderRadius: 2,
                backgroundColor: "#F4F7F9",
                border: "1px solid #E2E8F0",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 1,
              }}
            >
              <Box>
                <Typography variant="caption" color="text.secondary">
                  Selected Schedule
                </Typography>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {formatShiftTime(selectedShift.start_time)} –{" "}
                  {formatShiftTime(selectedShift.end_time)}
                  {formatRequiredHours(selectedShift.required_hours)
                    ? ` (${formatRequiredHours(selectedShift.required_hours)} required)`
                    : ""}
                </Typography>
              </Box>
              {isOvernightShift(
                selectedShift.start_time,
                selectedShift.end_time
              ) && (
                <StatusChip label="Overnight Shift" tone="info" />
              )}
            </Box>
          )}

          <TextField
            type="date"
            fullWidth
            required
            label="Effective From"
            slotProps={{ inputLabel: { shrink: true } }}
            value={effectiveFrom}
            onChange={(e) => {
              setEffectiveFrom(e.target.value);
              if (dialogError) setDialogError("");
            }}
            helperText="Defaults to today's date (Asia/Kolkata). Prior active assignments are closed one day before this date."
          />
        </DialogContent>

        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={handleCloseDialog} disabled={submitting}>
            Cancel
          </Button>

          <Button
            variant="contained"
            onClick={() => void handleAssignShift()}
            disabled={submitting}
            startIcon={
              submitting ? (
                <CircularProgress size={16} color="inherit" />
              ) : undefined
            }
            sx={{
              backgroundColor: "#123B50",
              "&:hover": {
                backgroundColor: "#087F75",
              },
            }}
          >
            {submitting ? "Saving..." : "Save"}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Shift History Dialog */}
      <Dialog
        open={historyOpen}
        onClose={handleCloseHistory}
        fullWidth
        maxWidth="md"
      >
        <DialogTitle sx={{ fontWeight: 700, color: "#123B50" }}>
          Shift History
        </DialogTitle>

        <DialogContent dividers>
          <Typography variant="subtitle2" sx={{ mb: 2, color: "#123B50" }}>
            Employee: {historyEmployee?.full_name || "—"}
          </Typography>

          {historyLoading ? (
            <Box
              sx={{
                py: 5,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 1.5,
              }}
            >
              <CircularProgress size={26} />
              <Typography variant="body2" color="text.secondary">
                Loading shift history...
              </Typography>
            </Box>
          ) : historyError ? (
            <Alert severity="error">{historyError}</Alert>
          ) : shiftHistory.length === 0 ? (
            <Typography color="text.secondary" sx={{ py: 3 }}>
              No shift history found for this employee.
            </Typography>
          ) : (
            <TableContainer sx={{ overflowX: "auto" }}>
              <Table sx={{ minWidth: 520 }}>
                <TableHead>
                  <TableRow>
                    <TableCell>Shift</TableCell>
                    <TableCell>Required Hours</TableCell>
                    <TableCell>From</TableCell>
                    <TableCell>To</TableCell>
                  </TableRow>
                </TableHead>

                <TableBody>
                  {shiftHistory.map((history) => {
                    const hoursLabel = formatRequiredHours(
                      history.required_hours
                    );

                    return (
                      <TableRow key={history.id} hover>
                        <TableCell>
                          <Typography variant="body2" sx={{ fontWeight: 600 }}>
                            {history.shift_name || "—"}
                          </Typography>
                        </TableCell>

                        <TableCell>
                          <Typography variant="body2" color="text.secondary">
                            {hoursLabel || "—"}
                          </Typography>
                        </TableCell>

                        <TableCell>
                          <Typography variant="body2">
                            {formatDate(history.effective_from)}
                          </Typography>
                        </TableCell>

                        <TableCell>
                          {history.effective_to ? (
                            <Typography variant="body2">
                              {formatDate(history.effective_to)}
                            </Typography>
                          ) : (
                            <StatusChip label="Current" tone="success" />
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </DialogContent>

        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={handleCloseHistory}>Close</Button>
        </DialogActions>
      </Dialog>
        </>
      )}

      {/* Create Shift Dialog */}
      <Dialog
        open={createShiftOpen}
        onClose={() => !createShiftSubmitting && setCreateShiftOpen(false)}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle sx={{ fontWeight: 700, color: "#123B50" }}>
          Create New Shift
        </DialogTitle>
        <DialogContent dividers>
          {createShiftError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {createShiftError}
            </Alert>
          )}
          <TextField
            fullWidth
            required
            label="Shift Name"
            value={newShiftName}
            onChange={(e) => setNewShiftName(e.target.value)}
            sx={{ mb: 2 }}
          />
          <Box sx={{ display: "flex", gap: 2, mb: 2 }}>
            <TextField
              type="time"
              fullWidth
              required
              label="Start Time"
              value={newStartTime}
              onChange={(e) => setNewStartTime(e.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
            />
            <TextField
              type="time"
              fullWidth
              required
              label="End Time"
              value={newEndTime}
              onChange={(e) => setNewEndTime(e.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
            />
          </Box>
          <Box sx={{ display: "flex", gap: 2, mb: 2 }}>
            <TextField
              type="number"
              fullWidth
              required
              label="Required Hours"
              value={newRequiredHours}
              onChange={(e) => setNewRequiredHours(e.target.value)}
              slotProps={{ htmlInput: { min: 0.5, step: 0.5 } }}
            />
            <TextField
              type="number"
              fullWidth
              label="Grace Minutes"
              value={newGraceMinutes}
              onChange={(e) => setNewGraceMinutes(e.target.value)}
              slotProps={{ htmlInput: { min: 0, step: 1 } }}
            />
          </Box>
          <FormControlLabel
            control={
              <Switch
                checked={newOvertimeAllowed}
                onChange={(e) => setNewOvertimeAllowed(e.target.checked)}
              />
            }
            label="Overtime Allowed"
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button
            onClick={() => setCreateShiftOpen(false)}
            disabled={createShiftSubmitting}
          >
            Cancel
          </Button>
          <Button
            variant="contained"
            disabled={createShiftSubmitting}
            onClick={async () => {
              const reqHours = Number(newRequiredHours);
              const graceMins = Number(newGraceMinutes || 0);
              if (!newShiftName.trim()) {
                setCreateShiftError("Shift name is required.");
                return;
              }
              if (!Number.isFinite(reqHours) || reqHours <= 0) {
                setCreateShiftError("Required hours must be greater than 0.");
                return;
              }
              if (!Number.isFinite(graceMins) || graceMins < 0) {
                setCreateShiftError("Grace minutes must be 0 or greater.");
                return;
              }
              try {
                setCreateShiftSubmitting(true);
                setCreateShiftError("");
                await createShift({
                  shift_name: newShiftName.trim(),
                  start_time: newStartTime,
                  end_time: newEndTime,
                  required_hours: reqHours,
                  grace_minutes: graceMins,
                  overtime_allowed: newOvertimeAllowed,
                });
                setCreateShiftOpen(false);
                setSnackbarMessage("Shift created successfully.");
                await fetchPageData();
              } catch (err: any) {
                setCreateShiftError(
                  err?.response?.data?.message || "Failed to create shift."
                );
              } finally {
                setCreateShiftSubmitting(false);
              }
            }}
            sx={{ backgroundColor: "#087F75" }}
          >
            {createShiftSubmitting ? "Creating..." : "Create Shift"}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Success Snackbar */}
      <Snackbar
        open={Boolean(snackbarMessage)}
        autoHideDuration={4000}
        onClose={() => setSnackbarMessage("")}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
      >
        <Alert
          onClose={() => setSnackbarMessage("")}
          severity="success"
          variant="filled"
          sx={{ width: "100%" }}
        >
          {snackbarMessage}
        </Alert>
      </Snackbar>
    </AdminLayout>
  );
};

export default ShiftManagement;
