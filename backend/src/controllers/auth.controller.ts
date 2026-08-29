import { Request, Response } from "express";
import pool from "../config/db";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { AuthRequest } from "../middleware/auth.middleware";

export const registerUser = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const {
      employee_id,
      username,
      password,
      role,
    } = req.body;

    const hashedPassword =
      await bcrypt.hash(password, 10);

    const result = await pool.query(
      `
      INSERT INTO users
      (
        employee_id,
        username,
        password_hash,
        role
      )
      VALUES ($1, $2, $3, $4)
      RETURNING id, employee_id, username, role
      `,
      [
        employee_id,
        username,
        hashedPassword,
        role,
      ]
    );

    res.status(201).json({
      success: true,
      data: result.rows[0],
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Failed to register user",
    });
  }
};

export const loginUser = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const {
      username,
      password,
    } = req.body;

    const userResult = await pool.query(
      `
      SELECT *
      FROM users
      WHERE username = $1
      `,
      [username]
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

    const isPasswordValid =
      await bcrypt.compare(
        password,
        user.password_hash
      );

    if (!isPasswordValid) {
      res.status(401).json({
        success: false,
        message:
          "Invalid username or password",
      });

      return;
    }

    const token = jwt.sign(
      {
        id: user.id,
        username: user.username,
        role: user.role,
      },
      process.env.JWT_SECRET as string,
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
     * Save new password.
     */
    await pool.query(
      `
      UPDATE users
      SET password_hash = $1
      WHERE id = $2
      `,
      [
        newPasswordHash,
        req.user.id,
      ]
    );

    res.status(200).json({
      success: true,
      message:
        "Password changed successfully",
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message:
        "Failed to change password",
    });
  }
};