import { Router } from "express";

import {
  syncSqlServerAttendanceController,
} from "../controllers/attendanceMachine.controller";

import {
  authenticateToken,
} from "../middleware/auth.middleware";

import {
  authorizeRoles,
} from "../middleware/role.middleware";

const router = Router();

/**
 * Synchronize attendance from the
 * eSSL/eTimeTrackLite SQL Server database.
 *
 * Admin only.
 */
router.post(
  "/sync",
  authenticateToken,
  authorizeRoles("ADMIN"),
  syncSqlServerAttendanceController
);

export default router;