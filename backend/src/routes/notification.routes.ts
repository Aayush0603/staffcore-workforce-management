import { Router } from "express";

import {
  getNotifications,
} from "../controllers/notification.controller";

import {
  authenticateToken,
} from "../middleware/auth.middleware";

const router = Router();

router.get(
  "/",
  authenticateToken,
  getNotifications
);

export default router;