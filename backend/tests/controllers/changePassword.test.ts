
import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Response } from "express";

const { mockQuery, mockConnect, mockClientQuery, mockRelease, mockCompare, mockHash } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockConnect: vi.fn(),
  mockClientQuery: vi.fn(),
  mockRelease: vi.fn(),
  mockCompare: vi.fn(),
  mockHash: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    query: mockQuery,
    connect: mockConnect,
  },
}));

vi.mock("bcryptjs", () => ({
  default: {
    compare: mockCompare,
    hash: mockHash,
  },
}));

vi.stubEnv(
  "JWT_SECRET",
  "vitest-only-test-secret-not-for-production",
);

let changePassword: typeof import("../../src/controllers/auth.controller").changePassword;

function createMocks(
  userId: number | undefined,
  body: unknown,
) {
  const req = {
    user: userId === undefined ? undefined : { id: userId },
    body,
  } as any;

  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  } as unknown as Response;

  return { req, res };
}

beforeAll(async () => {
  const controller = await import(
    "../../src/controllers/auth.controller"
  );

  changePassword = controller.changePassword;
});

describe("changePassword", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConnect.mockResolvedValue({
      query: mockClientQuery,
      release: mockRelease,
    });
  });

  it("rejects an unauthenticated request", async () => {
    const { req, res } = createMocks(undefined, {
      currentPassword: "old-password",
      newPassword: "new-password-123",
      confirmPassword: "new-password-123",
    });

    await changePassword(req, res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects missing password fields", async () => {
    const { req, res } = createMocks(1, {
      currentPassword: "old-password",
    });

    await changePassword(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects mismatched confirmation", async () => {
    const { req, res } = createMocks(1, {
      currentPassword: "old-password",
      newPassword: "new-password-123",
      confirmPassword: "different-password",
    });

    await changePassword(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a new password shorter than eight characters", async () => {
    const { req, res } = createMocks(1, {
      currentPassword: "old-password",
      newPassword: "short",
      confirmPassword: "short",
    });

    await changePassword(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a new password identical to the current password", async () => {
    const { req, res } = createMocks(1, {
      currentPassword: "same-password",
      newPassword: "same-password",
      confirmPassword: "same-password",
    });

    await changePassword(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("returns 404 when the user does not exist", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const { req, res } = createMocks(1, {
      currentPassword: "old-password",
      newPassword: "new-password-123",
      confirmPassword: "new-password-123",
    });

    await changePassword(req, res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(mockCompare).not.toHaveBeenCalled();
  });

  it("rejects an incorrect current password", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ password_hash: "existing-hash" }],
    });
    mockCompare.mockResolvedValueOnce(false);

    const { req, res } = createMocks(1, {
      currentPassword: "wrong-password",
      newPassword: "new-password-123",
      confirmPassword: "new-password-123",
    });

    await changePassword(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Current password is incorrect",
    });
    expect(mockQuery).toHaveBeenCalledOnce();
  });

  it("changes the password, increments token_version, and writes PASSWORD_CHANGE audit in one transaction", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ password_hash: "existing-hash" }],
    });
    mockCompare.mockResolvedValueOnce(true);
    mockHash.mockResolvedValueOnce("new-hash");

    mockClientQuery
      .mockResolvedValueOnce({ command: "BEGIN" })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 })
      .mockResolvedValueOnce({ command: "COMMIT" });

    const { req, res } = createMocks(1, {
      currentPassword: "old-password",
      newPassword: "new-password-123",
      confirmPassword: "new-password-123",
    });

    await changePassword(req, res);

    expect(mockCompare).toHaveBeenCalledWith(
      "old-password",
      "existing-hash",
    );
    expect(mockHash).toHaveBeenCalledWith(
      "new-password-123",
      10,
    );

    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockClientQuery).toHaveBeenNthCalledWith(1, "BEGIN");
    expect(mockClientQuery.mock.calls[1][0]).toContain(
      "token_version = token_version + 1",
    );
    expect(mockClientQuery.mock.calls[1][1]).toEqual([
      "new-hash",
      1,
    ]);
    expect(mockClientQuery.mock.calls[2][0]).toContain("INSERT INTO audit_logs");
    expect(mockClientQuery.mock.calls[2][1]).toEqual([
      1,
      "PASSWORD_CHANGE",
      "AUTH",
      1,
      JSON.stringify({ event: "self_password_change" }),
    ]);
    expect(mockClientQuery).toHaveBeenNthCalledWith(4, "COMMIT");
    expect(mockRelease).toHaveBeenCalledTimes(1);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      message: "Password changed successfully",
    });
  });

  it("returns 500 when the database query fails", async () => {
    mockQuery.mockRejectedValueOnce(
      new Error("Simulated database failure"),
    );

    const { req, res } = createMocks(1, {
      currentPassword: "old-password",
      newPassword: "new-password-123",
      confirmPassword: "new-password-123",
    });

    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    try {
      await changePassword(req, res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Failed to change password",
      });
    } finally {
      consoleError.mockRestore();
    }
  });
});
