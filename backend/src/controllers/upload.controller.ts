import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";

export const uploadJoiningLetter =
  async (
    req: Request,
    res: Response
  ): Promise<void> => {
    try {

      if (!req.file) {

        res.status(400).json({
          success: false,
          message:
            "No file uploaded",
        });

        return;
      }

      res.status(200).json({
  success: true,

  fileUrl:
    `/uploads/joining-letters/${req.file.filename}`,
});

    } catch (error) {

      console.error(error);

      res.status(500).json({
        success: false,
        message:
          "Upload failed",
      });
    }
  };


export const uploadOrganizationFile = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const type = req.params.type;
    const file = req.file;

    if (type !== "logo" && type !== "signature") {
      res.status(400).json({
        success: false,
        message: "Invalid organization upload type.",
      });
      return;
    }

    if (!file) {
      res.status(400).json({
        success: false,
        message: "No file uploaded.",
      });
      return;
    }

    // Verify the actual image signature, not just the MIME type.
    const buffer = file.buffer;

    const isPng =
      buffer.length >= 8 &&
      buffer.subarray(0, 8).equals(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );

    const isJpeg =
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff;

    const isWebp =
      buffer.length >= 12 &&
      buffer.toString("ascii", 0, 4) === "RIFF" &&
      buffer.toString("ascii", 8, 12) === "WEBP";

    let extension: string;

    if (isPng && file.mimetype === "image/png") {
      extension = ".png";
    } else if (isJpeg && file.mimetype === "image/jpeg") {
      extension = ".jpg";
    } else if (isWebp && file.mimetype === "image/webp") {
      extension = ".webp";
    } else {
      res.status(400).json({
        success: false,
        message: "Invalid image content. Use a valid JPEG, PNG, or WebP image.",
      });
      return;
    }

    const uploadDirectory = path.join(
      process.cwd(),
      "uploads",
      "organization",
      type,
    );

    await fs.mkdir(uploadDirectory, { recursive: true });

    const filename = `${Date.now()}-${randomUUID()}${extension}`;

    await fs.writeFile(
      path.join(uploadDirectory, filename),
      buffer,
      { flag: "wx" },
    );

    res.status(200).json({
      success: true,
      fileUrl: `/uploads/organization/${type}/${filename}`,
    });
  } catch (error) {
    console.error("Organization upload failed:", error);

    res.status(500).json({
      success: false,
      message: "Upload failed.",
    });
  }
};

const MIME_BY_EXTENSION: Record<string, string> = {
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

async function serveProtectedUploadFile(
  req: Request,
  res: Response,
  dirSegments: string[],
  filenamePattern: RegExp,
  invalidMessage: string,
): Promise<void> {
  try {
    const rawFilename = req.params.filename;
    const filename = typeof rawFilename === "string" ? rawFilename.trim() : "";

    if (
      !filename ||
      filename.includes("\0") ||
      filename.includes("..") ||
      filename.includes("/") ||
      filename.includes("\\") ||
      path.basename(filename) !== filename ||
      !filenamePattern.test(filename)
    ) {
      res.status(400).json({
        success: false,
        message: invalidMessage,
      });
      return;
    }

    const baseDir = path.resolve(process.cwd(), ...dirSegments);
    const resolvedPath = path.resolve(baseDir, filename);

    if (!resolvedPath.startsWith(baseDir + path.sep)) {
      res.status(400).json({
        success: false,
        message: invalidMessage,
      });
      return;
    }

    let stats;
    try {
      stats = await fs.stat(resolvedPath);
    } catch {
      res.status(404).json({
        success: false,
        message: "File not found.",
      });
      return;
    }

    if (!stats.isFile()) {
      res.status(404).json({
        success: false,
        message: "File not found.",
      });
      return;
    }

    const ext = path.extname(filename).toLowerCase();
    const contentType = MIME_BY_EXTENSION[ext] || "application/octet-stream";

    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Disposition", `inline; filename="${filename}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    res.sendFile(resolvedPath);
  } catch (error) {
    console.error("Protected file download failed:", error);
    res.status(500).json({
      success: false,
      message: "Failed to download file.",
    });
  }
}

export const downloadJoiningLetter = async (
  req: Request,
  res: Response,
): Promise<void> => {
  await serveProtectedUploadFile(
    req,
    res,
    ["uploads", "joining-letters"],
    /^\d+-[A-Za-z0-9-]+\.(pdf|jpg|jpeg|png)$/i,
    "Invalid joining-letter filename.",
  );
};

export const downloadOrganizationSignature = async (
  req: Request,
  res: Response,
): Promise<void> => {
  await serveProtectedUploadFile(
    req,
    res,
    ["uploads", "organization", "signature"],
    /^\d+-[A-Za-z0-9-]+\.(png|jpg|jpeg|webp)$/i,
    "Invalid signature filename.",
  );
};
