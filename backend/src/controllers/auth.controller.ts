import { Request, Response } from "express";
import pool from "../config/db";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { PoolClient } from "pg";
import { AuthRequest } from "../middleware/auth.middleware";
import { JWT_SECRET } from "../config/env";
import { getPerfContext, recordBcryptMs } from "../utils/perfLogger";
import { insertAuditLogInTransaction } from "../services/audit.service";

export const loginUser = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const { username, password } = req.body ?? {};

    if (
      typeof username !== "string" ||
      typeof password !== "string" ||
      username.trim().length === 0 ||
      password.length === 0
    ) {
      res.status(400).json({
        success: false,
        message: "Username and password are required",
      });
      return;
    }

    const userResult = await pool.query(
      `
      SELECT
        id,
        username,
        password_hash,
        role,
        is_active,
        token_version
      FROM users
      WHERE username = $1
      `,
      [username.trim()]
    );

if (userResult.rows.length === 0) {
      res.status(401).json({
        success: false,
        message:
          "Invalid username or password",
      });

      return;
    }

    const user =
      userResult.rows[0];

    if (!user.is_active) {
      res.status(401).json({
        success: false,
        message: "Invalid username or password",
      });
      return;
    }


    const bcryptStartNs = getPerfContext() ? process.hrtime.bigint() : null;
    const isPasswordValid =
      await bcrypt.compare(
        password,
        user.password_hash
      );
    if (bcryptStartNs !== null) {
      recordBcryptMs(Number(process.hrtime.bigint() - bcryptStartNs) / 1_000_000);
    }

    if (!isPasswordValid) {
      res.status(401).json({
        success: false,
        message:
          "Invalid username or password",
      });

      return;
    }

    if (user.role !== "ADMIN") {
      res.status(403).json({
        success: false,
        message: "Administrator access is required",
      });
      return;
    }

  const token = jwt.sign(
  {
    id: user.id,
    username: user.username,
    role: user.role,
    token_version: user.token_version,
  },
  JWT_SECRET,
  {
    expiresIn: "1d",
  }
);

    res.status(200).json({
      success: true,
      token,
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
      },
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Login failed",
    });
  }
};

/*
 * ============================================================
 * GET CURRENT USER PROFILE
 * ============================================================
 *
 * Returns only safe profile information.
 *
 * password_hash is NEVER returned.
 */
export const getCurrentUser = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  let client: PoolClient | undefined;
  let transactionStarted = false;

  try {
    if (!req.user?.id) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });

      return;
    }

    const result = await pool.query(
      `
      SELECT
        u.id,
        u.username,
        u.role,
        u.employee_id,
        e.full_name,
        e.email,
        e.phone
      FROM users u
      LEFT JOIN employees e
        ON e.id = u.employee_id
      WHERE u.id = $1
      `,
      [req.user.id]
    );

    if (result.rows.length === 0) {
      res.status(404).json({
        success: false,
        message: "User not found",
      });

      return;
    }

    res.status(200).json({
      success: true,
      data: result.rows[0],
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message:
        "Failed to fetch current user",
    });
  }
};

/*
 * ============================================================
 * CHANGE PASSWORD
 * ============================================================
 */
export const changePassword = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  let client: PoolClient | undefined;
  let transactionStarted = false;

  try {
    if (!req.user?.id) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });

      return;
    }

    const {
      currentPassword,
      newPassword,
      confirmPassword,
    } = req.body;

    /*
     * Basic validation
     */
    if (
      !currentPassword ||
      !newPassword ||
      !confirmPassword
    ) {
      res.status(400).json({
        success: false,
        message:
          "Current password, new password and confirmation are required",
      });

      return;
    }

    /*
     * New password confirmation
     */
    if (
      newPassword !== confirmPassword
    ) {
      res.status(400).json({
        success: false,
        message:
          "New password and confirmation password do not match",
      });

      return;
    }

    /*
     * Basic password length requirement.
     */
    if (newPassword.length < 8) {
      res.status(400).json({
        success: false,
        message:
          "New password must be at least 8 characters long",
      });

      return;
    }

    /*
     * Prevent using the same password.
     */
    if (
      currentPassword === newPassword
    ) {
      res.status(400).json({
        success: false,
        message:
          "New password must be different from the current password",
      });

      return;
    }

    /*
     * Get current password hash.
     */
    const userResult = await pool.query(
      `
      SELECT password_hash
      FROM users
      WHERE id = $1
      `,
      [req.user.id]
    );

    if (userResult.rows.length === 0) {
      res.status(404).json({
        success: false,
        message: "User not found",
      });

      return;
    }

    const user =
      userResult.rows[0];

    /*
     * Verify current password.
     */
    const isCurrentPasswordValid =
      await bcrypt.compare(
        currentPassword,
        user.password_hash
      );

    if (!isCurrentPasswordValid) {
      res.status(400).json({
        success: false,
        message:
          "Current password is incorrect",
      });

      return;
    }

    /*
     * Hash the new password.
     */
    const newPasswordHash =
      await bcrypt.hash(
        newPassword,
        10
      );

    /*
     * Save new password and audit atomically.
     */
    client = await pool.connect();
    await client.query("BEGIN");
    transactionStarted = true;

    await client.query(
      `
      UPDATE users
      SET
      password_hash = $1,
      token_version = token_version + 1
      WHERE id = $2
      `,
      [
        newPasswordHash,
        req.user.id,
      ]
    );

    await insertAuditLogInTransaction(client, {
      userId: req.user.id,
      action: "PASSWORD_CHANGE",
      module: "AUTH",
      recordId: req.user.id,
      details: { event: "self_password_change" },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(200).json({
      success: true,
      message:
        "Password changed successfully",
    });
  } catch (error) {
    if (transactionStarted && client) {
      await client.query("ROLLBACK").catch((rollbackError) => {
        console.error("Password change rollback failed:", rollbackError);
      });
    }
    console.error(error);

    res.status(500).json({
      success: false,
      message:
        "Failed to change password",
    });
  } finally {
    if (client) {
      client.release();
    }
  }
};

export const logoutUser = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    if (!req.user?.id) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });
      return;
    }

    const result = await pool.query(
      `
      UPDATE users
      SET token_version = token_version + 1
      WHERE id = $1
        AND role = 'ADMIN'
      RETURNING id, token_version
      `,
      [req.user.id]
    );

    if (result.rowCount === 0) {
      res.status(401).json({
        success: false,
        message: "User account not found",
      });
      return;
    }

    res.status(200).json({
      success: true,
      message: "Logged out successfully",
    });
  } catch (error) {
    console.error("Logout failed:", error);

    res.status(500).json({
      success: false,
      message: "Failed to log out",
    });
  }
};