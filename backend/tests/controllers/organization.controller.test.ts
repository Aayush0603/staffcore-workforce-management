import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Response } from "express";
import type { AuthRequest } from "../../src/middleware/auth.middleware";

const { mockClientQuery, mockClientRelease, mockPoolConnect, mockPoolQuery } = vi.hoisted(() => ({
  mockClientQuery: vi.fn(),
  mockClientRelease: vi.fn(),
  mockPoolConnect: vi.fn(),
  mockPoolQuery: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    connect: mockPoolConnect,
    query: mockPoolQuery,
  },
}));

import { updateOrganization } from "../../src/controllers/organization.controller";

function createReqRes(
  body: unknown,
  user: { id: number; role: string } | null = { id: 1, role: "ADMIN" }
) {
  const req = {
    body,
    params: {},
    query: {},
    user: user === null ? undefined : user,
  } as unknown as AuthRequest;
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  } as unknown as Response;
  return { req, res };
}

describe("Organization Controller — Partial Updates & Validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPoolConnect.mockResolvedValue({
      query: mockClientQuery,
      release: mockClientRelease,
    });
  });

  it("partial update modifies only supplied fields and leaves omitted fields untouched in SQL", async () => {
    const updatedRow = { id: 1, organization_name: "Updated Hospital", city: "Pune" };
    mockClientQuery
      .mockResolvedValueOnce({ command: "BEGIN" })
      .mockResolvedValueOnce({ rows: [updatedRow] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ command: "COMMIT" });

    const { req, res } = createReqRes({
      city: "  Pune ",
      organization_name: "  Updated Hospital  ",
    });

    await updateOrganization(req, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ success: true, data: updatedRow });

    const updateCall = mockClientQuery.mock.calls[1];
    expect(String(updateCall[0])).toContain("SET organization_name = $1, city = $2");
    expect(String(updateCall[0])).not.toContain("email =");
    expect(String(updateCall[0])).not.toContain("gst_number =");
    expect(updateCall[1]).toEqual(["Updated Hospital", "Pune"]);

    const auditCall = mockClientQuery.mock.calls[2];
    expect(auditCall[1][4]).toBe(
      JSON.stringify({ updated_fields: ["organization_name", "city"] })
    );
    expect(mockClientRelease).toHaveBeenCalledTimes(1);
  });

  it("allows explicit null and empty-string clearing of optional fields", async () => {
    mockClientQuery
      .mockResolvedValueOnce({ command: "BEGIN" })
      .mockResolvedValueOnce({ rows: [{ id: 1 }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ command: "COMMIT" });

    const { req, res } = createReqRes({
      email: "",
      website: null,
      pincode: "   ",
    });

    await updateOrganization(req, res);

    expect(res.status).toHaveBeenCalledWith(200);
    const updateCall = mockClientQuery.mock.calls[1];
    expect(String(updateCall[0])).toContain("SET pincode = $1, email = $2, website = $3");
    expect(updateCall[1]).toEqual(["", "", null]);
  });

  it("ignores unknown fields so they never enter SQL or updated_fields", async () => {
    mockClientQuery
      .mockResolvedValueOnce({ command: "BEGIN" })
      .mockResolvedValueOnce({ rows: [{ id: 1 }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ command: "COMMIT" });

    const { req, res } = createReqRes({
      city: "Mumbai",
      is_admin: true,
      hacked_col: "DROP TABLE",
    });

    await updateOrganization(req, res);

    expect(res.status).toHaveBeenCalledWith(200);
    const updateCall = mockClientQuery.mock.calls[1];
    expect(String(updateCall[0])).toContain("SET city = $1");
    expect(String(updateCall[0])).not.toContain("is_admin");
    expect(String(updateCall[0])).not.toContain("hacked_col");
    expect(updateCall[1]).toEqual(["Mumbai"]);
    expect(mockClientQuery.mock.calls[2][1][4]).toBe(
      JSON.stringify({ updated_fields: ["city"] })
    );
  });

  it("rejects empty payload or unknown-only payload with 400 before pool.connect", async () => {
    for (const body of [{}, { unknown_field: "x" }, [], null]) {
      const { req, res } = createReqRes(body);
      await updateOrganization(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
    }
    expect(mockPoolConnect).not.toHaveBeenCalled();
  });

  it("rejects invalid organization_name, non-strings, email, pincode, website, and image URLs with 400 before pool.connect", async () => {
    const invalidBodies = [
      { organization_name: "" },
      { organization_name: null },
      { organization_name: 123 },
      { organization_name: "a".repeat(256) },
      { city: 42 },
      { email: "not-an-email" },
      { pincode: "1" },
      { pincode: "invalid@pin!" },
      { website: "ftp://example.com" },
      { website: "not-a-url" },
      { logo_url: "javascript:alert(1)" },
      { signature_url: "/uploads/../etc/passwd" },
    ];

    for (const body of invalidBodies) {
      const { req, res } = createReqRes(body);
      await updateOrganization(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
    }
    expect(mockPoolConnect).not.toHaveBeenCalled();
  });

  it("accepts valid http/https URLs and /uploads/... paths for logo_url and signature_url", async () => {
    mockClientQuery
      .mockResolvedValueOnce({ command: "BEGIN" })
      .mockResolvedValueOnce({ rows: [{ id: 1 }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ command: "COMMIT" });

    const { req, res } = createReqRes({
      website: "https://hospital.example.com",
      logo_url: "/uploads/organization/logo/logo.png",
      signature_url: "https://cdn.example.com/sig.png",
    });

    await updateOrganization(req, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(mockClientRelease).toHaveBeenCalledTimes(1);
  });

  it("rolls back and releases client when audit insertion fails", async () => {
    mockClientQuery
      .mockResolvedValueOnce({ command: "BEGIN" })
      .mockResolvedValueOnce({ rows: [{ id: 1 }] })
      .mockRejectedValueOnce(new Error("Audit insert failed"))
      .mockResolvedValueOnce({ command: "ROLLBACK" });

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { req, res } = createReqRes({ organization_name: "City Hospital" });
      await updateOrganization(req, res);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mockClientQuery).not.toHaveBeenCalledWith("COMMIT");
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    } finally {
      consoleSpy.mockRestore();
    }
  });
});
