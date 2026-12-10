import { Router } from "express";
import {
  getShifts,
  createShift,
  assignShift,
  getCurrentShift,
  getShiftHistory
} from "../controllers/shift.controller";

import { authenticateToken } from "../middleware/auth.middleware";
import { authorizeRoles } from "../middleware/role.middleware";

const router = Router();

router.get(
  "/",
  authenticateToken,
  authorizeRoles("ADMIN"),
  getShifts
);

router.post(
  "/",
  authenticateToken,
  authorizeRoles("ADMIN"),
  createShift
);

router.post(
  "/assign",
  authenticateToken,
  authorizeRoles("ADMIN"),
  assignShift
);

router.get(
  "/current/:employeeId",
  authenticateToken,
  authorizeRoles("ADMIN"),
  getCurrentShift
);

router.get(
  "/history/:employeeId",
  authenticateToken,
  authorizeRoles("ADMIN"),
  getShiftHistory
);

export default router;