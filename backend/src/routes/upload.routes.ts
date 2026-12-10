import {
  Router,
} from "express";

import {
  upload,
} from "../middleware/upload.middleware";

import {
  uploadJoiningLetter,
  uploadOrganizationFile,
  downloadJoiningLetter,
  downloadOrganizationSignature,
} from "../controllers/upload.controller";

import {
  authenticateToken,
} from "../middleware/auth.middleware";

import {
  organizationUpload,
} from "../middleware/organizationUpload.middleware";

import { authorizeRoles } from "../middleware/role.middleware";

const router =
  Router();

router.post(
  "/joining-letter",
  authenticateToken,
  authorizeRoles("ADMIN"),
  upload.single("file"),
  uploadJoiningLetter,
);

router.post(
  "/organization/:type",
  authenticateToken,
  authorizeRoles("ADMIN"),
  organizationUpload.single("file"),
  uploadOrganizationFile,
);

router.get(
  "/joining-letter/:filename",
  authenticateToken,
  authorizeRoles("ADMIN"),
  downloadJoiningLetter,
);

router.get(
  "/organization/signature/:filename",
  authenticateToken,
  authorizeRoles("ADMIN"),
  downloadOrganizationSignature,
);

export default router;