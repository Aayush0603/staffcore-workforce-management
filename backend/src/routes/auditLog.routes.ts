import { Router } from "express";

import { getAuditLogs } from "../controllers/auditLog.controller";
import { authenticateToken } from "../middleware/auth.middleware";
import { authorizeRoles } from "../middleware/role.middleware";

const router = Router();

router.get(
  "/",
  authenticateToken,
  authorizeRoles("ADMIN"),
  getAuditLogs
);

export default router;