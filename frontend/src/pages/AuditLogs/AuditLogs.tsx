import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  MenuItem,
  Paper,
  Stack,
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

import AdminLayout from "../../layouts/AdminLayout/AdminLayout";
import { getAuditLogs } from "../../services/auditLogService";
import type { AuditLog, AuditLogQueryParams } from "../../services/auditLogService";
import { getUsers } from "../../services/userService";
import type { ManagedUser } from "../../services/userService";

interface FilterState {
  module: string;
  action: string;
  user_id: string;
  start_date: string;
  end_date: string;
}

const EMPTY_FILTERS: FilterState = {
  module: "",
  action: "",
  user_id: "",
  start_date: "",
  end_date: "",
};

const PAGE_SIZE_OPTIONS = [25, 50, 100];

const AuditLogs = () => {
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [draftFilters, setDraftFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [appliedFilters, setAppliedFilters] = useState<FilterState>(EMPTY_FILTERS);

  // Backend uses 1-based page numbers; MUI TablePagination uses 0-based page numbers.
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const [total, setTotal] = useState(0);

  const requestIdRef = useRef(0);

  useEffect(() => {
    const currentRequestId = ++requestIdRef.current;

    const fetchLogs = async () => {
      try {
        const queryParams: AuditLogQueryParams = {
          page,
          limit,
          module: appliedFilters.module || undefined,
          action: appliedFilters.action || undefined,
          user_id: appliedFilters.user_id ? Number(appliedFilters.user_id) : undefined,
          start_date: appliedFilters.start_date || undefined,
          end_date: appliedFilters.end_date || undefined,
        };

        const response = await getAuditLogs(queryParams);
        if (currentRequestId !== requestIdRef.current) {
          return;
        }

        const rows = response.data || [];
        setAuditLogs(rows);
        setTotal(response.pagination?.total ?? rows.length);
      } catch (err: unknown) {
        if (currentRequestId !== requestIdRef.current) {
          return;
        }
        console.error("Failed to load audit logs:", err);
        const apiMessage =
          typeof err === "object" &&
          err !== null &&
          "response" in err &&
          typeof (err as { response?: { data?: { message?: unknown } } }).response?.data?.message === "string"
            ? (err as { response: { data: { message: string } } }).response.data.message
            : "Failed to load audit logs.";
        setError(apiMessage);
      } finally {
        if (currentRequestId === requestIdRef.current) {
          setLoading(false);
        }
      }
    };

    void fetchLogs();
  }, [page, limit, appliedFilters]);

  useEffect(() => {
    let cancelled = false;

    const loadUsers = async () => {
      try {
        const res = await getUsers();
        if (!cancelled && Array.isArray(res?.data)) {
          setUsers(res.data);
        }
      } catch (err) {
        // User filter list is non-critical; audit logs must still work if it fails.
        console.warn("Failed to load users for audit log filter:", err);
      }
    };

    void loadUsers();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleApplyFilters = () => {
    if (
      draftFilters.start_date &&
      draftFilters.end_date &&
      draftFilters.start_date > draftFilters.end_date
    ) {
      setError("Start date cannot be later than end date.");
      return;
    }

    setError("");
    setLoading(true);
    setPage(1);
    setAppliedFilters({ ...draftFilters });
  };

  const handleResetFilters = () => {
    setError("");
    setLoading(true);
    setDraftFilters(EMPTY_FILTERS);
    setPage(1);
    setAppliedFilters(EMPTY_FILTERS);
  };

  return (
    <AdminLayout>
      <Box
        sx={{
          p: {
            xs: 2,
            md: 3,
          },
        }}
      >
        <Box sx={{ mb: 3 }}>
          <Typography variant="h4" sx={{ fontWeight: 700 }}>
            Audit Logs
          </Typography>

          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            View a record of important actions performed in the hospital management system.
          </Typography>
        </Box>

        <Paper
          elevation={0}
          sx={{
            p: 2,
            mb: 2.5,
            border: "1px solid",
            borderColor: "divider",
            borderRadius: 2,
          }}
        >
          <Stack
            direction={{ xs: "column", md: "row" }}
            spacing={1.5}
            useFlexGap
            sx={{ flexWrap: "wrap", alignItems: { md: "center" } }}
          >
            <TextField
              label="Module"
              size="small"
              value={draftFilters.module}
              onChange={(e) =>
                setDraftFilters((prev) => ({ ...prev, module: e.target.value }))
              }
              placeholder="e.g. PAYROLL, EMPLOYEES"
              sx={{ minWidth: 180 }}
            />

            <TextField
              label="Action"
              size="small"
              value={draftFilters.action}
              onChange={(e) =>
                setDraftFilters((prev) => ({ ...prev, action: e.target.value }))
              }
              placeholder="e.g. CREATE, UPDATE"
              sx={{ minWidth: 170 }}
            />

            <TextField
              select
              label="Performed By"
              size="small"
              value={draftFilters.user_id}
              onChange={(e) =>
                setDraftFilters((prev) => ({ ...prev, user_id: e.target.value }))
              }
              sx={{ minWidth: 180 }}
            >
              <MenuItem value="">All Users</MenuItem>
              {users.map((user) => (
                <MenuItem key={user.id} value={String(user.id)}>
                  {user.username}
                </MenuItem>
              ))}
            </TextField>

            <TextField
              label="Start Date"
              type="date"
              size="small"
              value={draftFilters.start_date}
              onChange={(e) =>
                setDraftFilters((prev) => ({ ...prev, start_date: e.target.value }))
              }
              slotProps={{ inputLabel: { shrink: true } }}
              sx={{ minWidth: 155 }}
            />

            <TextField
              label="End Date"
              type="date"
              size="small"
              value={draftFilters.end_date}
              onChange={(e) =>
                setDraftFilters((prev) => ({ ...prev, end_date: e.target.value }))
              }
              slotProps={{ inputLabel: { shrink: true } }}
              sx={{ minWidth: 155 }}
            />

            <Stack direction="row" spacing={1}>
              <Button variant="contained" onClick={handleApplyFilters}>
                Apply Filters
              </Button>
              <Button variant="outlined" onClick={handleResetFilters}>
                Reset Filters
              </Button>
            </Stack>
          </Stack>
        </Paper>

        {error && (
          <Alert severity="error" sx={{ mb: 3 }}>
            {error}
          </Alert>
        )}

        <Paper
          elevation={0}
          sx={{
            border: "1px solid",
            borderColor: "divider",
            borderRadius: 2,
            overflow: "hidden",
          }}
        >
          {loading ? (
            <Box
              sx={{
                py: 8,
                display: "flex",
                justifyContent: "center",
              }}
            >
              <CircularProgress />
            </Box>
          ) : (
            <>
              <TableContainer>
                <Table>
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 700 }}>Date & Time</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Performed By</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Action</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Module</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Record ID</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Details</TableCell>
                    </TableRow>
                  </TableHead>

                  <TableBody>
                    {auditLogs.map((log) => (
                      <TableRow key={log.id} hover>
                        <TableCell>
                          {new Date(
                            log.created_at.endsWith("Z")
                              ? log.created_at
                              : `${log.created_at.replace(" ", "T")}Z`
                          ).toLocaleString("en-IN", {
                            timeZone: "Asia/Kolkata",
                          })}
                        </TableCell>

                        <TableCell>
                          <Typography sx={{ fontWeight: 600 }}>
                            {log.performed_by || "Unknown"}
                          </Typography>
                        </TableCell>

                        <TableCell>{log.action}</TableCell>
                        <TableCell>{log.module}</TableCell>
                        <TableCell>{log.record_id ?? "—"}</TableCell>
                        <TableCell>{log.details || "—"}</TableCell>
                      </TableRow>
                    ))}

                    {auditLogs.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={6} align="center" sx={{ py: 6 }}>
                          <Typography color="text.secondary">
                            No audit logs found.
                          </Typography>
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </TableContainer>

              <TablePagination
                component="div"
                count={total}
                page={Math.max(0, page - 1)}
                onPageChange={(_event, newZeroBasedPage) => {
                  setError("");
                  setLoading(true);
                  setPage(newZeroBasedPage + 1);
                }}
                rowsPerPage={limit}
                onRowsPerPageChange={(event) => {
                  const nextLimit = Number(event.target.value);
                  setError("");
                  setLoading(true);
                  setLimit(nextLimit);
                  setPage(1);
                }}
                rowsPerPageOptions={PAGE_SIZE_OPTIONS}
              />
            </>
          )}
        </Paper>
      </Box>
    </AdminLayout>
  );
};

export default AuditLogs;
