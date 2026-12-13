import { Router } from "express";
import {
  assignEmployeeCategory,
  createEmployeeCategory,
  getEmployeeCategories,
  getEmployeeCategoryAssignments,
  getUnassignedEmployees,
  updateEmployeeCategory,
} from "../controllers/employeeCategory.controller";
import { authenticateToken } from "../middleware/auth.middleware";
import { authorizeRoles } from "../middleware/role.middleware";

const router = Router();

router.get(
  "/",
  authenticateToken,
  authorizeRoles("ADMIN"),
  getEmployeeCategories
);

router.get(
  "/unassigned",
  authenticateToken,
  authorizeRoles("ADMIN"),
  getUnassignedEmployees
);

router.get(
  "/assignments/:employeeId",
  authenticateToken,
  authorizeRoles("ADMIN"),
  getEmployeeCategoryAssignments
);

router.post(
  "/assignments",
  authenticateToken,
  authorizeRoles("ADMIN"),
  assignEmployeeCategory
);

router.post(
  "/",
  authenticateToken,
  authorizeRoles("ADMIN"),
  createEmployeeCategory
);

router.put(
  "/:id",
  authenticateToken,
  authorizeRoles("ADMIN"),
  updateEmployeeCategory
);

export default router;
