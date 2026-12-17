
import { Router } from "express";

import {
  assignDailyDuty,
  bulkAssignDailyDuty,
  deleteDailyDuty,
  getDailyDuties,
  updateDailyDuty,
} from "../controllers/dailyDuty.controller";

import { authenticateToken } from "../middleware/auth.middleware";
import { authorizeRoles } from "../middleware/role.middleware";

const router = Router();

// View daily duties — ADMIN only
router.get(
  "/",
  authenticateToken,
  authorizeRoles("ADMIN"),
  getDailyDuties
);

// Assign a duty for one date or a date range — ADMIN only
router.post(
  "/",
  authenticateToken,
  authorizeRoles("ADMIN"),
  assignDailyDuty
);

// Assign daily duties for multiple employees on one date — ADMIN only
router.post(
  "/bulk",
  authenticateToken,
  authorizeRoles("ADMIN"),
  bulkAssignDailyDuty
);

// Change the duty for one specific employee/date — ADMIN only
router.put(
  "/:employeeId/:dutyDate",
  authenticateToken,
  authorizeRoles("ADMIN"),
  updateDailyDuty
);

// Delete the duty for one specific employee/date — ADMIN only
router.delete(
  "/:employeeId/:dutyDate",
  authenticateToken,
  authorizeRoles("ADMIN"),
  deleteDailyDuty
);

export default router;
