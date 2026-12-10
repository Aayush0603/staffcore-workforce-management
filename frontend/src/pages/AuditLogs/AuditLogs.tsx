import { useEffect, useState } from "react";
import {
  Alert,
  Box,
  CircularProgress,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";

import AdminLayout from "../../layouts/AdminLayout/AdminLayout";

import {
  getAuditLogs,
} from "../../services/auditLogService";

import type {
  AuditLog,
} from "../../services/auditLogService";

const AuditLogs = () => {
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>(
    []
  );

  const [loading, setLoading] = useState(true);

  const [error, setError] = useState("");

  const loadAuditLogs = async () => {
    try {
      setLoading(true);
      setError("");

      const response = await getAuditLogs();

      setAuditLogs(response.data || []);
    } catch (error: any) {
      console.error(
        "Failed to load audit logs:",
        error
      );

      setError(
        error?.response?.data?.message ||
          "Failed to load audit logs."
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAuditLogs();
  }, []);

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
        {/* Header */}

        <Box sx={{ mb: 3 }}>
          <Typography
            variant="h4"
            sx={{
              fontWeight: 700,
            }}
          >
            Audit Logs
          </Typography>

          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ mt: 0.5 }}
          >
            View a record of important actions performed
            in the hospital management system.
          </Typography>
        </Box>

        {/* Error */}

        {error && (
          <Alert
            severity="error"
            sx={{ mb: 3 }}
          >
            {error}
          </Alert>
        )}

        {/* Audit log table */}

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
            <TableContainer>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableCell
                      sx={{
                        fontWeight: 700,
                      }}
                    >
                      Date & Time
                    </TableCell>

                    <TableCell
                      sx={{
                        fontWeight: 700,
                      }}
                    >
                      Performed By
                    </TableCell>

                    <TableCell
                      sx={{
                        fontWeight: 700,
                      }}
                    >
                      Action
                    </TableCell>

                    <TableCell
                      sx={{
                        fontWeight: 700,
                      }}
                    >
                      Module
                    </TableCell>

                    <TableCell
                      sx={{
                        fontWeight: 700,
                      }}
                    >
                      Record ID
                    </TableCell>

                    <TableCell
                      sx={{
                        fontWeight: 700,
                      }}
                    >
                      Details
                    </TableCell>
                  </TableRow>
                </TableHead>

                <TableBody>
                  {auditLogs.map((log) => (
                    <TableRow
                      key={log.id}
                      hover
                    >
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
                        <Typography
                          sx={{
                            fontWeight: 600,
                          }}
                        >
                          {log.performed_by || "Unknown"}
                        </Typography>
                      </TableCell>

                      <TableCell>
                        {log.action}
                      </TableCell>

                      <TableCell>
                        {log.module}
                      </TableCell>

                      <TableCell>
                        {log.record_id ?? "—"}
                      </TableCell>

                      <TableCell>
                        {log.details || "—"}
                      </TableCell>
                    </TableRow>
                  ))}

                  {auditLogs.length === 0 && (
                    <TableRow>
                      <TableCell
                        colSpan={6}
                        align="center"
                        sx={{ py: 6 }}
                      >
                        <Typography
                          color="text.secondary"
                        >
                          No audit logs found.
                        </Typography>
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </Paper>
      </Box>
    </AdminLayout>
  );
};

export default AuditLogs;