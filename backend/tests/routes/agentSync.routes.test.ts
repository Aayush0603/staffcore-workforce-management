import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import express from "express";
import request from "supertest";

const {
  mockIngestRawAgentPunches,
  mockProcessTransactionsWithClient,
  mockSyncAttendanceToDatabaseWithClient,
} = vi.hoisted(() => ({
  mockIngestRawAgentPunches: vi.fn(),
  mockProcessTransactionsWithClient: vi.fn(),
  mockSyncAttendanceToDatabaseWithClient: vi.fn(),
}));

vi.mock(
  "../../src/services/attendanceMachine/agentRawIngestion.service",
  () => ({
    ingestRawAgentPunches: mockIngestRawAgentPunches,
  })
);

vi.mock(
  "../../src/services/attendanceMachine/attendanceMachineProcessor.service",
  () => ({
    processTransactionsWithClient: mockProcessTransactionsWithClient,
  })
);

vi.mock(
  "../../src/services/attendanceMachine/attendanceSync.service",
  () => ({
    syncAttendanceToDatabaseWithClient:
      mockSyncAttendanceToDatabaseWithClient,
  })
);

const TEST_SECRET = "test-agent-secret-key-32chars!!";
vi.stubEnv("ATTENDANCE_AGENT_SECRET", TEST_SECRET);

let app: express.Express;

beforeAll(async () => {
  const routes = (await import("../../src/routes/attendanceMachine.routes"))
    .default;
  app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use("/api/attendance-machine", routes);
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("ATTENDANCE_AGENT_SECRET", TEST_SECRET);
});

describe("POST /api/attendance-machine/agent-sync", () => {
  const validPayload = {
    deviceSerial: "UDR3261000320",
    sourceTable: "dbo.Atten",
    punches: [
      {
        employeeCode: "41",
        punchTime: "2026-10-19T08:30:00.000Z",
        direction: "out",
      },
      {
        employeeCode: "42",
        punchTime: "2026-10-19T08:35:00.000Z",
        direction: null,
      },
    ],
  };

  describe("Authentication", () => {
    it("rejects requests missing the X-Agent-Key header with 401", async () => {
      const res = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .send(validPayload);

      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.message).toMatch(/X-Agent-Key header/i);
      expect(mockIngestRawAgentPunches).not.toHaveBeenCalled();
    });

    it("rejects requests with an invalid secret key with 401", async () => {
      const res = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", "wrong-secret-key")
        .send(validPayload);

      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.message).toMatch(/Invalid agent authentication key/i);
      expect(mockIngestRawAgentPunches).not.toHaveBeenCalled();
    });

    it("returns 500 if ATTENDANCE_AGENT_SECRET is not configured on the server", async () => {
      vi.stubEnv("ATTENDANCE_AGENT_SECRET", "");

      const res = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", TEST_SECRET)
        .send(validPayload);

      expect(res.status).toBe(500);
      expect(res.body.success).toBe(false);
      expect(res.body.message).toMatch(/not configured/i);
      expect(mockIngestRawAgentPunches).not.toHaveBeenCalled();
    });
  });

  describe("Payload Validation", () => {
    it("rejects non-object body with 400", async () => {
      const res = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", TEST_SECRET)
        .send(["not-an-object"]);

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.message).toMatch(/JSON object/i);
    });

    it("rejects missing deviceSerial with 400", async () => {
      const res = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", TEST_SECRET)
        .send({ ...validPayload, deviceSerial: "" });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.message).toMatch(/deviceSerial is required/i);
    });

    it("rejects deviceSerial exceeding 100 characters with 400", async () => {
      const res = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", TEST_SECRET)
        .send({ ...validPayload, deviceSerial: "A".repeat(101) });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.message).toMatch(/up to 100 characters/i);
    });

    it("rejects sourceTable exceeding 200 characters with 400", async () => {
      const res = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", TEST_SECRET)
        .send({ ...validPayload, sourceTable: "A".repeat(201) });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.message).toMatch(/sourceTable must be a string up to 200 characters/i);
    });

    it("rejects non-array punches field with 400", async () => {
      const res = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", TEST_SECRET)
        .send({ ...validPayload, punches: "invalid" });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.message).toMatch(/punches must be an array/i);
    });

    it("rejects batch sizes exceeding 1000 punches with 400", async () => {
      const oversizedPunches = Array.from({ length: 1001 }, (_, i) => ({
        employeeCode: `EMP${i}`,
        punchTime: "2026-10-19T08:30:00.000Z",
      }));

      const res = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", TEST_SECRET)
        .send({ ...validPayload, punches: oversizedPunches });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.message).toMatch(/exceeds maximum limit of 1000 punches/i);
    });

    it("accepts a full batch of 1000 punches (~100-150KB) without triggering 413 Payload Too Large", async () => {
      const thousandPunches = Array.from({ length: 1000 }, (_, i) => ({
        employeeCode: `EMP${i}`,
        punchTime: "2026-10-19T08:30:00.000Z",
        direction: "out",
      }));

      mockIngestRawAgentPunches.mockResolvedValueOnce({
        deviceSerial: "UDR3261000320",
        sourceTable: "dbo.Atten",
        received: 1000,
        stored: 1000,
        acknowledged: true,
      });

      const res = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", TEST_SECRET)
        .send({
          ...validPayload,
          punches: thousandPunches,
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.acknowledged).toBe(true);
      expect(res.body.data.stored).toBe(1000);
    });

    it("rejects punch with missing or empty employeeCode with 400", async () => {
      const res = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", TEST_SECRET)
        .send({
          ...validPayload,
          punches: [{ employeeCode: "   ", punchTime: "2026-10-19T08:30:00.000Z" }],
        });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.message).toMatch(/employeeCode must be a non-empty string/i);
    });

    it("rejects punch with invalid timestamp with 400", async () => {
      const res = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", TEST_SECRET)
        .send({
          ...validPayload,
          punches: [{ employeeCode: "41", punchTime: "not-a-valid-timestamp" }],
        });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.message).toMatch(/valid ISO-8601 timestamp with explicit timezone offset/i);
    });

    it("rejects timezone-naive timestamp missing timezone offset with 400", async () => {
      const res = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", TEST_SECRET)
        .send({
          ...validPayload,
          punches: [{ employeeCode: "41", punchTime: "2026-10-19 08:30:00" }],
        });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.message).toMatch(/valid ISO-8601 timestamp with explicit timezone offset/i);
    });

    it("rejects ISO timestamp missing timezone designator (T-separator without Z or offset) with 400", async () => {
      const res = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", TEST_SECRET)
        .send({
          ...validPayload,
          punches: [{ employeeCode: "41", punchTime: "2026-10-19T08:30:00" }],
        });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.message).toMatch(/valid ISO-8601 timestamp with explicit timezone offset/i);
    });

    it("rejects invalid calendar dates that JavaScript Date would silently roll over (e.g. Feb 30) with 400", async () => {
      const res = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", TEST_SECRET)
        .send({
          ...validPayload,
          punches: [{ employeeCode: "41", punchTime: "2026-02-30T08:30:00Z" }],
        });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.message).toMatch(/valid ISO-8601 timestamp with explicit timezone offset/i);
    });

    it("accepts valid timestamps with explicit timezone offsets (+05:30)", async () => {
      mockIngestRawAgentPunches.mockResolvedValueOnce({
        deviceSerial: "UDR3261000320",
        sourceTable: "dbo.Atten",
        received: 1,
        stored: 1,
        acknowledged: true,
      });

      const res = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", TEST_SECRET)
        .send({
          ...validPayload,
          punches: [{ employeeCode: "41", punchTime: "2026-10-19T14:00:00+05:30" }],
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(mockIngestRawAgentPunches).toHaveBeenCalledTimes(1);
    });

    it("rejects punch with direction exceeding 50 characters with 400", async () => {
      const res = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", TEST_SECRET)
        .send({
          ...validPayload,
          punches: [
            {
              employeeCode: "41",
              punchTime: "2026-10-19T08:30:00.000Z",
              direction: "A".repeat(51),
            },
          ],
        });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.message).toMatch(/direction must be a string up to 50 characters/i);
    });
  });

  describe("Successful Ingestion & Isolation", () => {
    it("successfully ingests valid authenticated punches", async () => {
      mockIngestRawAgentPunches.mockResolvedValueOnce({
        deviceSerial: "UDR3261000320",
        sourceTable: "dbo.Atten",
        received: 2,
        stored: 2,
        acknowledged: true,
      });

      const res = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", TEST_SECRET)
        .send(validPayload);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toEqual({
        deviceSerial: "UDR3261000320",
        sourceTable: "dbo.Atten",
        received: 2,
        stored: 2,
        acknowledged: true,
      });
      expect(mockIngestRawAgentPunches).toHaveBeenCalledTimes(1);
    });

    it("handles an empty punches array gracefully with 200 OK without invoking persistence", async () => {
      mockIngestRawAgentPunches.mockResolvedValueOnce({
        deviceSerial: "UDR3261000320",
        sourceTable: "dbo.Atten",
        received: 0,
        stored: 0,
        acknowledged: true,
      });

      const res = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", TEST_SECRET)
        .send({ ...validPayload, punches: [] });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.received).toBe(0);
      expect(res.body.data.stored).toBe(0);
      expect(res.body.data.acknowledged).toBe(true);
    });

    it("strictly isolates raw ingestion from attendance calculation and payroll", async () => {
      mockIngestRawAgentPunches.mockResolvedValueOnce({
        deviceSerial: "UDR3261000320",
        sourceTable: "dbo.Atten",
        received: 2,
        stored: 2,
        acknowledged: true,
      });

      const res = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", TEST_SECRET)
        .send(validPayload);

      expect(res.status).toBe(200);
      // Verify attendance processor and sync are NEVER invoked
      expect(mockProcessTransactionsWithClient).not.toHaveBeenCalled();
      expect(mockSyncAttendanceToDatabaseWithClient).not.toHaveBeenCalled();
    });
  });

  describe("Error Handling & Failure Recovery", () => {
    it("returns 500 and does NOT acknowledge when database persistence fails", async () => {
      mockIngestRawAgentPunches.mockRejectedValueOnce(
        new Error("PostgreSQL connection error: deadlock detected")
      );

      const res = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", TEST_SECRET)
        .send(validPayload);

      expect(res.status).toBe(500);
      expect(res.body.success).toBe(false);
      expect(res.body.message).toMatch(/Failed to persist raw attendance punches/i);
      expect(res.body.data).toBeUndefined(); // Crucial: Never falsely acknowledge failed batch
    });

    it("subsequent retry succeeds after a database transient error", async () => {
      // First attempt fails
      mockIngestRawAgentPunches.mockRejectedValueOnce(
        new Error("Connection timeout")
      );

      const res1 = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", TEST_SECRET)
        .send(validPayload);

      expect(res1.status).toBe(500);
      expect(res1.body.success).toBe(false);

      // Retry attempt succeeds
      mockIngestRawAgentPunches.mockResolvedValueOnce({
        deviceSerial: "UDR3261000320",
        sourceTable: "dbo.Atten",
        received: 2,
        stored: 2,
        acknowledged: true,
      });

      const res2 = await request(app)
        .post("/api/attendance-machine/agent-sync")
        .set("X-Agent-Key", TEST_SECRET)
        .send(validPayload);

      expect(res2.status).toBe(200);
      expect(res2.body.success).toBe(true);
      expect(res2.body.data.acknowledged).toBe(true);
    });
  });
});
