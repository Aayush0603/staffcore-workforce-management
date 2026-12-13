import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  MenuItem,
  Snackbar,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";

import AdminLayout from "../../layouts/AdminLayout/AdminLayout";
import { PageHeader } from "../../components/common/PageHeader";
import { SectionCard } from "../../components/common/SectionCard";
import { StatusChip } from "../../components/common/StatusChip";
import { getEmployees } from "../../services/employeeService";
import {
  assignEmployeeCategory,
  createEmployeeCategory,
  getCategoryApiErrorMessage,
  getEmployeeCategories,
  getEmployeeCategoryAssignments,
  getUnassignedEmployees,
  updateEmployeeCategory,
} from "../../services/employeeCategoryService";
import type {
  EmployeeCategory,
  EmployeeCategoryAssignment,
  UnassignedEmployee,
} from "../../services/employeeCategoryService";

interface EmployeeOption {
  id: number;
  employee_code: string;
  full_name: string;
  status?: string;
}

const PAGE_SIZE_OPTIONS = [25, 50, 100];

const EmployeeCategories = () => {
  // Section A: Category Master state
  const [categories, setCategories] = useState<EmployeeCategory[]>([]);
  const [activeCategories, setActiveCategories] = useState<EmployeeCategory[]>([]);
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [categoriesError, setCategoriesError] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [activeOnlyFilter, setActiveOnlyFilter] = useState(false);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [totalCategories, setTotalCategories] = useState(0);

  // Create / Edit / Deactivate dialogs
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    code: "",
    name: "",
    description: "",
    is_overtime_eligible: false,
    is_active: true,
  });
  const [createError, setCreateError] = useState("");
  const [savingCreate, setSavingCreate] = useState(false);

  const [editTarget, setEditTarget] = useState<EmployeeCategory | null>(null);
  const [editForm, setEditForm] = useState({
    name: "",
    description: "",
    is_active: true,
  });
  const [editError, setEditError] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const [deactivateTarget, setDeactivateTarget] = useState<EmployeeCategory | null>(null);
  const [deactivating, setDeactivating] = useState(false);

  // Section B & C: Employees, Assignments & Unassigned
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>("");
  const [assignCategoryId, setAssignCategoryId] = useState<string>("");
  const [effectiveFrom, setEffectiveFrom] = useState<string>("");
  const [effectiveTo, setEffectiveTo] = useState<string>("");
  const [assignError, setAssignError] = useState("");
  const [confirmAssignOpen, setConfirmAssignOpen] = useState(false);
  const [assigning, setAssigning] = useState(false);

  const [assignmentsLoading, setAssignmentsLoading] = useState(false);
  const [assignmentsError, setAssignmentsError] = useState("");
  const [currentAssignment, setCurrentAssignment] =
    useState<EmployeeCategoryAssignment | null>(null);
  const [futureAssignments, setFutureAssignments] = useState<EmployeeCategoryAssignment[]>([]);
  const [historicalAssignments, setHistoricalAssignments] = useState<
    EmployeeCategoryAssignment[]
  >([]);

  const [unassignedEmployees, setUnassignedEmployees] = useState<UnassignedEmployee[]>([]);
  const [unassignedLoading, setUnassignedLoading] = useState(true);
  const [unassignedError, setUnassignedError] = useState("");

  const [snackbarMessage, setSnackbarMessage] = useState("");
  const [refreshTick, setRefreshTick] = useState(0);

  const assignmentSectionRef = useRef<HTMLDivElement | null>(null);
  const categoryRequestIdRef = useRef(0);

  useEffect(() => {
    const reqId = ++categoryRequestIdRef.current;

    const loadCategories = async () => {
      try {
        const res = await getEmployeeCategories({
          active_only: activeOnlyFilter ? true : undefined,
          page,
          limit,
        });
        if (reqId !== categoryRequestIdRef.current) return;
        setCategories(res.data || []);
        setTotalCategories(res.pagination?.total ?? (res.data || []).length);
        setCategoriesError("");
      } catch (err: unknown) {
        if (reqId !== categoryRequestIdRef.current) return;
        setCategoriesError(
          getCategoryApiErrorMessage(err, "Failed to load employee categories.")
        );
      } finally {
        if (reqId === categoryRequestIdRef.current) {
          setCategoriesLoading(false);
        }
      }
    };

    void loadCategories();
  }, [page, limit, activeOnlyFilter, refreshTick]);

  useEffect(() => {
    let cancelled = false;

    const loadDropdownsAndUnassigned = async () => {
      try {
        const [activeRes, empRes, unassignedRes] = await Promise.all([
          getEmployeeCategories({ active_only: true, page: 1, limit: 100 }),
          getEmployees(),
          getUnassignedEmployees(),
        ]);

        if (cancelled) return;
        setActiveCategories(activeRes.data || []);
        setEmployees(Array.isArray(empRes?.data) ? empRes.data : []);
        setUnassignedEmployees(unassignedRes.data || []);
        setUnassignedError("");
      } catch (err: unknown) {
        if (cancelled) return;
        setUnassignedError(
          getCategoryApiErrorMessage(err, "Failed to load unassigned employees.")
        );
      } finally {
        if (!cancelled) {
          setUnassignedLoading(false);
        }
      }
    };

    void loadDropdownsAndUnassigned();
    return () => {
      cancelled = true;
    };
  }, [refreshTick]);

  useEffect(() => {
    if (!selectedEmployeeId) {
      return;
    }

    let cancelled = false;
    const empId = Number(selectedEmployeeId);

    const loadEmployeeAssignments = async () => {
      try {
        const res = await getEmployeeCategoryAssignments(empId);
        if (cancelled) return;
        setCurrentAssignment(res.data?.current ?? null);
        setFutureAssignments(res.data?.future ?? []);
        setHistoricalAssignments(res.data?.historical ?? []);
        setAssignmentsError("");
      } catch (err: unknown) {
        if (cancelled) return;
        setAssignmentsError(
          getCategoryApiErrorMessage(
            err,
            "Failed to load category assignments for employee."
          )
        );
      } finally {
        if (!cancelled) {
          setAssignmentsLoading(false);
        }
      }
    };

    void loadEmployeeAssignments();
    return () => {
      cancelled = true;
    };
  }, [selectedEmployeeId, refreshTick]);

  const filteredCategories = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return categories;
    return categories.filter(
      (cat) =>
        cat.code.toLowerCase().includes(q) ||
        cat.name.toLowerCase().includes(q) ||
        (cat.description || "").toLowerCase().includes(q)
    );
  }, [categories, searchTerm]);

  const handleCreateSubmit = async () => {
    if (savingCreate) return;
    if (!createForm.code.trim() || !createForm.name.trim()) {
      setCreateError("Category code and name are required.");
      return;
    }

    try {
      setSavingCreate(true);
      setCreateError("");
      await createEmployeeCategory({
        code: createForm.code.trim(),
        name: createForm.name.trim(),
        description: createForm.description.trim() || null,
        is_overtime_eligible: createForm.is_overtime_eligible,
        is_active: createForm.is_active,
      });

      setCreateOpen(false);
      setCreateForm({
        code: "",
        name: "",
        description: "",
        is_overtime_eligible: false,
        is_active: true,
      });
      setCategoriesLoading(true);
      setRefreshTick((t) => t + 1);
      setSnackbarMessage("Employee category created successfully.");
    } catch (err: unknown) {
      setCreateError(
        getCategoryApiErrorMessage(err, "Failed to create employee category.")
      );
    } finally {
      setSavingCreate(false);
    }
  };

  const openEditDialog = (cat: EmployeeCategory) => {
    setEditTarget(cat);
    setEditForm({
      name: cat.name,
      description: cat.description || "",
      is_active: cat.is_active,
    });
    setEditError("");
  };

  const handleEditSubmit = async () => {
    if (!editTarget || savingEdit) return;
    if (!editForm.name.trim()) {
      setEditError("Category name is required.");
      return;
    }

    try {
      setSavingEdit(true);
      setEditError("");
      // Intentionally omit is_overtime_eligible; eligibility changes require a new category version.
      await updateEmployeeCategory(editTarget.id, {
        name: editForm.name.trim(),
        description: editForm.description.trim() || null,
        is_active: editForm.is_active,
      });

      setEditTarget(null);
      setCategoriesLoading(true);
      setRefreshTick((t) => t + 1);
      setSnackbarMessage("Employee category updated successfully.");
    } catch (err: unknown) {
      setEditError(
        getCategoryApiErrorMessage(err, "Failed to update employee category.")
      );
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeactivateConfirm = async () => {
    if (!deactivateTarget || deactivating) return;

    try {
      setDeactivating(true);
      await updateEmployeeCategory(deactivateTarget.id, { is_active: false });
      setDeactivateTarget(null);
      setCategoriesLoading(true);
      setRefreshTick((t) => t + 1);
      setSnackbarMessage("Employee category deactivated.");
    } catch (err: unknown) {
      setCategoriesError(
        getCategoryApiErrorMessage(err, "Failed to deactivate category.")
      );
      setDeactivateTarget(null);
    } finally {
      setDeactivating(false);
    }
  };

  const handleValidateAndConfirmAssign = () => {
    setAssignError("");
    if (!selectedEmployeeId || !assignCategoryId || !effectiveFrom) {
      setAssignError("Employee, active category, and effective-from date are required.");
      return;
    }
    if (effectiveTo && effectiveTo < effectiveFrom) {
      setAssignError("Effective-to date cannot be earlier than effective-from date.");
      return;
    }
    setConfirmAssignOpen(true);
  };

  const handleAssignConfirm = async () => {
    if (assigning) return;

    try {
      setAssigning(true);
      setAssignError("");
      await assignEmployeeCategory({
        employee_id: Number(selectedEmployeeId),
        category_id: Number(assignCategoryId),
        effective_from: effectiveFrom,
        effective_to: effectiveTo || undefined,
      });

      setConfirmAssignOpen(false);
      setEffectiveTo("");
      setAssignmentsLoading(true);
      setUnassignedLoading(true);
      setRefreshTick((t) => t + 1);
      setSnackbarMessage("Employee category assigned successfully.");
    } catch (err: unknown) {
      setConfirmAssignOpen(false);
      setAssignError(
        getCategoryApiErrorMessage(err, "Failed to assign employee category.")
      );
    } finally {
      setAssigning(false);
    }
  };

  const startAssignForEmployee = (employeeId: number) => {
    setAssignmentsLoading(true);
    setSelectedEmployeeId(String(employeeId));
    setAssignError("");
    assignmentSectionRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <AdminLayout>
      <Box sx={{ p: { xs: 2, md: 3 } }}>
        <PageHeader
          title="Employee Categories"
          subtitle="Manage overtime-eligible categories, category versions, and effective-dated employee assignments."
          actions={
            <Button
              variant="contained"
              startIcon={<AddIcon />}
              onClick={() => {
                setCreateError("");
                setCreateOpen(true);
              }}
            >
              Create Category
            </Button>
          }
        />

        {/* SECTION A: Category Master */}
        <SectionCard
          title="Category Master"
          subtitle="Category overtime eligibility is versioned: create a new category code if eligibility changes."
        >
          <Stack
            direction={{ xs: "column", sm: "row" }}
            spacing={2}
            sx={{ mb: 2, alignItems: { sm: "center" }, justifyContent: "space-between" }}
          >
            <TextField
              label="Search Categories"
              size="small"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Code, name, or description"
              sx={{ minWidth: 260 }}
            />

            <FormControlLabel
              control={
                <Switch
                  checked={activeOnlyFilter}
                  onChange={(e) => {
                    setCategoriesLoading(true);
                    setPage(1);
                    setActiveOnlyFilter(e.target.checked);
                  }}
                />
              }
              label="Active categories only"
            />
          </Stack>

          {categoriesError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {categoriesError}
            </Alert>
          )}

          {categoriesLoading ? (
            <Box sx={{ py: 5, display: "flex", justifyContent: "center" }}>
              <CircularProgress />
            </Box>
          ) : (
            <>
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 700 }}>Code</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Name</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Description</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Overtime Eligible</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Status</TableCell>
                      <TableCell sx={{ fontWeight: 700 }} align="right">
                        Actions
                      </TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {filteredCategories.map((cat) => (
                      <TableRow key={cat.id} hover>
                        <TableCell sx={{ fontWeight: 600 }}>{cat.code}</TableCell>
                        <TableCell>{cat.name}</TableCell>
                        <TableCell>{cat.description || "—"}</TableCell>
                        <TableCell>
                          <StatusChip
                            label={cat.is_overtime_eligible ? "Eligible" : "Ineligible"}
                            tone={cat.is_overtime_eligible ? "info" : "neutral"}
                          />
                        </TableCell>
                        <TableCell>
                          <StatusChip
                            label={cat.is_active ? "Active" : "Inactive"}
                            tone={cat.is_active ? "success" : "warning"}
                          />
                        </TableCell>
                        <TableCell align="right">
                          <Stack direction="row" spacing={1} sx={{ justifyContent: "flex-end" }}>
                            <Button
                              size="small"
                              startIcon={<EditOutlinedIcon />}
                              onClick={() => openEditDialog(cat)}
                            >
                              Edit
                            </Button>
                            {cat.is_active && (
                              <Button
                                size="small"
                                color="warning"
                                onClick={() => setDeactivateTarget(cat)}
                              >
                                Deactivate
                              </Button>
                            )}
                          </Stack>
                        </TableCell>
                      </TableRow>
                    ))}
                    {filteredCategories.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={6} align="center" sx={{ py: 4 }}>
                          <Typography color="text.secondary">
                            No employee categories found.
                          </Typography>
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </TableContainer>

              <TablePagination
                component="div"
                count={totalCategories}
                page={Math.max(0, page - 1)}
                onPageChange={(_e, nextZeroPage) => {
                  setCategoriesLoading(true);
                  setPage(nextZeroPage + 1);
                }}
                rowsPerPage={limit}
                onRowsPerPageChange={(e) => {
                  setCategoriesLoading(true);
                  setLimit(Number(e.target.value));
                  setPage(1);
                }}
                rowsPerPageOptions={PAGE_SIZE_OPTIONS}
              />
            </>
          )}
        </SectionCard>

        {/* SECTION B: Employee Category Assignments */}
        <Box ref={assignmentSectionRef} sx={{ mt: 3 }}>
          <SectionCard
            title="Employee Category Assignments"
            subtitle="Assign active categories prospectively using any calendar date. Historical assignments remain immutable."
          >
            <Grid container spacing={2} sx={{ alignItems: "center" }}>
              <Grid size={{ xs: 12, md: 3 }}>
                <TextField
                  select
                  fullWidth
                  size="small"
                  label="Employee"
                  value={selectedEmployeeId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    if (!nextId) {
                      setCurrentAssignment(null);
                      setFutureAssignments([]);
                      setHistoricalAssignments([]);
                      setAssignmentsError("");
                    }
                    setAssignmentsLoading(Boolean(nextId));
                    setSelectedEmployeeId(nextId);
                    setAssignError("");
                  }}
                >
                  <MenuItem value="">Select Employee</MenuItem>
                  {employees.map((emp) => (
                    <MenuItem key={emp.id} value={String(emp.id)}>
                      {emp.employee_code} — {emp.full_name}
                    </MenuItem>
                  ))}
                </TextField>
              </Grid>

              <Grid size={{ xs: 12, md: 3 }}>
                <TextField
                  select
                  fullWidth
                  size="small"
                  label="Active Category"
                  value={assignCategoryId}
                  onChange={(e) => setAssignCategoryId(e.target.value)}
                >
                  <MenuItem value="">Select Category</MenuItem>
                  {activeCategories.map((cat) => (
                    <MenuItem key={cat.id} value={String(cat.id)}>
                      {cat.code} — {cat.name} ({cat.is_overtime_eligible ? "OT" : "No OT"})
                    </MenuItem>
                  ))}
                </TextField>
              </Grid>

              <Grid size={{ xs: 12, sm: 6, md: 2 }}>
                <TextField
                  fullWidth
                  size="small"
                  type="date"
                  label="Effective From"
                  value={effectiveFrom}
                  onChange={(e) => setEffectiveFrom(e.target.value)}
                  slotProps={{ inputLabel: { shrink: true } }}
                />
              </Grid>

              <Grid size={{ xs: 12, sm: 6, md: 2 }}>
                <TextField
                  fullWidth
                  size="small"
                  type="date"
                  label="Effective To (Optional)"
                  value={effectiveTo}
                  onChange={(e) => setEffectiveTo(e.target.value)}
                  slotProps={{ inputLabel: { shrink: true } }}
                />
              </Grid>

              <Grid size={{ xs: 12, md: 2 }}>
                <Button
                  fullWidth
                  variant="contained"
                  disabled={assigning}
                  onClick={handleValidateAndConfirmAssign}
                >
                  Assign Category
                </Button>
              </Grid>
            </Grid>

            {assignError && (
              <Alert severity="error" sx={{ mt: 2 }}>
                {assignError}
              </Alert>
            )}

            {selectedEmployeeId && (
              <Box sx={{ mt: 3 }}>
                {assignmentsError && (
                  <Alert severity="error" sx={{ mb: 2 }}>
                    {assignmentsError}
                  </Alert>
                )}

                {assignmentsLoading ? (
                  <Box sx={{ py: 3, display: "flex", justifyContent: "center" }}>
                    <CircularProgress size={28} />
                  </Box>
                ) : (
                  <Stack spacing={2}>
                    <Box>
                      <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
                        Current Assignment
                      </Typography>
                      {currentAssignment ? (
                        <Alert severity="info">
                          <strong>
                            {currentAssignment.category_code} — {currentAssignment.category_name}
                          </strong>{" "}
                          ({currentAssignment.is_overtime_eligible ? "OT Eligible" : "Not OT Eligible"})
                          {" | "}From: {currentAssignment.effective_from} | To:{" "}
                          {currentAssignment.effective_to || "Ongoing"}
                        </Alert>
                      ) : (
                        <Typography variant="body2" color="text.secondary">
                          No category assignment currently active for this employee.
                        </Typography>
                      )}
                    </Box>

                    <Box>
                      <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
                        Future Assignments ({futureAssignments.length})
                      </Typography>
                      {futureAssignments.length > 0 ? (
                        <Table size="small">
                          <TableHead>
                            <TableRow>
                              <TableCell sx={{ fontWeight: 700 }}>Category</TableCell>
                              <TableCell sx={{ fontWeight: 700 }}>OT Eligible</TableCell>
                              <TableCell sx={{ fontWeight: 700 }}>Effective From</TableCell>
                              <TableCell sx={{ fontWeight: 700 }}>Effective To</TableCell>
                            </TableRow>
                          </TableHead>
                          <TableBody>
                            {futureAssignments.map((a) => (
                              <TableRow key={a.id}>
                                <TableCell>
                                  {a.category_code} — {a.category_name}
                                </TableCell>
                                <TableCell>
                                  {a.is_overtime_eligible ? "Eligible" : "Ineligible"}
                                </TableCell>
                                <TableCell>{a.effective_from}</TableCell>
                                <TableCell>{a.effective_to || "Ongoing"}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      ) : (
                        <Typography variant="body2" color="text.secondary">
                          No future category assignments scheduled.
                        </Typography>
                      )}
                    </Box>

                    <Box>
                      <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
                        Historical Assignments ({historicalAssignments.length})
                      </Typography>
                      {historicalAssignments.length > 0 ? (
                        <Table size="small">
                          <TableHead>
                            <TableRow>
                              <TableCell sx={{ fontWeight: 700 }}>Category</TableCell>
                              <TableCell sx={{ fontWeight: 700 }}>OT Eligible</TableCell>
                              <TableCell sx={{ fontWeight: 700 }}>Effective From</TableCell>
                              <TableCell sx={{ fontWeight: 700 }}>Effective To</TableCell>
                            </TableRow>
                          </TableHead>
                          <TableBody>
                            {historicalAssignments.map((a) => (
                              <TableRow key={a.id}>
                                <TableCell>
                                  {a.category_code} — {a.category_name}
                                </TableCell>
                                <TableCell>
                                  {a.is_overtime_eligible ? "Eligible" : "Ineligible"}
                                </TableCell>
                                <TableCell>{a.effective_from}</TableCell>
                                <TableCell>{a.effective_to || "—"}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      ) : (
                        <Typography variant="body2" color="text.secondary">
                          No historical category assignments recorded.
                        </Typography>
                      )}
                    </Box>
                  </Stack>
                )}
              </Box>
            )}
          </SectionCard>
        </Box>

        {/* SECTION C: Unassigned Active Employees */}
        <Box sx={{ mt: 3 }}>
          <SectionCard
            title="Unassigned Active Employees"
            subtitle="Active employees without an employee category assignment covering today's date."
          >
            {unassignedError && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {unassignedError}
              </Alert>
            )}

            {unassignedLoading ? (
              <Box sx={{ py: 4, display: "flex", justifyContent: "center" }}>
                <CircularProgress size={28} />
              </Box>
            ) : (
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 700 }}>Code</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Employee Name</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Department</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Designation</TableCell>
                      <TableCell sx={{ fontWeight: 700 }} align="right">
                        Action
                      </TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {unassignedEmployees.map((emp) => (
                      <TableRow key={emp.employee_id} hover>
                        <TableCell sx={{ fontWeight: 600 }}>{emp.employee_code}</TableCell>
                        <TableCell>{emp.full_name}</TableCell>
                        <TableCell>{emp.department_name || "—"}</TableCell>
                        <TableCell>{emp.designation || "—"}</TableCell>
                        <TableCell align="right">
                          <Button
                            size="small"
                            variant="outlined"
                            onClick={() => startAssignForEmployee(emp.employee_id)}
                          >
                            Assign Category
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                    {unassignedEmployees.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={5} align="center" sx={{ py: 4 }}>
                          <Typography color="text.secondary">
                            All active employees have a current category assignment.
                          </Typography>
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </SectionCard>
        </Box>

        {/* Create Category Dialog */}
        <Dialog open={createOpen} onClose={() => !savingCreate && setCreateOpen(false)} fullWidth maxWidth="sm">
          <DialogTitle>Create Employee Category</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              {createError && <Alert severity="error">{createError}</Alert>}
              <TextField
                label="Category Code"
                required
                fullWidth
                value={createForm.code}
                onChange={(e) => setCreateForm((p) => ({ ...p, code: e.target.value }))}
                placeholder="e.g. TECH_OT_V1"
              />
              <TextField
                label="Category Name"
                required
                fullWidth
                value={createForm.name}
                onChange={(e) => setCreateForm((p) => ({ ...p, name: e.target.value }))}
              />
              <TextField
                label="Description"
                fullWidth
                multiline
                minRows={2}
                value={createForm.description}
                onChange={(e) => setCreateForm((p) => ({ ...p, description: e.target.value }))}
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={createForm.is_overtime_eligible}
                    onChange={(e) =>
                      setCreateForm((p) => ({ ...p, is_overtime_eligible: e.target.checked }))
                    }
                  />
                }
                label="Overtime Eligible"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={createForm.is_active}
                    onChange={(e) =>
                      setCreateForm((p) => ({ ...p, is_active: e.target.checked }))
                    }
                  />
                }
                label="Active"
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setCreateOpen(false)} disabled={savingCreate}>
              Cancel
            </Button>
            <Button variant="contained" onClick={handleCreateSubmit} disabled={savingCreate}>
              {savingCreate ? "Saving..." : "Create"}
            </Button>
          </DialogActions>
        </Dialog>

        {/* Edit Category Dialog */}
        <Dialog open={Boolean(editTarget)} onClose={() => !savingEdit && setEditTarget(null)} fullWidth maxWidth="sm">
          <DialogTitle>Edit Employee Category</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              {editError && <Alert severity="error">{editError}</Alert>}
              <Alert severity="info">
                Overtime eligibility ({editTarget?.is_overtime_eligible ? "Eligible" : "Ineligible"})
                cannot be modified on an existing category. To change overtime eligibility, create a
                new category version with a unique code.
              </Alert>
              <TextField
                label="Category Code"
                fullWidth
                disabled
                value={editTarget?.code || ""}
              />
              <TextField
                label="Category Name"
                required
                fullWidth
                value={editForm.name}
                onChange={(e) => setEditForm((p) => ({ ...p, name: e.target.value }))}
              />
              <TextField
                label="Description"
                fullWidth
                multiline
                minRows={2}
                value={editForm.description}
                onChange={(e) => setEditForm((p) => ({ ...p, description: e.target.value }))}
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={editForm.is_active}
                    onChange={(e) =>
                      setEditForm((p) => ({ ...p, is_active: e.target.checked }))
                    }
                  />
                }
                label="Active"
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setEditTarget(null)} disabled={savingEdit}>
              Cancel
            </Button>
            <Button variant="contained" onClick={handleEditSubmit} disabled={savingEdit}>
              {savingEdit ? "Saving..." : "Save Changes"}
            </Button>
          </DialogActions>
        </Dialog>

        {/* Deactivate Confirmation Dialog */}
        <Dialog open={Boolean(deactivateTarget)} onClose={() => !deactivating && setDeactivateTarget(null)}>
          <DialogTitle>Deactivate Category</DialogTitle>
          <DialogContent>
            <Typography>
              Deactivate category <strong>{deactivateTarget?.code} — {deactivateTarget?.name}</strong>?
              Existing historical assignments will remain preserved, but new assignments to this
              category will be blocked.
            </Typography>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setDeactivateTarget(null)} disabled={deactivating}>
              Cancel
            </Button>
            <Button
              variant="contained"
              color="warning"
              onClick={handleDeactivateConfirm}
              disabled={deactivating}
            >
              {deactivating ? "Deactivating..." : "Deactivate"}
            </Button>
          </DialogActions>
        </Dialog>

        {/* Assign Confirmation Dialog */}
        <Dialog open={confirmAssignOpen} onClose={() => !assigning && setConfirmAssignOpen(false)}>
          <DialogTitle>Confirm Category Assignment</DialogTitle>
          <DialogContent>
            <Typography>
              Assign the selected category effective from <strong>{effectiveFrom}</strong>
              {effectiveTo ? ` through ${effectiveTo}` : " (ongoing)"}? Historical assignments will
              remain immutable.
            </Typography>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setConfirmAssignOpen(false)} disabled={assigning}>
              Cancel
            </Button>
            <Button variant="contained" onClick={handleAssignConfirm} disabled={assigning}>
              {assigning ? "Assigning..." : "Confirm Assignment"}
            </Button>
          </DialogActions>
        </Dialog>

        <Snackbar
          open={Boolean(snackbarMessage)}
          autoHideDuration={4000}
          onClose={() => setSnackbarMessage("")}
          message={snackbarMessage}
        />
      </Box>
    </AdminLayout>
  );
};

export default EmployeeCategories;
