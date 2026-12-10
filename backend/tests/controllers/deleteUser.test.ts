
import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Response } from "express";

const {
  mockConnect,
  mockClientQuery,
  mockRelease,
  mockCreateAuditLog,
} = vi.hoisted(() => ({
  mockConnect: vi.fn(),
  mockClientQuery: vi.fn(),
  mockRelease: vi.fn(),
  mockCreateAuditLog: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    connect: mockConnect,
  },
}));

let deleteUser: typeof import(
  "../../src/controllers/user.controller"
).deleteUser;

function createMocks(
  userId: string,
  adminId = 1,
) {
  const req = {
    params: { id: userId },
    body: {},
    user: { id: adminId, role: "ADMIN" },
  } as any;

  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  } as unknown as Response;

  return { req, res };
}

function mockTargetUser(
  overrides: Partial<{
    id: number;
    username: string;
    role: string;
    is_active: boolean;
  }> = {},
) {
  return {
    id: 2,
    username: "test-user",
    role: "STAFF",
    is_active: true,
    ...overrides,
  };
}

beforeAll(async () => {
  deleteUser = (
    await import("../../src/controllers/user.controller")
  ).deleteUser;
});

beforeEach(() => {
  vi.clearAllMocks();

  mockConnect.mockResolvedValue({
    query: mockClientQuery,
    release: mockRelease,
  });

  mockClientQuery.mockImplementation(
    async (sql: string) => {
      if (
        sql.includes("SELECT id, username, role, is_active") &&
        sql.includes("FOR UPDATE")
      ) {
        return {
          rows: [mockTargetUser()],
        };
      }

      if (sql.includes("SELECT COUNT(*)")) {
        return {
          rows: [{ count: "2" }],
        };
      }

      if (sql.includes("DELETE FROM users")) {
        return {
          rows: [],
          rowCount: 1,
        };
      }

      return {
        rows: [],
        rowCount: 0,
      };
    },
  );
});

describe("deleteUser", () => {
  it("audits and deletes the target user in one transaction", async () => {
    const { req, res } = createMocks("2");

    await deleteUser(req, res);

    const auditIndex = mockClientQuery.mock.calls.findIndex(
      ([sql]) =>
        typeof sql === "string" &&
        sql.includes("INSERT INTO audit_logs"),
    );

    const deleteIndex = mockClientQuery.mock.calls.findIndex(
      ([sql]) =>
        typeof sql === "string" &&
        sql.includes("DELETE FROM users"),
    );

    const commitIndex = mockClientQuery.mock.calls.findIndex(
      ([sql]) => sql === "COMMIT",
    );

    expect(auditIndex).toBeGreaterThan(-1);
    expect(deleteIndex).toBeGreaterThan(auditIndex);
    expect(commitIndex).toBeGreaterThan(deleteIndex);

    const auditCall = mockClientQuery.mock.calls[auditIndex];

    expect(auditCall[1]).toEqual([
      1,
      "DELETE",
      "USERS",
      2,
      'Deleted owner account "test-user"',
    ]);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      message: "User deleted successfully",
    });

    expect(mockClientQuery).not.toHaveBeenCalledWith(
      "ROLLBACK",
    );
    expect(mockCreateAuditLog).not.toHaveBeenCalled();
    expect(mockRelease).toHaveBeenCalledOnce();
  });

  it("rolls back deletion when audit insertion fails", async () => {
    mockClientQuery.mockImplementation(
      async (sql: string) => {
        if (
          sql.includes("SELECT id, username, role, is_active") &&
          sql.includes("FOR UPDATE")
        ) {
          return {
            rows: [mockTargetUser()],
          };
        }

        if (sql.includes("INSERT INTO audit_logs")) {
          throw new Error(
            "Simulated audit insertion failure",
          );
        }

        return {
          rows: [],
          rowCount: 0,
        };
      },
    );

    const { req, res } = createMocks("2");

    await deleteUser(req, res);

    expect(
      mockClientQuery.mock.calls.some(
        ([sql]) =>
          typeof sql === "string" &&
          sql.includes("INSERT INTO audit_logs"),
      ),
    ).toBe(true);

    expect(
      mockClientQuery.mock.calls.some(
        ([sql]) =>
          typeof sql === "string" &&
          sql.includes("DELETE FROM users"),
      ),
    ).toBe(false);

    expect(mockClientQuery).toHaveBeenCalledWith(
      "ROLLBACK",
    );
    expect(mockClientQuery).not.toHaveBeenCalledWith(
      "COMMIT",
    );

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Failed to delete user",
    });

    expect(mockCreateAuditLog).not.toHaveBeenCalled();
    expect(mockRelease).toHaveBeenCalledOnce();
  });

  it("returns 404 when the target user does not exist", async () => {
    mockClientQuery.mockImplementation(
      async (sql: string) => {
        if (
          sql.includes("SELECT id, username, role, is_active") &&
          sql.includes("FOR UPDATE")
        ) {
          return { rows: [] };
        }

        return { rows: [], rowCount: 0 };
      },
    );

    const { req, res } = createMocks("2");

    await deleteUser(req, res);

    expect(mockClientQuery).toHaveBeenCalledWith(
      "ROLLBACK",
    );
    expect(
      mockClientQuery.mock.calls.some(
        ([sql]) =>
          typeof sql === "string" &&
          sql.includes("DELETE FROM users"),
      ),
    ).toBe(false);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(mockRelease).toHaveBeenCalledOnce();
  });

  it("protects the last active administrator", async () => {
    mockClientQuery.mockImplementation(
      async (sql: string) => {
        if (
          sql.includes("SELECT id, username, role, is_active") &&
          sql.includes("FOR UPDATE")
        ) {
          return {
            rows: [
              mockTargetUser({
                role: "ADMIN",
                is_active: true,
              }),
            ],
          };
        }

        if (sql.includes("SELECT COUNT(*)")) {
          return {
            rows: [{ count: "1" }],
          };
        }

        return { rows: [], rowCount: 0 };
      },
    );

    const { req, res } = createMocks("2");

    await deleteUser(req, res);

    expect(
      mockClientQuery.mock.calls.some(
        ([sql]) =>
          typeof sql === "string" &&
          sql.includes("DELETE FROM users"),
      ),
    ).toBe(false);

    expect(
      mockClientQuery.mock.calls.some(
        ([sql]) =>
          typeof sql === "string" &&
          sql.includes("INSERT INTO audit_logs"),
      ),
    ).toBe(false);

    expect(mockClientQuery).toHaveBeenCalledWith(
      "ROLLBACK",
    );
    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockRelease).toHaveBeenCalledOnce();
  });

  it("rejects self-deletion before opening a connection", async () => {
    const { req, res } = createMocks("1", 1);

    await deleteUser(req, res);

    expect(mockConnect).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "You cannot delete your own account",
    });
  });

  it("returns 400 and rolls back when deletion violates a foreign key", async () => {
    mockClientQuery.mockImplementation(
      async (sql: string) => {
        if (
          sql.includes("SELECT id, username, role, is_active") &&
          sql.includes("FOR UPDATE")
        ) {
          return {
            rows: [mockTargetUser()],
          };
        }

        if (sql.includes("DELETE FROM users")) {
          const error = Object.assign(
            new Error("Foreign key violation"),
            { code: "23503" },
          );
          throw error;
        }

        return { rows: [], rowCount: 0 };
      },
    );

    const { req, res } = createMocks("2");

    await deleteUser(req, res);

    expect(
      mockClientQuery.mock.calls.some(
        ([sql]) =>
          typeof sql === "string" &&
          sql.includes("INSERT INTO audit_logs"),
      ),
    ).toBe(true);

    expect(mockClientQuery).toHaveBeenCalledWith(
      "ROLLBACK",
    );
    expect(mockClientQuery).not.toHaveBeenCalledWith(
      "COMMIT",
    );

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message:
        "This user is referenced by existing records and cannot be deleted. Deactivate the account instead.",
    });

    expect(mockRelease).toHaveBeenCalledOnce();
  });
});
