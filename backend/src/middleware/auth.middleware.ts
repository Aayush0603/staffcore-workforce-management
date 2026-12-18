import {
  Request,
  Response,
  NextFunction,
} from "express";

import jwt from "jsonwebtoken";

import pool from "../config/db";
import { JWT_SECRET } from "../config/env";
import { getPerfContext, recordAuthMs } from "../utils/perfLogger";

export interface AuthRequest
  extends Request {
  user?: any;
}


export const authenticateToken = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authStartNs = getPerfContext() ? process.hrtime.bigint() : null;
  const authHeader = req.headers.authorization;

  if (!authHeader) {
    res.status(401).json({
      success: false,
      message: "Access token required",
    });
    return;
  }

  const parts = authHeader.trim().split(/\s+/);

  if (
    parts.length !== 2 ||
    parts[0].toLowerCase() !== "bearer" ||
    !parts[1]
  ) {
    res.status(401).json({
      success: false,
      message: "Invalid authorization header format",
    });
    return;
  }

  let decoded: any;

  try {
    decoded = jwt.verify(parts[1], JWT_SECRET);
  } catch (error) {
    if (
      error instanceof jwt.TokenExpiredError
    ) {
      res.status(401).json({
        success: false,
        message: "Access token has expired",
      });
      return;
    }

    if (
      error instanceof jwt.JsonWebTokenError
    ) {
      res.status(401).json({
        success: false,
        message: "Invalid access token",
      });
      return;
    }

    console.error("JWT verification failed:", error);

    res.status(401).json({
      success: false,
      message: "Authentication failed",
    });
    return;
  }

  if (
    !decoded ||
    typeof decoded !== "object" ||
    !Number.isInteger(decoded.id) ||
    decoded.id <= 0
  ) {
    res.status(401).json({
      success: false,
      message: "Invalid access token",
    });
    return;
  }

  try {
    const result = await pool.query(
      `
      SELECT
        id,
        username,
        role,
        employee_id,
        is_active,
        token_version
      FROM users
      WHERE id = $1
      `,
      [decoded.id]
    );

    if (result.rows.length === 0) {
      res.status(401).json({
        success: false,
        message: "User account not found",
      });
      return;
    }

    const user = result.rows[0];

    if (!user.is_active) {
      res.status(401).json({
        success: false,
        message: "This account has been deactivated",
      });
      return;
    }

    if (
  !Number.isInteger(decoded.token_version) ||
  decoded.token_version !== user.token_version
) {
  res.status(401).json({
    success: false,
    message: "Session expired. Please log in again.",
  });
  return;
}

    req.user = {
      id: user.id,
      username: user.username,
      role: user.role,
      employee_id: user.employee_id,
    };

    if (authStartNs !== null) {
      recordAuthMs(Number(process.hrtime.bigint() - authStartNs) / 1_000_000);
    }
    next();
  } catch (error) {
    console.error("AUTHENTICATION DATABASE ERROR:", error);

    res.status(500).json({
      success: false,
      message: "Authentication service temporarily unavailable",
    });
  }
};
