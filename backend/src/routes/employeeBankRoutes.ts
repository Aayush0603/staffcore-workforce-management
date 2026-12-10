
import express from "express";

import {
  createBankDetails,
  getBankDetails,
  updateBankDetails,
} from "../controllers/employeeBankController";

import { authenticateToken } from "../middleware/auth.middleware";
import { authorizeRoles } from "../middleware/role.middleware";

const router = express.Router();

router.post(
  "/:id/bank-details",
  authenticateToken,
  authorizeRoles("ADMIN"),
  createBankDetails
);

router.get(
  "/:id/bank-details",
  authenticateToken,
  authorizeRoles("ADMIN"),
  getBankDetails
);

router.put(
  "/:id/bank-details",
  authenticateToken,
  authorizeRoles("ADMIN"),
  updateBankDetails
);

export default router;
