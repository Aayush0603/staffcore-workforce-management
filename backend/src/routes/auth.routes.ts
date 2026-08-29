import { Router } from "express";

import {
  registerUser,
  loginUser,
  getCurrentUser,
  changePassword,
} from "../controllers/auth.controller";

import { authenticateToken } from "../middleware/auth.middleware";

const router = Router();

router.post(
  "/register",
  registerUser
);

router.post(
  "/login",
  loginUser
);

router.get(
  "/me",
  authenticateToken,
  getCurrentUser
);

router.post(
  "/change-password",
  authenticateToken,
  changePassword
);

export default router;