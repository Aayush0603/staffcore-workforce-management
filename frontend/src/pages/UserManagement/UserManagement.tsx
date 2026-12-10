import { useEffect, useState } from "react";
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
  IconButton,
  Paper,
  Snackbar,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";

import AddIcon from "@mui/icons-material/Add";
import LockResetIcon from "@mui/icons-material/LockReset";
import PersonOffIcon from "@mui/icons-material/PersonOff";
import PersonIcon from "@mui/icons-material/Person";
import DeleteIcon from "@mui/icons-material/Delete";
import VisibilityIcon from "@mui/icons-material/Visibility";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";

import AdminLayout from "../../layouts/AdminLayout/AdminLayout";
import { useAuth } from "../../context/AuthContext";

import {
  createUser,
  deleteUser,
  getUsers,
  resetUserPassword,
  updateUserStatus,
} from "../../services/userService";

import type { ManagedUser } from "../../services/userService";

const UserManagement = () => {
  const { user: currentUser } = useAuth();

  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(true);

  const [createDialogOpen, setCreateDialogOpen] =
    useState(false);

  const [passwordDialogOpen, setPasswordDialogOpen] =
    useState(false);

  const [confirmDialogOpen, setConfirmDialogOpen] =
    useState(false);

  const [selectedUser, setSelectedUser] =
    useState<ManagedUser | null>(null);

  const [confirmAction, setConfirmAction] = useState<
    "activate" | "deactivate" | "delete" | null
  >(null);

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] =
    useState("");

  const [newPassword, setNewPassword] =
    useState("");
  const [confirmNewPassword, setConfirmNewPassword] =
    useState("");

  const [formError, setFormError] = useState("");
  const [actionLoading, setActionLoading] =
    useState(false);

  const [showNewPassword, setShowNewPassword] =
  useState(false);

  const [showConfirmNewPassword, setShowConfirmNewPassword] =
  useState(false);

  const [snackbar, setSnackbar] = useState<{
    open: boolean;
    message: string;
    severity: "success" | "error";
  }>({
    open: false,
    message: "",
    severity: "success",
  });

  const showMessage = (
    message: string,
    severity: "success" | "error" = "success"
  ) => {
    setSnackbar({
      open: true,
      message,
      severity,
    });
  };

  const loadUsers = async () => {
    try {
      setLoading(true);

      const response = await getUsers();

      setUsers(response.data || []);
    } catch (error: any) {
      console.error(
        "Failed to load users:",
        error
      );

      showMessage(
        error?.response?.data?.message ||
          "Failed to load users.",
        "error"
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadUsers();
  }, []);

  /*
   * ---------------------------------------------------------
   * CREATE OWNER
   * ---------------------------------------------------------
   */

  const openCreateDialog = () => {
    setUsername("");
    setPassword("");
    setConfirmPassword("");
    setFormError("");
    setCreateDialogOpen(true);
  };

  const closeCreateDialog = () => {
    if (actionLoading) {
      return;
    }

    setCreateDialogOpen(false);
    setUsername("");
    setPassword("");
    setConfirmPassword("");
    setFormError("");
  };

  const handleCreateUser = async () => {
    setFormError("");

    const trimmedUsername =
      username.trim();

    if (!trimmedUsername) {
      setFormError(
        "Please enter a username."
      );
      return;
    }

    if (trimmedUsername.length < 3) {
      setFormError(
        "Username must be at least 3 characters long."
      );
      return;
    }

    if (!password) {
      setFormError(
        "Please enter a password."
      );
      return;
    }

    if (password.length < 8) {
      setFormError(
        "Password must be at least 8 characters long."
      );
      return;
    }

    if (password !== confirmPassword) {
      setFormError(
        "Passwords do not match."
      );
      return;
    }

    try {
      setActionLoading(true);

      const response = await createUser({
        username: trimmedUsername,
        password,
      });

      showMessage(
        response.message ||
          "Owner account created successfully."
      );

      closeCreateDialog();

      await loadUsers();
    } catch (error: any) {
      console.error(
        "Failed to create user:",
        error
      );

      setFormError(
        error?.response?.data?.message ||
          "Failed to create owner account."
      );
    } finally {
      setActionLoading(false);
    }
  };

  /*
   * ---------------------------------------------------------
   * PASSWORD RESET
   * ---------------------------------------------------------
   */

  const openPasswordDialog = (
  managedUser: ManagedUser
) => {
  setSelectedUser(managedUser);
  setNewPassword("");
  setConfirmNewPassword("");
  setShowNewPassword(false);
  setShowConfirmNewPassword(false);
  setFormError("");
  setPasswordDialogOpen(true);
};

const closePasswordDialog = () => {
  if (actionLoading) {
    return;
  }

  setPasswordDialogOpen(false);
  setSelectedUser(null);
  setNewPassword("");
  setConfirmNewPassword("");
  setShowNewPassword(false);
  setShowConfirmNewPassword(false);
  setFormError("");
};

  const handleResetPassword = async () => {
    setFormError("");

    if (!selectedUser) {
      return;
    }

    if (!newPassword) {
      setFormError(
        "Please enter a new password."
      );
      return;
    }

    if (newPassword.length < 8) {
      setFormError(
        "Password must be at least 8 characters long."
      );
      return;
    }

    if (newPassword !== confirmNewPassword) {
      setFormError(
        "Passwords do not match."
      );
      return;
    }

    try {
      setActionLoading(true);

      const response =
  await resetUserPassword(
    selectedUser.id,
    newPassword,
    confirmNewPassword
  );

      showMessage(
        response.message ||
          "Password reset successfully."
      );

      closePasswordDialog();
    } catch (error: any) {
      console.error(
        "Failed to reset password:",
        error
      );

      setFormError(
        error?.response?.data?.message ||
          "Failed to reset password."
      );
    } finally {
      setActionLoading(false);
    }
  };

  /*
   * ---------------------------------------------------------
   * STATUS / DELETE CONFIRMATION
   * ---------------------------------------------------------
   */

  const openConfirmDialog = (
    managedUser: ManagedUser,
    action:
      | "activate"
      | "deactivate"
      | "delete"
  ) => {
    setSelectedUser(managedUser);
    setConfirmAction(action);
    setConfirmDialogOpen(true);
  };

  const closeConfirmDialog = () => {
    if (actionLoading) {
      return;
    }

    setConfirmDialogOpen(false);
    setSelectedUser(null);
    setConfirmAction(null);
  };

  const handleConfirmedAction = async () => {
    if (!selectedUser || !confirmAction) {
      return;
    }

    try {
      setActionLoading(true);

      let response;

      if (
        confirmAction === "activate"
      ) {
        response = await updateUserStatus(
          selectedUser.id,
          true
        );
      }

      if (
        confirmAction === "deactivate"
      ) {
        response = await updateUserStatus(
          selectedUser.id,
          false
        );
      }

      if (
        confirmAction === "delete"
      ) {
        response = await deleteUser(
          selectedUser.id
        );
      }

      showMessage(
        response?.message ||
          "Action completed successfully."
      );

      closeConfirmDialog();

      await loadUsers();
    } catch (error: any) {
      console.error(
        "User action failed:",
        error
      );

      showMessage(
        error?.response?.data?.message ||
          "The requested action failed.",
        "error"
      );
    } finally {
      setActionLoading(false);
    }
  };

  const getConfirmTitle = () => {
    if (!selectedUser) {
      return "Confirm Action";
    }

    if (
      confirmAction === "deactivate"
    ) {
      return "Deactivate Owner?";
    }

    if (
      confirmAction === "activate"
    ) {
      return "Activate Owner?";
    }

    if (
      confirmAction === "delete"
    ) {
      return "Delete Owner Account?";
    }

    return "Confirm Action";
  };

  const getConfirmMessage = () => {
    if (!selectedUser) {
      return "";
    }

    if (
      confirmAction === "deactivate"
    ) {
      return `Are you sure you want to deactivate "${selectedUser.username}"? They will no longer be able to log in.`;
    }

    if (
      confirmAction === "activate"
    ) {
      return `Are you sure you want to activate "${selectedUser.username}"? They will be able to log in again.`;
    }

    if (
      confirmAction === "delete"
    ) {
      return `Are you sure you want to permanently delete the account "${selectedUser.username}"? This action cannot be undone.`;
    }

    return "";
  };

  /*
   * ---------------------------------------------------------
   * RENDER
   * ---------------------------------------------------------
   */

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

        <Box
  sx={{
    display: "flex",
    flexDirection: {
      xs: "column",
      sm: "row",
    },
    justifyContent: "space-between",
    alignItems: {
      xs: "stretch",
      sm: "center",
    },
    gap: 2,
    mb: 3,
  }}
>
          <Box>
            <Typography
              variant="h4"
              sx={{
                fontWeight: 700,
              }}
            >
              User Management
            </Typography>

            <Typography
              variant="body2"
              color="text.secondary"
              sx={{ mt: 0.5 }}
            >
              Manage owner accounts and
              access to the hospital system.
            </Typography>
          </Box>

          <Button
            variant="contained"
            startIcon={<AddIcon />}
            onClick={openCreateDialog}
          >
            Add Owner
          </Button>
        </Box>

        {/* Information */}

        <Alert
          severity="info"
          sx={{ mb: 3 }}
        >
          All owner accounts have the same
          full access to the Hospital
          Management system.
        </Alert>

        {/* User table */}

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
                      Username
                    </TableCell>

                    <TableCell
                      sx={{
                        fontWeight: 700,
                      }}
                    >
                      Role
                    </TableCell>

                    <TableCell
                      sx={{
                        fontWeight: 700,
                      }}
                    >
                      Status
                    </TableCell>

                    <TableCell
                      sx={{
                        fontWeight: 700,
                      }}
                    >
                      Created
                    </TableCell>

                    <TableCell
                      align="right"
                      sx={{
                        fontWeight: 700,
                      }}
                    >
                      Actions
                    </TableCell>
                  </TableRow>
                </TableHead>

                <TableBody>
                  {users.map(
                    (managedUser) => {
                      const isCurrentUser =
                        managedUser.id ===
                        currentUser?.id;

                      return (
                        <TableRow
                          key={
                            managedUser.id
                          }
                          hover
                        >
                          <TableCell>
                            <Box
  sx={{
    display: "flex",
    alignItems: "center",
    gap: 1,
  }}
>
                              <PersonIcon
                                fontSize="small"
                              />

                              <Box>
                                <Typography
                                  sx={{
                                    fontWeight: 600,
                                  }}
                                >
                                  {
                                    managedUser.username
                                  }
                                </Typography>

                                {isCurrentUser && (
                                  <Typography
                                    variant="caption"
                                    color="text.secondary"
                                  >
                                    You
                                  </Typography>
                                )}
                              </Box>
                            </Box>
                          </TableCell>

                          <TableCell>
                            <Chip
                              label="Administrator"
                              size="small"
                            />
                          </TableCell>

                          <TableCell>
                            <Chip
                              label={
                                managedUser.is_active
                                  ? "Active"
                                  : "Inactive"
                              }
                              color={
                                managedUser.is_active
                                  ? "success"
                                  : "default"
                              }
                              size="small"
                            />
                          </TableCell>

                          <TableCell>
                            {new Date(
                              managedUser.created_at
                            ).toLocaleDateString(
                              "en-IN"
                            )}
                          </TableCell>

                          <TableCell align="right">
                            <Box
  sx={{
    display: "flex",
    justifyContent: "flex-end",
    gap: 0.5,
  }}
>
                              {/* Reset password */}

                              {!isCurrentUser && (
                                <IconButton
                                  title="Reset Password"
                                  onClick={() =>
                                    openPasswordDialog(
                                      managedUser
                                    )
                                  }
                                >
                                  <LockResetIcon />
                                </IconButton>
                              )}

                              {/* Activate / deactivate */}

                              {!isCurrentUser &&
                                (managedUser.is_active ? (
                                  <IconButton
                                    title="Deactivate"
                                    onClick={() =>
                                      openConfirmDialog(
                                        managedUser,
                                        "deactivate"
                                      )
                                    }
                                  >
                                    <PersonOffIcon />
                                  </IconButton>
                                ) : (
                                  <IconButton
                                    title="Activate"
                                    onClick={() =>
                                      openConfirmDialog(
                                        managedUser,
                                        "activate"
                                      )
                                    }
                                  >
                                    <PersonIcon />
                                  </IconButton>
                                ))}

                              {/* Delete */}

                              {!isCurrentUser && (
                                <IconButton
                                  title="Delete Account"
                                  onClick={() =>
                                    openConfirmDialog(
                                      managedUser,
                                      "delete"
                                    )
                                  }
                                >
                                  <DeleteIcon />
                                </IconButton>
                              )}
                            </Box>
                          </TableCell>
                        </TableRow>
                      );
                    }
                  )}

                  {users.length === 0 && (
                    <TableRow>
                      <TableCell
                        colSpan={5}
                        align="center"
                        sx={{ py: 6 }}
                      >
                        <Typography color="text.secondary">
                          No user accounts found.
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

      {/* =====================================================
          CREATE OWNER DIALOG
          ===================================================== */}

      <Dialog
        open={createDialogOpen}
        onClose={closeCreateDialog}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle>
          Add Owner Account
        </DialogTitle>

        <DialogContent>
         <Box
  sx={{
    display: "flex",
    flexDirection: "column",
    gap: 2.5,
    pt: 1,
  }}
>
            <Alert severity="info">
              New accounts are automatically
              created as Administrators with
              full system access.
            </Alert>

            {formError && (
              <Alert severity="error">
                {formError}
              </Alert>
            )}

            <TextField
              label="Username"
              value={username}
              onChange={(event) =>
                setUsername(
                  event.target.value
                )
              }
              fullWidth
              autoFocus
              disabled={actionLoading}
            />

            <TextField
              label="Password"
              type="password"
              value={password}
              onChange={(event) =>
                setPassword(
                  event.target.value
                )
              }
              fullWidth
              disabled={actionLoading}
              helperText="Minimum 8 characters"
            />

            <TextField
              label="Confirm Password"
              type="password"
              value={confirmPassword}
              onChange={(event) =>
                setConfirmPassword(
                  event.target.value
                )
              }
              fullWidth
              disabled={actionLoading}
            />
          </Box>
        </DialogContent>

        <DialogActions>
          <Button
            onClick={closeCreateDialog}
            disabled={actionLoading}
          >
            Cancel
          </Button>

          <Button
            variant="contained"
            onClick={handleCreateUser}
            disabled={actionLoading}
          >
            {actionLoading ? (
              <CircularProgress
                size={22}
              />
            ) : (
              "Create Owner"
            )}
          </Button>
        </DialogActions>
      </Dialog>

      {/* =====================================================
          RESET PASSWORD DIALOG
          ===================================================== */}

      <Dialog
        open={passwordDialogOpen}
        onClose={closePasswordDialog}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle>
          Reset Password
        </DialogTitle>

        <DialogContent>
          <Box
  sx={{
    display: "flex",
    flexDirection: "column",
    gap: 2.5,
    pt: 1,
  }}
>
            <Typography>
              Set a new password for{" "}
              <strong>
                {selectedUser?.username}
              </strong>
              .
            </Typography>

            {formError && (
              <Alert severity="error">
                {formError}
              </Alert>
            )}

            <TextField
  label="New Password"
  type={
    showNewPassword
      ? "text"
      : "password"
  }
  value={newPassword}
  onChange={(event) =>
    setNewPassword(
      event.target.value
    )
  }
  fullWidth
  autoFocus
  disabled={actionLoading}
  helperText="Minimum 8 characters"
  slotProps={{
    input: {
      endAdornment: (
        <IconButton
          onClick={() =>
            setShowNewPassword(
              (previous) => !previous
            )
          }
          edge="end"
          disabled={actionLoading}
          aria-label={
            showNewPassword
              ? "Hide new password"
              : "Show new password"
          }
        >
          {showNewPassword ? (
            <VisibilityOffIcon />
          ) : (
            <VisibilityIcon />
          )}
        </IconButton>
      ),
    },
  }}
/>

<TextField
  label="Confirm New Password"
  type={
    showConfirmNewPassword
      ? "text"
      : "password"
  }
  value={confirmNewPassword}
  onChange={(event) =>
    setConfirmNewPassword(
      event.target.value
    )
  }
  fullWidth
  disabled={actionLoading}
  slotProps={{
    input: {
      endAdornment: (
        <IconButton
          onClick={() =>
            setShowConfirmNewPassword(
              (previous) => !previous
            )
          }
          edge="end"
          disabled={actionLoading}
          aria-label={
            showConfirmNewPassword
              ? "Hide confirmation password"
              : "Show confirmation password"
          }
        >
          {showConfirmNewPassword ? (
            <VisibilityOffIcon />
          ) : (
            <VisibilityIcon />
          )}
        </IconButton>
      ),
    },
  }}
/>
          </Box>
        </DialogContent>

        <DialogActions>
          <Button
            onClick={closePasswordDialog}
            disabled={actionLoading}
          >
            Cancel
          </Button>

          <Button
            variant="contained"
            onClick={
              handleResetPassword
            }
            disabled={actionLoading}
          >
            {actionLoading ? (
              <CircularProgress
                size={22}
              />
            ) : (
              "Reset Password"
            )}
          </Button>
        </DialogActions>
      </Dialog>

      {/* =====================================================
          CONFIRMATION DIALOG
          ===================================================== */}

      <Dialog
        open={confirmDialogOpen}
        onClose={closeConfirmDialog}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle>
          {getConfirmTitle()}
        </DialogTitle>

        <DialogContent>
          <Typography>
            {getConfirmMessage()}
          </Typography>

          {confirmAction ===
            "delete" && (
            <Alert
              severity="warning"
              sx={{ mt: 2 }}
            >
              Deleting an account with
              audit history may not be
              permitted. In that case,
              deactivate the account instead.
            </Alert>
          )}
        </DialogContent>

        <DialogActions>
          <Button
            onClick={closeConfirmDialog}
            disabled={actionLoading}
          >
            Cancel
          </Button>

          <Button
            variant={
              confirmAction === "delete"
                ? "contained"
                : "contained"
            }
            color={
              confirmAction === "delete"
                ? "error"
                : "primary"
            }
            onClick={
              handleConfirmedAction
            }
            disabled={actionLoading}
          >
            {actionLoading ? (
              <CircularProgress
                size={22}
              />
            ) : (
              "Confirm"
            )}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Snackbar */}

      <Snackbar
        open={snackbar.open}
        autoHideDuration={4000}
        onClose={() =>
          setSnackbar((prev) => ({
            ...prev,
            open: false,
          }))
        }
        anchorOrigin={{
          vertical: "bottom",
          horizontal: "right",
        }}
      >
        <Alert
          severity={snackbar.severity}
          variant="filled"
          onClose={() =>
            setSnackbar((prev) => ({
              ...prev,
              open: false,
            }))
          }
        >
          {snackbar.message}
        </Alert>
      </Snackbar>
    </AdminLayout>
  );
};

export default UserManagement;
