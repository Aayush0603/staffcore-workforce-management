
import { Router } from "express";

import {
  createSalaryStructure,
  getSalaryStructures,
  getSalaryHistory,
} from "../controllers/salaryStructure.controller";

import { authenticateToken } from "../middleware/auth.middleware";
import { authorizeRoles } from "../middleware/role.middleware";

const router = Router();

router.post(
  "/",
  authenticateToken,
  authorizeRoles("ADMIN"),
  createSalaryStructure
);

router.get(
  "/",
  authenticateToken,
  authorizeRoles("ADMIN"),
  getSalaryStructures
);

router.get(
  "/history/:employeeId",
  authenticateToken,
  authorizeRoles("ADMIN"),
  getSalaryHistory
);

export default router;
