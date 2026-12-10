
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

let createUser: typeof import(
  "../../src/controllers/user.controller"
).createUser;

function createMocks(
  body: unknown,
  adminId = 1,
) {
  const req = {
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

  createUser = controller.createUser;
});

describe("createUser transactional audit logging", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mockPoolQuery.mockResolvedValue({ rows: [] });
    mockHash.mockResolvedValue("hashed-password");

    mockClientQuery.mockImplementation(
      async (sql: string) => {
        if (sql.includes("INSERT INTO users")) {
          return {
            rows: [
              {
                id: 2,
                username: "new-user",
                role: "ADMIN",
                employee_id: null,
                is_active: true,
                created_at: "2026-10-16T00:00:00.000Z",
              },
            ],
          };
        }

        return { rows: [] };
      },
    );

    mockConnect.mockResolvedValue({
      query: mockClientQuery,
      release: mockRelease,
    } as unknown as PoolClient);
  });

  it("creates the account and audit record in one transaction", async () => {
    const { req, res } = createMocks({
      username: "new-user",
      password: "password123",
    });

    await createUser(req, res);

    const statements = mockClientQuery.mock.calls.map(
      ([sql]) => String(sql).trim(),
    );

    expect(statements[0]).toBe("BEGIN");

    expect(
      statements.some((sql) =>
        sql.includes("INSERT INTO users"),
      ),
    ).toBe(true);

    expect(
      statements.some((sql) =>
        sql.includes("INSERT INTO audit_logs"),
      ),
    ).toBe(true);

    expect(statements.at(-1)).toBe("COMMIT");

    expect(
      statements.findIndex((sql) =>
        sql.includes("INSERT INTO users"),
      ),
    ).toBeLessThan(
      statements.findIndex((sql) =>
        sql.includes("INSERT INTO audit_logs"),
      ),
    );

    expect(res.status).toHaveBeenCalledWith(201);
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it("rolls back account creation if audit insertion fails", async () => {
    mockClientQuery.mockImplementation(
      async (sql: string) => {
        if (sql.includes("INSERT INTO users")) {
          return {
            rows: [
              {
                id: 2,
                username: "new-user",
                role: "ADMIN",
                employee_id: null,
                is_active: true,
                created_at: "2026-10-16T00:00:00.000Z",
              },
            ],
          };
        }

        if (sql.includes("INSERT INTO audit_logs")) {
          throw new Error("Simulated audit insert failure");
        }

        return { rows: [] };
      },
    );

    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    try {
      const { req, res } = createMocks({
        username: "new-user",
        password: "password123",
      });

      await createUser(req, res);

      const statements = mockClientQuery.mock.calls.map(
        ([sql]) => String(sql).trim(),
      );

      expect(statements).toContain("BEGIN");
      expect(
        statements.some((sql) =>
          sql.includes("INSERT INTO users"),
        ),
      ).toBe(true);
      expect(
        statements.some((sql) =>
          sql.includes("INSERT INTO audit_logs"),
        ),
      ).toBe(true);
      expect(statements).toContain("ROLLBACK");
      expect(statements).not.toContain("COMMIT");

      expect(res.status).toHaveBeenCalledWith(500);
      expect(mockRelease).toHaveBeenCalledTimes(1);
    } finally {
      consoleError.mockRestore();
    }
  });

  it("rejects duplicate usernames before opening a transaction", async () => {
    mockPoolQuery.mockResolvedValueOnce({
      rows: [{ id: 5 }],
    });

    const { req, res } = createMocks({
      username: "existing-user",
      password: "password123",
    });

    await createUser(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockConnect).not.toHaveBeenCalled();
    expect(mockClientQuery).not.toHaveBeenCalled();
    expect(mockRelease).not.toHaveBeenCalled();
  });
});
