import { Router } from "express";

import {
  syncSqlServerAttendanceController,
  agentSyncController,
  getQuarantinedJobsController,
  requeueQuarantinedController,
} from "../controllers/attendanceMachine.controller";

import {
  authenticateToken,
} from "../middleware/auth.middleware";

import {
  authorizeRoles,
} from "../middleware/role.middleware";

import {
  authenticateAgentKey,
} from "../middleware/agentAuth.middleware";

const router = Router();

/**
 * Ingest raw punches from the local attendance agent.
 *
 * Machine-to-machine authentication via X-Agent-Key header.
 */
router.post(
  "/agent-sync",
  authenticateAgentKey,
  agentSyncController
);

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

router.get(
  "/quarantined-jobs",
  authenticateToken,
  authorizeRoles("ADMIN"),
  getQuarantinedJobsController
);

/**
 * Explicitly requeue eligible QUARANTINED attendance processing jobs.
 *
 * Admin only.
 */
router.post(
  "/requeue-quarantined",
  authenticateToken,
  authorizeRoles("ADMIN"),
  requeueQuarantinedController
);

export default router;