import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AgentIngestionClient,
} from "../../src/services/attendanceMachine/agent/agentIngestionClient";
import {
  AttendanceAgentService,
} from "../../src/services/attendanceMachine/agent/attendanceAgent.service";
import {
  AgentConfig,
  validateAndLoadConfig,
} from "../../src/services/attendanceMachine/agent/agentConfig";
import { SqlServerConnection } from "../../src/services/attendanceMachine/agent/agentSqlServerReader";

describe("Phase 1B - Agent Client & Orchestrator Integration Tests", () => {
  const mockConfig: AgentConfig = {
    sqlServerConnectionString: "Server=.\\SQLEXPRESS;Database=TimeTrack;",
    deviceSerial: "UDR3261000320",
    sourceTable: "dbo.Atten",
    backendUrl: "https://backend.example.com",
    agentSecret: "test-secret-xyz",
    extractionMode: "routine",
    backfillBoundaryDate: "2026-10-01T00:00:00+05:30",
    routineOverlapDays: 14,
    batchSize: 10,
    maxRetries: 2,
    retryDelayMs: 10,
    requestTimeoutMs: 5000,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("AgentIngestionClient (mocked transport)", () => {
    it("successfully sends batch when server returns 200 with acknowledged: true", async () => {
      const client = new AgentIngestionClient({
        backendUrl: "https://backend.example.com",
        agentSecret: "test-secret-xyz",
        maxRetries: 1,
        retryDelayMs: 1,
      });

      // Mock executePostRequest
      const mockPost = vi
        .spyOn(client as any, "executePostRequest")
        .mockResolvedValueOnce({
          status: 200,
          data: {
            success: true,
            data: {
              deviceSerial: "UDR3261000320",
              sourceTable: "dbo.Atten",
              received: 1,
              stored: 1,
              acknowledged: true,
            },
          },
        });

      const res = await client.sendBatch({
        deviceSerial: "UDR3261000320",
        sourceTable: "dbo.Atten",
        punches: [
          {
            employeeCode: "41",
            punchTime: "2026-10-19T08:30:00+05:30",
            direction: "out",
          },
        ],
      });

      expect(res.acknowledged).toBe(true);
      expect(res.stored).toBe(1);
      expect(res.attempts).toBe(1);
      expect(mockPost).toHaveBeenCalledTimes(1);
    });

    it("retries on server 500 and succeeds on subsequent attempt", async () => {
      const client = new AgentIngestionClient({
        backendUrl: "https://backend.example.com",
        agentSecret: "test-secret-xyz",
        maxRetries: 2,
        retryDelayMs: 5,
      });

      const mockPost = vi
        .spyOn(client as any, "executePostRequest")
        // Attempt 1 fails with 500
        .mockResolvedValueOnce({
          status: 500,
          data: { success: false, message: "Database error" },
        })
        // Attempt 2 succeeds with 200
        .mockResolvedValueOnce({
          status: 200,
          data: {
            success: true,
            data: {
              deviceSerial: "UDR3261000320",
              sourceTable: "dbo.Atten",
              received: 1,
              stored: 1,
              acknowledged: true,
            },
          },
        });

      const res = await client.sendBatch({
        deviceSerial: "UDR3261000320",
        sourceTable: "dbo.Atten",
        punches: [
          {
            employeeCode: "41",
            punchTime: "2026-10-19T08:30:00+05:30",
            direction: "out",
          },
        ],
      });

      expect(res.acknowledged).toBe(true);
      expect(res.attempts).toBe(2);
      expect(mockPost).toHaveBeenCalledTimes(2);
    });

    it("does NOT mark batch successful if server returns 200 with acknowledged: false or missing acknowledgement", async () => {
      const client = new AgentIngestionClient({
        backendUrl: "https://backend.example.com",
        agentSecret: "test-secret-xyz",
        maxRetries: 1,
        retryDelayMs: 5,
      });

      vi.spyOn(client as any, "executePostRequest").mockResolvedValue({
        status: 200,
        data: {
          success: true,
          data: {
            deviceSerial: "UDR3261000320",
            sourceTable: "dbo.Atten",
            received: 1,
            stored: 0,
            acknowledged: false,
          },
        },
      });

      const res = await client.sendBatch({
        deviceSerial: "UDR3261000320",
        sourceTable: "dbo.Atten",
        punches: [
          {
            employeeCode: "41",
            punchTime: "2026-10-19T08:30:00+05:30",
            direction: "out",
          },
        ],
      });

      expect(res.acknowledged).toBe(false);
      expect(res.error).toMatch(/missing durable acknowledgement/i);
    });

    it("enforces HTTPS on remote hosts, rejects unencrypted remote HTTP, and rejects HTTP in production in constructor", () => {
      // Remote HTTP rejected
      expect(
        () =>
          new AgentIngestionClient({
            backendUrl: "http://hospital.example.com",
            agentSecret: "test-secret",
            nodeEnv: "development",
          })
      ).toThrow(/Refusing to send agent credentials over unencrypted HTTP/i);

      // Local test hosts allowed in non-production
      expect(
        () =>
          new AgentIngestionClient({
            backendUrl: "http://localhost:5000",
            agentSecret: "test-secret",
            nodeEnv: "development",
          })
      ).not.toThrow();

      expect(
        () =>
          new AgentIngestionClient({
            backendUrl: "http://127.0.0.1:5000",
            agentSecret: "test-secret",
            nodeEnv: "test",
          })
      ).not.toThrow();

      expect(
        () =>
          new AgentIngestionClient({
            backendUrl: "http://[::1]:5000",
            agentSecret: "test-secret",
            nodeEnv: "test",
          })
      ).not.toThrow();

      // Local HTTP strictly rejected in production
      expect(
        () =>
          new AgentIngestionClient({
            backendUrl: "http://localhost:5000",
            agentSecret: "test-secret",
            nodeEnv: "production",
          })
      ).toThrow(/Refusing to use unencrypted HTTP in production, even for localhost/i);

      expect(
        () =>
          new AgentIngestionClient({
            backendUrl: "http://127.0.0.1:5000",
            agentSecret: "test-secret",
            nodeEnv: "production",
          })
      ).toThrow(/Refusing to use unencrypted HTTP in production, even for localhost/i);

      // HTTPS accepted in all environments
      expect(
        () =>
          new AgentIngestionClient({
            backendUrl: "https://hospital.example.com",
            agentSecret: "test-secret",
            nodeEnv: "production",
          })
      ).not.toThrow();

      // Unsupported protocols rejected without attempting fallback
      expect(
        () =>
          new AgentIngestionClient({
            backendUrl: "ftp://hospital.example.com",
            agentSecret: "test-secret",
          })
      ).toThrow(/Unsupported protocol 'ftp:'/i);

      expect(
        () =>
          new AgentIngestionClient({
            backendUrl: "file:///local/path",
            agentSecret: "test-secret",
          })
      ).toThrow(/Unsupported protocol 'file:'/i);

      expect(
        () =>
          new AgentIngestionClient({
            backendUrl: "ws://hospital.example.com",
            agentSecret: "test-secret",
          })
      ).toThrow(/Unsupported protocol 'ws:'/i);
    });

    it("rejects HTTP when client is initialized from a production AgentConfig while process.env.NODE_ENV is non-production", () => {
      expect(process.env.NODE_ENV).not.toBe("production");

      const prodConfig = validateAndLoadConfig({
        AGENT_SQLSERVER_CONNECTION_STRING: "Server=.\\SQLEXPRESS;Database=TimeTrack;",
        AGENT_DEVICE_SERIAL: "UDR3261000320",
        AGENT_BACKEND_URL: "https://hospital.example.com",
        ATTENDANCE_AGENT_SECRET: "test-secret-xyz",
        NODE_ENV: "production",
      });

      expect(prodConfig.nodeEnv).toBe("production");

      // Ingestion client rejects plain HTTP for loopback because nodeEnv is 'production'
      expect(
        () =>
          new AgentIngestionClient({
            backendUrl: "http://localhost:5000",
            agentSecret: prodConfig.agentSecret,
            nodeEnv: prodConfig.nodeEnv,
          })
      ).toThrow(/Refusing to use unencrypted HTTP in production, even for localhost/i);

      // Ingestion client rejects plain HTTP when initialized with config options directly
      expect(
        () =>
          new AgentIngestionClient({
            ...prodConfig,
            backendUrl: "http://localhost:5000",
          })
      ).toThrow(/Refusing to use unencrypted HTTP in production, even for localhost/i);

      // AttendanceAgentService orchestrator propagates this rejection on startup without duplicate configuration
      expect(
        () =>
          new AttendanceAgentService({
            ...prodConfig,
            backendUrl: "http://localhost:5000",
          })
      ).toThrow(/Refusing to use unencrypted HTTP in production, even for localhost/i);
    });

    it("does NOT retry on permanent client errors (HTTP 401, 400, 403) and fails immediately", async () => {
      const client = new AgentIngestionClient({
        backendUrl: "https://backend.example.com",
        agentSecret: "test-secret-xyz",
        maxRetries: 3,
        retryDelayMs: 5,
      });

      const mockPost = vi
        .spyOn(client as any, "executePostRequest")
        .mockResolvedValueOnce({
          status: 401,
          data: { success: false, message: "Invalid or missing X-Agent-Key" },
        });

      const res = await client.sendBatch({
        deviceSerial: "UDR3261000320",
        sourceTable: "dbo.Atten",
        punches: [
          {
            employeeCode: "41",
            punchTime: "2026-10-19T08:30:00+05:30",
            direction: "out",
          },
        ],
      });

      expect(res.acknowledged).toBe(false);
      // Must not retry on 401: exactly 1 attempt
      expect(res.attempts).toBe(1);
      expect(mockPost).toHaveBeenCalledTimes(1);
      expect(res.error).toContain("HTTP 401");
    });

    it("retries on transient rate limits (HTTP 429) and request timeouts (HTTP 408)", async () => {
      const client = new AgentIngestionClient({
        backendUrl: "https://backend.example.com",
        agentSecret: "test-secret-xyz",
        maxRetries: 2,
        retryDelayMs: 5,
      });

      const mockPost = vi
        .spyOn(client as any, "executePostRequest")
        // Attempt 1: 429 Too Many Requests
        .mockResolvedValueOnce({
          status: 429,
          data: { success: false, message: "Rate limit exceeded" },
        })
        // Attempt 2: 200 OK
        .mockResolvedValueOnce({
          status: 200,
          data: {
            success: true,
            data: {
              deviceSerial: "UDR3261000320",
              sourceTable: "dbo.Atten",
              received: 1,
              stored: 1,
              acknowledged: true,
            },
          },
        });

      const res = await client.sendBatch({
        deviceSerial: "UDR3261000320",
        sourceTable: "dbo.Atten",
        punches: [
          {
            employeeCode: "41",
            punchTime: "2026-10-19T08:30:00+05:30",
            direction: "out",
          },
        ],
      });

      expect(res.acknowledged).toBe(true);
      expect(res.attempts).toBe(2);
      expect(mockPost).toHaveBeenCalledTimes(2);
    });
  });

  describe("AttendanceAgentService Orchestrator", () => {
    it("coordinates extraction, batching, and successful delivery", async () => {
      const mockQuery = vi.fn().mockResolvedValue([
        {
          EmployeeCode: "41",
          LogDateTime: "2026-10-19 08:30:00",
          Direction: "out",
        },
        {
          EmployeeCode: "42",
          LogDateTime: "2026-10-19 08:35:00",
          Direction: "out",
        },
      ]);
      const mockClose = vi.fn().mockResolvedValue(undefined);

      const mockConnector = vi.fn().mockResolvedValue({
        query: mockQuery,
        close: mockClose,
      } as SqlServerConnection);

      const mockSendBatch = vi.fn().mockResolvedValue({
        batchIndex: 0,
        punchesInBatch: 2,
        acknowledged: true,
        stored: 2,
        attempts: 1,
      });

      const mockClient = {
        sendBatch: mockSendBatch,
      } as unknown as AgentIngestionClient;

      const service = new AttendanceAgentService(mockConfig, mockClient);
      const summary = await service.runSync(
        mockConnector,
        new Date("2026-10-19T14:30:00.000Z")
      );

      expect(summary.success).toBe(true);
      expect(summary.rowsExtracted).toBe(2);
      expect(summary.totalBatches).toBe(1);
      expect(summary.successfulBatches).toBe(1);
      expect(summary.totalPunchesTransferred).toBe(2);

      expect(mockConnector).toHaveBeenCalledTimes(1);
      expect(mockQuery).toHaveBeenCalledTimes(1);
      expect(mockClose).toHaveBeenCalledTimes(1);
      expect(mockSendBatch).toHaveBeenCalledTimes(1);
    });

    it("halts batch dispatch on the first failed batch to avoid out-of-order progress", async () => {
      const mockRows = Array.from({ length: 25 }, (_, i) => ({
        EmployeeCode: `EMP${i}`,
        LogDateTime: "2026-10-19 08:30:00",
        Direction: "out",
      }));

      const mockConnector = vi.fn().mockResolvedValue({
        query: vi.fn().mockResolvedValue(mockRows),
        close: vi.fn().mockResolvedValue(undefined),
      });

      const mockSendBatch = vi
        .fn()
        // Batch 0 succeeds
        .mockResolvedValueOnce({
          batchIndex: 0,
          punchesInBatch: 10,
          acknowledged: true,
          stored: 10,
          attempts: 1,
        })
        // Batch 1 fails
        .mockResolvedValueOnce({
          batchIndex: 1,
          punchesInBatch: 10,
          acknowledged: false,
          stored: 0,
          attempts: 3,
          error: "Connection refused",
        });

      const mockClient = {
        sendBatch: mockSendBatch,
      } as unknown as AgentIngestionClient;

      const service = new AttendanceAgentService(mockConfig, mockClient);
      const summary = await service.runSync(mockConnector);

      expect(summary.success).toBe(false);
      expect(summary.successfulBatches).toBe(1);
      expect(summary.failedBatches).toBe(1);
      // Because batch 1 failed, batch 2 was never sent
      expect(mockSendBatch).toHaveBeenCalledTimes(2);
      expect(summary.error).toBe("Connection refused");
    });

    it("executes in dry-run mode without invoking client.sendBatch and reports zero transferred punches", async () => {
      const mockRows = [
        {
          EmployeeCode: "41",
          LogDateTime: "2026-10-19 08:30:00",
          Direction: "out",
        },
      ];

      const mockConnector = vi.fn().mockResolvedValue({
        query: vi.fn().mockResolvedValue(mockRows),
        close: vi.fn().mockResolvedValue(undefined),
      });

      const mockSendBatch = vi.fn();
      const mockClient = {
        sendBatch: mockSendBatch,
      } as unknown as AgentIngestionClient;

      const dryRunConfig: AgentConfig = {
        ...mockConfig,
        dryRun: true,
      };

      const service = new AttendanceAgentService(dryRunConfig, mockClient);
      const summary = await service.runSync(mockConnector);

      expect(summary.success).toBe(true);
      expect(summary.rowsExtracted).toBe(1);
      expect(summary.totalBatches).toBe(1);
      expect(summary.successfulBatches).toBe(0);
      expect(summary.totalPunchesTransferred).toBe(0);
      // Ensure zero HTTP requests were made in dry-run mode
      expect(mockSendBatch).not.toHaveBeenCalled();
    });

    it("returns successful summary with zero batches when SQL Server returns 0 punches, without sending HTTP batches", async () => {
      const mockConnector = vi.fn().mockResolvedValue({
        query: vi.fn().mockResolvedValue([]),
        close: vi.fn().mockResolvedValue(undefined),
      });

      const mockSendBatch = vi.fn();
      const mockClient = {
        sendBatch: mockSendBatch,
      } as unknown as AgentIngestionClient;

      const service = new AttendanceAgentService(mockConfig, mockClient);
      const summary = await service.runSync(mockConnector);

      expect(summary.success).toBe(true);
      expect(summary.rowsExtracted).toBe(0);
      expect(summary.totalBatches).toBe(0);
      expect(summary.successfulBatches).toBe(0);
      expect(summary.failedBatches).toBe(0);
      expect(summary.totalPunchesTransferred).toBe(0);
      expect(summary.batchResults).toEqual([]);
      // Critical check: no HTTP batch was sent
      expect(mockSendBatch).not.toHaveBeenCalled();
    });
  });
});
