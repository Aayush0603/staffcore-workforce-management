import { describe, expect, it } from "vitest";
import {
  formatSqlServerTimestampToIST,
} from "../../src/services/attendanceMachine/agent/agentTimestamp";
import {
  CANONICAL_SOURCE_TABLE,
  MAX_AGENT_BATCH_SIZE,
  isLocalHostname,
  parseStrictInteger,
  validateAndLoadConfig,
  validateBackendUrl,
} from "../../src/services/attendanceMachine/agent/agentConfig";
import {
  ALLOWED_SOURCE_TABLE,
  buildExtractionQuery,
  formatCutoffInIST,
  validateSourceTable,
} from "../../src/services/attendanceMachine/agent/agentSqlServerReader";
import {
  MAX_PUNCH_BATCH_SIZE,
  buildAgentBatches,
} from "../../src/services/attendanceMachine/agent/agentPayloadBuilder";

describe("Phase 1B - Agent Foundation Unit Tests", () => {
  describe("Timestamp Conversion (formatSqlServerTimestampToIST)", () => {
    it("converts standard SQL Server datetime string to canonical ISO with +05:30", () => {
      const result = formatSqlServerTimestampToIST("2026-10-19 08:30:00");
      expect(result).toBe("2026-10-19T08:30:00+05:30");
    });

    it("preserves fractional milliseconds if present in string", () => {
      const result = formatSqlServerTimestampToIST("2026-10-19 08:30:00.123");
      expect(result).toBe("2026-10-19T08:30:00.123+05:30");
    });

    it("rejects ambiguous JavaScript Date objects to prevent Windows host timezone distortion", () => {
      const d = new Date(2026, 9, 19, 8, 30, 0);
      expect(() => formatSqlServerTimestampToIST(d)).toThrow(
        /ambiguous javascript date object received/i
      );
    });

    it("converts structured ODBC row objects with explicit calendar components into canonical IST timestamp", () => {
      const odbcObj = {
        year: 2026,
        month: 10,
        day: 19,
        hour: 8,
        minute: 30,
        second: 0,
        millisecond: 456,
      };
      const result = formatSqlServerTimestampToIST(odbcObj);
      expect(result).toBe("2026-10-19T08:30:00.456+05:30");
    });

    it("rejects invalid calendar dates (e.g. Feb 30)", () => {
      expect(() =>
        formatSqlServerTimestampToIST("2026-02-30 08:30:00")
      ).toThrow(/invalid calendar date/i);
    });

    it("rejects invalid month numbers (> 12)", () => {
      expect(() =>
        formatSqlServerTimestampToIST("2026-13-01 08:30:00")
      ).toThrow(/invalid calendar date/i);
    });

    it("rejects out-of-range calendar years (< 1970 or > 2100)", () => {
      expect(() =>
        formatSqlServerTimestampToIST("1900-01-01 08:30:00")
      ).toThrow(/invalid calendar date/i);
      expect(() =>
        formatSqlServerTimestampToIST("2101-01-01 08:30:00")
      ).toThrow(/invalid calendar date/i);
    });

    it("rejects malformed string timestamps", () => {
      expect(() => formatSqlServerTimestampToIST("not-a-timestamp")).toThrow(
        /invalid sql server timestamp string format/i
      );
    });

    it("rejects null or undefined raw values", () => {
      expect(() => formatSqlServerTimestampToIST(null)).toThrow(/cannot format null/i);
      expect(() => formatSqlServerTimestampToIST(undefined)).toThrow(/cannot format null/i);
    });
  });

  describe("Configuration Validation (validateAndLoadConfig)", () => {
    const validEnv: NodeJS.ProcessEnv = {
      AGENT_SQLSERVER_CONNECTION_STRING:
        "Server=.\\SQLEXPRESS;Database=TimeTrack;Trusted_Connection=Yes;Driver={ODBC Driver 17 for SQL Server};",
      AGENT_DEVICE_SERIAL: "UDR3261000320",
      AGENT_BACKEND_URL: "https://hospital.example.com",
      ATTENDANCE_AGENT_SECRET: "test-secret-12345",
      AGENT_EXTRACTION_MODE: "routine",
    };

    it("loads valid configuration with defaults", () => {
      const config = validateAndLoadConfig(validEnv);
      expect(config.deviceSerial).toBe("UDR3261000320");
      expect(config.sourceTable).toBe("dbo.Atten");
      expect(config.backendUrl).toBe("https://hospital.example.com");
      expect(config.agentSecret).toBe("test-secret-12345");
      expect(config.extractionMode).toBe("routine");
      expect(config.routineOverlapDays).toBe(14);
      expect(config.batchSize).toBe(1000);
      expect(config.backfillBoundaryDate).toBe("2026-10-01T00:00:00+05:30");
    });

    it("strips trailing slashes from backendUrl", () => {
      const config = validateAndLoadConfig({
        ...validEnv,
        AGENT_BACKEND_URL: "https://hospital.example.com///",
      });
      expect(config.backendUrl).toBe("https://hospital.example.com");
    });

    it("throws if connection string is missing", () => {
      expect(() =>
        validateAndLoadConfig({ ...validEnv, AGENT_SQLSERVER_CONNECTION_STRING: "" })
      ).toThrow(/AGENT_SQLSERVER_CONNECTION_STRING is required/i);
    });

    it("throws if device serial is missing", () => {
      expect(() =>
        validateAndLoadConfig({ ...validEnv, AGENT_DEVICE_SERIAL: "" })
      ).toThrow(/AGENT_DEVICE_SERIAL is required/i);
    });

    it("throws if backend URL is invalid", () => {
      expect(() =>
        validateAndLoadConfig({ ...validEnv, AGENT_BACKEND_URL: "invalid-url" })
      ).toThrow(/must be a valid URL/i);
    });

    it("throws if backend URL uses unsupported protocol", () => {
      expect(() =>
        validateAndLoadConfig({ ...validEnv, AGENT_BACKEND_URL: "ftp://hospital.example.com" })
      ).toThrow(/must use 'http:' or 'https:' protocol/i);
    });

    it("throws if agent secret is missing", () => {
      expect(() =>
        validateAndLoadConfig({
          ...validEnv,
          ATTENDANCE_AGENT_SECRET: "",
          AGENT_SECRET: "",
        })
      ).toThrow(/ATTENDANCE_AGENT_SECRET.*is required/i);
    });

    it("throws if extraction mode is invalid", () => {
      expect(() =>
        validateAndLoadConfig({ ...validEnv, AGENT_EXTRACTION_MODE: "invalid_mode" })
      ).toThrow(/must be 'backfill', 'routine', or 'full'/i);
    });

    it("rejects remote plain HTTP URLs and requires HTTPS", () => {
      expect(() =>
        validateAndLoadConfig({
          ...validEnv,
          AGENT_BACKEND_URL: "http://hospital.example.com",
        })
      ).toThrow(/must use HTTPS for remote hosts/i);

      expect(() =>
        validateAndLoadConfig({
          ...validEnv,
          AGENT_BACKEND_URL: "http://192.168.1.100:5000",
        })
      ).toThrow(/must use HTTPS for remote hosts/i);
    });

    it("rejects plain HTTP in production even for localhost/127.0.0.1/::1", () => {
      expect(() =>
        validateAndLoadConfig({
          ...validEnv,
          NODE_ENV: "production",
          AGENT_BACKEND_URL: "http://localhost:5000",
        })
      ).toThrow(/cannot use plain HTTP in production/i);

      expect(() =>
        validateAndLoadConfig({
          ...validEnv,
          NODE_ENV: "production",
          AGENT_BACKEND_URL: "http://127.0.0.1:5000",
        })
      ).toThrow(/cannot use plain HTTP in production/i);

      expect(() =>
        validateAndLoadConfig({
          ...validEnv,
          NODE_ENV: "production",
          AGENT_BACKEND_URL: "http://[::1]:5000",
        })
      ).toThrow(/cannot use plain HTTP in production/i);
    });

    it("permits plain HTTP only for local test hosts (localhost, 127.0.0.1, ::1) in non-production", () => {
      const cfgLocalhost = validateAndLoadConfig({
        ...validEnv,
        NODE_ENV: "development",
        AGENT_BACKEND_URL: "http://localhost:5000",
      });
      expect(cfgLocalhost.backendUrl).toBe("http://localhost:5000");

      const cfg127 = validateAndLoadConfig({
        ...validEnv,
        NODE_ENV: "test",
        AGENT_BACKEND_URL: "http://127.0.0.1:5000",
      });
      expect(cfg127.backendUrl).toBe("http://127.0.0.1:5000");

      const cfgIpv6 = validateAndLoadConfig({
        ...validEnv,
        NODE_ENV: "development",
        AGENT_BACKEND_URL: "http://[::1]:5000",
      });
      expect(cfgIpv6.backendUrl).toBe("http://[::1]:5000");
    });

    it("rejects invalid source table in configuration", () => {
      expect(() =>
        validateAndLoadConfig({
          ...validEnv,
          AGENT_SOURCE_TABLE: "dbo.Users",
        })
      ).toThrow(/AGENT_SOURCE_TABLE must be 'dbo.Atten'/i);
    });

    it("accepts case-insensitive AGENT_SOURCE_TABLE (e.g. DBO.ATTEN) and always returns canonical 'dbo.Atten'", () => {
      const cfg = validateAndLoadConfig({
        ...validEnv,
        AGENT_SOURCE_TABLE: "DBO.ATTEN",
      });
      expect(cfg.sourceTable).toBe(CANONICAL_SOURCE_TABLE);
      expect(cfg.sourceTable).toBe("dbo.Atten");

      const cfgMixed = validateAndLoadConfig({
        ...validEnv,
        AGENT_SOURCE_TABLE: "  dBo.AtTeN  ",
      });
      expect(cfgMixed.sourceTable).toBe("dbo.Atten");
    });

    it("preserves explicit production NODE_ENV on loaded config even when process.env.NODE_ENV is different", () => {
      expect(process.env.NODE_ENV).not.toBe("production");

      const cfg = validateAndLoadConfig({
        ...validEnv,
        NODE_ENV: "production",
      });
      expect(cfg.nodeEnv).toBe("production");
    });

    it("validates batch size bounds and integer parsing (1 to 1000)", () => {
      const cfg = validateAndLoadConfig({
        ...validEnv,
        AGENT_BATCH_SIZE: "500",
      });
      expect(cfg.batchSize).toBe(500);

      expect(() =>
        validateAndLoadConfig({
          ...validEnv,
          AGENT_BATCH_SIZE: "0",
        })
      ).toThrow(/AGENT_BATCH_SIZE must be between 1 and 1000/i);

      expect(() =>
        validateAndLoadConfig({
          ...validEnv,
          AGENT_BATCH_SIZE: "1001",
        })
      ).toThrow(/AGENT_BATCH_SIZE must be between 1 and 1000/i);

      expect(() =>
        validateAndLoadConfig({
          ...validEnv,
          AGENT_BATCH_SIZE: "invalid",
        })
      ).toThrow(/AGENT_BATCH_SIZE must be a valid integer/i);

      expect(() =>
        validateAndLoadConfig({
          ...validEnv,
          AGENT_BATCH_SIZE: "500abc",
        })
      ).toThrow(/AGENT_BATCH_SIZE must be a valid integer without decimals or trailing characters/i);

      expect(() =>
        validateAndLoadConfig({
          ...validEnv,
          AGENT_BATCH_SIZE: "50.5",
        })
      ).toThrow(/AGENT_BATCH_SIZE must be a valid integer without decimals or trailing characters/i);

      expect(() =>
        validateAndLoadConfig({
          ...validEnv,
          AGENT_BATCH_SIZE: "",
        })
      ).toThrow(/AGENT_BATCH_SIZE cannot be an empty string/i);
    });

    it("validates routine overlap days strictly", () => {
      const cfg = validateAndLoadConfig({
        ...validEnv,
        AGENT_ROUTINE_OVERLAP_DAYS: "30",
      });
      expect(cfg.routineOverlapDays).toBe(30);

      expect(() =>
        validateAndLoadConfig({
          ...validEnv,
          AGENT_ROUTINE_OVERLAP_DAYS: "0",
        })
      ).toThrow(/AGENT_ROUTINE_OVERLAP_DAYS must be a positive integer/i);

      expect(() =>
        validateAndLoadConfig({
          ...validEnv,
          AGENT_ROUTINE_OVERLAP_DAYS: "-5",
        })
      ).toThrow(/AGENT_ROUTINE_OVERLAP_DAYS must be a positive integer/i);

      expect(() =>
        validateAndLoadConfig({
          ...validEnv,
          AGENT_ROUTINE_OVERLAP_DAYS: "14.5",
        })
      ).toThrow(/AGENT_ROUTINE_OVERLAP_DAYS must be a valid integer without decimals/i);

      expect(() =>
        validateAndLoadConfig({
          ...validEnv,
          AGENT_ROUTINE_OVERLAP_DAYS: "14days",
        })
      ).toThrow(/AGENT_ROUTINE_OVERLAP_DAYS must be a valid integer without decimals/i);

      expect(() =>
        validateAndLoadConfig({
          ...validEnv,
          AGENT_ROUTINE_OVERLAP_DAYS: "",
        })
      ).toThrow(/AGENT_ROUTINE_OVERLAP_DAYS cannot be an empty string/i);
    });

    it("validates max retries, retry delay, and request timeout strictly", () => {
      const cfg = validateAndLoadConfig({
        ...validEnv,
        AGENT_MAX_RETRIES: "0",
        AGENT_RETRY_DELAY_MS: "500",
        AGENT_REQUEST_TIMEOUT_MS: "10000",
      });
      expect(cfg.maxRetries).toBe(0);
      expect(cfg.retryDelayMs).toBe(500);
      expect(cfg.requestTimeoutMs).toBe(10000);

      expect(() =>
        validateAndLoadConfig({
          ...validEnv,
          AGENT_MAX_RETRIES: "-1",
        })
      ).toThrow(/AGENT_MAX_RETRIES must be a non-negative integer/i);

      expect(() =>
        validateAndLoadConfig({
          ...validEnv,
          AGENT_RETRY_DELAY_MS: "0",
        })
      ).toThrow(/AGENT_RETRY_DELAY_MS must be a positive integer/i);

      expect(() =>
        validateAndLoadConfig({
          ...validEnv,
          AGENT_REQUEST_TIMEOUT_MS: "0",
        })
      ).toThrow(/AGENT_REQUEST_TIMEOUT_MS must be a positive integer/i);
    });
  });

  describe("Dedicated parseStrictInteger and validateBackendUrl Units", () => {
    it("parseStrictInteger parses valid integers within bounds", () => {
      expect(parseStrictInteger("100", "TEST_VAR")).toBe(100);
      expect(parseStrictInteger("-5", "TEST_VAR")).toBe(-5);
      expect(parseStrictInteger("0", "TEST_VAR")).toBe(0);
      expect(parseStrictInteger("50", "TEST_VAR", { min: 1, max: 100 })).toBe(50);
    });

    it("parseStrictInteger rejects empty, non-integer, decimal, and out-of-bounds strings", () => {
      expect(() => parseStrictInteger("", "VAR")).toThrow(/cannot be an empty string/i);
      expect(() => parseStrictInteger("   ", "VAR")).toThrow(/cannot be an empty string/i);
      expect(() => parseStrictInteger("14.5", "VAR")).toThrow(/without decimals or trailing characters/i);
      expect(() => parseStrictInteger("100abc", "VAR")).toThrow(/without decimals or trailing characters/i);
      expect(() => parseStrictInteger("abc", "VAR")).toThrow(/without decimals or trailing characters/i);
      expect(() => parseStrictInteger("NaN", "VAR")).toThrow(/without decimals or trailing characters/i);
      expect(() => parseStrictInteger("Infinity", "VAR")).toThrow(/without decimals or trailing characters/i);
      expect(() => parseStrictInteger("0", "VAR", { min: 1 })).toThrow(/must be a positive integer/i);
      expect(() => parseStrictInteger("101", "VAR", { min: 1, max: 100 })).toThrow(/must be between 1 and 100/i);
    });

    it("validateBackendUrl strictly enforces protocol and production HTTPS rules", () => {
      // Production rejects all HTTP
      expect(() => validateBackendUrl("http://localhost:5000", true)).toThrow(
        /cannot use plain HTTP in production/i
      );
      expect(() => validateBackendUrl("http://127.0.0.1:5000", true)).toThrow(
        /cannot use plain HTTP in production/i
      );
      expect(() => validateBackendUrl("http://[::1]:5000", true)).toThrow(
        /cannot use plain HTTP in production/i
      );

      // Non-production allows loopback HTTP
      expect(validateBackendUrl("http://localhost:5000", false)).toBe("http://localhost:5000");
      expect(validateBackendUrl("http://127.0.0.1:5000", false)).toBe("http://127.0.0.1:5000");
      expect(validateBackendUrl("http://[::1]:5000", false)).toBe("http://[::1]:5000");

      // Remote HTTP rejected in both production and non-production
      expect(() => validateBackendUrl("http://remote.hospital.com", false)).toThrow(
        /must use HTTPS for remote hosts/i
      );
      expect(() => validateBackendUrl("http://remote.hospital.com", true)).toThrow(
        /cannot use plain HTTP in production/i
      );

      // Remote HTTPS accepted in both
      expect(validateBackendUrl("https://remote.hospital.com", false)).toBe("https://remote.hospital.com");
      expect(validateBackendUrl("https://remote.hospital.com", true)).toBe("https://remote.hospital.com");

      // Invalid URLs / protocols rejected
      expect(() => validateBackendUrl("ftp://remote.hospital.com", false)).toThrow(
        /must use 'http:' or 'https:' protocol/i
      );
      expect(() => validateBackendUrl("not-a-url", false)).toThrow(/must be a valid URL/i);
      expect(() => validateBackendUrl("", false)).toThrow(/AGENT_BACKEND_URL is required/i);
    });
  });

  describe("Source Table Validator (validateSourceTable)", () => {
    it("accepts valid default dbo.Atten", () => {
      expect(validateSourceTable()).toBe(ALLOWED_SOURCE_TABLE);
      expect(validateSourceTable("")).toBe(ALLOWED_SOURCE_TABLE);
      expect(validateSourceTable("   ")).toBe(ALLOWED_SOURCE_TABLE);
      expect(validateSourceTable("dbo.Atten")).toBe("dbo.Atten");
      expect(validateSourceTable("DBO.ATTEN")).toBe("dbo.Atten");
    });

    it("rejects invalid table names and SQL injection attempts", () => {
      expect(() => validateSourceTable("dbo.Users")).toThrow(
        /Only 'dbo.Atten' is permitted/i
      );
      expect(() =>
        validateSourceTable("dbo.Atten; DROP TABLE dbo.Atten;--")
      ).toThrow(/Only 'dbo.Atten' is permitted/i);
      expect(() => validateSourceTable("dbo.Atten WHERE 1=1")).toThrow(
        /Only 'dbo.Atten' is permitted/i
      );
      expect(() => validateSourceTable("dbo.[Atten]")).toThrow(
        /Only 'dbo.Atten' is permitted/i
      );
      expect(() => validateSourceTable("Atten")).toThrow(
        /Only 'dbo.Atten' is permitted/i
      );
    });
  });

  describe("IST Routine Cutoff Calculation (formatCutoffInIST)", () => {
    it("calculates routine cutoff deterministically in IST (UTC+05:30) independent of host timezone", () => {
      // 14:30:00 UTC = 20:00:00 IST on 2026-10-19.
      // 14 days before 2026-10-19 20:00:00 is 2026-10-05 20:00:00
      const ref = new Date("2026-10-19T14:30:00.000Z");
      const cutoff = formatCutoffInIST(ref, 14);
      expect(cutoff).toBe("2026-10-05 20:00:00");
    });

    it("handles date boundary crossing at midnight IST", () => {
      // 2026-03-01T18:30:00.000Z = 2026-03-02 00:00:00 IST (midnight)
      // 1 day before is 2026-03-01 00:00:00 IST
      const refMidnight = new Date("2026-03-01T18:30:00.000Z");
      const cutoff = formatCutoffInIST(refMidnight, 1);
      expect(cutoff).toBe("2026-03-01 00:00:00");
    });

    it("handles leap year date boundary correctly (Feb 29)", () => {
      // 2024 is a leap year. 2024-03-01T04:30:00.000Z = 2024-03-01 10:00:00 IST
      // 1 day before is 2024-02-29 10:00:00 IST
      const refLeap = new Date("2024-03-01T04:30:00.000Z");
      const cutoff = formatCutoffInIST(refLeap, 1);
      expect(cutoff).toBe("2024-02-29 10:00:00");
    });

    it("handles year boundary rollover correctly", () => {
      // 2026-01-05T04:30:00.000Z = 2026-01-05 10:00:00 IST
      // 10 days before rolls over to 2025-12-26 10:00:00 IST
      const refYear = new Date("2026-01-05T04:30:00.000Z");
      const cutoff = formatCutoffInIST(refYear, 10);
      expect(cutoff).toBe("2025-12-26 10:00:00");
    });
  });

  describe("Extraction Query Builder (buildExtractionQuery)", () => {
    const fixedNow = new Date("2026-10-19T14:30:00.000Z");

    it("builds routine extraction query with 14-day overlap", () => {
      const query = buildExtractionQuery("routine", {
        routineDays: 14,
        referenceDate: fixedNow,
      });

      expect(query.sql).toContain("FROM dbo.Atten WHERE LogDateTime >= ?");
      expect(query.sql).toMatch(/ORDER BY\s+LogDateTime ASC,\s+EmployeeCode ASC/);
      expect(query.parameters).toHaveLength(1);
      // 14 days before 2026-10-19 20:00:00 IST is 2026-10-05 20:00:00
      expect(query.parameters[0]).toBe("2026-10-05 20:00:00");
    });

    it("rejects invalid source table names in query builder", () => {
      expect(() =>
        buildExtractionQuery("routine", {
          sourceTable: "dbo.Atten; DROP TABLE dbo.Atten;--",
        })
      ).toThrow(/Only 'dbo.Atten' is permitted/i);
    });

    it("builds backfill extraction query from 2026-10-01", () => {
      const query = buildExtractionQuery("backfill", {
        backfillDate: "2026-10-01",
      });

      expect(query.sql).toContain("WHERE LogDateTime >= ?");
      expect(query.parameters).toEqual(["2026-10-01 00:00:00"]);
    });

    it("builds full table extraction query without WHERE clause", () => {
      const query = buildExtractionQuery("full");

      expect(query.sql).not.toContain("WHERE");
      expect(query.sql).toMatch(/ORDER BY\s+LogDateTime ASC,\s+EmployeeCode ASC/);
      expect(query.parameters).toEqual([]);
    });

    it("retrieves only the 5 confirmed columns with explicit style 121 conversion for LogDateTime", () => {
      const query = buildExtractionQuery("routine");
      expect(query.sql).toContain("EmployeeCode");
      expect(query.sql).toContain("CONVERT(VARCHAR(23), LogDateTime, 121) AS LogDateTime");
      expect(query.sql).toContain("LogDate");
      expect(query.sql).toContain("LogTime");
      expect(query.sql).toContain("Direction");
    });
  });

  describe("SQL Server Style 121 Output Compatibility", () => {
    it("correctly converts exact SQL Server Style 121 string (YYYY-MM-DD HH:mm:ss.mmm) into canonical IST timestamp", () => {
      // Style 121 produces: 2026-10-19 08:30:00.123
      const style121Output = "2026-10-19 08:30:00.123";
      const result = formatSqlServerTimestampToIST(style121Output);
      expect(result).toBe("2026-10-19T08:30:00.123+05:30");
    });

    it("correctly converts Style 121 string without fractional milliseconds", () => {
      const style121NoMs = "2026-10-19 08:30:00";
      const result = formatSqlServerTimestampToIST(style121NoMs);
      expect(result).toBe("2026-10-19T08:30:00+05:30");
    });
  });

  describe("Payload Builder (buildAgentBatches)", () => {
    it("partitions punches into batches bounded by batchSize", () => {
      const rows = Array.from({ length: 25 }, (_, i) => ({
        EmployeeCode: `EMP${i}`,
        LogDateTime: "2026-10-19 08:30:00",
        Direction: "out",
      }));

      const batches = buildAgentBatches(rows, "UDR3261000320", "dbo.Atten", 10);
      expect(batches).toHaveLength(3);
      expect(batches[0].punches).toHaveLength(10);
      expect(batches[1].punches).toHaveLength(10);
      expect(batches[2].punches).toHaveLength(5);

      expect(batches[0].punches[0]).toEqual({
        employeeCode: "EMP0",
        punchTime: "2026-10-19T08:30:00+05:30",
        direction: "out",
      });
    });

    it("returns zero batches (empty array) for 0 rows to prevent sending empty HTTP batches", () => {
      const batches = buildAgentBatches([], "UDR3261000320");
      expect(batches).toHaveLength(0);
      expect(batches).toEqual([]);
    });

    it("rejects batchSize <= 0, > MAX_PUNCH_BATCH_SIZE (1000), or non-integer", () => {
      const rows = [{ EmployeeCode: "EMP1", LogDateTime: "2026-10-19 08:30:00" }];
      expect(() => buildAgentBatches(rows, "UDR3261000320", "dbo.Atten", 0)).toThrow(
        /Batch size must be a finite integer between 1 and 1000/i
      );
      expect(() => buildAgentBatches(rows, "UDR3261000320", "dbo.Atten", -5)).toThrow(
        /Batch size must be a finite integer between 1 and 1000/i
      );
      expect(() => buildAgentBatches(rows, "UDR3261000320", "dbo.Atten", 1001)).toThrow(
        /Batch size must be a finite integer between 1 and 1000/i
      );
      expect(() => buildAgentBatches(rows, "UDR3261000320", "dbo.Atten", 10.5)).toThrow(
        /Batch size must be a finite integer between 1 and 1000/i
      );
      expect(() => buildAgentBatches(rows, "UDR3261000320", "dbo.Atten", NaN)).toThrow(
        /Batch size must be a finite integer between 1 and 1000/i
      );
    });

    it("throws if row has missing EmployeeCode", () => {
      const rows = [{ EmployeeCode: "  ", LogDateTime: "2026-10-19 08:30:00" }];
      expect(() => buildAgentBatches(rows, "UDR3261000320")).toThrow(
        /missing or empty EmployeeCode/i
      );
    });

    it("throws if row has missing LogDateTime", () => {
      const rows = [{ EmployeeCode: "EMP1", LogDateTime: null }];
      expect(() => buildAgentBatches(rows, "UDR3261000320")).toThrow(
        /missing LogDateTime/i
      );
    });
  });

  describe("Timestamp Storage Contract Lifecycle Trace (Synthetic)", () => {
    it("traces daytime punch through full pipeline preserving exact wall-clock instant", () => {
      // Step 1: SQL Server style 121 output
      const sqlServerOutput = "2026-10-19 08:30:00.000";

      // Step 2: Agent parser formats to canonical wire string with +05:30
      const wireTimestamp = formatSqlServerTimestampToIST(sqlServerOutput);
      expect(wireTimestamp).toBe("2026-10-19T08:30:00+05:30");

      // Step 3: Payload builder produces wire batch
      const batches = buildAgentBatches(
        [{ EmployeeCode: "41", LogDateTime: sqlServerOutput, Direction: "out" }],
        "UDR3261000320"
      );
      const wireJson = JSON.stringify(batches[0]);

      // Step 4: JSON transmission and backend deserialization
      const received = JSON.parse(wireJson);
      const punchTimeStr = received.punches[0].punchTime;
      expect(punchTimeStr).toBe("2026-10-19T08:30:00+05:30");

      // Step 5: Backend controller timestamp validation and parsing
      const parsedDate = new Date(punchTimeStr);
      expect(parsedDate.getTime()).not.toBeNaN();

      // Step 6: Verify UTC epoch instant matches 8:30 AM IST (03:00:00.000Z)
      expect(parsedDate.toISOString()).toBe("2026-10-19T03:00:00.000Z");

      // Step 7: Verify sourceRecordKey construction is deterministic and stable
      const sourceRecordKey = ["41", parsedDate.toISOString()].join("|");
      expect(sourceRecordKey).toBe("41|2026-10-19T03:00:00.000Z");
    });

    it("traces overnight post-midnight punch through pipeline preserving calendar date rollover", () => {
      // Overnight shift punch: 02:15 AM IST on Oct 20
      const sqlServerOutput = "2026-10-20 02:15:00.000";

      const wireTimestamp = formatSqlServerTimestampToIST(sqlServerOutput);
      expect(wireTimestamp).toBe("2026-10-20T02:15:00+05:30");

      const parsedDate = new Date(wireTimestamp);
      // 02:15 IST minus 5h30m is 20:45 UTC on Oct 19
      expect(parsedDate.toISOString()).toBe("2026-10-19T20:45:00.000Z");

      const sourceRecordKey = ["41", parsedDate.toISOString()].join("|");
      expect(sourceRecordKey).toBe("41|2026-10-19T20:45:00.000Z");
    });
  });
});
