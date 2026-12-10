
import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Response } from "express";
import type { PoolClient } from "pg";

const {
  mockPoolQuery,
  mockConnect,
  mockClientQuery,
  mockRelease,
  mockHash,
} = vi.hoisted(() => ({
  mockPoolQuery: vi.fn(),
  mockConnect: vi.fn(),
  mockClientQuery: vi.fn(),
  mockRelease: vi.fn(),
  mockHash: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    query: mockPoolQuery,
    connect: mockConnect,
  },
}));

vi.mock("bcryptjs", () => ({
  default: {
    hash: mockHash,
    compare: vi.fn(),
  },
}));

let resetUserPassword: typeof import(
  "../../src/controllers/user.controller"
).resetUserPassword;

function createMocks(
  userId: string,
  body: unknown,
  adminId = 1,
) {
  const req = {
    params: { id: userId },
    body,
    user: { id: adminId, role: "ADMIN" },
  } as any;

  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  } as unknown as Response;

  return { req, res };
}

beforeAll(async () => {
  const controller = await import(
    "../../src/controllers/user.controller"
  );

  resetUserPassword = controller.resetUserPassword;
});

describe("resetUserPassword transactional audit logging", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mockHash.mockResolvedValue("new-password-hash");

    mockClientQuery.mockImplementation(
      async (sql: string) => {
        if (sql.includes("SELECT id, username")) {
          return {
            rows: [{ id: 2, username: "test-user" }],
          };
        }

        return { rows: [], rowCount: 1 };
      },
    );

    mockConnect.mockResolvedValue({
      query: mockClientQuery,
      release: mockRelease,
    } as unknown as PoolClient);
  });

  it("rejects an invalid user ID", async () => {
    const { req, res } = createMocks("0", {
      newPassword: "new-password-123",
      confirmPassword: "new-password-123",
    });

    await resetUserPassword(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockConnect).not.toHaveBeenCalled();
  });

  it("rejects missing password fields", async () => {
    const { req, res } = createMocks("2", {
      newPassword: "new-password-123",
    });

    await resetUserPassword(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockConnect).not.toHaveBeenCalled();
  });

  it("rejects mismatched password confirmation", async () => {
    const { req, res } = createMocks("2", {
      newPassword: "new-password-123",
      confirmPassword: "different-password",
    });

    await resetUserPassword(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockConnect).not.toHaveBeenCalled();
  });

  it("rejects a password shorter than eight characters", async () => {
    const { req, res } = createMocks("2", {
      newPassword: "short",
      confirmPassword: "short",
    });

    await resetUserPassword(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockConnect).not.toHaveBeenCalled();
  });


it("returns 404 when the target user does not exist", async () => {
  mockClientQuery.mockImplementation(
    async (sql: string) => {
      if (sql.trim() === "BEGIN") {
        return { rows: [] };
      }

      if (sql.includes("SELECT id, username")) {
        return { rows: [] };
      }

      return { rows: [] };
    },
  );

  const { req, res } = createMocks("2", {
    newPassword: "new-password-123",
    confirmPassword: "new-password-123",
  });

  await resetUserPassword(req, res);

  const statements = mockClientQuery.mock.calls.map(
    ([sql]) => String(sql).trim(),
  );

  expect(statements).toContain("BEGIN");
  expect(statements).toContain("ROLLBACK");
  expect(statements).not.toContain("COMMIT");

  expect(res.status).toHaveBeenCalledWith(404);
  expect(mockHash).not.toHaveBeenCalled();
  expect(mockRelease).toHaveBeenCalledTimes(1);
});


  it("resets the password, increments token_version, and commits the audit record", async () => {
    const { req, res } = createMocks("2", {
      newPassword: "new-password-123",
      confirmPassword: "new-password-123",
    });

    await resetUserPassword(req, res);

    const statements = mockClientQuery.mock.calls.map(
      ([sql]) => String(sql).trim(),
    );

    expect(statements[0]).toBe("BEGIN");

    const updateCall = mockClientQuery.mock.calls.find(
      ([sql]) => String(sql).includes("UPDATE users"),
    );

    expect(updateCall).toBeDefined();
    expect(String(updateCall?.[0])).toContain(
      "token_version = token_version + 1",
    );
    expect(updateCall?.[1]).toEqual([
      "new-password-hash",
      2,
    ]);

    expect(
      statements.some((sql) =>
        sql.includes("INSERT INTO audit_logs"),
      ),
    ).toBe(true);

    expect(statements.at(-1)).toBe("COMMIT");
    expect(statements).not.toContain("ROLLBACK");

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      message: "Password reset successfully",
    });
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it("rolls back the password reset when audit insertion fails", async () => {
    mockClientQuery.mockImplementation(
      async (sql: string) => {
        if (sql.includes("SELECT id, username")) {
          return {
            rows: [{ id: 2, username: "test-user" }],
          };
        }

        if (sql.includes("INSERT INTO audit_logs")) {
          throw new Error("Simulated audit insert failure");
        }

        return { rows: [], rowCount: 1 };
      },
    );

    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    try {
      const { req, res } = createMocks("2", {
        newPassword: "new-password-123",
        confirmPassword: "new-password-123",
      });

      await resetUserPassword(req, res);

      const statements = mockClientQuery.mock.calls.map(
        ([sql]) => String(sql).trim(),
      );

      expect(statements).toContain("ROLLBACK");
      expect(statements).not.toContain("COMMIT");
      expect(res.status).toHaveBeenCalledWith(500);
      expect(mockRelease).toHaveBeenCalledTimes(1);
    } finally {
      consoleError.mockRestore();
    }
  });

  it("returns 500 and releases the connection when a database query fails", async () => {
    mockClientQuery.mockRejectedValueOnce(
      new Error("Simulated database failure"),
    );

    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    try {
      const { req, res } = createMocks("2", {
        newPassword: "new-password-123",
        confirmPassword: "new-password-123",
      });

      await resetUserPassword(req, res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Failed to reset user password",
      });
      expect(mockRelease).toHaveBeenCalledTimes(1);
    } finally {
      consoleError.mockRestore();
    }
  });
});
