import { Response } from "express";
import bcrypt from "bcryptjs";
import { PoolClient } from "pg";

import pool from "../config/db";
import { AuthRequest } from "../middleware/auth.middleware";
import { insertAuditLogInTransaction } from "../services/audit.service";


/*
 * ============================================================
 * GET USERS
 * ============================================================
 */
export const getUsers = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    const result = await pool.query(
      `
      SELECT
        id,
        username,
        role,
        employee_id,
        is_active,
        created_at
      FROM users
      ORDER BY id ASC
      `
    );

    res.status(200).json({
      success: true,
      count: result.rows.length,
      data: result.rows,
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Failed to fetch users",
    });
  }
};


/*
 * ============================================================
 * CREATE USER
 * ============================================================
 *
 * Every account created through User Management is ADMIN.
 * The client cannot choose the role.
 */
export const createUser = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  let client: PoolClient | undefined;
  let transactionStarted = false;

  try {
    const {
      username,
      password,
    } = req.body;

    /*
     * Basic validation
     */
    if (!username || !password) {
      res.status(400).json({
        success: false,
        message:
          "Username and password are required",
      });

      return;
    }

    const normalizedUsername =
      String(username).trim();

    if (normalizedUsername.length < 3) {
      res.status(400).json({
        success: false,
        message:
          "Username must be at least 3 characters long",
      });

      return;
    }

    if (normalizedUsername.length > 100) {
      res.status(400).json({
        success: false,
        message:
          "Username must not exceed 100 characters",
      });

      return;
    }

    if (password.length < 8) {
      res.status(400).json({
        success: false,
        message:
          "Password must be at least 8 characters long",
      });

      return;
    }

    /*
     * Check username explicitly so the user gets
     * a useful error instead of a generic database error.
     */
    const existingUser =
      await pool.query(
        `
        SELECT id
        FROM users
        WHERE username = $1
        `,
        [normalizedUsername]
      );

    if (existingUser.rows.length > 0) {
      res.status(400).json({
        success: false,
        message:
          "Username already exists",
      });

      return;
    }

    const hashedPassword =
      await bcrypt.hash(
        password,
        10
      );

    /*
     * Role is intentionally hard-coded.
     */
        // An authenticated administrator must be recorded as the actor.
    if (!req.user?.id) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });
      return;
    }

    client = await pool.connect();

    await client.query("BEGIN");
    transactionStarted = true;

    const result = await client.query(
      `
      INSERT INTO users
      (
        employee_id,
        username,
        password_hash,
        role,
        is_active
      )
      VALUES
      (
        NULL,
        $1,
        $2,
        'ADMIN',
        TRUE
      )
      RETURNING
        id,
        username,
        role,
        employee_id,
        is_active,
        created_at
      `,
      [
        normalizedUsername,
        hashedPassword,
      ]
    );

    const newUser = result.rows[0];

    await insertAuditLogInTransaction(client, {
      userId: req.user.id,
      action: "CREATE",
      module: "USERS",
      recordId: newUser.id,
      details: `Created owner account "${newUser.username}"`,
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(201).json({
      success: true,
      data: newUser,
    });
  } catch (error: any) {
        if (transactionStarted && client) {
      await client.query("ROLLBACK").catch((rollbackError: unknown) => {
        console.error("User creation rollback failed:", rollbackError);
      });
    }

    console.error(error);

    if (error.code === "23505") {
      res.status(400).json({
        success: false,
        message:
          "Username already exists",
      });

      return;
    }

    res.status(500).json({
      success: false,
      message:
        "Failed to create user",
    });
   } finally {
    client?.release();
  }
};


/*
 * ============================================================
 * UPDATE USER STATUS
 * ============================================================
 */


export const updateUserStatus = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  let client: PoolClient | undefined;
  let transactionStarted = false;

  try {
    const userId = Number(req.params.id);
    const { is_active } = req.body;

    if (!Number.isInteger(userId) || userId <= 0) {
      res.status(400).json({
        success: false,
        message: "Invalid user ID",
      });
      return;
    }

    if (typeof is_active !== "boolean") {
      res.status(400).json({
        success: false,
        message: "is_active must be true or false",
      });
      return;
    }

    // The authenticated administrator must be recorded as the actor.
    if (!req.user?.id) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });
      return;
    }

    // Prevent administrators from changing their own account status.
    if (req.user.id === userId) {
      res.status(400).json({
        success: false,
        message: "You cannot change your own account status",
      });
      return;
    }

    client = await pool.connect();

    await client.query("BEGIN");
    transactionStarted = true;

    // Serialize user-status operations.
    await client.query(
      "SELECT pg_advisory_xact_lock($1, $2)",
      [73421, 1]
    );

    // Lock the target user while checking and updating their status.
    const userResult = await client.query(
      `
      SELECT
        id,
        username,
        role,
        is_active
      FROM users
      WHERE id = $1
      FOR UPDATE
      `,
      [userId]
    );

    if (userResult.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      res.status(404).json({
        success: false,
        message: "User not found",
      });
      return;
    }

    const user = userResult.rows[0];

    // Preserve the existing no-op behavior.
    if (user.is_active === is_active) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      res.status(200).json({
        success: true,
        message: is_active
          ? "User is already active"
          : "User is already inactive",
      });
      return;
    }

    // Never allow the last active administrator to be deactivated.
    if (!is_active && user.role === "ADMIN" && user.is_active) {
      const activeUsersResult = await client.query(
        `
        SELECT COUNT(*) AS count
        FROM users
        WHERE role = 'ADMIN'
          AND is_active = TRUE
        `
      );

      const activeUsers = Number(
        activeUsersResult.rows[0].count
      );

      if (activeUsers <= 1) {
        await client.query("ROLLBACK");
        transactionStarted = false;

        res.status(400).json({
          success: false,
          message:
            "At least one active owner account must remain",
        });
        return;
      }
    }

    const updateResult = await client.query(
      `
      UPDATE users
      SET
        is_active = $1,
        token_version = token_version + 1
      WHERE id = $2
      RETURNING
        id,
        username,
        role,
        employee_id,
        is_active,
        created_at
      `,
      [is_active, userId]
    );

    // The audit entry and status change must succeed together.
    await insertAuditLogInTransaction(client, {
      userId: req.user.id,
      action: is_active ? "ACTIVATE" : "DEACTIVATE",
      module: "USERS",
      recordId: userId,
      details: `${
        is_active ? "Activated" : "Deactivated"
      } owner account "${user.username}"`,
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(200).json({
      success: true,
      data: updateResult.rows[0],
    });
  } catch (error) {
    if (transactionStarted && client) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error(
          "User status rollback failed:",
          rollbackError
        );
      }

      transactionStarted = false;
    }

    console.error(error);

    res.status(500).json({
      success: false,
      message: "Failed to update user status",
    });
  } finally {
    client?.release();
  }
};



/*
 * ============================================================
 * ADMIN PASSWORD RESET
 * ============================================================
 *
 * This is different from /auth/change-password.
 *
 * The logged-in owner can set a new password for
 * another owner without knowing that owner's old password.
 */
export const resetUserPassword = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  let client: PoolClient | undefined;
  let transactionStarted = false;

  try {
    const userId =
      Number(req.params.id);

    const {
      newPassword,
      confirmPassword,
    } = req.body;

    if (
      !Number.isInteger(userId) ||
      userId <= 0
    ) {
      res.status(400).json({
        success: false,
        message: "Invalid user ID",
      });

      return;
    }

    if (
      !newPassword ||
      !confirmPassword
    ) {
      res.status(400).json({
        success: false,
        message:
          "New password and confirmation are required",
      });

      return;
    }

    if (
      newPassword !==
      confirmPassword
    ) {
      res.status(400).json({
        success: false,
        message:
          "New password and confirmation password do not match",
      });

      return;
    }

    if (
      newPassword.length < 8
    ) {
      res.status(400).json({
        success: false,
        message:
          "New password must be at least 8 characters long",
      });

      return;
    }


    if (!req.user?.id) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });
      return;
    }

    client = await pool.connect();

    await client.query("BEGIN");
    transactionStarted = true;

    const userResult = await client.query(
      `
      SELECT id, username
      FROM users
      WHERE id = $1
      FOR UPDATE
      `,
      [userId]
    );

    if (userResult.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      res.status(404).json({
        success: false,
        message: "User not found",
      });
      return;
    }

    const user = userResult.rows[0];

    const passwordHash = await bcrypt.hash(
      newPassword,
      10
    );

    await client.query(
      `
      UPDATE users
      SET
        password_hash = $1,
        token_version = token_version + 1
      WHERE id = $2
      `,
      [passwordHash, userId]
    );

    await insertAuditLogInTransaction(client, {
      userId: req.user.id,
      action: "PASSWORD_RESET",
      module: "USERS",
      recordId: userId,
      details: `Reset password for owner account "${user.username}"`,
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(200).json({
      success: true,
      message:
        "Password reset successfully",
    });
  } catch (error) {
        if (transactionStarted && client) {
      await client.query("ROLLBACK").catch((rollbackError: unknown) => {
        console.error(
          "Password reset rollback failed:",
          rollbackError
        );
      });
    }

    console.error(error);

    res.status(500).json({
      success: false,
      message:
        "Failed to reset user password",
    });
    } finally {
    client?.release();
  }
};


/*
 * ============================================================
 * DELETE USER
 * ============================================================
 *
 * Deletion is deliberately restricted.
 *
 * If the user has audit history, PostgreSQL will prevent
 * deletion because audit_logs uses ON DELETE RESTRICT.
 */


export const deleteUser = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  let client: PoolClient | undefined;
  let transactionStarted = false;

  try {
    const userId = Number(req.params.id);

    if (!Number.isInteger(userId) || userId <= 0) {
      res.status(400).json({
        success: false,
        message: "Invalid user ID",
      });
      return;
    }

    if (!req.user?.id) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });
      return;
    }

    if (req.user.id === userId) {
      res.status(400).json({
        success: false,
        message: "You cannot delete your own account",
      });
      return;
    }

    client = await pool.connect();

    await client.query("BEGIN");
    transactionStarted = true;

    // Serialize administrator status changes and deletions.
    await client.query(
      "SELECT pg_advisory_xact_lock($1, $2)",
      [73421, 1]
    );

    const userResult = await client.query(
      `
      SELECT id, username, role, is_active
      FROM users
      WHERE id = $1
      FOR UPDATE
      `,
      [userId]
    );

    if (userResult.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      res.status(404).json({
        success: false,
        message: "User not found",
      });
      return;
    }

    const user = userResult.rows[0];

    // Never allow deletion of the last active administrator.
    if (user.role === "ADMIN" && user.is_active) {
      const activeResult = await client.query(
        `
        SELECT COUNT(*) AS count
        FROM users
        WHERE role = 'ADMIN'
          AND is_active = TRUE
        `
      );

      const activeUsers = Number(
        activeResult.rows[0].count
      );

      if (activeUsers <= 1) {
        await client.query("ROLLBACK");
        transactionStarted = false;

        res.status(400).json({
          success: false,
          message:
            "At least one active owner account must remain",
        });
        return;
      }
    }

    // Write the audit entry inside the same transaction.
    await insertAuditLogInTransaction(client, {
      userId: req.user.id,
      action: "DELETE",
      module: "USERS",
      recordId: userId,
      details: `Deleted owner account "${user.username}"`,
    });

    // The deletion cannot commit unless the audit insert succeeds.
    await client.query(
      "DELETE FROM users WHERE id = $1",
      [userId]
    );

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(200).json({
      success: true,
      message: "User deleted successfully",
    });
  } catch (error: any) {
    if (transactionStarted && client) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error(
          "User deletion rollback failed:",
          rollbackError
        );
      }

      transactionStarted = false;
    }

    console.error(error);

    if (error.code === "23503") {
      res.status(400).json({
        success: false,
        message:
          "This user is referenced by existing records and cannot be deleted. Deactivate the account instead.",
      });
      return;
    }

    res.status(500).json({
      success: false,
      message: "Failed to delete user",
    });
  } finally {
    client?.release();
  }
};
