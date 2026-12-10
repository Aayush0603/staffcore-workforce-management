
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

let updateUserStatus: typeof import(
  "../../src/controllers/user.controller"
).updateUserStatus;

function createMocks(
  userId: string,
  isActive: boolean,
  adminId = 1,
) {
  const req = {
    params: { id: userId },
    body: { is_active: isActive },
    user: { id: adminId, role: "ADMIN" },
  } as any;

  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  } as unknown as Response;

  return { req, res };
}

beforeAll(async () => {
  updateUserStatus = (
    await import("../../src/controllers/user.controller")
  ).updateUserStatus;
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
        sql.includes("FROM users") &&
        sql.includes("FOR UPDATE")
      ) {
        return {
          rows: [{
            id: 2,
            username: "test-admin",
            role: "ADMIN",
            is_active: true,
          }],
        };
      }

      if (sql.includes("SELECT COUNT(*)")) {
        return {
          rows: [{ count: "2" }],
        };
      }

      if (sql.includes("UPDATE users")) {
        return {
          rows: [{
            id: 2,
            username: "test-admin",
            role: "ADMIN",
            employee_id: null,
            is_active: false,
            created_at: "2026-01-01T00:00:00.000Z",
          }],
          rowCount: 1,
        };
      }

      return { rows: [], rowCount: 0 };
    },
  );
});

describe("updateUserStatus", () => {
  it("updates status, increments token_version, audits and commits", async () => {
    const { req, res } = createMocks("2", false);

    await updateUserStatus(req, res);

    const updateCall = mockClientQuery.mock.calls.find(
      ([sql]) =>
        typeof sql === "string" &&
        sql.includes("UPDATE users"),
    );

    expect(updateCall).toBeDefined();
    expect(updateCall![0]).toContain(
      "token_version = token_version + 1",
    );
    expect(updateCall![1]).toEqual([false, 2]);

    const auditCallIndex =
      mockClientQuery.mock.calls.findIndex(
        ([sql]) =>
          typeof sql === "string" &&
          sql.includes("INSERT INTO audit_logs"),
      );

    const commitCallIndex =
      mockClientQuery.mock.calls.findIndex(
        ([sql]) => sql === "COMMIT",
      );

    expect(auditCallIndex).toBeGreaterThan(-1);
    expect(commitCallIndex).toBeGreaterThan(auditCallIndex);

    expect(mockClientQuery).toHaveBeenCalledWith(
      "COMMIT",
    );
    expect(mockClientQuery).not.toHaveBeenCalledWith(
      "ROLLBACK",
    );

    expect(mockCreateAuditLog).not.toHaveBeenCalled();
    expect(mockRelease).toHaveBeenCalledOnce();
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it("does not update or audit when status is already active", async () => {
    mockClientQuery.mockImplementation(
      async (sql: string) => {
        if (
          sql.includes("FROM users") &&
          sql.includes("FOR UPDATE")
        ) {
          return {
            rows: [{
              id: 2,
              username: "test-admin",
              role: "ADMIN",
              is_active: true,
            }],
          };
        }

        return { rows: [], rowCount: 0 };
      },
    );

    const { req, res } = createMocks("2", true);

    await updateUserStatus(req, res);

    expect(
      mockClientQuery.mock.calls.some(
        ([sql]) =>
          typeof sql === "string" &&
          sql.includes("UPDATE users"),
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
    expect(mockClientQuery).not.toHaveBeenCalledWith(
      "COMMIT",
    );

    expect(res.status).toHaveBeenCalledWith(200);
    expect(mockRelease).toHaveBeenCalledOnce();
  });

  it("protects the last active administrator", async () => {
    mockClientQuery.mockImplementation(
      async (sql: string) => {
        if (
          sql.includes("FROM users") &&
          sql.includes("FOR UPDATE")
        ) {
          return {
            rows: [{
              id: 2,
              username: "last-admin",
              role: "ADMIN",
              is_active: true,
            }],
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

    const { req, res } = createMocks("2", false);

    await updateUserStatus(req, res);

    expect(
      mockClientQuery.mock.calls.some(
        ([sql]) =>
          typeof sql === "string" &&
          sql.includes("UPDATE users"),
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
    expect(mockClientQuery).not.toHaveBeenCalledWith(
      "COMMIT",
    );

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockRelease).toHaveBeenCalledOnce();
  });

  it("rolls back the status update when audit insertion fails", async () => {
    mockClientQuery.mockImplementation(
      async (sql: string) => {
        if (
          sql.includes("FROM users") &&
          sql.includes("FOR UPDATE")
        ) {
          return {
            rows: [{
              id: 2,
              username: "test-admin",
              role: "ADMIN",
              is_active: true,
            }],
          };
        }

        if (sql.includes("SELECT COUNT(*)")) {
          return {
            rows: [{ count: "2" }],
          };
        }

        if (sql.includes("UPDATE users")) {
          return {
            rows: [{
              id: 2,
              username: "test-admin",
              role: "ADMIN",
              employee_id: null,
              is_active: false,
              created_at: "2026-01-01T00:00:00.000Z",
            }],
            rowCount: 1,
          };
        }

        if (sql.includes("INSERT INTO audit_logs")) {
          throw new Error(
            "Simulated audit insertion failure",
          );
        }

        return { rows: [], rowCount: 0 };
      },
    );

    const { req, res } = createMocks("2", false);

    await updateUserStatus(req, res);

    expect(
      mockClientQuery.mock.calls.some(
        ([sql]) =>
          typeof sql === "string" &&
          sql.includes("UPDATE users"),
      ),
    ).toBe(true);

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

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Failed to update user status",
    });

    expect(mockCreateAuditLog).not.toHaveBeenCalled();
    expect(mockRelease).toHaveBeenCalledOnce();
  });
});
