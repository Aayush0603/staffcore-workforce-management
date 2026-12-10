import { Router } from "express";

import {
  getUsers,
  createUser,
  updateUserStatus,
  resetUserPassword,
  deleteUser,
} from "../controllers/user.controller";

import { authenticateToken } from "../middleware/auth.middleware";
import { authorizeRoles } from "../middleware/role.middleware";

const router = Router();

/*
 * All User Management endpoints require
 * an authenticated ADMIN owner.
 */

router.get(
  "/",
  authenticateToken,
  authorizeRoles("ADMIN"),
  getUsers
);

router.post(
  "/",
  authenticateToken,
  authorizeRoles("ADMIN"),
  createUser
);

router.patch(
  "/:id/status",
  authenticateToken,
  authorizeRoles("ADMIN"),
  updateUserStatus
);

router.patch(
  "/:id/password",
  authenticateToken,
  authorizeRoles("ADMIN"),
  resetUserPassword
);

router.delete(
  "/:id",
  authenticateToken,
  authorizeRoles("ADMIN"),
  deleteUser
);

export default router;
