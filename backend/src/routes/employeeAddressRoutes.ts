
import express from "express";

import {
  createAddress,
  getAddress,
  updateAddress,
} from "../controllers/employeeAddressController";

import { authenticateToken } from "../middleware/auth.middleware";
import { authorizeRoles } from "../middleware/role.middleware";

const router = express.Router();

router.post(
  "/:id/address",
  authenticateToken,
  authorizeRoles("ADMIN"),
  createAddress
);

router.get(
  "/:id/address",
  authenticateToken,
  authorizeRoles("ADMIN"),
  getAddress
);

router.put(
  "/:id/address",
  authenticateToken,
  authorizeRoles("ADMIN"),
  updateAddress
);

export default router;
