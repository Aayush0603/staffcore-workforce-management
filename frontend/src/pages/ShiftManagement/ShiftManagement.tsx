import { useEffect, useMemo, useState } from "react";

import {
  Box,
  Typography,
  Paper,
  Table,
  TableHead,
  TableRow,
  TableCell,
  TableBody,
  Button,
  TextField,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  MenuItem,
  Chip,
} from "@mui/material";

import AdminLayout from "../../layouts/AdminLayout/AdminLayout";

import { getEmployees } from "../../services/employeeService";

import {
  getShifts,
  assignShift,
  getShiftHistory,
} from "../../services/shiftService";

const ShiftManagement = () => {
  const [employees, setEmployees] = useState<any[]>([]);
  const [shifts, setShifts] = useState<any[]>([]);
  const [search, setSearch] = useState("");

  const [openDialog, setOpenDialog] = useState(false);
  const [selectedEmployee, setSelectedEmployee] =
    useState<any>(null);

  const [shiftId, setShiftId] = useState("");

  const [historyOpen, setHistoryOpen] = useState(false);
  const [shiftHistory, setShiftHistory] = useState<any[]>([]);

  const [effectiveFrom, setEffectiveFrom] = useState(
    new Date().toISOString().split("T")[0]
  );

  /*
   * Fetch employees
   */
  const fetchEmployees = async () => {
    try {
      const response = await getEmployees();

      setEmployees(response.data || []);
    } catch (error) {
      console.error("Failed to fetch employees:", error);
    }
  };

  /*
   * Fetch available shifts
   */
  const fetchShifts = async () => {
    try {
      const response = await getShifts();

      setShifts(response.data || []);
    } catch (error) {
      console.error("Failed to fetch shifts:", error);
    }
  };

  /*
   * Initial data loading
   */
  useEffect(() => {
    fetchEmployees();
    fetchShifts();
  }, []);

  /*
   * Search employees by:
   * - Employee name
   * - Employee code
   * - Department
   * - Current shift
   *
   * Both assigned and unassigned employees
   * are included.
   *
   * Assigned employees are displayed first.
   */
  const filteredEmployees = useMemo(() => {
    const searchValue = search.trim().toLowerCase();

    const filtered = employees.filter((employee) => {
      if (!searchValue) {
        return true;
      }

      return (
        employee.full_name
          ?.toLowerCase()
          .includes(searchValue) ||
        employee.employee_code
          ?.toLowerCase()
          .includes(searchValue) ||
        employee.department_name
          ?.toLowerCase()
          .includes(searchValue) ||
        employee.shift_name
          ?.toLowerCase()
          .includes(searchValue)
      );
    });

    return [...filtered].sort((a, b) => {
      const aAssigned = Boolean(a.shift_id);
      const bAssigned = Boolean(b.shift_id);

      if (aAssigned !== bAssigned) {
        return aAssigned ? -1 : 1;
      }

      return (a.full_name || "").localeCompare(
        b.full_name || ""
      );
    });
  }, [employees, search]);

  /*
   * Summary counts
   */
  const assignedEmployees = employees.filter(
    (employee) => Boolean(employee.shift_id)
  );

  const unassignedEmployees = employees.filter(
    (employee) => !employee.shift_id
  );

  /*
   * Open Assign / Change Shift dialog
   */
  const handleOpenDialog = (employee: any) => {
    setSelectedEmployee(employee);

    setShiftId(
      employee.shift_id
        ? String(employee.shift_id)
        : ""
    );

    setEffectiveFrom(
      new Date().toISOString().split("T")[0]
    );

    setOpenDialog(true);
  };

  /*
   * Close Assign / Change Shift dialog
   */
  const handleCloseDialog = () => {
    setOpenDialog(false);
    setSelectedEmployee(null);
    setShiftId("");
  };

  /*
   * Assign or change employee shift
   */
  const handleAssignShift = async () => {
    if (!selectedEmployee || !shiftId) {
      alert("Please select a shift");
      return;
    }

    if (!effectiveFrom) {
      alert("Please select an effective date");
      return;
    }

    try {
      await assignShift({
        employee_id: selectedEmployee.id,
        shift_id: Number(shiftId),
        effective_from: effectiveFrom,
      });

      alert("Shift assigned successfully");

      handleCloseDialog();

      await fetchEmployees();
    } catch (error) {
      console.error("Failed to assign shift:", error);

      alert("Failed to assign shift");
    }
  };

  /*
   * Open employee shift history
   */
  const handleViewHistory = async (employee: any) => {
    try {
      const response = await getShiftHistory(employee.id);

      setShiftHistory(response.data || []);
      setSelectedEmployee(employee);
      setHistoryOpen(true);
    } catch (error) {
      console.error(
        "Failed to fetch shift history:",
        error
      );

      alert("Failed to fetch shift history");
    }
  };

  /*
   * Close shift history dialog
   */
  const handleCloseHistory = () => {
    setHistoryOpen(false);
    setShiftHistory([]);
    setSelectedEmployee(null);
  };

  return (
    <AdminLayout>
      {/* =====================================================
          SUMMARY CARDS
      ===================================================== */}

      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: {
            xs: "1fr",
            md: "repeat(3, 1fr)",
          },
          gap: 3,
          mb: 4,
        }}
      >
        {/* Total Employees */}
        <Paper
          elevation={0}
          sx={{
            p: 3,
            borderRadius: 4,
            border: "1px solid #E5E7EB",
          }}
        >
          <Typography
            color="text.secondary"
            variant="body2"
            sx={{
              mb: 1,
              fontWeight: 400,
            }}
          >
            Total Employees
          </Typography>

          <Typography
            variant="h4"
            sx={{
              fontWeight: 700,
              color: "#0F766E",
            }}
          >
            {employees.length}
          </Typography>
        </Paper>

        {/* Assigned Shifts */}
        <Paper
          elevation={0}
          sx={{
            p: 3,
            borderRadius: 4,
            border: "1px solid #E5E7EB",
          }}
        >
          <Typography
            color="text.secondary"
            variant="body2"
            sx={{
              mb: 1,
              fontWeight: 400,
            }}
          >
            Assigned Shifts
          </Typography>

          <Typography
            variant="h4"
            sx={{
              fontWeight: 700,
              color: "#16A34A",
            }}
          >
            {assignedEmployees.length}
          </Typography>
        </Paper>

        {/* Unassigned Employees */}
        <Paper
          elevation={0}
          sx={{
            p: 3,
            borderRadius: 4,
            border: "1px solid #E5E7EB",
          }}
        >
          <Typography
            color="text.secondary"
            variant="body2"
            sx={{
              mb: 1,
              fontWeight: 400,
            }}
          >
            Unassigned Employees
          </Typography>

          <Typography
            variant="h4"
            sx={{
              fontWeight: 700,
              color: "#DC2626",
            }}
          >
            {unassignedEmployees.length}
          </Typography>
        </Paper>
      </Box>

      {/* =====================================================
          SEARCH
      ===================================================== */}

      <Paper
        elevation={0}
        sx={{
          p: 2,
          mb: 3,
          borderRadius: 3,
          border: "1px solid #E5E7EB",
        }}
      >
        <TextField
          fullWidth
          size="small"
          placeholder="Search by employee name, code, department or shift..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </Paper>

      {/* =====================================================
          EMPLOYEE TABLE
      ===================================================== */}

      <Paper
        elevation={0}
        sx={{
          borderRadius: 3,
          overflow: "hidden",
          border: "1px solid #E5E7EB",
        }}
      >
        <Table>
          {/* Table Header */}
          <TableHead
            sx={{
              backgroundColor: "#F8FAFC",
            }}
          >
            <TableRow>
              <TableCell>
                <Typography
                  variant="body2"
                  sx={{
                    fontWeight: 600,
                  }}
                >
                  Employee Code
                </Typography>
              </TableCell>

              <TableCell>
                <Typography
                  variant="body2"
                  sx={{
                    fontWeight: 600,
                  }}
                >
                  Employee Name
                </Typography>
              </TableCell>

              <TableCell>
                <Typography
                  variant="body2"
                  sx={{
                    fontWeight: 600,
                  }}
                >
                  Department
                </Typography>
              </TableCell>

              <TableCell>
                <Typography
                  variant="body2"
                  sx={{
                    fontWeight: 600,
                  }}
                >
                  Current Shift
                </Typography>
              </TableCell>

              <TableCell>
                <Typography
                  variant="body2"
                  sx={{
                    fontWeight: 600,
                  }}
                >
                  Status
                </Typography>
              </TableCell>

              <TableCell align="right">
                <Typography
                  variant="body2"
                  sx={{
                    fontWeight: 600,
                  }}
                >
                  Action
                </Typography>
              </TableCell>
            </TableRow>
          </TableHead>

          {/* Table Body */}
          <TableBody>
            {filteredEmployees.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={6}
                  align="center"
                  sx={{
                    py: 5,
                  }}
                >
                  <Typography
                    color="text.secondary"
                    sx={{
                      fontWeight: 400,
                    }}
                  >
                    No employees found.
                  </Typography>
                </TableCell>
              </TableRow>
            ) : (
              filteredEmployees.map((employee) => {
                const isAssigned =
                  Boolean(employee.shift_id);

                return (
                  <TableRow
                    key={employee.id}
                    hover
                  >
                    {/* Employee Code */}
                    <TableCell>
                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 400,
                        }}
                      >
                        {employee.employee_code || "—"}
                      </Typography>
                    </TableCell>

                    {/* Employee Name */}
                    <TableCell>
                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 400,
                        }}
                      >
                        {employee.full_name || "—"}
                      </Typography>
                    </TableCell>

                    {/* Department */}
                    <TableCell>
                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 400,
                        }}
                      >
                        {employee.department_name || "—"}
                      </Typography>
                    </TableCell>

                    {/* Current Shift */}
                    <TableCell>
                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 400,
                          color: isAssigned
                            ? "text.primary"
                            : "text.secondary",
                        }}
                      >
                        {isAssigned
                          ? employee.shift_name || "Assigned"
                          : "Not Assigned"}
                      </Typography>
                    </TableCell>

                    {/* Status */}
                    <TableCell>
                      <Chip
                        label={
                          isAssigned
                            ? "Assigned"
                            : "Unassigned"
                        }
                        size="small"
                        sx={{
                          fontWeight: 600,
                          backgroundColor: isAssigned
                            ? "#DCFCE7"
                            : "#FEE2E2",
                          color: isAssigned
                            ? "#166534"
                            : "#991B1B",
                        }}
                      />
                    </TableCell>

                    {/* Actions */}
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
                          onClick={() =>
                            handleOpenDialog(employee)
                          }
                          sx={{
                            whiteSpace: "nowrap",
                          }}
                        >
                          {isAssigned
                            ? "Change Shift"
                            : "Assign Shift"}
                        </Button>

                        <Button
                          size="small"
                          variant="outlined"
                          onClick={() =>
                            handleViewHistory(employee)
                          }
                          sx={{
                            whiteSpace: "nowrap",
                          }}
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
      </Paper>

      {/* =====================================================
          ASSIGN / CHANGE SHIFT DIALOG
      ===================================================== */}

      <Dialog
        open={openDialog}
        onClose={handleCloseDialog}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle>
          {selectedEmployee?.shift_id
            ? "Change Employee Shift"
            : "Assign Employee Shift"}
        </DialogTitle>

        <DialogContent>
          <TextField
            fullWidth
            label="Employee"
            value={selectedEmployee?.full_name || ""}
            disabled
            sx={{
              mt: 2,
              mb: 2,
            }}
          />

          <TextField
            select
            fullWidth
            label="Shift"
            value={shiftId}
            onChange={(e) =>
              setShiftId(e.target.value)
            }
            sx={{
              mb: 2,
            }}
          >
            {shifts.map((shift) => (
              <MenuItem
                key={shift.id}
                value={shift.id}
              >
                {shift.shift_name}
              </MenuItem>
            ))}
          </TextField>

          <Box sx={{ mb: 2 }}>
            <Typography
              variant="body2"
              sx={{
                mb: 1,
                fontWeight: 400,
              }}
            >
              Effective From
            </Typography>

            <TextField
              type="date"
              fullWidth
              value={effectiveFrom}
              onChange={(e) =>
                setEffectiveFrom(e.target.value)
              }
            />
          </Box>
        </DialogContent>

        <DialogActions>
          <Button onClick={handleCloseDialog}>
            Cancel
          </Button>

          <Button
            variant="contained"
            onClick={handleAssignShift}
          >
            Save
          </Button>
        </DialogActions>
      </Dialog>

      {/* =====================================================
          SHIFT HISTORY DIALOG
      ===================================================== */}

      <Dialog
        open={historyOpen}
        onClose={handleCloseHistory}
        fullWidth
        maxWidth="md"
      >
        <DialogTitle>
          Shift History
        </DialogTitle>

        <DialogContent>
          <Typography
            sx={{
              mb: 2,
              fontWeight: 600,
            }}
          >
            Employee:{" "}
            {selectedEmployee?.full_name || "—"}
          </Typography>

          {shiftHistory.length === 0 ? (
            <Typography
              color="text.secondary"
              sx={{
                py: 3,
                fontWeight: 400,
              }}
            >
              No shift history found for this employee.
            </Typography>
          ) : (
            <Table>
              <TableHead
                sx={{
                  backgroundColor: "#F8FAFC",
                }}
              >
                <TableRow>
                  <TableCell>
                    <Typography
                      variant="body2"
                      sx={{
                        fontWeight: 600,
                      }}
                    >
                      Shift
                    </Typography>
                  </TableCell>

                  <TableCell>
                    <Typography
                      variant="body2"
                      sx={{
                        fontWeight: 600,
                      }}
                    >
                      From
                    </Typography>
                  </TableCell>

                  <TableCell>
                    <Typography
                      variant="body2"
                      sx={{
                        fontWeight: 600,
                      }}
                    >
                      To
                    </Typography>
                  </TableCell>
                </TableRow>
              </TableHead>

              <TableBody>
                {shiftHistory.map((history) => (
                  <TableRow key={history.id}>
                    <TableCell>
                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 400,
                        }}
                      >
                        {history.shift_name || "—"}
                      </Typography>
                    </TableCell>

                    <TableCell>
                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 400,
                        }}
                      >
                        {history.effective_from || "—"}
                      </Typography>
                    </TableCell>

                    <TableCell>
                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 400,
                        }}
                      >
                        {history.effective_to
                          ? history.effective_to
                          : "Current"}
                      </Typography>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </DialogContent>

        <DialogActions>
          <Button onClick={handleCloseHistory}>
            Close
          </Button>
        </DialogActions>
      </Dialog>
    </AdminLayout>
  );
};

export default ShiftManagement;