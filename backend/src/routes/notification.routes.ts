import { Router } from "express";

import {
  getNotifications,
} from "../controllers/notification.controller";

import {
  authenticateToken,
} from "../middleware/auth.middleware";

import {
  authorizeRoles,
} from "../middleware/role.middleware";

const router = Router();

router.get(
  "/",
  authenticateToken,
  authorizeRoles("ADMIN"),
  getNotifications
);

export default router;