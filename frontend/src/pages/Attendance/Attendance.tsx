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
} from "@mui/material";

import EditIcon from "@mui/icons-material/Edit";
import SearchIcon from "@mui/icons-material/Search";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";

import AdminLayout from "../../layouts/AdminLayout/AdminLayout";

import {
  getAttendance,
  updateAttendance,
  syncAttendanceMachine,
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
  const [attendance, setAttendance] = useState<
    AttendanceRecord[]
  >([]);

  const [filteredAttendance, setFilteredAttendance] =
    useState<AttendanceRecord[]>([]);

  const [search, setSearch] = useState("");

  const [loading, setLoading] =
    useState(true);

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

  const [editFineMinutes, setEditFineMinutes] =
    useState<number | string>(0);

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
   * Fetch attendance
   */
  useEffect(() => {
    fetchAttendance();
  }, []);

  const fetchAttendance = async () => {
    try {
      setLoading(true);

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
      search.trim().toLowerCase();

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
    value: string | null
  ) => {
    if (!value) return "-";

    return new Date(
      value
    ).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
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
  const getStatusColor = (
    status: string
  ) => {
    switch (status) {
      case "PRESENT":
        return {
          color: "#047857",
          backgroundColor: "#ecfdf5",
        };

      case "ABSENT":
        return {
          color: "#b91c1c",
          backgroundColor: "#fef2f2",
        };

      case "HALF_DAY":
        return {
          color: "#b45309",
          backgroundColor: "#fffbeb",
        };

      case "PAID_LEAVE":
        return {
          color: "#1d4ed8",
          backgroundColor: "#eff6ff",
        };

      case "FUTURE":
        return {
          color: "#6b7280",
          backgroundColor: "#f9fafb",
        };

      case "MISSING_CHECKOUT":
        return {
          color: "#b91c1c",
          backgroundColor: "#fef2f2",
        };

      case "UNMARKED":
      default:
        return {
          color: "#6b7280",
          backgroundColor: "#f3f4f6",
        };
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
      <Box
        sx={{
          mt: 2,
          pb: 4,
        }}
      >
        {/* Filters */}
        <Paper
          sx={{
            p: 2,
            mb: 3,
            borderRadius: 2,
            boxShadow:
              "0 2px 4px rgba(0,0,0,0.02)",
            border:
              "1px solid #f0f0f0",
          }}
        >
          <Box
            sx={{
              display: "flex",
              gap: 2,
              flexWrap: "wrap",
              alignItems: "center",
            }}
          >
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

            {/* Machine Sync */}
            <Button
              variant="contained"
              onClick={
                handleMachineSync
              }
              disabled={
                syncingMachine
              }
              startIcon={
                syncingMachine ? (
                  <CircularProgress
                    size={18}
                    color="inherit"
                  />
                ) : null
              }
              sx={{
                textTransform:
                  "none",
                fontWeight: 700,
                borderRadius: 2,
                minHeight: 40,
                px: 2.5,
                ml: "auto",
              }}
            >
              {syncingMachine
                ? "Syncing..."
                : "Sync Machine"}
            </Button>

            {(search ||
              selectedDate) && (
              <Button
                variant="text"
                onClick={() => {
                  setSearch("");
                  setSelectedDate("");
                }}
                sx={{
                  textTransform:
                    "none",
                  fontWeight: 600,
                }}
              >
                Clear Filters
              </Button>
            )}
          </Box>
        </Paper>

        {/* Attendance Table */}
        <Paper
          sx={{
            borderRadius: 2,
            boxShadow:
              "0 2px 4px rgba(0,0,0,0.02)",
            border:
              "1px solid #f0f0f0",
            overflow: "hidden",
          }}
        >
          {loading ? (
            <Box
              sx={{
                display: "flex",
                justifyContent:
                  "center",
                py: 5,
              }}
            >
              <CircularProgress />
            </Box>
          ) : (
            <>
              <TableContainer>
                <Table
                  sx={{
                    minWidth: 1100,
                  }}
                >
                  <TableHead>
                    <TableRow
                      sx={{
                        backgroundColor:
                          "#ffffff",
                      }}
                    >
                      {[
                        "Employee Code",
                        "Employee Name",
                        "Department",
                        "Date",
                        "Check In",
                        "Check Out",
                        "Total Hours",
                        "Overtime",
                        "Fine",
                        "Status",
                        "Remarks",
                        "",
                      ].map(
                        (heading) => (
                          <TableCell
                            key={
                              heading
                            }
                            sx={{
                              fontWeight:
                                700,
                              color:
                                "#333",
                              borderBottom:
                                "2px solid #f0f0f0",
                              py: 2,
                              whiteSpace:
                                "nowrap",
                            }}
                          >
                            {
                              heading
                            }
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
                        const statusStyle =
                          getStatusColor(
                            item.status
                          );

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
                                index %
                                  2 ===
                                0
                                  ? "#f5f7f9"
                                  : "#ffffff",
                              "&:last-child td, &:last-child th":
                                {
                                  border:
                                    0,
                                },
                            }}
                          >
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
                                      "#b45309",
                                    fontWeight:
                                      700,
                                  }}
                                >
                                  {
                                    item.fine_minutes
                                  }{" "}
                                  min
                                </Typography>
                              ) : (
                                <Typography
                                  variant="body2"
                                  sx={{
                                    color:
                                      "#777",
                                  }}
                                >
                                  0 min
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
                              <Chip
                                label={getStatusLabel(
                                  item.status
                                )}
                                size="small"
                                sx={{
                                  fontWeight:
                                    700,
                                  color:
                                    statusStyle.color,
                                  backgroundColor:
                                    statusStyle.backgroundColor,
                                  borderRadius:
                                    1.5,
                                }}
                              />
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

                                    setEditFineMinutes(
                                      Number(
                                        item.fine_minutes ||
                                          0
                                      )
                                    );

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
                              ) : null}
                            </TableCell>
                          </TableRow>
                        );
                      }
                    )}

                    {paginatedAttendance.length ===
                      0 && (
                      <TableRow>
                        <TableCell
                          colSpan={12}
                          align="center"
                          sx={{
                            py: 5,
                            color:
                              "#888",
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
                    "1px solid #f0f0f0",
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
                    "& .Mui-selected":
                      {
                        backgroundColor:
                          "#e3f2fd",
                        color:
                          "#1976d2",
                        "&:hover":
                          {
                            backgroundColor:
                              "#bbdefb",
                          },
                      },
                  }}
                />
              </Box>
            </>
          )}
        </Paper>
      </Box>

      {/* Attendance Correction Dialog */}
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
          <TextField
            fullWidth
            select
            label="Status"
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
            type="number"
            label="Fine Minutes"
            value={
              editFineMinutes
            }
            slotProps={{
              htmlInput: {
                min: 0,
                step: 1,
              },
            }}
            onChange={(e) =>
              setEditFineMinutes(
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

                await updateAttendance(
                  selectedAttendance.id,
                  {
                    status:
                      editStatus,
                    remarks:
                      editRemarks,
                    overtime_hours:
                      Number(
                        editOvertime ||
                          0
                      ),
                    fine_minutes:
                      Number(
                        editFineMinutes ||
                          0
                      ),
                  }
                );

                setOpenDialog(
                  false
                );

                await fetchAttendance();
              } catch (error) {
                console.error(
                  error
                );

                alert(
                  "Failed to update attendance"
                );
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

      {/* Attendance Machine Sync Result Dialog */}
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
    </AdminLayout>
  );
};

export default Attendance;