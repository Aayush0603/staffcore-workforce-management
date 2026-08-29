import { useState } from "react";

import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
} from "@mui/material";

import { changePassword } from "../../services/authService";

interface ChangePasswordDialogProps {
  open: boolean;
  onClose: () => void;
}

const ChangePasswordDialog = ({
  open,
  onClose,
}: ChangePasswordDialogProps) => {
  const [currentPassword, setCurrentPassword] =
    useState("");

  const [newPassword, setNewPassword] =
    useState("");

  const [confirmPassword, setConfirmPassword] =
    useState("");

  const [passwordError, setPasswordError] =
    useState("");

  const [passwordSuccess, setPasswordSuccess] =
    useState("");

  const [changingPassword, setChangingPassword] =
    useState(false);

  const resetForm = () => {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setPasswordError("");
    setPasswordSuccess("");
  };

  const handleClose = () => {
    if (changingPassword) {
      return;
    }

    resetForm();
    onClose();
  };

  const handleChangePassword = async () => {
    setPasswordError("");
    setPasswordSuccess("");

    if (
      !currentPassword ||
      !newPassword ||
      !confirmPassword
    ) {
      setPasswordError(
        "Please fill in all password fields."
      );
      return;
    }

    if (newPassword.length < 8) {
      setPasswordError(
        "New password must be at least 8 characters long."
      );
      return;
    }

    if (
      newPassword !==
      confirmPassword
    ) {
      setPasswordError(
        "New password and confirmation password do not match."
      );
      return;
    }

    if (
      currentPassword ===
      newPassword
    ) {
      setPasswordError(
        "New password must be different from the current password."
      );
      return;
    }

    try {
      setChangingPassword(true);

      const response =
        await changePassword(
          currentPassword,
          newPassword,
          confirmPassword
        );

      setPasswordSuccess(
        response.message ||
          "Password changed successfully."
      );

      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (error: any) {
      console.error(
        "Failed to change password:",
        error
      );

      const message =
        error?.response?.data?.message ||
        "Failed to change password. Please try again.";

      setPasswordError(message);
    } finally {
      setChangingPassword(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      fullWidth
      maxWidth="sm"
    >
      <DialogTitle
        sx={{
          fontWeight: 700,
        }}
      >
        Change Password
      </DialogTitle>

      <DialogContent>
        <Box
          sx={{
            display: "flex",
            flexDirection: "column",
            gap: 2,
            pt: 1,
          }}
        >
          {passwordError && (
            <Alert severity="error">
              {passwordError}
            </Alert>
          )}

          {passwordSuccess && (
            <Alert severity="success">
              {passwordSuccess}
            </Alert>
          )}

          <TextField
            label="Current Password"
            type="password"
            fullWidth
            value={currentPassword}
            onChange={(event) =>
              setCurrentPassword(
                event.target.value
              )
            }
            disabled={changingPassword}
          />

          <TextField
            label="New Password"
            type="password"
            fullWidth
            value={newPassword}
            onChange={(event) =>
              setNewPassword(
                event.target.value
              )
            }
            disabled={changingPassword}
            helperText="Minimum 8 characters"
          />

          <TextField
            label="Confirm New Password"
            type="password"
            fullWidth
            value={confirmPassword}
            onChange={(event) =>
              setConfirmPassword(
                event.target.value
              )
            }
            disabled={changingPassword}
          />
        </Box>
      </DialogContent>

      <DialogActions
        sx={{
          px: 3,
          pb: 2,
        }}
      >
        <Button
          onClick={handleClose}
          disabled={changingPassword}
        >
          Cancel
        </Button>

        <Button
          variant="contained"
          onClick={handleChangePassword}
          disabled={changingPassword}
          sx={{
            backgroundColor: "#0F766E",

            "&:hover": {
              backgroundColor: "#115E59",
            },
          }}
        >
          {changingPassword ? (
            <CircularProgress
              size={22}
              sx={{
                color: "#ffffff",
              }}
            />
          ) : (
            "Change Password"
          )}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default ChangePasswordDialog;