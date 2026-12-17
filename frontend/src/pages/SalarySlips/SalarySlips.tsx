import { useEffect, useState } from "react";
import {
  Box,
  Table,
  TableContainer,
  TableHead,
  TableRow,
  TableCell,
  TableBody,
  Button,
  CircularProgress,
  TextField,
  MenuItem,
  Typography,
  InputAdornment,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  IconButton,
  Alert,
} from "@mui/material";

import DownloadIcon from "@mui/icons-material/Download";
import SearchIcon from "@mui/icons-material/Search";
import CloseIcon from "@mui/icons-material/Close";
import VisibilityIcon from "@mui/icons-material/Visibility";

import AdminLayout from "../../layouts/AdminLayout/AdminLayout";
import { PageHeader } from "../../components/common/PageHeader";
import { SectionCard } from "../../components/common/SectionCard";
import { StatusChip } from "../../components/common/StatusChip";
import { useAuth } from "../../context/AuthContext";
import {
  getSalarySlips,
  downloadSalarySlip,
  downloadPayrollReport,
} from "../../services/salarySlipService";

interface SalarySlip {
  id: number;
  employee_id: number;

  payroll_month: number;
  payroll_year: number;

  gross_salary: string;

  present_days: number;
  half_days: number;
  paid_leaves: number;
  payable_days: string;

  fine_minutes: string;
  overtime_hours: string;

  basic: string;
  hra: string;
  other_allowance: string;

  earned_basic: string;
  earned_hra: string;
  earned_allowance: string;

  bonus: string;
  special_allowance: string;

  system_overtime: string;

  pf: string;
  pt: string;
  lic: string;
  advance_amount: string;
  electricity_bill: string;
  salary_structure_deduction: string;
  system_fine: string;

  total_earnings: string;
  total_deductions: string;

  net_pay_amount: string;
  net_salary: string;

  employee_code: string;
  full_name: string;
  designation: string;
  department?: string;
  status?: string;
}

const getMonthName = (monthNum: number) => {
  const months = ["", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return months[monthNum] || "";
};

const SalarySlips = () => {
  const { user } = useAuth();

  const [salarySlips, setSalarySlips] = useState<SalarySlip[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [month, setMonth] = useState<number | "">("");
  const [year, setYear] = useState<number | "">("");

  const currentYear = new Date().getFullYear();

const payrollYears = Array.from(
  { length: 5 },
  (_, index) => currentYear - index
);

  const [selectedSlip, setSelectedSlip] = useState<SalarySlip | null>(null);
  const [quickViewOpen, setQuickViewOpen] = useState(false);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    const loadSlips = async () => {
      try {
        const response = await getSalarySlips();
        if (!cancelled) {
          setSalarySlips(Array.isArray(response?.data) ? response.data : []);
          setErrorMessage(null);
        }
      } catch (error) {
        console.error("Failed to fetch salary slips:", error);
        if (!cancelled) {
          setSalarySlips([]);
          setErrorMessage("Unable to load salary slips. Please try again later.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadSlips();

    return () => {
      cancelled = true;
    };
  }, [user]);

  const handleDownloadSlip = async (id: number) => {
    setErrorMessage(null);
    try {
      await downloadSalarySlip(id);
    } catch (error) {
      console.error("Failed to download salary slip:", error);
      setErrorMessage(
        "Unable to download this salary slip. Only finalized slips can be downloaded."
      );
    }
  };

  const filteredSalarySlips = salarySlips.filter((slip) => {
    const matchesSearch =
      slip.full_name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      slip.employee_code?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesMonth = month === "" || slip.payroll_month === month;
    const matchesYear = year === "" || slip.payroll_year === year;

    return matchesSearch && matchesMonth && matchesYear;
  });

  const handleQuickView = (slip: SalarySlip) => {
    setSelectedSlip(slip);
    setQuickViewOpen(true);
  };

  return (
    <AdminLayout>
      <Box sx={{ width: "100%", display: "flex", flexDirection: "column", pb: 4 }}>
        <PageHeader
          title="Salary Slips"
          subtitle="Review employee salary slips and download monthly payroll reports"
          actions={
            <Button
              variant="contained"
              color="secondary"
              startIcon={<DownloadIcon />}
              onClick={async () => {
                if (month === "" || year === "") {
                  setErrorMessage("Please select both month and year to generate a report.");
                  return;
                }
                setErrorMessage(null);
                try {
                  await downloadPayrollReport(Number(month), Number(year));
                } catch (error) {
                  console.error("Failed to generate payroll report:", error);
                  setErrorMessage("Failed to generate payroll report. Please try again.");
                }
              }}
            >
              Generate Report
            </Button>
          }
        />

        {/* Filters */}
        <SectionCard sx={{ mb: 3 }}>
          <Box sx={{ display: "flex", gap: 1.5, alignItems: "center", flexWrap: "wrap" }}>
            <TextField
              placeholder="Search Employee by Name or ID"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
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
              sx={{ width: { xs: "100%", sm: 280 } }}
            />
            <TextField
              select
              value={month}
              onChange={(e) => setMonth(e.target.value === "" ? "" : Number(e.target.value))}
              size="small"
              slotProps={{
                select: {
                  displayEmpty: true,
                },
              }}
              sx={{ width: { xs: "calc(50% - 6px)", sm: 140 } }}
            >
              <MenuItem value="">All Months</MenuItem>
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                <MenuItem key={m} value={m}>
                  {getMonthName(m)}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              value={year}
              onChange={(e) => setYear(e.target.value === "" ? "" : Number(e.target.value))}
              size="small"
              slotProps={{
                select: {
                  displayEmpty: true,
                },
              }}
              sx={{ width: { xs: "calc(50% - 6px)", sm: 120 } }}
            >
              <MenuItem value="">All Years</MenuItem>
              {payrollYears.map((y) => (
                <MenuItem key={y} value={y}>
                  {y}
                </MenuItem>
              ))}
            </TextField>
            {(searchTerm || month !== "" || year !== "") && (
              <Button
                variant="text"
                onClick={() => {
                  setSearchTerm("");
                  setMonth("");
                  setYear("");
                }}
              >
                Clear Filters
              </Button>
            )}
          </Box>
        </SectionCard>

        {errorMessage && (
          <Alert
            severity="error"
            onClose={() => setErrorMessage(null)}
            sx={{ mb: 2 }}
          >
            {errorMessage}
          </Alert>
        )}

        {/* Slips Table */}
        <SectionCard noPadding>
          {loading ? (
            <Box sx={{ display: "flex", justifyContent: "center", py: 8 }}>
              <CircularProgress color="primary" />
            </Box>
          ) : (
            <TableContainer sx={{ overflowX: "auto" }}>
              <Table sx={{ minWidth: 800 }}>
                <TableHead>
                  <TableRow>
                    <TableCell>Employee ID</TableCell>
                    <TableCell>Employee Name</TableCell>
                    <TableCell>Department</TableCell>
                    <TableCell>Designation</TableCell>
                    <TableCell>Period</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell>Net Salary</TableCell>
                    <TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {filteredSalarySlips.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8} align="center" sx={{ py: 6, color: "text.secondary" }}>
                        No salary slips found
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredSalarySlips.map((slip, index) => (
                      <TableRow
                        key={slip.id}
                        hover
                        sx={{
                          backgroundColor: index % 2 === 0 ? "#FFFFFF" : "#F8FAFC",
                          "&:last-child td, &:last-child th": { border: 0 },
                          cursor: "pointer",
                        }}
                        onClick={() => handleQuickView(slip)}
                      >
                        <TableCell sx={{ fontWeight: 500 }}>{slip.employee_code}</TableCell>
                        <TableCell sx={{ fontWeight: 600 }}>{slip.full_name}</TableCell>
                        <TableCell sx={{ color: "text.secondary" }}>
                          {slip.department || "Not assigned"}
                        </TableCell>
                        <TableCell sx={{ color: "text.secondary" }}>{slip.designation}</TableCell>
                        <TableCell sx={{ color: "text.secondary", whiteSpace: "nowrap" }}>
                          {getMonthName(slip.payroll_month)} {slip.payroll_year}
                        </TableCell>
                        <TableCell>
                          <StatusChip
                            label={slip.status === "GENERATED" ? "Draft" : "Finalized"}
                            tone={slip.status === "GENERATED" ? "warning" : "success"}
                          />
                        </TableCell>
                        <TableCell sx={{ fontWeight: 700, color: "#123B50", whiteSpace: "nowrap" }}>
                          ₹
                          {Number(slip.net_salary || 0).toLocaleString("en-IN", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </TableCell>
                        <TableCell align="right">
                          <Button
                            size="small"
                            startIcon={<VisibilityIcon />}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleQuickView(slip);
                            }}
                            sx={{ color: "#087F75", fontWeight: 600 }}
                          >
                            Quick View
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </SectionCard>

      </Box>

      {/* Quick View Modal */}
      <Dialog 
        open={quickViewOpen} 
        onClose={() => setQuickViewOpen(false)}
        maxWidth="sm"
        fullWidth
        slotProps={{
  paper: {
    sx: {
      borderRadius: 3,
      boxShadow:
        "0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)",
    },
  },
}}
      >
        {selectedSlip && (
  <>
    <DialogTitle
      sx={{
        m: 0,
        p: 2.5,
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        pb: 1,
      }}
    >
      <Typography
        variant="h6"
        sx={{
          fontWeight: 700,
          color: "#111827",
        }}
      >
        Quick View: {selectedSlip.full_name} -{" "}
        {getMonthName(selectedSlip.payroll_month)}{" "}
        {selectedSlip.payroll_year} Slip
      </Typography>

      <IconButton
        onClick={() => setQuickViewOpen(false)}
        sx={{ color: "#9ca3af" }}
      >
        <CloseIcon />
      </IconButton>
    </DialogTitle>

    <DialogContent
      dividers
      sx={{
        p: 0,
        borderColor: "#f3f4f6",
      }}
    >
      <Box
        sx={{
          p: 3,
          display: "flex",
          flexDirection: "column",
          gap: 1,
        }}
      >
        {/* Employee Information */}

        <Box
          sx={{
            mb: 2,
            pb: 2,
            borderBottom: "1px solid #f3f4f6",
          }}
        >
          <Typography
            variant="body2"
            sx={{
              color: "#6b7280",
              mb: 0.5,
            }}
          >
            Employee Code
          </Typography>

          <Typography
            sx={{
              color: "#111827",
              fontWeight: 700,
            }}
          >
            {selectedSlip.employee_code}
          </Typography>

          <Typography
            variant="body2"
            sx={{
              color: "#6b7280",
              mt: 0.5,
            }}
          >
            {selectedSlip.designation}
            {selectedSlip.department
              ? ` • ${selectedSlip.department}`
              : ""}
          </Typography>
        </Box>

        {/* Attendance Summary */}

        <Typography
          variant="subtitle2"
          sx={{
            color: "#111827",
            fontWeight: 700,
            mt: 1,
            mb: 1,
          }}
        >
          Attendance
        </Typography>

        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: {
              xs: "1fr 1fr",
              sm: "repeat(4, 1fr)",
            },
            gap: 1,
            mb: 2,
          }}
        >
          <Box>
            <Typography
              variant="caption"
              sx={{ color: "#6b7280" }}
            >
              Present
            </Typography>

            <Typography sx={{ fontWeight: 700 }}>
              {selectedSlip.present_days}
            </Typography>
          </Box>

          <Box>
            <Typography
              variant="caption"
              sx={{ color: "#6b7280" }}
            >
              Half Days
            </Typography>

            <Typography sx={{ fontWeight: 700 }}>
              {selectedSlip.half_days}
            </Typography>
          </Box>

          <Box>
            <Typography
              variant="caption"
              sx={{ color: "#6b7280" }}
            >
              Paid Leaves
            </Typography>

            <Typography sx={{ fontWeight: 700 }}>
              {selectedSlip.paid_leaves}
            </Typography>
          </Box>

          <Box>
            <Typography
              variant="caption"
              sx={{ color: "#6b7280" }}
            >
              Payable Days
            </Typography>

            <Typography sx={{ fontWeight: 700 }}>
              {Number(
                selectedSlip.payable_days || 0
              ).toLocaleString("en-IN")}
            </Typography>
          </Box>
        </Box>

        {/* Earnings */}

        <Typography
          variant="subtitle2"
          sx={{
            color: "#111827",
            fontWeight: 700,
            mt: 1,
            mb: 1,
          }}
        >
          Earnings
        </Typography>

        <Box
          sx={{
            display: "flex",
            justifyContent: "space-between",
            mb: 0.5,
          }}
        >
          <Typography sx={{ color: "#4b5563" }}>
            Basic Salary:
          </Typography>

          <Typography
            sx={{
              color: "#111827",
              fontWeight: 600,
            }}
          >
            ₹
            {Number(
              selectedSlip.earned_basic || 0
            ).toLocaleString("en-IN", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </Typography>
        </Box>

        <Box
          sx={{
            display: "flex",
            justifyContent: "space-between",
            mb: 0.5,
          }}
        >
          <Typography sx={{ color: "#4b5563" }}>
            HRA:
          </Typography>

          <Typography
            sx={{
              color: "#111827",
              fontWeight: 600,
            }}
          >
            ₹
            {Number(
              selectedSlip.earned_hra || 0
            ).toLocaleString("en-IN", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </Typography>
        </Box>

        <Box
          sx={{
            display: "flex",
            justifyContent: "space-between",
            mb: 0.5,
          }}
        >
          <Typography sx={{ color: "#4b5563" }}>
            Allowance:
          </Typography>

          <Typography
            sx={{
              color: "#111827",
              fontWeight: 600,
            }}
          >
            ₹
            {Number(
              selectedSlip.earned_allowance || 0
            ).toLocaleString("en-IN", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </Typography>
        </Box>

        <Box
          sx={{
            display: "flex",
            justifyContent: "space-between",
            mb: 0.5,
          }}
        >
          <Typography sx={{ color: "#4b5563" }}>
            Overtime:
          </Typography>

          <Typography
            sx={{
              color: "#111827",
              fontWeight: 600,
            }}
          >
            ₹
            {Number(
              selectedSlip.system_overtime || 0
            ).toLocaleString("en-IN", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </Typography>
        </Box>

        <Box
          sx={{
            display: "flex",
            justifyContent: "space-between",
            mb: 0.5,
          }}
        >
          <Typography sx={{ color: "#4b5563" }}>
            Bonus:
          </Typography>

          <Typography
            sx={{
              color: "#111827",
              fontWeight: 600,
            }}
          >
            ₹
            {Number(
              selectedSlip.bonus || 0
            ).toLocaleString("en-IN", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </Typography>
        </Box>

        <Box
          sx={{
            display: "flex",
            justifyContent: "space-between",
            mb: 2,
          }}
        >
          <Typography sx={{ color: "#4b5563" }}>
            Special Allowance:
          </Typography>

          <Typography
            sx={{
              color: "#111827",
              fontWeight: 600,
            }}
          >
            ₹
            {Number(
              selectedSlip.special_allowance || 0
            ).toLocaleString("en-IN", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </Typography>
        </Box>

        {/* Total Earnings */}

        <Box
          sx={{
            display: "flex",
            justifyContent: "space-between",
            mb: 2,
            p: 1.5,
            backgroundColor: "rgba(243, 244, 246, 0.5)",
            borderRadius: 2,
          }}
        >
          <Typography
            sx={{
              color: "#111827",
              fontWeight: 700,
            }}
          >
            Total Earnings:
          </Typography>

          <Typography
            sx={{
              color: "#111827",
              fontWeight: 700,
            }}
          >
            ₹
            {Number(
              selectedSlip.total_earnings || 0
            ).toLocaleString("en-IN", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </Typography>
        </Box>

        {/* Deductions */}

        <Typography
          variant="subtitle2"
          sx={{
            color: "#111827",
            fontWeight: 700,
            mt: 1,
            mb: 1,
          }}
        >
          Deductions
        </Typography>

        <Box
          sx={{
            display: "flex",
            justifyContent: "space-between",
            mb: 0.5,
          }}
        >
          <Typography sx={{ color: "#4b5563" }}>
            PF:
          </Typography>

          <Typography
            sx={{
              color: "#111827",
              fontWeight: 600,
            }}
          >
            ₹
            {Number(
              selectedSlip.pf || 0
            ).toLocaleString("en-IN", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </Typography>
        </Box>

        <Box
          sx={{
            display: "flex",
            justifyContent: "space-between",
            mb: 0.5,
          }}
        >
          <Typography sx={{ color: "#4b5563" }}>
            PT:
          </Typography>

          <Typography
            sx={{
              color: "#111827",
              fontWeight: 600,
            }}
          >
            ₹
            {Number(
              selectedSlip.pt || 0
            ).toLocaleString("en-IN", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </Typography>
        </Box>

        <Box
          sx={{
            display: "flex",
            justifyContent: "space-between",
            mb: 0.5,
          }}
        >
          <Typography sx={{ color: "#4b5563" }}>
            LIC:
          </Typography>

          <Typography
            sx={{
              color: "#111827",
              fontWeight: 600,
            }}
          >
            ₹
            {Number(
              selectedSlip.lic || 0
            ).toLocaleString("en-IN", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </Typography>
        </Box>

        <Box
          sx={{
            display: "flex",
            justifyContent: "space-between",
            mb: 0.5,
          }}
        >
          <Typography sx={{ color: "#4b5563" }}>
            Advance:
          </Typography>

          <Typography
            sx={{
              color: "#111827",
              fontWeight: 600,
            }}
          >
            ₹
            {Number(
              selectedSlip.advance_amount || 0
            ).toLocaleString("en-IN", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </Typography>
        </Box>

        <Box
          sx={{
            display: "flex",
            justifyContent: "space-between",
            mb: 0.5,
          }}
        >
          <Typography sx={{ color: "#4b5563" }}>
            Electricity Bill:
          </Typography>

          <Typography
            sx={{
              color: "#111827",
              fontWeight: 600,
            }}
          >
            ₹
            {Number(
              selectedSlip.electricity_bill || 0
            ).toLocaleString("en-IN", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </Typography>
        </Box>

        <Box
          sx={{
            display: "flex",
            justifyContent: "space-between",
            mb: 0.5,
          }}
        >
          <Typography sx={{ color: "#4b5563" }}>
            Salary Structure Deduction:
          </Typography>

          <Typography
            sx={{
              color: "#111827",
              fontWeight: 600,
            }}
          >
            ₹
            {Number(
              selectedSlip.salary_structure_deduction || 0
            ).toLocaleString("en-IN", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </Typography>
        </Box>

        {Number(selectedSlip.system_fine || 0) > 0 && (
          <Box
            sx={{
              display: "flex",
              justifyContent: "space-between",
              mb: 2,
            }}
          >
            <Typography sx={{ color: "#4b5563" }}>
              Late Deduction (Legacy):
            </Typography>

            <Typography
              sx={{
                color: "#111827",
                fontWeight: 600,
              }}
            >
              ₹
              {Number(
                selectedSlip.system_fine || 0
              ).toLocaleString("en-IN", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </Typography>
          </Box>
        )}

        {/* Total Deductions */}

        <Box
          sx={{
            display: "flex",
            justifyContent: "space-between",
            mb: 2,
            p: 1.5,
            backgroundColor: "rgba(243, 244, 246, 0.5)",
            borderRadius: 2,
          }}
        >
          <Typography
            sx={{
              color: "#111827",
              fontWeight: 700,
            }}
          >
            Total Deductions:
          </Typography>

          <Typography
            sx={{
              color: "#111827",
              fontWeight: 700,
            }}
          >
            ₹
            {Number(
              selectedSlip.total_deductions || 0
            ).toLocaleString("en-IN", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </Typography>
        </Box>

        {/* Net Pay */}

        <Box
          sx={{
            display: "flex",
            justifyContent: "space-between",
            mt: 1,
            p: 2,
            backgroundColor: "rgba(17, 94, 89, 0.05)",
            borderRadius: 2,
            border:
              "1px solid rgba(17, 94, 89, 0.1)",
          }}
        >
          <Typography
            sx={{
              color: "#111827",
              fontWeight: 800,
              fontSize: "1.1rem",
            }}
          >
            Net Pay:
          </Typography>

          <Typography
            sx={{
              color: "#115e59",
              fontWeight: 800,
              fontSize: "1.1rem",
            }}
          >
            ₹
            {Number(
              selectedSlip.net_salary || 0
            ).toLocaleString("en-IN", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </Typography>
        </Box>
      </Box>
    </DialogContent>

    <DialogActions
      sx={{
        p: 2.5,
        flexDirection: "column",
        gap: 1.5,
      }}
    >
      <Button
        fullWidth
        variant="contained"
        color="secondary"
        startIcon={<DownloadIcon />}
        sx={{ py: 1.25 }}
        onClick={() => {
          void handleDownloadSlip(selectedSlip.id);
        }}
      >
        Download PDF
      </Button>

      <Button
        fullWidth
        variant="outlined"
        onClick={() => setQuickViewOpen(false)}
        sx={{
          py: 1.5,
          borderRadius: 2,
          color: "#4b5563",
          borderColor: "#d1d5db",
          fontWeight: 600,
          textTransform: "none",
          fontSize: "1rem",
          "&:hover": {
            backgroundColor: "#f9fafb",
            borderColor: "#9ca3af",
          },
        }}
      >
        Close
      </Button>
    </DialogActions>
  </>
)}
      </Dialog>
    </AdminLayout>
  );
};

export default SalarySlips;