
import express from "express";

import {
  createEmploymentDetails,
  getEmploymentDetails,
  updateEmploymentDetails,
} from "../controllers/employeeEmploymentController";

import { authenticateToken } from "../middleware/auth.middleware";
import { authorizeRoles } from "../middleware/role.middleware";

const router = express.Router();

router.post(
  "/:id/employment-details",
  authenticateToken,
  authorizeRoles("ADMIN"),
  createEmploymentDetails
);

router.get(
  "/:id/employment-details",
  authenticateToken,
  authorizeRoles("ADMIN"),
  getEmploymentDetails
);

router.put(
  "/:id/employment-details",
  authenticateToken,
  authorizeRoles("ADMIN"),
  updateEmploymentDetails
);

export default router;
