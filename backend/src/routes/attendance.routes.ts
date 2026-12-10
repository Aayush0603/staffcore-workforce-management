import { Router } from "express";
import {
  checkIn,
  checkOut,
  getAttendance,
  getMonthlyAttendance,
  getAttendanceDashboard,
  updateAttendance,
  clearAttendanceOverride,
  bulkMarkAttendance,
  deleteAttendance,
} from "../controllers/attendance.controller";

import { authorizeRoles } from "../middleware/role.middleware";
import { authenticateToken } from "../middleware/auth.middleware";

const router = Router();

router.post(
  "/check-in",
  authenticateToken,
  authorizeRoles("ADMIN"),
  checkIn
);

router.post(
  "/check-out",
  authenticateToken,
  authorizeRoles("ADMIN"),
  checkOut
);

router.get(
  "/",
  authenticateToken,
  authorizeRoles("ADMIN"),
  getAttendance
);

router.get(
  "/monthly",
  authenticateToken,
  authorizeRoles("ADMIN"),
  getMonthlyAttendance
);

router.get(
  "/dashboard",
  authenticateToken,
  authorizeRoles("ADMIN"),
  getAttendanceDashboard
);

router.put(
  "/:id",
  authenticateToken,
  authorizeRoles("ADMIN"),
  updateAttendance
);

router.post(
  "/:id/clear-override",
  authenticateToken,
  authorizeRoles("ADMIN"),
  clearAttendanceOverride
);

router.post(
  "/bulk",
  authenticateToken,
  authorizeRoles("ADMIN"),
  bulkMarkAttendance
);

router.delete(
  "/:id",
  authenticateToken,
  authorizeRoles("ADMIN"),
  deleteAttendance
);

export default router;