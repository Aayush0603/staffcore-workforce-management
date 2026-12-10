
import multer from "multer";
import path from "node:path";
import fs from "node:fs";

const allowedMimeTypes = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
]);

const storage = multer.diskStorage({
  destination: (_req, _file, callback) => {
    const uploadPath = path.join(
      process.cwd(),
      "uploads",
      "joining-letters",
    );

    try {
      fs.mkdirSync(uploadPath, { recursive: true });
      callback(null, uploadPath);
    } catch (error) {
      callback(error as Error, uploadPath);
    }
  },

  filename: (_req, file, callback) => {
    const extensionByMimeType: Record<string, string> = {
      "application/pdf": ".pdf",
      "image/jpeg": ".jpg",
      "image/png": ".png",
    };

    const extension = extensionByMimeType[file.mimetype];

    if (!extension) {
  callback(
    new Error("Unsupported joining-letter file type."),
    "",
  );
  return;
}

    callback(null, `${Date.now()}-${crypto.randomUUID()}${extension}`);
  },
});

export const upload = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 1,
  },
  fileFilter: (_req, file, callback) => {
    if (!allowedMimeTypes.has(file.mimetype)) {
      callback(
        new Error(
          "Unsupported joining-letter file type. Use PDF, JPEG, or PNG.",
        ),
      );
      return;
    }

    callback(null, true);
  },
});
