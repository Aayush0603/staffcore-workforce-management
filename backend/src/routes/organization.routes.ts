
import { Router } from "express";

import {
  getOrganization,
  updateOrganization,
} from "../controllers/organization.controller";

import { authenticateToken } from "../middleware/auth.middleware";
import { authorizeRoles } from "../middleware/role.middleware";

const router = Router();

// Only ADMIN may read organization settings.
router.get(
  "/",
  authenticateToken,
  authorizeRoles("ADMIN"),
  getOrganization
);

// Only ADMIN may modify organization settings.
router.put(
  "/",
  authenticateToken,
  authorizeRoles("ADMIN"),
  updateOrganization
);

export default router;
