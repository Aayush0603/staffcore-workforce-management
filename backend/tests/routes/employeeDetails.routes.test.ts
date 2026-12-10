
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

const {
  mockQuery,
  mockCreatePersonalDetails,
  mockGetPersonalDetails,
  mockUpdatePersonalDetails,
  mockCreateAddress,
  mockGetAddress,
  mockUpdateAddress,
  mockCreateEmploymentDetails,
  mockGetEmploymentDetails,
  mockUpdateEmploymentDetails,
  mockCreateBankDetails,
  mockGetBankDetails,
  mockUpdateBankDetails,
} = vi.hoisted(() => {
  const handler = (name: string) =>
    vi.fn(
      (
        _req: unknown,
        res: {
          status: (code: number) => {
            json: (body: unknown) => void;
          };
        },
      ) => {
        res.status(200).json({
          success: true,
          handler: name,
        });
      },
    );

  return {
    mockQuery: vi.fn(),
    mockCreatePersonalDetails: handler("createPersonalDetails"),
    mockGetPersonalDetails: handler("getPersonalDetails"),
    mockUpdatePersonalDetails: handler("updatePersonalDetails"),
    mockCreateAddress: handler("createAddress"),
    mockGetAddress: handler("getAddress"),
    mockUpdateAddress: handler("updateAddress"),
    mockCreateEmploymentDetails: handler("createEmploymentDetails"),
    mockGetEmploymentDetails: handler("getEmploymentDetails"),
    mockUpdateEmploymentDetails: handler("updateEmploymentDetails"),
    mockCreateBankDetails: handler("createBankDetails"),
    mockGetBankDetails: handler("getBankDetails"),
    mockUpdateBankDetails: handler("updateBankDetails"),
  };
});

vi.mock("../../src/config/db", () => ({
  default: { query: mockQuery },
}));

vi.mock("../../src/controllers/employeePersonalController", () => ({
  createPersonalDetails: mockCreatePersonalDetails,
  getPersonalDetails: mockGetPersonalDetails,
  updatePersonalDetails: mockUpdatePersonalDetails,
}));

vi.mock("../../src/controllers/employeeAddressController", () => ({
  createAddress: mockCreateAddress,
  getAddress: mockGetAddress,
  updateAddress: mockUpdateAddress,
}));

vi.mock("../../src/controllers/employeeEmploymentController", () => ({
  createEmploymentDetails: mockCreateEmploymentDetails,
  getEmploymentDetails: mockGetEmploymentDetails,
  updateEmploymentDetails: mockUpdateEmploymentDetails,
}));

vi.mock("../../src/controllers/employeeBankController", () => ({
  createBankDetails: mockCreateBankDetails,
  getBankDetails: mockGetBankDetails,
  updateBankDetails: mockUpdateBankDetails,
}));

vi.stubEnv(
  "JWT_SECRET",
  "vitest-only-test-secret-not-for-production",
);

let app: express.Express;

beforeAll(async () => {
  const [
    personalRoutes,
    addressRoutes,
    employmentRoutes,
    bankRoutes,
  ] = await Promise.all([
    import("../../src/routes/employeePersonalRoutes"),
    import("../../src/routes/employeeAddressRoutes"),
    import("../../src/routes/employeeEmploymentRoutes"),
    import("../../src/routes/employeeBankRoutes"),
  ]);

  app = express();
  app.use(express.json());

  app.use("/api/employees", personalRoutes.default);
  app.use("/api/employees", addressRoutes.default);
  app.use("/api/employees", employmentRoutes.default);
  app.use("/api/employees", bankRoutes.default);
});

beforeEach(() => {
  vi.clearAllMocks();

  mockQuery.mockResolvedValue({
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
  });
});

afterAll(() => {
  vi.unstubAllEnvs();
});

function makeToken(): string {
  return jwt.sign(
    { id: 1, token_version: 0 },
    process.env.JWT_SECRET!,
    { expiresIn: "5m" },
  );
}

const endpoints = [
  {
    name: "create personal details",
    method: "post" as const,
    path: "/api/employees/7/personal-details",
    handler: mockCreatePersonalDetails,
  },
  {
    name: "read personal details",
    method: "get" as const,
    path: "/api/employees/7/personal-details",
    handler: mockGetPersonalDetails,
  },
  {
    name: "update personal details",
    method: "put" as const,
    path: "/api/employees/7/personal-details",
    handler: mockUpdatePersonalDetails,
  },
  {
    name: "create address",
    method: "post" as const,
    path: "/api/employees/7/address",
    handler: mockCreateAddress,
  },
  {
    name: "read address",
    method: "get" as const,
    path: "/api/employees/7/address",
    handler: mockGetAddress,
  },
  {
    name: "update address",
    method: "put" as const,
    path: "/api/employees/7/address",
    handler: mockUpdateAddress,
  },
  {
    name: "create employment details",
    method: "post" as const,
    path: "/api/employees/7/employment-details",
    handler: mockCreateEmploymentDetails,
  },
  {
    name: "read employment details",
    method: "get" as const,
    path: "/api/employees/7/employment-details",
    handler: mockGetEmploymentDetails,
  },
  {
    name: "update employment details",
    method: "put" as const,
    path: "/api/employees/7/employment-details",
    handler: mockUpdateEmploymentDetails,
  },
  {
    name: "create bank details",
    method: "post" as const,
    path: "/api/employees/7/bank-details",
    handler: mockCreateBankDetails,
  },
  {
    name: "read bank details",
    method: "get" as const,
    path: "/api/employees/7/bank-details",
    handler: mockGetBankDetails,
  },
  {
    name: "update bank details",
    method: "put" as const,
    path: "/api/employees/7/bank-details",
    handler: mockUpdateBankDetails,
  },
];

describe("Employee detail route authorization", () => {
  it.each(endpoints)(
    "rejects unauthenticated requests to $name",
    async ({ method, path, handler }) => {
      const response = await request(app)[method](path);

      expect(response.status).toBe(401);
      expect(handler).not.toHaveBeenCalled();
    },
  );

  it.each(endpoints)(
    "rejects authenticated STAFF requests to $name",
    async ({ method, path, handler }) => {
      mockQuery.mockResolvedValue({
        rows: [
          {
            id: 1,
            username: "staff-user",
            role: "STAFF",
            employee_id: 7,
            is_active: true,
            token_version: 0,
          },
        ],
      });

      const response = await request(app)
        [method](path)
        .set("Authorization", `Bearer ${makeToken()}`);

      expect(response.status).toBe(403);
      expect(handler).not.toHaveBeenCalled();
    },
  );

  it.each(endpoints)(
    "allows ADMIN through to $name",
    async ({ method, path, handler }) => {
      const response = await request(app)
        [method](path)
        .set("Authorization", `Bearer ${makeToken()}`);

      expect(response.status).toBe(200);
      expect(handler).toHaveBeenCalledOnce();
    },
  );
});
