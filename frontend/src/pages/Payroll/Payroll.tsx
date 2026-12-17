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
  Chip,
  Alert,
} from "@mui/material";

import Button from "@mui/material/Button";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";

import AdminLayout from "../../layouts/AdminLayout/AdminLayout";

import {
  getPayrolls,
  generatePayroll,
  finalizePayroll,
  downloadPayrollExcel,
  downloadPayrollPdf,
} from "../../services/payrollService";

import {
  createPayrollAdjustment,
  recalculatePayroll,
  getAdjustmentByEmployee,
} from "../../services/payrollAdjustmentService";

interface PayrollRecord {
  id: number;
  employee_id: number;

  employee_code: string;
  full_name: string;
  
  payroll_month: number;
  payroll_year: number;

  gross_salary: number;
  payable_days: number;
  overtime_hours: number;

  basic: number;
  hra: number;
  other_allowance: number;

  system_overtime: number;
  bonus: number;
  special_allowance: number;
  electricity_bill: number;
 
  advance_amount: number;
 
  system_fine: number;

  total_earnings: number;
  total_deductions: number;

  net_pay_amount: number;

  minus_hra: number;
  plus_ot_difference: number;

  net_salary: number;
  remarks: string;
  status?: "GENERATED" | "FINALIZED" | string;
  finalized_at?: string | null;
  finalized_by?: number | null;
}

interface MissingCheckoutException {
  attendance_id: number;
  date: string;
  status: string;
}

interface MachineConflictException {
  attendance_id: number;
  date: string;
  conflict_details?: string | null;
}

interface QueueAnomalyException {
  job_id: number;
  work_date: string;
  status: string;
  reason?: string | null;
}

interface FinalizeHoldState {
  employeeName: string;
  message: string;
  unresolvedCount: number;
  missingCheckouts: MissingCheckoutException[];
  machineConflicts: MachineConflictException[];
  queueAnomalies: QueueAnomalyException[];
}

interface SkippedEmployeeInfo {
  employee_id: number;
  employee_code?: string;
  full_name?: string;
  reason: string;
}

interface GenerationSummary {
  message: string;
  generatedCount: number;
  skippedCount: number;
  skippedEmployees: SkippedEmployeeInfo[];
}

const getIstTodayParts = () => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const year = Number(parts.find((p) => p.type === "year")?.value);
  const month = Number(parts.find((p) => p.type === "month")?.value);
  const day = Number(parts.find((p) => p.type === "day")?.value);
  const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

  return { year, month, day, iso };
};

const Payroll = () => {

  const [payrolls, setPayrolls] =
    useState<PayrollRecord[]>([]);

  const [filteredPayrolls, setFilteredPayrolls] =
    useState<PayrollRecord[]>([]);

  const [search, setSearch] =
    useState("");

  const [loading, setLoading] =
    useState(true);

  const [saving, setSaving] =
  useState(false);

  const initialIst = getIstTodayParts();

  const [month, setMonth] = useState(initialIst.month);

  const [year, setYear] = useState(initialIst.year);

  const [cutoffDate, setCutoffDate] = useState(initialIst.iso);

  const [generating, setGenerating] = useState(false);

  const [finalizingId, setFinalizingId] = useState<number | null>(null);

  const [statusFeedback, setStatusFeedback] = useState<{
    severity: "success" | "error";
    message: string;
  } | null>(null);

  const [generationSummary, setGenerationSummary] =
    useState<GenerationSummary | null>(null);

  const [finalizeHold, setFinalizeHold] =
    useState<FinalizeHoldState | null>(null);

  const [downloadAnchorEl, setDownloadAnchorEl] =
  useState<null | HTMLElement>(null);

  const openDownloadMenu =
  Boolean(downloadAnchorEl);

  const [openAdjustment, setOpenAdjustment] =
  useState(false);

const [selectedEmployee, setSelectedEmployee] =
useState<PayrollRecord | null>(null);

const [adjustmentData, setAdjustmentData] =
  useState({
    electricity_bill: 0,
    advance_amount: 0,
    bonus: 0,
    special_allowance: 0,
    remarks: "",
  });

  useEffect(() => {
  fetchPayrolls();
}, []);

  const fetchPayrolls = async () => {

  if (!month || !year) return;

  setLoading(true);

  try {
    const response =
      await getPayrolls(
        month,
        year
      );

    setPayrolls(response.data || []);
    setFilteredPayrolls(response.data || []);

  } catch (error) {
    console.error(error);
  } finally {
    setLoading(false);
  }
};

  const istToday = getIstTodayParts();
  const isCurrentMonth = year === istToday.year && month === istToday.month;
  const isFutureMonth =
    year > istToday.year || (year === istToday.year && month > istToday.month);
  const monthStartIso = `${year}-${String(month).padStart(2, "0")}-01`;

  const extractBackendErrorMessage = (error: unknown, fallback: string): string => {
    const err = error as { response?: { data?: { message?: string } }; message?: string };
    return err?.response?.data?.message || err?.message || fallback;
  };

  const handleGeneratePayroll = async () => {
    if (generating) return;
    setStatusFeedback(null);
    setGenerationSummary(null);

    if (isFutureMonth) {
      setStatusFeedback({
        severity: "error",
        message: "Cannot generate payroll for a future month.",
      });
      return;
    }

    if (isCurrentMonth) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cutoffDate)) {
        setStatusFeedback({
          severity: "error",
          message: "Please select a valid cutoff date for the current month.",
        });
        return;
      }

      const [cYear, cMonth] = cutoffDate.split("-").map(Number);
      if (cYear !== year || cMonth !== month) {
        setStatusFeedback({
          severity: "error",
          message: "Cutoff date must belong to the selected payroll month and year.",
        });
        return;
      }

      if (cutoffDate > istToday.iso) {
        setStatusFeedback({
          severity: "error",
          message: "Cutoff date cannot be in the future (Asia/Kolkata).",
        });
        return;
      }
    }

    setGenerating(true);
    try {
      const response = isCurrentMonth
        ? await generatePayroll(month, year, cutoffDate)
        : await generatePayroll(month, year);

      setGenerationSummary({
        message: response?.message || "Payroll generated successfully",
        generatedCount: Number(response?.generatedCount ?? response?.data?.length ?? 0),
        skippedCount: Number(response?.skippedCount ?? 0),
        skippedEmployees: Array.isArray(response?.skippedEmployees)
          ? response.skippedEmployees
          : [],
      });

      await fetchPayrolls();
    } catch (error: unknown) {
      console.error(error);
      setStatusFeedback({
        severity: "error",
        message: extractBackendErrorMessage(error, "Payroll generation failed"),
      });
    } finally {
      setGenerating(false);
    }
  };

  const handleFinalizePayroll = async (item: PayrollRecord) => {
    if (finalizingId !== null || item.status !== "GENERATED") return;

    const confirmed = window.confirm(
      `Finalize payroll for ${item.full_name} (${item.employee_code}) for ${month}/${year}? Once finalized, this payroll cannot be edited.`
    );
    if (!confirmed) return;

    setFinalizingId(item.employee_id);
    setStatusFeedback(null);

    try {
      const response = await finalizePayroll(item.employee_id, month, year);
      setStatusFeedback({
        severity: "success",
        message:
          response?.message ||
          `Payroll finalized successfully for ${item.full_name}.`,
      });
      await fetchPayrolls();
    } catch (error: unknown) {
      console.error(error);
      const err = error as {
        response?: {
          status?: number;
          data?: {
            message?: string;
            unresolved_exceptions_count?: number;
            exceptions?: {
              missing_checkouts?: MissingCheckoutException[];
              machine_conflicts?: MachineConflictException[];
              processing_queue_anomalies?: QueueAnomalyException[];
            };
          };
        };
      };

      const data = err?.response?.data;
      if (
        err?.response?.status === 409 &&
        data?.exceptions &&
        Number(data?.unresolved_exceptions_count || 0) > 0
      ) {
        setFinalizeHold({
          employeeName: `${item.full_name} (${item.employee_code})`,
          message: data.message || "Cannot finalize payroll due to unresolved attendance exceptions.",
          unresolvedCount: Number(data.unresolved_exceptions_count),
          missingCheckouts: data.exceptions.missing_checkouts || [],
          machineConflicts: data.exceptions.machine_conflicts || [],
          queueAnomalies: data.exceptions.processing_queue_anomalies || [],
        });
      } else {
        setStatusFeedback({
          severity: "error",
          message: extractBackendErrorMessage(error, "Failed to finalize payroll"),
        });
      }
    } finally {
      setFinalizingId(null);
    }
  };

  const handleOpenAdjustment = async (employee: PayrollRecord) => {
    setSelectedEmployee(employee);
    try {
      const response = await getAdjustmentByEmployee(
        employee.employee_id,
        month,
        year
      );

      const adjustment = response.data || {};

      setAdjustmentData({
        electricity_bill: adjustment.electricity_bill || 0,
        advance_amount: adjustment.advance_amount || 0,
        bonus: adjustment.bonus || 0,
        special_allowance: adjustment.special_allowance || 0,
        remarks: adjustment.remarks || "",
      });

      setOpenAdjustment(true);
    } catch (error: unknown) {
      console.error(error);
      setStatusFeedback({
        severity: "error",
        message: extractBackendErrorMessage(
          error,
          "Failed to load payroll adjustment"
        ),
      });
    }
  };

const handleSaveAdjustment =
  async () => {

    if (saving) return;
    if (!selectedEmployee) return;

    setSaving(true);

    try {
      
      console.log("Saving adjustment", {
  employee_id: selectedEmployee.employee_id,
  payroll_month: month,
  payroll_year: year,
  ...adjustmentData,
});

await createPayrollAdjustment({
  employee_id:
    selectedEmployee.employee_id,

  payroll_month: month,
  payroll_year: year,

  electricity_bill:
    adjustmentData.electricity_bill,

  advance_amount:
    adjustmentData.advance_amount,

  bonus:
    adjustmentData.bonus,

  special_allowance:
    adjustmentData.special_allowance,

  remarks:
    adjustmentData.remarks,
});

      await recalculatePayroll(
  selectedEmployee.employee_id,
  month,
  year
);

      await fetchPayrolls();

      setStatusFeedback({
        severity: "success",
        message: "Adjustment saved and payroll recalculated successfully.",
      });

      setOpenAdjustment(
        false
      );

   } catch (error: unknown) {

  console.error(error);

  setStatusFeedback({
    severity: "error",
    message: extractBackendErrorMessage(error, "Failed to save adjustment"),
  });

} finally {

  setSaving(false);

}
  };

  useEffect(() => {
    const term = search.toLowerCase();

const filtered =
  payrolls.filter(
    (item) =>
      (item.full_name || "")
        .toLowerCase()
        .includes(term) ||

      (item.employee_code || "")
        .toLowerCase()
        .includes(term)
  );

    setFilteredPayrolls(filtered);
  }, [search, payrolls]);

  const handleDownloadExcel =
  async () => {

    try {

      const blob =
        await downloadPayrollExcel(
          month,
          year
        );

      const url =
        window.URL.createObjectURL(
          new Blob([blob])
        );

      const link =
        document.createElement("a");

      link.href = url;

      link.setAttribute(
        "download",
        `Payroll_${month}_${year}.xlsx`
      );

      document.body.appendChild(
        link
      );

      link.click();

      link.remove();

    } catch (error) {

      console.error(error);

      alert(
        "Failed to download Excel"
      );

    }
};

const handleDownloadMenuOpen = (
  event: React.MouseEvent<HTMLButtonElement>
) => {
  setDownloadAnchorEl(
    event.currentTarget
  );
};

const handleDownloadMenuClose = () => {
  setDownloadAnchorEl(null);
};

const handleDownloadPdf =
  async () => {

    try {

      const blob =
        await downloadPayrollPdf(
          month,
          year
        );

      const url =
        window.URL.createObjectURL(
          new Blob([blob])
        );

      const link =
        document.createElement("a");

      link.href = url;

      link.download =
        `Payroll_${month}_${year}.pdf`;

      document.body.appendChild(
        link
      );

      link.click();

      link.remove();

    } catch (error) {

      console.error(error);

      alert(
        "Failed to download PDF"
      );

    }
};


  return (
    <AdminLayout>
      <Box sx={{ mt: 2 }}>

        <Paper
  sx={{
    p: 3,
    mb: 3,
  }}
>
  <Box
    sx={{
      display: "flex",
      gap: 2,
      alignItems: "center",
      flexWrap: "wrap",
    }}
  >
<TextField
  select
  label="Month"
  value={month}
  onChange={(e) =>
    setMonth(Number(e.target.value))
  }
  sx={{ width: 220 }}
>
  <MenuItem value={1}>January</MenuItem>
  <MenuItem value={2}>February</MenuItem>
  <MenuItem value={3}>March</MenuItem>
  <MenuItem value={4}>April</MenuItem>
  <MenuItem value={5}>May</MenuItem>
  <MenuItem value={6}>June</MenuItem>
  <MenuItem value={7}>July</MenuItem>
  <MenuItem value={8}>August</MenuItem>
  <MenuItem value={9}>September</MenuItem>
  <MenuItem value={10}>October</MenuItem>
  <MenuItem value={11}>November</MenuItem>
  <MenuItem value={12}>December</MenuItem>
</TextField>

    <TextField
      label="Year"
      type="number"
      value={year}
      onChange={(e) =>
        setYear(
          Number(e.target.value)
        )
      }
      sx={{ width: 150 }}
    />

    {isCurrentMonth && (
      <TextField
        label="Cutoff Date"
        type="date"
        value={cutoffDate}
        onChange={(e) => setCutoffDate(e.target.value)}
        slotProps={{
          inputLabel: { shrink: true },
          htmlInput: { min: monthStartIso, max: istToday.iso },
        }}
        sx={{ width: 180 }}
      />
    )}

    <Button
  variant="contained"
  disabled={generating || isFutureMonth}
  onClick={handleGeneratePayroll}
>
  {generating ? "Generating..." : "Generate Payroll"}
</Button>

<Button
  variant="outlined"
  onClick={fetchPayrolls}
>
  View Payroll
</Button>

<Button
  variant="contained"
  onClick={handleDownloadMenuOpen}
>
  Download
</Button>

<Menu
  anchorEl={downloadAnchorEl}
  open={openDownloadMenu}
  onClose={handleDownloadMenuClose}
>
  <MenuItem
    onClick={() => {
      handleDownloadExcel();
      handleDownloadMenuClose();
    }}
  >
    Excel
  </MenuItem>

  <MenuItem
    onClick={() => {
      handleDownloadPdf();
      handleDownloadMenuClose();
    }}
  >
    PDF
  </MenuItem>
</Menu>
  </Box>
</Paper>

        {isFutureMonth && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            Future payroll months are not allowed. Select the current month or a historical month.
          </Alert>
        )}

        {statusFeedback && (
          <Alert
            severity={statusFeedback.severity}
            onClose={() => setStatusFeedback(null)}
            sx={{ mb: 2 }}
          >
            {statusFeedback.message}
          </Alert>
        )}

        {generationSummary && (
          <Alert
            severity={generationSummary.skippedCount > 0 ? "warning" : "success"}
            onClose={() => setGenerationSummary(null)}
            sx={{ mb: 2 }}
          >
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              {generationSummary.message} — Generated: {generationSummary.generatedCount}, Skipped: {generationSummary.skippedCount}
            </Typography>
            {generationSummary.skippedEmployees.length > 0 && (
              <Box component="ul" sx={{ mt: 1, mb: 0, pl: 2 }}>
                {generationSummary.skippedEmployees.map((emp) => (
                  <li key={`${emp.employee_id}-${emp.reason}`}>
                    <Typography variant="caption">
                      {emp.full_name || `Employee #${emp.employee_id}`}
                      {emp.employee_code ? ` (${emp.employee_code})` : ""}: {emp.reason}
                    </Typography>
                  </li>
                ))}
              </Box>
            )}
          </Alert>
        )}

        <Paper
          sx={{
            p: 3,
            mb: 3,
          }}
        >
          <TextField
            fullWidth
            label="Search Employee"
            value={search}
            onChange={(e) =>
              setSearch(
                e.target.value
              )
            }
          />
        </Paper>

        <Paper sx={{ p: 2 }}>

<Box
  sx={{
    overflowX: "auto",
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
            <Table>

  <TableHead>

    <TableRow>

      <TableCell>Employee</TableCell>

      <TableCell>Gross Salary</TableCell>

      <TableCell>Payable Days</TableCell>

      <TableCell>Basic</TableCell>

      <TableCell>HRA</TableCell>

     <TableCell>Fixed Allowance</TableCell>

      <TableCell>OT Hours</TableCell>

      <TableCell>System OT</TableCell>

      <TableCell>Bonus</TableCell>

      <TableCell>Electricity</TableCell>

      <TableCell>Advance</TableCell>

      {filteredPayrolls.some((item) => Number(item.system_fine || 0) > 0) && (
        <TableCell>System Fine (Legacy)</TableCell>
      )}

      <TableCell>Total Earnings</TableCell>

      <TableCell>Total Deductions</TableCell>

      <TableCell>Net Salary</TableCell>

      <TableCell>Status</TableCell>

      <TableCell>Action</TableCell>

    </TableRow>

  </TableHead>

  <TableBody>
                {filteredPayrolls.map(
                  (item) => (
                    <TableRow
                      key={item.id}
                    >
<TableCell>
  <Box>
  <Typography
  sx={{
    fontWeight: 600,
  }}
>
  {item.full_name}
</Typography>

  <Typography
    variant="caption"
    color="text.secondary"
  >
    {item.employee_code}
  </Typography>
</Box>
</TableCell>

<TableCell>
₹{Number(item.gross_salary || 0).toFixed(2)}
</TableCell>

<TableCell>
  {item.payable_days}
</TableCell>

<TableCell>
  ₹{Number(item.basic || 0).toFixed(2)}
</TableCell>

<TableCell>
 ₹{Number(item.hra || 0).toFixed(2)}
</TableCell>

<TableCell>
  ₹{Number(item.other_allowance || 0).toFixed(2)}
</TableCell>

<TableCell>
  {item.overtime_hours}
</TableCell>

<TableCell>
 ₹{Number(item.system_overtime || 0).toFixed(2)}
</TableCell>

<TableCell>
  ₹{Number(item.bonus || 0).toFixed(2)}
</TableCell>

<TableCell>
 ₹{Number(item.electricity_bill || 0).toFixed(2)}
</TableCell>

<TableCell>
  ₹{Number(item.advance_amount || 0).toFixed(2)}
</TableCell>

{filteredPayrolls.some((item) => Number(item.system_fine || 0) > 0) && (
  <TableCell>
    ₹{Number(item.system_fine || 0).toFixed(2)}
  </TableCell>
)}

<TableCell>
  ₹{Number(item.total_earnings || 0).toFixed(2)}
</TableCell>

<TableCell>
 ₹{Number(item.total_deductions || 0).toFixed(2)}
</TableCell>

<TableCell
  sx={{
    fontWeight: 700,
    color: "#16A34A",
  }}
>
  ₹{Number(
    item.net_salary
  ).toFixed(2)}
</TableCell>

<TableCell>
  <Chip
    size="small"
    label={item.status || "GENERATED"}
    color={item.status === "FINALIZED" ? "success" : "warning"}
    variant="outlined"
  />
</TableCell>

<TableCell>
  <Box sx={{ display: "flex", gap: 1 }}>
    <Button
      size="small"
      variant="outlined"
      disabled={item.status === "FINALIZED"}
      onClick={() => handleOpenAdjustment(item)}
    >
      Edit
    </Button>

    {item.status === "GENERATED" && (
      <Button
        size="small"
        variant="contained"
        color="primary"
        disabled={finalizingId !== null}
        onClick={() => handleFinalizePayroll(item)}
      >
        {finalizingId === item.employee_id ? "Finalizing..." : "Finalize"}
      </Button>
    )}
  </Box>
</TableCell>
                    </TableRow>
                  )
                )}
              </TableBody>
            </Table>
          )}
          </Box>
        </Paper>
      </Box>

      <Dialog
  open={openAdjustment}
  onClose={() =>
    setOpenAdjustment(false)
  }
  maxWidth="sm"
  fullWidth
>

  <DialogTitle>
    Payroll Adjustment
  </DialogTitle>

  <DialogContent>

    <TextField
      fullWidth
      margin="normal"
      label="Electricity Bill"
      value={
        adjustmentData.electricity_bill
      }
      onChange={(e) =>
    setAdjustmentData({
      ...adjustmentData,
      electricity_bill:
        e.target.value === ""
          ? 0
          : Number(e.target.value),
    })
  }
    />

    <TextField
      fullWidth
      margin="normal"
      label="Advance Amount"
      value={
        adjustmentData.advance_amount
      }
      onChange={(e) =>
    setAdjustmentData({
      ...adjustmentData,
      advance_amount:
        e.target.value === ""
          ? 0
          : Number(e.target.value),
    })
  }
    />

    <TextField
      fullWidth
      margin="normal"
      label="Bonus"
      value={
  Number.isNaN(adjustmentData.bonus)
    ? 0
    : adjustmentData.bonus
}
      onChange={(e) =>
  setAdjustmentData({
    ...adjustmentData,
    bonus:
      e.target.value === ""
        ? 0
        : Number(e.target.value),
  })
}
    />

    <TextField
  fullWidth
  margin="normal"
  label="Special Allowance"
  value={adjustmentData.special_allowance}
  onChange={(e) =>
    setAdjustmentData({
      ...adjustmentData,
      special_allowance:
        e.target.value === ""
          ? 0
          : Number(e.target.value),
    })
  }
/>

    <TextField
      fullWidth
      margin="normal"
      multiline
      rows={3}
      label="Remarks"
      value={
        adjustmentData.remarks
      }
      onChange={(e) =>
        setAdjustmentData({
          ...adjustmentData,
          remarks:
            e.target.value,
        })
      }
    />

  </DialogContent>

  <DialogActions>

    <Button
      onClick={() =>
        
        setOpenAdjustment(false)
      }
    >
      Cancel
    </Button>

    <Button
  variant="contained"
  disabled={saving}
  onClick={handleSaveAdjustment}
>
  {saving ? "Saving..." : "Save"}
</Button>

  </DialogActions>

</Dialog>

      <Dialog
        open={Boolean(finalizeHold)}
        onClose={() => setFinalizeHold(null)}
        maxWidth="md"
        fullWidth
      >
        <DialogTitle>
          Payroll Finalization Blocked — {finalizeHold?.employeeName}
        </DialogTitle>
        <DialogContent>
          {finalizeHold && (
            <Box sx={{ display: "flex", flexDirection: "column", gap: 2, pt: 1 }}>
              <Alert severity="error">
                {finalizeHold.message} (Unresolved exceptions:{" "}
                {finalizeHold.unresolvedCount})
              </Alert>

              {finalizeHold.missingCheckouts.length > 0 && (
                <Box>
                  <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 0.5 }}>
                    Missing Checkouts ({finalizeHold.missingCheckouts.length})
                  </Typography>
                  <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
                    {finalizeHold.missingCheckouts.map((mc) => (
                      <li key={`mc-${mc.attendance_id}`}>
                        <Typography variant="body2">
                          Date: {mc.date} — Status: {mc.status}
                        </Typography>
                      </li>
                    ))}
                  </Box>
                </Box>
              )}

              {finalizeHold.machineConflicts.length > 0 && (
                <Box>
                  <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 0.5 }}>
                    Machine vs Manual Conflicts ({finalizeHold.machineConflicts.length})
                  </Typography>
                  <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
                    {finalizeHold.machineConflicts.map((conf) => (
                      <li key={`conf-${conf.attendance_id}`}>
                        <Typography variant="body2">
                          Date: {conf.date} — {conf.conflict_details || "Conflict detected"}
                        </Typography>
                      </li>
                    ))}
                  </Box>
                </Box>
              )}

              {finalizeHold.queueAnomalies.length > 0 && (
                <Box>
                  <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 0.5 }}>
                    Biometric Queue Anomalies ({finalizeHold.queueAnomalies.length})
                  </Typography>
                  <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
                    {finalizeHold.queueAnomalies.map((qa) => (
                      <li key={`qa-${qa.job_id}`}>
                        <Typography variant="body2">
                          Work Date: {qa.work_date} — Status: {qa.status}
                          {qa.reason ? ` — Reason: ${qa.reason}` : ""}
                        </Typography>
                      </li>
                    ))}
                  </Box>
                </Box>
              )}
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button variant="contained" onClick={() => setFinalizeHold(null)}>
            Close
          </Button>
        </DialogActions>
      </Dialog>
    </AdminLayout>
  );
};

export default Payroll;