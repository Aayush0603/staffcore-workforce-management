import { useCallback, useEffect, useState } from "react";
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
  Pagination,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import ReplayIcon from "@mui/icons-material/Replay";

import { SectionCard } from "../../components/common/SectionCard";
import {
  getQuarantinedJobs,
  type QuarantinedJobRecord,
  requeueQuarantinedJobs,
  type RequeueQuarantinedResult,
} from "../../services/attendanceService";

const getTodayIst = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

export default function QuarantinedJobsTab() {
  const [jobs, setJobs] = useState<QuarantinedJobRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  const [startDateFilter, setStartDateFilter] = useState("");
  const [endDateFilter, setEndDateFilter] = useState("");

  // Requeue Dialog
  const [requeueOpen, setRequeueOpen] = useState(false);
  const [requeueStart, setRequeueStart] = useState(getTodayIst());
  const [requeueEnd, setRequeueEnd] = useState(getTodayIst());
  const [requeueSubmitting, setRequeueSubmitting] = useState(false);
  const [requeueError, setRequeueError] = useState("");
  const [requeueResult, setRequeueResult] =
    useState<RequeueQuarantinedResult | null>(null);

  const fetchJobs = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const res = await getQuarantinedJobs({
        page,
        limit: 20,
        start_date: startDateFilter || undefined,
        end_date: endDateFilter || undefined,
      });
      setJobs(Array.isArray(res?.data) ? res.data : []);
      setTotal(Number(res?.pagination?.total ?? 0));
      setTotalPages(Math.max(1, Number(res?.pagination?.totalPages ?? 1)));
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
          "Failed to load quarantined attendance jobs."
      );
      setJobs([]);
    } finally {
      setLoading(false);
    }
  }, [page, startDateFilter, endDateFilter]);

  useEffect(() => {
    void fetchJobs();
  }, [fetchJobs]);

  const handleRequeueSubmit = async () => {
    if (!requeueStart || !requeueEnd) {
      setRequeueError("Both start date and end date are required.");
      return;
    }
    if (requeueStart > requeueEnd) {
      setRequeueError("Start date cannot be after end date.");
      return;
    }
    const diffDays =
      (Date.parse(`${requeueEnd}T00:00:00Z`) -
        Date.parse(`${requeueStart}T00:00:00Z`)) /
        86400000 +
      1;
    if (diffDays > 31) {
      setRequeueError("Requeue date range cannot exceed 31 days.");
      return;
    }

    try {
      setRequeueSubmitting(true);
      setRequeueError("");
      setRequeueResult(null);
      const res = await requeueQuarantinedJobs({
        start_date: requeueStart,
        end_date: requeueEnd,
      });
      setRequeueResult(res?.data ?? res);
      await fetchJobs();
    } catch (err: any) {
      setRequeueError(
        err?.response?.data?.message ||
          "Failed to requeue quarantined attendance jobs."
      );
    } finally {
      setRequeueSubmitting(false);
    }
  };

  return (
    <Box>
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
          <Box sx={{ display: "flex", gap: 2, flexWrap: "wrap" }}>
            <TextField
              type="date"
              size="small"
              label="From Date"
              value={startDateFilter}
              onChange={(e) => {
                setStartDateFilter(e.target.value);
                setPage(1);
              }}
              slotProps={{ inputLabel: { shrink: true } }}
            />
            <TextField
              type="date"
              size="small"
              label="To Date"
              value={endDateFilter}
              onChange={(e) => {
                setEndDateFilter(e.target.value);
                setPage(1);
              }}
              slotProps={{ inputLabel: { shrink: true } }}
            />
          </Box>

          <Button
            variant="contained"
            startIcon={<ReplayIcon />}
            onClick={() => {
              setRequeueStart(startDateFilter || getTodayIst());
              setRequeueEnd(endDateFilter || getTodayIst());
              setRequeueError("");
              setRequeueResult(null);
              setRequeueOpen(true);
            }}
            sx={{
              backgroundColor: "#087F75",
              "&:hover": { backgroundColor: "#06665E" },
            }}
          >
            Requeue Eligible Jobs
          </Button>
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
        ) : jobs.length === 0 ? (
          <Box sx={{ textAlign: "center", py: 6 }}>
            <Typography variant="body1" color="text.secondary">
              No quarantined attendance jobs found.
            </Typography>
          </Box>
        ) : (
          <>
            <TableContainer>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 700, color: "#123B50" }}>
                      Work Date
                    </TableCell>
                    <TableCell sx={{ fontWeight: 700, color: "#123B50" }}>
                      Employee / Machine Code
                    </TableCell>
                    <TableCell sx={{ fontWeight: 700, color: "#123B50" }}>
                      Device
                    </TableCell>
                    <TableCell sx={{ fontWeight: 700, color: "#123B50" }}>
                      Quarantine Reason
                    </TableCell>
                    <TableCell sx={{ fontWeight: 700, color: "#123B50" }}>
                      Status
                    </TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {jobs.map((job) => (
                    <TableRow key={job.id} hover>
                      <TableCell>{job.work_date}</TableCell>
                      <TableCell>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          {job.employee_name || "Unmapped Employee"}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {job.employee_code
                            ? `Emp: ${job.employee_code}`
                            : `Machine Code: ${job.machine_employee_code || "—"}`}
                        </Typography>
                      </TableCell>
                      <TableCell>{job.device_serial || "—"}</TableCell>
                      <TableCell>
                        <Typography variant="body2" color="error.main">
                          {job.last_error || "QUARANTINED"}
                        </Typography>
                      </TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          label={job.status}
                          color="warning"
                          variant="outlined"
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>

            <Box
              sx={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                mt: 2,
              }}
            >
              <Typography variant="caption" color="text.secondary">
                Total quarantined jobs: {total}
              </Typography>
              <Pagination
                count={totalPages}
                page={page}
                onChange={(_, val) => setPage(val)}
                color="primary"
              />
            </Box>
          </>
        )}
      </SectionCard>

      {/* Requeue Quarantined Jobs Dialog */}
      <Dialog
        open={requeueOpen}
        onClose={() => !requeueSubmitting && setRequeueOpen(false)}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle sx={{ fontWeight: 700, color: "#123B50" }}>
          Requeue Quarantined Attendance Jobs
        </DialogTitle>
        <DialogContent dividers>
          <Alert severity="info" sx={{ mb: 2 }}>
            Requeuing re-evaluates quarantined jobs within the selected date
            range (max 31 days). Jobs with resolved employee mappings and valid
            shift assignments will be queued for processing, while finalized
            payroll months remain locked.
          </Alert>

          {requeueError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {requeueError}
            </Alert>
          )}

          {requeueResult && (
            <Alert severity="success" sx={{ mb: 2 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 0.5 }}>
                Requeue Summary
              </Typography>
              <Typography variant="body2">
                Requeued: <strong>{requeueResult.requeued}</strong> • Skipped
                (Finalized Payroll):{" "}
                <strong>{requeueResult.skipped_finalized}</strong> • Skipped
                (No Shift): <strong>{requeueResult.skipped_no_shift}</strong> •
                Skipped (Unresolved Mapping):{" "}
                <strong>{requeueResult.skipped_unresolved_mapping}</strong>
              </Typography>
            </Alert>
          )}

          <Box sx={{ display: "flex", gap: 2 }}>
            <TextField
              type="date"
              fullWidth
              label="Start Date"
              value={requeueStart}
              onChange={(e) => setRequeueStart(e.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
            />
            <TextField
              type="date"
              fullWidth
              label="End Date"
              value={requeueEnd}
              onChange={(e) => setRequeueEnd(e.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
            />
          </Box>
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button
            onClick={() => setRequeueOpen(false)}
            disabled={requeueSubmitting}
          >
            Close
          </Button>
          <Button
            variant="contained"
            onClick={handleRequeueSubmit}
            disabled={requeueSubmitting}
            sx={{ backgroundColor: "#087F75" }}
          >
            {requeueSubmitting ? "Requeuing..." : "Run Requeue"}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
