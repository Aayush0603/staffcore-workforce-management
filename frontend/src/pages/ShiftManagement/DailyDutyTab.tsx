import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  MenuItem,
  Snackbar,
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
import AddIcon from "@mui/icons-material/Add";
import DeleteIcon from "@mui/icons-material/Delete";
import EditIcon from "@mui/icons-material/Edit";
import GroupAddIcon from "@mui/icons-material/GroupAdd";
import SearchIcon from "@mui/icons-material/Search";

import { SectionCard } from "../../components/common/SectionCard";
import {
  assignDailyDuty,
  bulkAssignDailyDuty,
  type DailyDutyRecord,
  deleteDailyDuty,
  getDailyDuties,
  updateDailyDuty,
} from "../../services/dailyDutyService";

interface EmployeeOption {
  id: number;
  employee_code?: string | null;
  full_name?: string | null;
  department_name?: string | null;
  status?: string | null;
}

interface ShiftOption {
  id: number;
  shift_name: string;
  start_time?: string | null;
  end_time?: string | null;
  required_hours?: number | string | null;
  grace_minutes?: number | null;
  overtime_allowed?: boolean | null;
}

interface DailyDutyTabProps {
  employees: EmployeeOption[];
  shifts: ShiftOption[];
}

const getTodayIst = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

const normalizeDate = (val?: string | null) =>
  val ? String(val).split("T")[0] : "";

export default function DailyDutyTab({ employees, shifts }: DailyDutyTabProps) {
  const [duties, setDuties] = useState<DailyDutyRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filterDate, setFilterDate] = useState<string>(getTodayIst());
  const [search, setSearch] = useState("");

  const [snackbar, setSnackbar] = useState<{
    open: boolean;
    message: string;
    severity: "success" | "error";
  }>({ open: false, message: "", severity: "success" });

  // Individual / Range Assign Dialog
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignMode, setAssignMode] = useState<"single" | "range">("single");
  const [assignEmployeeId, setAssignEmployeeId] = useState<number | "">("");
  const [assignShiftId, setAssignShiftId] = useState<number | "">("");
  const [assignDate, setAssignDate] = useState(getTodayIst());
  const [assignStartDate, setAssignStartDate] = useState(getTodayIst());
  const [assignEndDate, setAssignEndDate] = useState(getTodayIst());
  const [assignRemarks, setAssignRemarks] = useState("");
  const [assignSubmitting, setAssignSubmitting] = useState(false);
  const [assignError, setAssignError] = useState("");

  // Bulk Assign Dialog
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkDate, setBulkDate] = useState(getTodayIst());
  const [bulkShiftId, setBulkShiftId] = useState<number | "">("");
  const [bulkSelectedEmpIds, setBulkSelectedEmpIds] = useState<number[]>([]);
  const [bulkRemarks, setBulkRemarks] = useState("");
  const [bulkSubmitting, setBulkSubmitting] = useState(false);
  const [bulkError, setBulkError] = useState("");

  // Edit Dialog
  const [editTarget, setEditTarget] = useState<DailyDutyRecord | null>(null);
  const [editShiftId, setEditShiftId] = useState<number | "">("");
  const [editRemarks, setEditRemarks] = useState("");
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [editError, setEditError] = useState("");

  // Delete Confirmation Dialog
  const [deleteTarget, setDeleteTarget] = useState<DailyDutyRecord | null>(null);
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);

  const activeEmployees = useMemo(
    () =>
      employees.filter(
        (e) => !e.status || String(e.status).toUpperCase() === "ACTIVE"
      ),
    [employees]
  );

  const fetchDuties = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const res = await getDailyDuties(
        filterDate ? { duty_date: filterDate } : undefined
      );
      setDuties(Array.isArray(res?.data) ? res.data : []);
    } catch (err: any) {
      setError(
        err?.response?.data?.message || "Failed to load daily duty schedule."
      );
      setDuties([]);
    } finally {
      setLoading(false);
    }
  }, [filterDate]);

  useEffect(() => {
    void fetchDuties();
  }, [fetchDuties]);

  const filteredDuties = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return duties;
    return duties.filter(
      (d) =>
        d.full_name?.toLowerCase().includes(q) ||
        d.employee_code?.toLowerCase().includes(q) ||
        d.shift_name?.toLowerCase().includes(q) ||
        d.department_name?.toLowerCase().includes(q)
    );
  }, [duties, search]);

  const handleAssignSubmit = async () => {
    if (!assignEmployeeId || !assignShiftId) {
      setAssignError("Please select both an active employee and a shift.");
      return;
    }
    if (assignMode === "single" && !assignDate) {
      setAssignError("Please select a duty date.");
      return;
    }
    if (assignMode === "range") {
      if (!assignStartDate || !assignEndDate) {
        setAssignError("Please select both start date and end date.");
        return;
      }
      if (assignStartDate > assignEndDate) {
        setAssignError("Start date cannot be after end date.");
        return;
      }
    }

    try {
      setAssignSubmitting(true);
      setAssignError("");
      await assignDailyDuty(
        assignMode === "single"
          ? {
              employee_id: Number(assignEmployeeId),
              shift_id: Number(assignShiftId),
              duty_date: assignDate,
              remarks: assignRemarks.trim() || undefined,
            }
          : {
              employee_id: Number(assignEmployeeId),
              shift_id: Number(assignShiftId),
              start_date: assignStartDate,
              end_date: assignEndDate,
              remarks: assignRemarks.trim() || undefined,
            }
      );
      setAssignOpen(false);
      setSnackbar({
        open: true,
        message: "Daily duty assigned successfully.",
        severity: "success",
      });
      await fetchDuties();
    } catch (err: any) {
      setAssignError(
        err?.response?.data?.message || "Failed to assign daily duty."
      );
    } finally {
      setAssignSubmitting(false);
    }
  };

  const handleBulkSubmit = async () => {
    if (!bulkDate || !bulkShiftId || bulkSelectedEmpIds.length === 0) {
      setBulkError(
        "Please select a duty date, shift, and at least one active employee."
      );
      return;
    }
    try {
      setBulkSubmitting(true);
      setBulkError("");
      await bulkAssignDailyDuty({
        duty_date: bulkDate,
        assignments: bulkSelectedEmpIds.map((empId) => ({
          employee_id: empId,
          shift_id: Number(bulkShiftId),
          remarks: bulkRemarks.trim() || undefined,
        })),
      });
      setBulkOpen(false);
      setSnackbar({
        open: true,
        message: `Bulk daily duty assigned for ${bulkSelectedEmpIds.length} employee(s).`,
        severity: "success",
      });
      await fetchDuties();
    } catch (err: any) {
      setBulkError(
        err?.response?.data?.message || "Failed to bulk assign daily duties."
      );
    } finally {
      setBulkSubmitting(false);
    }
  };

  const handleEditSubmit = async () => {
    if (!editTarget || !editShiftId) {
      setEditError("Please select a shift.");
      return;
    }
    try {
      setEditSubmitting(true);
      setEditError("");
      await updateDailyDuty(
        editTarget.employee_id,
        normalizeDate(editTarget.duty_date),
        {
          shift_id: Number(editShiftId),
          remarks: editRemarks.trim() || undefined,
        }
      );
      setEditTarget(null);
      setSnackbar({
        open: true,
        message: "Daily duty updated successfully.",
        severity: "success",
      });
      await fetchDuties();
    } catch (err: any) {
      setEditError(
        err?.response?.data?.message || "Failed to update daily duty."
      );
    } finally {
      setEditSubmitting(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    try {
      setDeleteSubmitting(true);
      await deleteDailyDuty(
        deleteTarget.employee_id,
        normalizeDate(deleteTarget.duty_date)
      );
      setDeleteTarget(null);
      setSnackbar({
        open: true,
        message: "Daily duty deleted successfully.",
        severity: "success",
      });
      await fetchDuties();
    } catch (err: any) {
      setSnackbar({
        open: true,
        message:
          err?.response?.data?.message || "Failed to delete daily duty.",
        severity: "error",
      });
      setDeleteTarget(null);
    } finally {
      setDeleteSubmitting(false);
    }
  };

  return (
    <Box>
      <Alert severity="info" sx={{ mb: 2.5 }}>
        Daily Duty overrides an employee&apos;s shift for specific date(s) without
        altering their permanent shift assignment or history.
      </Alert>

      <SectionCard sx={{ mb: 3 }}>
        <Box
          sx={{
            display: "flex",
            flexDirection: { xs: "column", md: "row" },
            gap: 2,
            alignItems: { xs: "stretch", md: "center" },
            justifyContent: "space-between",
          }}
        >
          <Box sx={{ display: "flex", gap: 2, flexWrap: "wrap", flex: 1 }}>
            <TextField
              type="date"
              label="Duty Date"
              size="small"
              value={filterDate}
              onChange={(e) => setFilterDate(e.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
              sx={{ minWidth: 170 }}
            />
            <TextField
              size="small"
              placeholder="Search employee, code, or shift..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              slotProps={{
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchIcon fontSize="small" />
                    </InputAdornment>
                  ),
                },
              }}
              sx={{ minWidth: 260, flex: 1 }}
            />
          </Box>

          <Box sx={{ display: "flex", gap: 1.5, flexWrap: "wrap" }}>
            <Button
              variant="outlined"
              startIcon={<GroupAddIcon />}
              onClick={() => {
                setBulkDate(filterDate || getTodayIst());
                setBulkShiftId("");
                setBulkSelectedEmpIds([]);
                setBulkRemarks("");
                setBulkError("");
                setBulkOpen(true);
              }}
              sx={{ borderColor: "#123B50", color: "#123B50" }}
            >
              Bulk Assign
            </Button>
            <Button
              variant="contained"
              startIcon={<AddIcon />}
              onClick={() => {
                setAssignMode("single");
                setAssignEmployeeId("");
                setAssignShiftId("");
                setAssignDate(filterDate || getTodayIst());
                setAssignStartDate(filterDate || getTodayIst());
                setAssignEndDate(filterDate || getTodayIst());
                setAssignRemarks("");
                setAssignError("");
                setAssignOpen(true);
              }}
              sx={{ backgroundColor: "#087F75", "&:hover": { backgroundColor: "#06665E" } }}
            >
              Assign Daily Duty
            </Button>
          </Box>
        </Box>
      </SectionCard>

      <SectionCard>
        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}

        {loading ? (
          <Box sx={{ display: "flex", justifyContent: "center", py: 6 }}>
            <CircularProgress sx={{ color: "#087F75" }} />
          </Box>
        ) : filteredDuties.length === 0 ? (
          <Box sx={{ textAlign: "center", py: 6 }}>
            <Typography variant="body1" color="text.secondary">
              No daily duties scheduled for {filterDate || "the selected filter"}.
            </Typography>
          </Box>
        ) : (
          <TableContainer>
            <Table>
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontWeight: 700, color: "#123B50" }}>
                    Employee
                  </TableCell>
                  <TableCell sx={{ fontWeight: 700, color: "#123B50" }}>
                    Duty Date
                  </TableCell>
                  <TableCell sx={{ fontWeight: 700, color: "#123B50" }}>
                    Assigned Shift
                  </TableCell>
                  <TableCell sx={{ fontWeight: 700, color: "#123B50" }}>
                    Remarks
                  </TableCell>
                  <TableCell
                    align="right"
                    sx={{ fontWeight: 700, color: "#123B50" }}
                  >
                    Actions
                  </TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {filteredDuties.map((duty) => (
                  <TableRow key={`${duty.employee_id}-${duty.duty_date}`} hover>
                    <TableCell>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {duty.full_name || `Employee #${duty.employee_id}`}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {duty.employee_code || ""}
                        {duty.department_name ? ` • ${duty.department_name}` : ""}
                      </Typography>
                    </TableCell>
                    <TableCell>{normalizeDate(duty.duty_date)}</TableCell>
                    <TableCell>
                      <Chip
                        size="small"
                        label={`${duty.shift_name || `Shift #${duty.shift_id}`}${
                          duty.required_hours ? ` (${duty.required_hours}h)` : ""
                        }`}
                        sx={{
                          backgroundColor: "#E6F4F1",
                          color: "#087F75",
                          fontWeight: 600,
                        }}
                      />
                    </TableCell>
                    <TableCell>{duty.remarks || "—"}</TableCell>
                    <TableCell align="right">
                      <Tooltip title="Edit Daily Duty">
                        <IconButton
                          size="small"
                          onClick={() => {
                            setEditTarget(duty);
                            setEditShiftId(duty.shift_id);
                            setEditRemarks(duty.remarks || "");
                            setEditError("");
                          }}
                        >
                          <EditIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title="Delete Daily Duty">
                        <IconButton
                          size="small"
                          color="error"
                          onClick={() => setDeleteTarget(duty)}
                        >
                          <DeleteIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </SectionCard>

      {/* Assign Individual / Date-Range Daily Duty Dialog */}
      <Dialog
        open={assignOpen}
        onClose={() => !assignSubmitting && setAssignOpen(false)}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle sx={{ fontWeight: 700, color: "#123B50" }}>
          Assign Daily Duty
        </DialogTitle>
        <DialogContent dividers>
          {assignError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {assignError}
            </Alert>
          )}

          <TextField
            select
            fullWidth
            label="Assignment Mode"
            value={assignMode}
            onChange={(e) =>
              setAssignMode(e.target.value as "single" | "range")
            }
            sx={{ mb: 2 }}
          >
            <MenuItem value="single">Single Date</MenuItem>
            <MenuItem value="range">Date Range</MenuItem>
          </TextField>

          <TextField
            select
            fullWidth
            label="Active Employee"
            value={assignEmployeeId}
            onChange={(e) => setAssignEmployeeId(Number(e.target.value))}
            sx={{ mb: 2 }}
          >
            {activeEmployees.map((emp) => (
              <MenuItem key={emp.id} value={emp.id}>
                {emp.full_name} ({emp.employee_code})
              </MenuItem>
            ))}
          </TextField>

          <TextField
            select
            fullWidth
            label="Shift"
            value={assignShiftId}
            onChange={(e) => setAssignShiftId(Number(e.target.value))}
            sx={{ mb: 2 }}
          >
            {shifts.map((s) => (
              <MenuItem key={s.id} value={s.id}>
                {s.shift_name} ({s.required_hours || 8}h • Grace:{" "}
                {s.grace_minutes ?? 0}m • OT:{" "}
                {s.overtime_allowed !== false ? "Yes" : "No"})
              </MenuItem>
            ))}
          </TextField>

          {assignMode === "single" ? (
            <TextField
              type="date"
              fullWidth
              label="Duty Date"
              value={assignDate}
              onChange={(e) => setAssignDate(e.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
              sx={{ mb: 2 }}
            />
          ) : (
            <Box sx={{ display: "flex", gap: 2, mb: 2 }}>
              <TextField
                type="date"
                fullWidth
                label="Start Date"
                value={assignStartDate}
                onChange={(e) => setAssignStartDate(e.target.value)}
                slotProps={{ inputLabel: { shrink: true } }}
              />
              <TextField
                type="date"
                fullWidth
                label="End Date"
                value={assignEndDate}
                onChange={(e) => setAssignEndDate(e.target.value)}
                slotProps={{ inputLabel: { shrink: true } }}
              />
            </Box>
          )}

          <TextField
            fullWidth
            label="Remarks (optional)"
            value={assignRemarks}
            onChange={(e) => setAssignRemarks(e.target.value)}
          />
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button
            onClick={() => setAssignOpen(false)}
            disabled={assignSubmitting}
          >
            Cancel
          </Button>
          <Button
            variant="contained"
            onClick={handleAssignSubmit}
            disabled={assignSubmitting}
            sx={{ backgroundColor: "#087F75" }}
          >
            {assignSubmitting ? "Saving..." : "Assign Duty"}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Bulk Assign Daily Duty Dialog */}
      <Dialog
        open={bulkOpen}
        onClose={() => !bulkSubmitting && setBulkOpen(false)}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle sx={{ fontWeight: 700, color: "#123B50" }}>
          Bulk Assign Daily Duty
        </DialogTitle>
        <DialogContent dividers>
          {bulkError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {bulkError}
            </Alert>
          )}
          <TextField
            type="date"
            fullWidth
            label="Duty Date"
            value={bulkDate}
            onChange={(e) => setBulkDate(e.target.value)}
            slotProps={{ inputLabel: { shrink: true } }}
            sx={{ mb: 2 }}
          />
          <TextField
            select
            fullWidth
            label="Shift"
            value={bulkShiftId}
            onChange={(e) => setBulkShiftId(Number(e.target.value))}
            sx={{ mb: 2 }}
          >
            {shifts.map((s) => (
              <MenuItem key={s.id} value={s.id}>
                {s.shift_name} ({s.required_hours || 8}h)
              </MenuItem>
            ))}
          </TextField>
          <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 600 }}>
            Select Active Employees ({bulkSelectedEmpIds.length} selected)
          </Typography>
          <Box
            sx={{
              maxHeight: 220,
              overflowY: "auto",
              border: "1px solid #e2e8f0",
              borderRadius: 1,
              p: 1,
              mb: 2,
            }}
          >
            {activeEmployees.map((emp) => {
              const checked = bulkSelectedEmpIds.includes(emp.id);
              return (
                <Box
                  key={emp.id}
                  onClick={() =>
                    setBulkSelectedEmpIds((prev) =>
                      checked
                        ? prev.filter((id) => id !== emp.id)
                        : [...prev, emp.id]
                    )
                  }
                  sx={{
                    display: "flex",
                    alignItems: "center",
                    cursor: "pointer",
                    py: 0.5,
                  }}
                >
                  <Checkbox checked={checked} size="small" />
                  <Typography variant="body2">
                    {emp.full_name} ({emp.employee_code})
                  </Typography>
                </Box>
              );
            })}
          </Box>
          <TextField
            fullWidth
            label="Remarks (optional)"
            value={bulkRemarks}
            onChange={(e) => setBulkRemarks(e.target.value)}
          />
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setBulkOpen(false)} disabled={bulkSubmitting}>
            Cancel
          </Button>
          <Button
            variant="contained"
            onClick={handleBulkSubmit}
            disabled={bulkSubmitting}
            sx={{ backgroundColor: "#087F75" }}
          >
            {bulkSubmitting ? "Assigning..." : "Bulk Assign"}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Edit Daily Duty Dialog */}
      <Dialog
        open={Boolean(editTarget)}
        onClose={() => !editSubmitting && setEditTarget(null)}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle sx={{ fontWeight: 700, color: "#123B50" }}>
          Edit Daily Duty
        </DialogTitle>
        <DialogContent dividers>
          {editError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {editError}
            </Alert>
          )}
          <Typography variant="body2" sx={{ mb: 2, fontWeight: 600 }}>
            {editTarget?.full_name} — {normalizeDate(editTarget?.duty_date)}
          </Typography>
          <TextField
            select
            fullWidth
            label="Shift"
            value={editShiftId}
            onChange={(e) => setEditShiftId(Number(e.target.value))}
            sx={{ mb: 2 }}
          >
            {shifts.map((s) => (
              <MenuItem key={s.id} value={s.id}>
                {s.shift_name} ({s.required_hours || 8}h)
              </MenuItem>
            ))}
          </TextField>
          <TextField
            fullWidth
            label="Remarks (optional)"
            value={editRemarks}
            onChange={(e) => setEditRemarks(e.target.value)}
          />
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button
            onClick={() => setEditTarget(null)}
            disabled={editSubmitting}
          >
            Cancel
          </Button>
          <Button
            variant="contained"
            onClick={handleEditSubmit}
            disabled={editSubmitting}
            sx={{ backgroundColor: "#087F75" }}
          >
            {editSubmitting ? "Saving..." : "Save"}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Delete Daily Duty Confirmation Dialog */}
      <Dialog
        open={Boolean(deleteTarget)}
        onClose={() => !deleteSubmitting && setDeleteTarget(null)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle sx={{ fontWeight: 700, color: "#B91C1C" }}>
          Delete Daily Duty
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            Remove daily duty for{" "}
            <strong>{deleteTarget?.full_name}</strong> on{" "}
            <strong>{normalizeDate(deleteTarget?.duty_date)}</strong>?
          </Typography>
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button
            onClick={() => setDeleteTarget(null)}
            disabled={deleteSubmitting}
          >
            Cancel
          </Button>
          <Button
            variant="contained"
            color="error"
            onClick={handleDeleteConfirm}
            disabled={deleteSubmitting}
          >
            {deleteSubmitting ? "Deleting..." : "Delete"}
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={snackbar.open}
        autoHideDuration={4000}
        onClose={() => setSnackbar((prev) => ({ ...prev, open: false }))}
      >
        <Alert
          severity={snackbar.severity}
          onClose={() => setSnackbar((prev) => ({ ...prev, open: false }))}
        >
          {snackbar.message}
        </Alert>
      </Snackbar>
    </Box>
  );
}
