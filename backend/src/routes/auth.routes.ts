import { Router } from "express";

import {
  loginUser,
  logoutUser,
  getCurrentUser,
  changePassword,
} from "../controllers/auth.controller";

import { authenticateToken } from "../middleware/auth.middleware";
import { authorizeRoles } from "../middleware/role.middleware";
import { loginRateLimiter } from "../middleware/rateLimit.middleware";

const router = Router();

router.post(
  "/login",
  loginRateLimiter,
  loginUser
);

router.post(
  "/logout",
  authenticateToken,
  authorizeRoles("ADMIN"),
  logoutUser
);

router.get(
  "/me",
  authenticateToken,
  authorizeRoles("ADMIN"),
  getCurrentUser
);

router.post(
  "/change-password",
  authenticateToken,
  authorizeRoles("ADMIN"),
  changePassword
);

export default router;