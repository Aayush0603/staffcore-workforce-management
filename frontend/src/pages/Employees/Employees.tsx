import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import {
  Alert,
  Avatar,
  Box,
  Button,
  CircularProgress,
  IconButton,
  InputAdornment,
  Menu,
  MenuItem,
  Pagination,
  Snackbar,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TableSortLabel,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import PeopleAltIcon from "@mui/icons-material/PeopleAlt";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import CancelIcon from "@mui/icons-material/Cancel";
import EditRoundedIcon from "@mui/icons-material/EditRounded";
import DeleteRoundedIcon from "@mui/icons-material/DeleteRounded";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import AddIcon from "@mui/icons-material/Add";
import SearchIcon from "@mui/icons-material/Search";
import RefreshIcon from "@mui/icons-material/Refresh";

import AdminLayout from "../../layouts/AdminLayout/AdminLayout";
import { PageHeader } from "../../components/common/PageHeader";
import { StatCard } from "../../components/common/StatCard";
import { SectionCard } from "../../components/common/SectionCard";
import { StatusChip } from "../../components/common/StatusChip";
import { useAuth } from "../../context/AuthContext";
import { getEmployees, deleteEmployee } from "../../services/employeeService";

interface EmployeeRecord {
  id: number;
  employee_code: string;
  full_name: string;
  email?: string | null;
  phone?: string | null;
  designation?: string | null;
  joining_date?: string | null;
  leaving_date?: string | null;
  status?: string | null;
  department_id?: number | null;
  shift_id?: number | null;
  department_name?: string | null;
  shift_name?: string | null;
}

type SortField =
  | "employee_code"
  | "full_name"
  | "department_name"
  | "designation"
  | "shift_name"
  | "status";

const ROWS_PER_PAGE = 10;

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

const getStatusLabel = (status: string | null | undefined): "Active" | "Inactive" => {
  return status === "ACTIVE" ? "Active" : "Inactive";
};

const getInitials = (name: string | null | undefined): string => {
  if (!name) return "U";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "U";
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || "")
    .join("");
};

const Employees = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isAdmin = user?.role === "ADMIN";
  const isMountedRef = useRef(true);

  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState("");
  const [selectedDepartment, setSelectedDepartment] = useState("ALL");
  const [selectedStatus, setSelectedStatus] = useState("ALL");
  const [sortField, setSortField] = useState<SortField>("employee_code");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);

  const [menuAnchorEl, setMenuAnchorEl] = useState<null | HTMLElement>(null);
  const [menuEmployee, setMenuEmployee] = useState<EmployeeRecord | null>(null);

  const [snackbar, setSnackbar] = useState<{
    open: boolean;
    message: string;
    severity: "success" | "error";
  }>({
    open: false,
    message: "",
    severity: "success",
  });

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadEmployees = useCallback(async () => {
    if (!isMountedRef.current) return;
    setLoading(true);
    setFetchError(null);
    try {
      const response = await getEmployees();
      if (!isMountedRef.current) return;
      const list = Array.isArray(response?.data) ? response.data : [];
      setEmployees(list);
    } catch (error) {
      console.error("Failed to fetch employees:", error);
      if (!isMountedRef.current) return;
      setEmployees([]);
      setFetchError("Failed to load employee directory. Please try again.");
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadEmployees();
    }, 0);
    return () => {
      clearTimeout(timer);
    };
  }, [loadEmployees]);

  const handleOpenActionsMenu = (
    event: React.MouseEvent<HTMLElement>,
    employee: EmployeeRecord
  ) => {
    setMenuAnchorEl(event.currentTarget);
    setMenuEmployee(employee);
  };

  const handleCloseActionsMenu = () => {
    setMenuAnchorEl(null);
    setMenuEmployee(null);
  };

  const handleDeleteEmployee = async (employee: EmployeeRecord) => {
    handleCloseActionsMenu();

    const confirmed = window.confirm(
      `Are you sure you want to delete ${employee.full_name}?`
    );
    if (!confirmed) return;

    try {
      await deleteEmployee(employee.id);
      setSnackbar({
        open: true,
        message: "Employee deleted successfully.",
        severity: "success",
      });
      await loadEmployees();
    } catch (error) {
      console.error("Failed to delete employee:", error);
      const err = error as { response?: { data?: { message?: string } } };
      setSnackbar({
        open: true,
        message: err?.response?.data?.message || "Failed to delete employee.",
        severity: "error",
      });
    }
  };

  const allDepartments = useMemo(() => {
    return Array.from(
      new Set(
        employees
          .map((emp) => emp.department_name?.trim())
          .filter((dept): dept is string => Boolean(dept))
      )
    ).sort((a, b) => a.localeCompare(b));
  }, [employees]);

  const activeCount = useMemo(
    () => employees.filter((emp) => emp.status === "ACTIVE").length,
    [employees]
  );

  const inactiveCount = useMemo(
    () => employees.filter((emp) => emp.status === "INACTIVE").length,
    [employees]
  );

  const filteredEmployees = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();

    const filtered = employees.filter((emp) => {
      const matchesSearch =
        !query ||
        emp.full_name?.toLowerCase().includes(query) ||
        emp.employee_code?.toLowerCase().includes(query) ||
        emp.department_name?.toLowerCase().includes(query) ||
        emp.designation?.toLowerCase().includes(query) ||
        emp.email?.toLowerCase().includes(query);

      const matchesDepartment =
        selectedDepartment === "ALL" ||
        (emp.department_name?.trim() || "") === selectedDepartment;

      const label = getStatusLabel(emp.status);
      const matchesStatus =
        selectedStatus === "ALL" || label === selectedStatus;

      return matchesSearch && matchesDepartment && matchesStatus;
    });

    const getSortValue = (emp: EmployeeRecord, field: SortField): string => {
      switch (field) {
        case "employee_code":
          return emp.employee_code || "";
        case "full_name":
          return emp.full_name || "";
        case "department_name":
          return emp.department_name || "Unassigned";
        case "designation":
          return emp.designation || "";
        case "shift_name":
          return emp.shift_name || "";
        case "status":
          return getStatusLabel(emp.status);
      }
    };

    return [...filtered].sort((a, b) => {
      const valA = getSortValue(a, sortField);
      const valB = getSortValue(b, sortField);
      const cmp = naturalCollator.compare(valA, valB);
      if (cmp !== 0) {
        return sortDirection === "asc" ? cmp : -cmp;
      }
      return naturalCollator.compare(a.employee_code || "", b.employee_code || "");
    });
  }, [employees, searchTerm, selectedDepartment, selectedStatus, sortField, sortDirection]);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDirection("asc");
    }
    setPage(1);
  };

  const totalPages = Math.max(1, Math.ceil(filteredEmployees.length / ROWS_PER_PAGE));
  const safePage = Math.min(page, totalPages);

  const paginatedEmployees = useMemo(() => {
    const start = (safePage - 1) * ROWS_PER_PAGE;
    return filteredEmployees.slice(start, start + ROWS_PER_PAGE);
  }, [filteredEmployees, safePage]);

  const startEntry =
    filteredEmployees.length > 0 ? (safePage - 1) * ROWS_PER_PAGE + 1 : 0;
  const endEntry = Math.min(safePage * ROWS_PER_PAGE, filteredEmployees.length);

  const hasActiveFilters =
    Boolean(searchTerm.trim()) ||
    selectedDepartment !== "ALL" ||
    selectedStatus !== "ALL";

  const handleClearFilters = () => {
    setSearchTerm("");
    setSelectedDepartment("ALL");
    setSelectedStatus("ALL");
    setPage(1);
  };

  return (
    <AdminLayout>
      <Box sx={{ display: "flex", flexDirection: "column", gap: 3, pb: 4 }}>
        <PageHeader
          title="Employee Directory"
          subtitle="Search and manage hospital staff, departments, shifts, and status"
          actions={
            isAdmin ? (
              <Button
                variant="contained"
                color="secondary"
                startIcon={<AddIcon />}
                onClick={() => navigate("/employees/add")}
              >
                Add New Employee
              </Button>
            ) : undefined
          }
        />

        {/* Summary KPI Cards */}
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: {
              xs: "1fr",
              sm: "repeat(3, 1fr)",
            },
            gap: 2.5,
          }}
        >
          <StatCard
            label="Total Employees"
            value={employees.length}
            accentColor="#123B50"
            icon={<PeopleAltIcon />}
          />
          <StatCard
            label="Active Employees"
            value={activeCount}
            accentColor="#087F75"
            icon={<CheckCircleIcon />}
          />
          <StatCard
            label="Inactive Employees"
            value={inactiveCount}
            accentColor="#DC2626"
            icon={<CancelIcon />}
          />
        </Box>

        {/* Search & Filters */}
        <SectionCard>
          <Box
            sx={{
              display: "flex",
              flexWrap: "wrap",
              gap: 2,
              alignItems: "center",
            }}
          >
            <TextField
              placeholder="Search by name, code, department, designation, or email"
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setPage(1);
              }}
              size="small"
              slotProps={{
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchIcon sx={{ color: "text.secondary", fontSize: 20 }} />
                    </InputAdornment>
                  ),
                },
              }}
              sx={{ flexGrow: 1, minWidth: { xs: "100%", sm: 260 } }}
            />

            <TextField
              select
              label="Department"
              value={selectedDepartment}
              onChange={(e) => {
                setSelectedDepartment(e.target.value);
                setPage(1);
              }}
              size="small"
              sx={{ width: { xs: "100%", sm: 200 } }}
            >
              <MenuItem value="ALL">All Departments</MenuItem>
              {allDepartments.map((dept) => (
                <MenuItem key={dept} value={dept}>
                  {dept}
                </MenuItem>
              ))}
            </TextField>

            <TextField
              select
              label="Status"
              value={selectedStatus}
              onChange={(e) => {
                setSelectedStatus(e.target.value);
                setPage(1);
              }}
              size="small"
              sx={{ width: { xs: "100%", sm: 160 } }}
            >
              <MenuItem value="ALL">All</MenuItem>
              <MenuItem value="Active">Active</MenuItem>
              <MenuItem value="Inactive">Inactive</MenuItem>
            </TextField>

            {hasActiveFilters && (
              <Button variant="text" onClick={handleClearFilters}>
                Clear Filters
              </Button>
            )}
          </Box>
        </SectionCard>

        {/* Employee Table */}
        <SectionCard noPadding>
          {loading ? (
            <Box
              sx={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                py: 8,
                gap: 1.5,
              }}
            >
              <CircularProgress size={32} color="primary" />
              <Typography variant="body2" color="text.secondary">
                Loading employees...
              </Typography>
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
                    onClick={() => void loadEmployees()}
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
                <Table sx={{ minWidth: 880 }}>
                  <TableHead>
                    <TableRow>
                      <TableCell>
                        <TableSortLabel
                          active={sortField === "employee_code"}
                          direction={sortField === "employee_code" ? sortDirection : "asc"}
                          onClick={() => handleSort("employee_code")}
                        >
                          Employee Code
                        </TableSortLabel>
                      </TableCell>
                      <TableCell>
                        <TableSortLabel
                          active={sortField === "full_name"}
                          direction={sortField === "full_name" ? sortDirection : "asc"}
                          onClick={() => handleSort("full_name")}
                        >
                          Employee
                        </TableSortLabel>
                      </TableCell>
                      <TableCell>
                        <TableSortLabel
                          active={sortField === "department_name"}
                          direction={sortField === "department_name" ? sortDirection : "asc"}
                          onClick={() => handleSort("department_name")}
                        >
                          Department
                        </TableSortLabel>
                      </TableCell>
                      <TableCell>
                        <TableSortLabel
                          active={sortField === "designation"}
                          direction={sortField === "designation" ? sortDirection : "asc"}
                          onClick={() => handleSort("designation")}
                        >
                          Designation
                        </TableSortLabel>
                      </TableCell>
                      <TableCell>
                        <TableSortLabel
                          active={sortField === "shift_name"}
                          direction={sortField === "shift_name" ? sortDirection : "asc"}
                          onClick={() => handleSort("shift_name")}
                        >
                          Shift
                        </TableSortLabel>
                      </TableCell>
                      <TableCell>
                        <TableSortLabel
                          active={sortField === "status"}
                          direction={sortField === "status" ? sortDirection : "asc"}
                          onClick={() => handleSort("status")}
                        >
                          Status
                        </TableSortLabel>
                      </TableCell>
                      <TableCell align="right">Actions</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {paginatedEmployees.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={7} align="center" sx={{ py: 6, color: "text.secondary" }}>
                          {employees.length === 0
                            ? "No employees found in the directory."
                            : "No employees match the current search or filters."}
                        </TableCell>
                      </TableRow>
                    ) : (
                      paginatedEmployees.map((employee, index) => {
                        const statusLabel = getStatusLabel(employee.status);
                        const isActive = statusLabel === "Active";

                        return (
                          <TableRow
                            key={employee.id}
                            hover
                            sx={{
                              backgroundColor: index % 2 === 0 ? "#FFFFFF" : "#F8FAFC",
                              "&:last-child td, &:last-child th": { border: 0 },
                            }}
                          >
                            <TableCell sx={{ fontWeight: 600, whiteSpace: "nowrap", color: "primary.main" }}>
                              {employee.employee_code}
                            </TableCell>
                            <TableCell>
                              <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
                                <Avatar
                                  sx={{
                                    width: 36,
                                    height: 36,
                                    bgcolor: isActive ? "#087F75" : "#123B50",
                                    color: "#FFFFFF",
                                    fontSize: "0.8125rem",
                                    fontWeight: 700,
                                  }}
                                >
                                  {getInitials(employee.full_name)}
                                </Avatar>
                                <Box>
                                  <Typography
                                    variant="body2"
                                    sx={{ fontWeight: 600, color: "text.primary" }}
                                  >
                                    {employee.full_name}
                                  </Typography>
                                  {employee.email && (
                                    <Typography variant="caption" color="text.secondary">
                                      {employee.email}
                                    </Typography>
                                  )}
                                </Box>
                              </Box>
                            </TableCell>
                            <TableCell sx={{ color: "text.secondary" }}>
                              {employee.department_name || "Unassigned"}
                            </TableCell>
                            <TableCell sx={{ color: "text.secondary" }}>
                              {employee.designation || "—"}
                            </TableCell>
                            <TableCell sx={{ color: "text.secondary" }}>
                              {employee.shift_name || "—"}
                            </TableCell>
                            <TableCell>
                              <StatusChip
                                label={statusLabel}
                                tone={isActive ? "success" : "error"}
                              />
                            </TableCell>
                            <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                              <Tooltip title="Edit Employee">
                                <IconButton
                                  size="small"
                                  aria-label={`Edit ${employee.full_name}`}
                                  onClick={() => navigate(`/employees/edit/${employee.id}`)}
                                  sx={{ color: "#123B50" }}
                                >
                                  <EditRoundedIcon fontSize="small" />
                                </IconButton>
                              </Tooltip>

                              <Tooltip title="More Actions">
                                <IconButton
                                  size="small"
                                  aria-label={`More actions for ${employee.full_name}`}
                                  onClick={(e) => handleOpenActionsMenu(e, employee)}
                                  sx={{ color: "text.secondary" }}
                                >
                                  <MoreVertIcon fontSize="small" />
                                </IconButton>
                              </Tooltip>
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </TableContainer>

              {/* Pagination */}
              <Box
                sx={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  p: 2,
                  borderTop: "1px solid #E2E8F0",
                  gap: 2,
                  flexWrap: "wrap",
                }}
              >
                <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 500 }}>
                  Showing {startEntry} to {endEntry} of {filteredEmployees.length} employees
                </Typography>

                <Pagination
                  count={totalPages}
                  page={safePage}
                  onChange={(_, value) => setPage(value)}
                  shape="rounded"
                  color="primary"
                />
              </Box>
            </>
          )}
        </SectionCard>
      </Box>

      {/* Secondary Actions Menu */}
      <Menu
        anchorEl={menuAnchorEl}
        open={Boolean(menuAnchorEl)}
        onClose={handleCloseActionsMenu}
      >
        <MenuItem
          onClick={() => {
            if (menuEmployee) {
              void handleDeleteEmployee(menuEmployee);
            }
          }}
          sx={{ color: "#DC2626", gap: 1 }}
        >
          <DeleteRoundedIcon fontSize="small" />
          Delete Employee
        </MenuItem>
      </Menu>

      {/* Feedback Snackbar */}
      <Snackbar
        open={snackbar.open}
        autoHideDuration={5000}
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

export default Employees;
