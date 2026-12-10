
import express from "express";

import {
  createPersonalDetails,
  getPersonalDetails,
  updatePersonalDetails,
} from "../controllers/employeePersonalController";

import { authenticateToken } from "../middleware/auth.middleware";
import { authorizeRoles } from "../middleware/role.middleware";

const router = express.Router();

router.post(
  "/:id/personal-details",
  authenticateToken,
  authorizeRoles("ADMIN"),
  createPersonalDetails
);

router.get(
  "/:id/personal-details",
  authenticateToken,
  authorizeRoles("ADMIN"),
  getPersonalDetails
);

router.put(
  "/:id/personal-details",
  authenticateToken,
  authorizeRoles("ADMIN"),
  updatePersonalDetails
);

export default router;
