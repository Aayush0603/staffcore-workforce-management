import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import express from "express";
import request from "supertest";
import jwt from "jsonwebtoken";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const {
  mockQuery,
  mockUploadJoiningLetter,
} = vi.hoisted(() => ({
  mockQuery: vi.fn(),

  mockUploadJoiningLetter: vi.fn(
    (_req: unknown, res: express.Response) => {
      res.status(200).json({
        success: true,
        fileUrl: "/uploads/joining-letters/test-file.pdf",
      });
    },
  ),
}));

// Mock the database used by authentication middleware.
vi.mock("../../src/config/db", () => ({
  default: {
    query: mockQuery,
  },
}));

// Keep the real organization upload controller.
// Mock only the joining-letter controller.
vi.mock(
  "../../src/controllers/upload.controller",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../src/controllers/upload.controller")
      >();

    return {
      ...actual,
      uploadJoiningLetter: mockUploadJoiningLetter,
    };
  },
);

vi.stubEnv(
  "JWT_SECRET",
  "vitest-only-test-secret-not-for-production",
);

let app: express.Express;
let tempDirectory: string;
let originalCwd: string;

beforeAll(async () => {
  originalCwd = process.cwd();

  tempDirectory = await fs.mkdtemp(
    path.join(os.tmpdir(), "hospital-upload-tests-"),
  );

  // Keep organization upload files inside a temporary directory.
  process.chdir(tempDirectory);

  const routes = (
    await import("../../src/routes/upload.routes")
  ).default;

  app = express();

  app.use(express.json());
  app.use("/api/upload", routes);

  // Handle errors raised by Multer and upload middleware.
  app.use((
    err: unknown,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    const error = err as Error & {
      code?: string;
    };

    if (error.code === "LIMIT_FILE_SIZE") {
      res.status(413).json({
        success: false,
        message: "File too large",
      });
      return;
    }

    res.status(400).json({
      success: false,
      message: error.message,
    });
  });
});

beforeEach(() => {
  vi.clearAllMocks();

  // Default authenticated user is ADMIN.
  mockQuery.mockImplementation(async () => ({
    rows: [
      {
        id: 1,
        username: "test-user",
        role: "ADMIN",
        employee_id: null,
        is_active: true,
        token_version: 0,
      },
    ],
  }));
});

afterAll(async () => {
  if (originalCwd) {
    process.chdir(originalCwd);
  }

  if (tempDirectory) {
    await fs.rm(tempDirectory, {
      recursive: true,
      force: true,
    });
  }

  vi.unstubAllEnvs();
});

function makeToken(): string {
  return jwt.sign(
    {
      id: 1,
      token_version: 0,
    },
    process.env.JWT_SECRET!,
    {
      expiresIn: "5m",
    },
  );
}

function pngBuffer(): Buffer {
  // PNG signature plus additional bytes for signature validation.
  return Buffer.from([
    0x89, 0x50, 0x4e, 0x47,
    0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x00,
  ]);
}

function setDatabaseRole(role: "ADMIN" | "STAFF"): void {
  mockQuery.mockImplementation(async () => ({
    rows: [
      {
        id: 1,
        username: "test-user",
        role,
        employee_id: role === "STAFF" ? 7 : null,
        is_active: true,
        token_version: 0,
      },
    ],
  }));
}

// --------------------------------------------------
// Organization uploads
// --------------------------------------------------

describe("Organization upload authorization and validation", () => {
  it("rejects unauthenticated uploads", async () => {
    const response = await request(app)
      .post("/api/upload/organization/logo")
      .attach("file", pngBuffer(), {
        filename: "logo.png",
        contentType: "image/png",
      });

    expect(response.status).toBe(401);
  });

  it("rejects STAFF uploads", async () => {
    setDatabaseRole("STAFF");

    const response = await request(app)
      .post("/api/upload/organization/logo")
      .set("Authorization", `Bearer ${makeToken()}`)
      .attach("file", pngBuffer(), {
        filename: "logo.png",
        contentType: "image/png",
      });

    expect(response.status).toBe(403);
  });

  it("rejects unsupported MIME types", async () => {
    const response = await request(app)
      .post("/api/upload/organization/logo")
      .set("Authorization", `Bearer ${makeToken()}`)
      .attach("file", Buffer.from("not an image"), {
        filename: "logo.gif",
        contentType: "image/gif",
      });

    expect(response.status).toBe(400);
    expect(response.body.message).toContain(
      "Unsupported image type",
    );
  });

  it("rejects invalid image contents with an allowed MIME type", async () => {
    const response = await request(app)
      .post("/api/upload/organization/logo")
      .set("Authorization", `Bearer ${makeToken()}`)
      .attach("file", Buffer.from("not really a PNG"), {
        filename: "logo.png",
        contentType: "image/png",
      });

    expect(response.status).toBe(400);
    expect(response.body.message).toContain(
      "Invalid image content",
    );
  });

  it("rejects requests without a file", async () => {
    const response = await request(app)
      .post("/api/upload/organization/logo")
      .set("Authorization", `Bearer ${makeToken()}`)
      .field("description", "test");

    expect(response.status).toBe(400);
    expect(response.body.message).toContain(
      "No file uploaded",
    );
  });

  it("rejects invalid organization upload types", async () => {
    const response = await request(app)
      .post("/api/upload/organization/other")
      .set("Authorization", `Bearer ${makeToken()}`)
      .attach("file", pngBuffer(), {
        filename: "logo.png",
        contentType: "image/png",
      });

    expect(response.status).toBe(400);
    expect(response.body.message).toContain(
      "Invalid organization upload type",
    );
  });

  it("accepts a valid PNG and saves it inside the temporary directory", async () => {
    const response = await request(app)
      .post("/api/upload/organization/logo")
      .set("Authorization", `Bearer ${makeToken()}`)
      .attach("file", pngBuffer(), {
        filename: "logo.png",
        contentType: "image/png",
      });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.fileUrl).toMatch(
      /^\/uploads\/organization\/logo\/.+\.png$/,
    );

    const savedPath = path.join(
      tempDirectory,
      response.body.fileUrl.replace(/^\//, ""),
    );

    const savedContents = await fs.readFile(savedPath);

    expect(savedContents.equals(pngBuffer())).toBe(true);
  });
});

// --------------------------------------------------
// Joining-letter uploads
// --------------------------------------------------

describe("Joining-letter upload authorization and validation", () => {
  it("rejects unauthenticated uploads", async () => {
    const response = await request(app)
      .post("/api/upload/joining-letter")
      .attach("file", Buffer.from("%PDF-1.4\n"), {
        filename: "joining-letter.pdf",
        contentType: "application/pdf",
      });

    expect(response.status).toBe(401);
    expect(mockUploadJoiningLetter).not.toHaveBeenCalled();
  });

  it("rejects STAFF uploads", async () => {
    setDatabaseRole("STAFF");

    const response = await request(app)
      .post("/api/upload/joining-letter")
      .set("Authorization", `Bearer ${makeToken()}`)
      .attach("file", Buffer.from("%PDF-1.4\n"), {
        filename: "joining-letter.pdf",
        contentType: "application/pdf",
      });

    expect(response.status).toBe(403);
    expect(mockUploadJoiningLetter).not.toHaveBeenCalled();
  });

  it("allows ADMIN uploads and returns a joining-letter URL", async () => {
    const response = await request(app)
      .post("/api/upload/joining-letter")
      .set("Authorization", `Bearer ${makeToken()}`)
      .attach("file", Buffer.from("%PDF-1.4\n"), {
        filename: "joining-letter.pdf",
        contentType: "application/pdf",
      });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.fileUrl).toMatch(
      /^\/uploads\/joining-letters\/.+\.pdf$/,
    );
    expect(mockUploadJoiningLetter).toHaveBeenCalledOnce();
  });

  it("rejects unsupported file types", async () => {
    const response = await request(app)
      .post("/api/upload/joining-letter")
      .set("Authorization", `Bearer ${makeToken()}`)
      .attach("file", Buffer.from("not an image"), {
        filename: "joining-letter.gif",
        contentType: "image/gif",
      });

    expect(response.status).toBe(400);
    expect(response.body.message).toContain(
      "Unsupported joining-letter file type",
    );
  });

  it("rejects files larger than 5 MB", async () => {
    const oversizedFile = Buffer.alloc(
      5 * 1024 * 1024 + 1,
      0x41,
    );

    const response = await request(app)
      .post("/api/upload/joining-letter")
      .set("Authorization", `Bearer ${makeToken()}`)
      .attach("file", oversizedFile, {
        filename: "joining-letter.pdf",
        contentType: "application/pdf",
      });

    expect(response.status).toBe(413);
  });
});

describe("Protected joining-letter & organization signature downloads", () => {
  const validLetterName = "1700000000000-11111111-1111-4111-8111-111111111111.pdf";
  const validSignatureName = "1700000000000-22222222-2222-4222-8222-222222222222.png";
  const validLogoName = "1700000000000-33333333-3333-4333-8333-333333333333.png";

  beforeAll(async () => {
    const lettersDir = path.join(tempDirectory, "uploads", "joining-letters");
    const sigDir = path.join(tempDirectory, "uploads", "organization", "signature");
    const logoDir = path.join(tempDirectory, "uploads", "organization", "logo");
    await fs.mkdir(lettersDir, { recursive: true });
    await fs.mkdir(sigDir, { recursive: true });
    await fs.mkdir(logoDir, { recursive: true });
    await fs.writeFile(path.join(lettersDir, validLetterName), Buffer.from("%PDF-1.4\n"));
    await fs.writeFile(
      path.join(sigDir, validSignatureName),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    await fs.writeFile(
      path.join(logoDir, validLogoName),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
  });

  it("returns 401 for unauthenticated joining-letter download", async () => {
    const response = await request(app).get(`/api/upload/joining-letter/${validLetterName}`);
    expect(response.status).toBe(401);
  });

  it("returns 403 for EMPLOYEE joining-letter download", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 2,
          username: "employee-user",
          role: "EMPLOYEE",
          employee_id: 10,
          is_active: true,
          token_version: 0,
        },
      ],
    });

    const response = await request(app)
      .get(`/api/upload/joining-letter/${validLetterName}`)
      .set("Authorization", `Bearer ${makeToken()}`);

    expect(response.status).toBe(403);
  });

  it("allows ADMIN to download a valid joining letter", async () => {
    const response = await request(app)
      .get(`/api/upload/joining-letter/${validLetterName}`)
      .set("Authorization", `Bearer ${makeToken()}`);

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("application/pdf");
    expect(response.headers["content-disposition"]).toContain(`inline; filename="${validLetterName}"`);
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("rejects path traversal and invalid filenames on joining-letter download", async () => {
    const traversal = await request(app)
      .get("/api/upload/joining-letter/..%2F..%2Fpackage.json")
      .set("Authorization", `Bearer ${makeToken()}`);
    expect(traversal.status).toBe(400);

    const badExt = await request(app)
      .get("/api/upload/joining-letter/1700000000000-test.exe")
      .set("Authorization", `Bearer ${makeToken()}`);
    expect(badExt.status).toBe(400);
  });

  it("returns 404 without leaking filesystem paths for missing joining letters", async () => {
    const missingName = "1700000000000-99999999-9999-4999-8999-999999999999.pdf";
    const response = await request(app)
      .get(`/api/upload/joining-letter/${missingName}`)
      .set("Authorization", `Bearer ${makeToken()}`);

    expect(response.status).toBe(404);
    expect(JSON.stringify(response.body)).not.toContain(tempDirectory);
  });

  it("protects organization signatures (401 unauth, 403 EMPLOYEE, 200 ADMIN)", async () => {
    const unauth = await request(app).get(`/api/upload/organization/signature/${validSignatureName}`);
    expect(unauth.status).toBe(401);

    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 2,
          username: "employee-user",
          role: "EMPLOYEE",
          employee_id: 10,
          is_active: true,
          token_version: 0,
        },
      ],
    });
    const emp = await request(app)
      .get(`/api/upload/organization/signature/${validSignatureName}`)
      .set("Authorization", `Bearer ${makeToken()}`);
    expect(emp.status).toBe(403);

    const admin = await request(app)
      .get(`/api/upload/organization/signature/${validSignatureName}`)
      .set("Authorization", `Bearer ${makeToken()}`);
    expect(admin.status).toBe(200);
    expect(admin.headers["content-type"]).toContain("image/png");
  });

  it("serves only organization logos publicly when static mount matches app.ts", async () => {
    const staticApp = express();
    staticApp.use(
      "/uploads/organization/logo",
      express.static(path.join(tempDirectory, "uploads", "organization", "logo")),
    );

    const logoRes = await request(staticApp).get(`/uploads/organization/logo/${validLogoName}`);
    expect(logoRes.status).toBe(200);

    const sigRes = await request(staticApp).get(`/uploads/organization/signature/${validSignatureName}`);
    expect(sigRes.status).toBe(404);

    const letterRes = await request(staticApp).get(`/uploads/joining-letters/${validLetterName}`);
    expect(letterRes.status).toBe(404);
  });
});