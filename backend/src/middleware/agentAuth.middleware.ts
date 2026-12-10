
import { Request, Response, NextFunction } from "express";
import crypto from "crypto";

/**
 * Middleware for machine-to-machine authentication of the local attendance agent.
 *
 * Checks X-Agent-Key header against the ATTENDANCE_AGENT_SECRET environment variable.
 * Uses timing-safe string comparison to prevent timing attacks.
 * Never logs or exposes the secret key in error messages or logs.
 */
export const authenticateAgentKey = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  const agentSecret = process.env.ATTENDANCE_AGENT_SECRET;

  if (!agentSecret || !agentSecret.trim()) {
    res.status(500).json({
      success: false,
      message: "Attendance agent secret is not configured on the server",
    });
    return;
  }

  const providedKey = req.headers["x-agent-key"];

  if (!providedKey || typeof providedKey !== "string" || !providedKey.trim()) {
    res.status(401).json({
      success: false,
      message: "Agent authentication key is required in X-Agent-Key header",
    });
    return;
  }

  const expectedBuffer = Buffer.from(agentSecret.trim());
  const providedBuffer = Buffer.from(providedKey.trim());

  if (
    expectedBuffer.length !== providedBuffer.length ||
    !crypto.timingSafeEqual(expectedBuffer, providedBuffer)
  ) {
    res.status(401).json({
      success: false,
      message: "Invalid agent authentication key",
    });
    return;
  }

  next();
};
