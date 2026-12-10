import { describe, expect, it, vi, beforeEach } from "vitest";
import type { PoolClient } from "pg";
import {
  getHospitalLocalWorkDate,
  getPreviousLocalWorkDate,
  sortRawPunchesForDeterministicLocking,
  sortMappedTargets,
  sortUnmappedTargets,
  enqueueAttendanceJobsForPunches,
  MappedQueueTarget,
  UnmappedQueueTarget,
  PunchWithInsertFlag,
} from "../../src/services/attendanceMachine/attendanceQueue.service";
import * as machineMappingModule from "../../src/services/attendanceMachine/machineMapping.service";

describe("attendanceQueue.service unit tests", () => {
  describe("getHospitalLocalWorkDate (IST +05:30 instant arithmetic)", () => {
    it("correctly identifies same-day IST morning punch", () => {
      // 2026-10-15 04:00:00 UTC + 05:30 = 2026-10-15 09:30:00 IST
      const punchTime = new Date("2026-10-15T04:00:00.000Z");
      expect(getHospitalLocalWorkDate(punchTime)).toBe("2026-10-15");
    });

    it("correctly rolls over date for evening UTC punch into next day IST", () => {
      // 2026-10-15 18:30:00 UTC + 05:30 = 2026-10-16 00:00:00 IST
      const punchTime = new Date("2026-10-15T18:30:00.000Z");
      expect(getHospitalLocalWorkDate(punchTime)).toBe("2026-10-16");
    });

    it("keeps previous day 1 millisecond before midnight IST", () => {
      // 2026-10-15 18:29:59.999 UTC + 05:30 = 2026-10-15 23:59:59.999 IST
      const punchTime = new Date("2026-10-15T18:29:59.999Z");
      expect(getHospitalLocalWorkDate(punchTime)).toBe("2026-10-15");
    });

    it("handles year rollover at midnight IST", () => {
      // 2026-12-31 18:30:00 UTC + 05:30 = 2027-01-01 00:00:00 IST
      const punchTime = new Date("2026-12-31T18:30:00.000Z");
      expect(getHospitalLocalWorkDate(punchTime)).toBe("2027-01-01");
    });

    it("handles leap year February 29th in IST", () => {
      // 2024-02-29 02:00:00 UTC = 2024-02-29 IST
      const punchTime = new Date("2024-02-29T02:00:00.000Z");
      expect(getHospitalLocalWorkDate(punchTime)).toBe("2024-02-29");
    });
  });

  describe("getPreviousLocalWorkDate (calendar subtraction)", () => {
    it("returns previous calendar day in same month", () => {
      expect(getPreviousLocalWorkDate("2026-10-15")).toBe("2026-10-14");
    });

    it("rolls over month correctly across 31-day boundary", () => {
      expect(getPreviousLocalWorkDate("2026-05-01")).toBe("2026-04-30");
    });

    it("rolls over month correctly across 30-day boundary", () => {
      expect(getPreviousLocalWorkDate("2026-04-01")).toBe("2026-03-31");
    });

    it("handles non-leap year February correctly", () => {
      expect(getPreviousLocalWorkDate("2026-03-01")).toBe("2026-02-28");
    });

    it("handles leap year February 29 correctly", () => {
      expect(getPreviousLocalWorkDate("2024-03-01")).toBe("2024-02-29");
    });

    it("handles year rollover from January 1st to December 31st", () => {
      expect(getPreviousLocalWorkDate("2026-01-01")).toBe("2025-12-31");
    });
  });

  describe("Deterministic Sorting", () => {
    it("sorts raw punches by source_table ASC, source_record_key ASC", () => {
      const p1 = {
        punchTime: new Date("2026-10-15T10:00:00.000Z"),
        employeeCode: "EMP002",
      };
      const p2 = {
        punchTime: new Date("2026-10-15T09:00:00.000Z"),
        employeeCode: "EMP001",
      };
      const p3 = {
        punchTime: new Date("2026-10-15T08:00:00.000Z"),
        employeeCode: "EMP002",
      };

      const sorted = sortRawPunchesForDeterministicLocking(
        [p1, p2, p3],
        "dbo.Atten"
      );

      // Keys:
      // p1: EMP002|2026-10-15T10:00:00.000Z
      // p2: EMP001|2026-10-15T09:00:00.000Z
      // p3: EMP002|2026-10-15T08:00:00.000Z
      expect(sorted[0].employeeCode).toBe("EMP001");
      expect(sorted[1].punchTime.toISOString()).toBe("2026-10-15T08:00:00.000Z");
      expect(sorted[2].punchTime.toISOString()).toBe("2026-10-15T10:00:00.000Z");
    });

    it("sorts mapped targets by employee_id ASC, work_date ASC", () => {
      const targets: MappedQueueTarget[] = [
        {
          type: "MAPPED",
          employeeId: 20,
          workDate: "2026-10-15",
          hasNewPunches: true,
        },
        {
          type: "MAPPED",
          employeeId: 10,
          workDate: "2026-10-16",
          hasNewPunches: false,
        },
        {
          type: "MAPPED",
          employeeId: 10,
          workDate: "2026-10-15",
          hasNewPunches: true,
        },
      ];

      const sorted = sortMappedTargets(targets);
      expect(sorted[0]).toEqual({
        type: "MAPPED",
        employeeId: 10,
        workDate: "2026-10-15",
        hasNewPunches: true,
      });
      expect(sorted[1]).toEqual({
        type: "MAPPED",
        employeeId: 10,
        workDate: "2026-10-16",
        hasNewPunches: false,
      });
      expect(sorted[2]).toEqual({
        type: "MAPPED",
        employeeId: 20,
        workDate: "2026-10-15",
        hasNewPunches: true,
      });
    });

    it("sorts unmapped targets by device_serial ASC, employee_code ASC, work_date ASC", () => {
      const targets: UnmappedQueueTarget[] = [
        {
          type: "UNMAPPED",
          deviceSerial: "DEV_B",
          employeeCode: "CODE_1",
          workDate: "2026-10-15",
          hasNewPunches: true,
        },
        {
          type: "UNMAPPED",
          deviceSerial: "DEV_A",
          employeeCode: "CODE_2",
          workDate: "2026-10-15",
          hasNewPunches: false,
        },
        {
          type: "UNMAPPED",
          deviceSerial: "DEV_A",
          employeeCode: "CODE_1",
          workDate: "2026-10-16",
          hasNewPunches: true,
        },
        {
          type: "UNMAPPED",
          deviceSerial: "DEV_A",
          employeeCode: "CODE_1",
          workDate: "2026-10-15",
          hasNewPunches: true,
        },
      ];

      const sorted = sortUnmappedTargets(targets);
      expect(sorted[0].deviceSerial).toBe("DEV_A");
      expect(sorted[0].employeeCode).toBe("CODE_1");
      expect(sorted[0].workDate).toBe("2026-10-15");

      expect(sorted[1].workDate).toBe("2026-10-16");
      expect(sorted[2].employeeCode).toBe("CODE_2");
      expect(sorted[3].deviceSerial).toBe("DEV_B");
    });
  });

  describe("enqueueAttendanceJobsForPunches orchestration & idempotency", () => {
    let mockClient: PoolClient;
    let mockQuery: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      vi.clearAllMocks();
      mockQuery = vi.fn();
      mockClient = { query: mockQuery } as unknown as PoolClient;
    });

    it("generates both T and T-1 queue targets for an incoming punch", async () => {
      const punchTime = new Date("2026-10-15T04:00:00.000Z"); // T = 2026-10-15, T-1 = 2026-10-14
      const punches: PunchWithInsertFlag[] = [
        {
          employeeCode: "EMP001",
          punchTime,
          isInserted: true,
        },
      ];

      // Mock mapping resolver returning employee 101 for both dates
      vi.spyOn(
        machineMappingModule,
        "resolveMachineEmployeeWithClient"
      ).mockImplementation(async (_client, _code, _dev, date) => ({
        status: "MAPPED",
        mapping: {
          employeeId: 101,
          employeeCode: "EMP001",
          employeeName: "John Doe",
        },
        message: "Mapped",
      }));

      // Mock query responses for UPSERT
      mockQuery.mockResolvedValue({
        rows: [
          {
            id: 1,
            employee_id: 101,
            device_serial: null,
            employee_code: null,
            work_date: "2026-10-14",
            status: "PENDING",
            version: 1,
          },
        ],
        rowCount: 1,
      });

      const result = await enqueueAttendanceJobsForPunches(
        mockClient,
        "DEV_01",
        punches
      );

      expect(result.mappedTargetsCount).toBe(2);
      expect(result.unmappedTargetsCount).toBe(0);

      // Verify two queries were executed in deterministic order: 2026-10-14 then 2026-10-15
      expect(mockQuery).toHaveBeenCalledTimes(2);
      expect(mockQuery.mock.calls[0][1]).toEqual([101, "2026-10-14"]);
      expect(mockQuery.mock.calls[1][1]).toEqual([101, "2026-10-15"]);
    });

    it("aggregates hasNewPunches across multiple punches for the same target", async () => {
      const punches: PunchWithInsertFlag[] = [
        {
          employeeCode: "EMP001",
          punchTime: new Date("2026-10-15T04:00:00.000Z"),
          isInserted: false, // duplicate
        },
        {
          employeeCode: "EMP001",
          punchTime: new Date("2026-10-15T06:00:00.000Z"),
          isInserted: true, // new punch
        },
      ];

      vi.spyOn(
        machineMappingModule,
        "resolveMachineEmployeeWithClient"
      ).mockResolvedValue({
        status: "MAPPED",
        mapping: {
          employeeId: 101,
          employeeCode: "EMP001",
          employeeName: "John Doe",
        },
        message: "Mapped",
      });

      mockQuery.mockResolvedValue({
        rows: [
          {
            id: 1,
            employee_id: 101,
            device_serial: null,
            employee_code: null,
            work_date: "2026-10-14",
            status: "PENDING",
            version: 2,
          },
        ],
        rowCount: 1,
      });

      const result = await enqueueAttendanceJobsForPunches(
        mockClient,
        "DEV_01",
        punches
      );

      // Both punches target 2026-10-14 and 2026-10-15
      // Because second punch is new, hasNewPunches must be true
      expect(result.jobs.every((j) => j.hasNewPunches)).toBe(true);
      // Both targets execute DO UPDATE SET version = version + 1
      expect(mockQuery.mock.calls[0][0]).toContain("DO UPDATE SET");
    });

    it("executes DO NOTHING when all punches for a target are duplicates", async () => {
      const punches: PunchWithInsertFlag[] = [
        {
          employeeCode: "EMP001",
          punchTime: new Date("2026-10-15T04:00:00.000Z"),
          isInserted: false, // duplicate replay
        },
      ];

      vi.spyOn(
        machineMappingModule,
        "resolveMachineEmployeeWithClient"
      ).mockResolvedValue({
        status: "MAPPED",
        mapping: {
          employeeId: 101,
          employeeCode: "EMP001",
          employeeName: "John Doe",
        },
        message: "Mapped",
      });

      // First call: ON CONFLICT DO NOTHING returns 0 rows (existing row)
      // Second call: SELECT returns existing row
      mockQuery
        .mockResolvedValueOnce({ rows: [], rowCount: 0 })
        .mockResolvedValueOnce({
          rows: [
            {
              id: 5,
              employee_id: 101,
              device_serial: null,
              employee_code: null,
              work_date: "2026-10-14",
              status: "PROCESSING",
              version: 3,
            },
          ],
          rowCount: 1,
        })
        .mockResolvedValueOnce({ rows: [], rowCount: 0 })
        .mockResolvedValueOnce({
          rows: [
            {
              id: 6,
              employee_id: 101,
              device_serial: null,
              employee_code: null,
              work_date: "2026-10-15",
              status: "PROCESSING",
              version: 3,
            },
          ],
          rowCount: 1,
        });

      const result = await enqueueAttendanceJobsForPunches(
        mockClient,
        "DEV_01",
        punches
      );

      expect(mockQuery.mock.calls[0][0]).toContain("DO NOTHING");
      expect(result.jobs[0].action).toBe("UNCHANGED");
      expect(result.jobs[0].version).toBe(3);
      expect(result.jobs[0].status).toBe("PROCESSING");
    });

    it("falls back to unmapped QUARANTINED queue target when mapping is ambiguous or unknown", async () => {
      const punches: PunchWithInsertFlag[] = [
        {
          employeeCode: "UNKNOWN_99",
          punchTime: new Date("2026-10-15T04:00:00.000Z"),
          isInserted: true,
        },
      ];

      vi.spyOn(
        machineMappingModule,
        "resolveMachineEmployeeWithClient"
      ).mockResolvedValue({
        status: "AMBIGUOUS_MACHINE_MAPPING",
        mapping: null,
        message: "Multiple mappings",
      });

      mockQuery.mockResolvedValue({
        rows: [
          {
            id: 99,
            employee_id: null,
            device_serial: "DEV_01",
            employee_code: "UNKNOWN_99",
            work_date: "2026-10-14",
            status: "QUARANTINED",
            version: 1,
          },
        ],
        rowCount: 1,
      });

      const result = await enqueueAttendanceJobsForPunches(
        mockClient,
        "DEV_01",
        punches
      );

      expect(result.mappedTargetsCount).toBe(0);
      expect(result.unmappedTargetsCount).toBe(2);
      expect(result.jobs[0].status).toBe("QUARANTINED");
      expect(result.jobs[0].employeeId).toBeNull();
      expect(result.jobs[0].deviceSerial).toBe("DEV_01");
      expect(result.jobs[0].employeeCode).toBe("UNKNOWN_99");
    });

    it("handles mapping change between date T and date T-1 independently", async () => {
      const punches: PunchWithInsertFlag[] = [
        {
          employeeCode: "EMP_TRANSFER",
          punchTime: new Date("2026-10-15T04:00:00.000Z"), // T = 2026-10-15, T-1 = 2026-10-14
          isInserted: true,
        },
      ];

      // On T, mapped to employee 200. On T-1, mapped to employee 100.
      vi.spyOn(
        machineMappingModule,
        "resolveMachineEmployeeWithClient"
      ).mockImplementation(async (_client, _code, _dev, date) => {
        if (date === "2026-10-15") {
          return {
            status: "MAPPED",
            mapping: {
              employeeId: 200,
              employeeCode: "EMP_TRANSFER",
              employeeName: "New Owner",
            },
            message: "Mapped",
          };
        }
        return {
          status: "MAPPED",
          mapping: {
            employeeId: 100,
            employeeCode: "EMP_TRANSFER",
            employeeName: "Old Owner",
          },
          message: "Mapped",
        };
      });

      mockQuery.mockResolvedValue({
        rows: [
          {
            id: 1,
            employee_id: 100,
            device_serial: null,
            employee_code: null,
            work_date: "2026-10-14",
            status: "PENDING",
            version: 1,
          },
        ],
        rowCount: 1,
      });

      const result = await enqueueAttendanceJobsForPunches(
        mockClient,
        "DEV_01",
        punches
      );

      expect(result.mappedTargetsCount).toBe(2);
      // Mapped targets must be sorted by (employee_id ASC, work_date ASC)
      // 100 on 2026-10-14 is first, 200 on 2026-10-15 is second!
      expect(mockQuery.mock.calls[0][1]).toEqual([100, "2026-10-14"]);
      expect(mockQuery.mock.calls[1][1]).toEqual([200, "2026-10-15"]);
    });

    describe("Queue claim and lease metadata invariants on UPSERT", () => {
      it("generates mapped UPSERT SQL that clears claim fields on COMPLETED/FAILED/QUARANTINED and preserves them on PROCESSING/RETRY", async () => {
        const punches: PunchWithInsertFlag[] = [
          {
            employeeCode: "EMP001",
            punchTime: new Date("2026-10-15T04:00:00.000Z"),
            isInserted: true,
          },
        ];

        vi.spyOn(
          machineMappingModule,
          "resolveMachineEmployeeWithClient"
        ).mockResolvedValue({
          status: "MAPPED",
          mapping: {
            employeeId: 101,
            employeeCode: "EMP001",
            employeeName: "John Doe",
          },
          message: "Mapped",
        });

        mockQuery.mockResolvedValue({
          rows: [
            {
              id: 1,
              employee_id: 101,
              device_serial: null,
              employee_code: null,
              work_date: "2026-10-14",
              status: "PENDING",
              version: 2,
              claim_token: null,
              claimed_at: null,
              lease_expires_at: null,
            },
          ],
          rowCount: 1,
        });

        await enqueueAttendanceJobsForPunches(
          mockClient,
          "DEV_01",
          punches
        );

        const sql = String(mockQuery.mock.calls[0][0]).replace(/\s+/g, " ");
        expect(sql).toContain("claim_token = CASE WHEN attendance_processing_jobs.status IN ('COMPLETED', 'FAILED', 'QUARANTINED') THEN NULL ELSE attendance_processing_jobs.claim_token END");
        expect(sql).toContain("claimed_at = CASE WHEN attendance_processing_jobs.status IN ('COMPLETED', 'FAILED', 'QUARANTINED') THEN NULL ELSE attendance_processing_jobs.claimed_at END");
        expect(sql).toContain("lease_expires_at = CASE WHEN attendance_processing_jobs.status IN ('COMPLETED', 'FAILED', 'QUARANTINED') THEN NULL ELSE attendance_processing_jobs.lease_expires_at END");
      });

      it("generates unmapped UPSERT SQL that explicitly clears claim fields to NULL", async () => {
        const punches: PunchWithInsertFlag[] = [
          {
            employeeCode: "UNMAPPED_01",
            punchTime: new Date("2026-10-15T04:00:00.000Z"),
            isInserted: true,
          },
        ];

        vi.spyOn(
          machineMappingModule,
          "resolveMachineEmployeeWithClient"
        ).mockResolvedValue({
          status: "UNKNOWN_MACHINE_USER",
          mapping: null,
          message: "Unknown",
        });

        mockQuery.mockResolvedValue({
          rows: [
            {
              id: 1,
              employee_id: null,
              device_serial: "DEV_01",
              employee_code: "UNMAPPED_01",
              work_date: "2026-10-14",
              status: "QUARANTINED",
              version: 2,
              claim_token: null,
              claimed_at: null,
              lease_expires_at: null,
            },
          ],
          rowCount: 1,
        });

        await enqueueAttendanceJobsForPunches(
          mockClient,
          "DEV_01",
          punches
        );

        const sql = String(mockQuery.mock.calls[0][0]).replace(/\s+/g, " ");
        expect(sql).toContain("status = 'QUARANTINED'");
        expect(sql).toContain("claim_token = NULL");
        expect(sql).toContain("claimed_at = NULL");
        expect(sql).toContain("lease_expires_at = NULL");
      });

      it("returns NULL claim metadata when mapped COMPLETED/FAILED/QUARANTINED job reopens to PENDING", async () => {
        const punches: PunchWithInsertFlag[] = [
          {
            employeeCode: "EMP001",
            punchTime: new Date("2026-10-15T04:00:00.000Z"),
            isInserted: true,
          },
        ];

        vi.spyOn(
          machineMappingModule,
          "resolveMachineEmployeeWithClient"
        ).mockResolvedValue({
          status: "MAPPED",
          mapping: {
            employeeId: 101,
            employeeCode: "EMP001",
            employeeName: "John Doe",
          },
          message: "Mapped",
        });

        mockQuery.mockResolvedValue({
          rows: [
            {
              id: 1,
              employee_id: 101,
              device_serial: null,
              employee_code: null,
              work_date: "2026-10-14",
              status: "PENDING",
              version: 2,
              claim_token: null,
              claimed_at: null,
              lease_expires_at: null,
            },
          ],
          rowCount: 1,
        });

        const result = await enqueueAttendanceJobsForPunches(
          mockClient,
          "DEV_01",
          punches
        );

        expect(result.jobs[0].status).toBe("PENDING");
        expect(result.jobs[0].claimToken).toBeNull();
        expect(result.jobs[0].claimedAt).toBeNull();
        expect(result.jobs[0].leaseExpiresAt).toBeNull();
      });

      it("preserves active claim_token, claimed_at, and lease_expires_at when PROCESSING job receives new punch", async () => {
        const punches: PunchWithInsertFlag[] = [
          {
            employeeCode: "EMP001",
            punchTime: new Date("2026-10-15T04:00:00.000Z"),
            isInserted: true,
          },
        ];

        vi.spyOn(
          machineMappingModule,
          "resolveMachineEmployeeWithClient"
        ).mockResolvedValue({
          status: "MAPPED",
          mapping: {
            employeeId: 101,
            employeeCode: "EMP001",
            employeeName: "John Doe",
          },
          message: "Mapped",
        });

        const activeClaimToken = "c0eebc99-9c0b-4ef8-bb6d-6bb9bd380a33";
        const claimedAt = new Date("2026-10-15T04:00:00.000Z");
        const leaseExpiresAt = new Date("2026-10-15T04:10:00.000Z");

        mockQuery.mockResolvedValue({
          rows: [
            {
              id: 1,
              employee_id: 101,
              device_serial: null,
              employee_code: null,
              work_date: "2026-10-14",
              status: "PROCESSING",
              version: 2,
              claim_token: activeClaimToken,
              claimed_at: claimedAt,
              lease_expires_at: leaseExpiresAt,
            },
          ],
          rowCount: 1,
        });

        const result = await enqueueAttendanceJobsForPunches(
          mockClient,
          "DEV_01",
          punches
        );

        expect(result.jobs[0].status).toBe("PROCESSING");
        expect(result.jobs[0].version).toBe(2);
        expect(result.jobs[0].claimToken).toBe(activeClaimToken);
        expect(result.jobs[0].claimedAt).toEqual(claimedAt);
        expect(result.jobs[0].leaseExpiresAt).toEqual(leaseExpiresAt);
      });

      it("preserves RETRY status, backoff lease, and claim metadata when RETRY job receives new punch", async () => {
        const punches: PunchWithInsertFlag[] = [
          {
            employeeCode: "EMP001",
            punchTime: new Date("2026-10-15T04:00:00.000Z"),
            isInserted: true,
          },
        ];

        vi.spyOn(
          machineMappingModule,
          "resolveMachineEmployeeWithClient"
        ).mockResolvedValue({
          status: "MAPPED",
          mapping: {
            employeeId: 101,
            employeeCode: "EMP001",
            employeeName: "John Doe",
          },
          message: "Mapped",
        });

        const backoffExpiry = new Date("2026-10-15T04:05:00.000Z");

        mockQuery.mockResolvedValue({
          rows: [
            {
              id: 1,
              employee_id: 101,
              device_serial: null,
              employee_code: null,
              work_date: "2026-10-14",
              status: "RETRY",
              version: 3,
              claim_token: null,
              claimed_at: null,
              lease_expires_at: backoffExpiry,
            },
          ],
          rowCount: 1,
        });

        const result = await enqueueAttendanceJobsForPunches(
          mockClient,
          "DEV_01",
          punches
        );

        expect(result.jobs[0].status).toBe("RETRY");
        expect(result.jobs[0].version).toBe(3);
        expect(result.jobs[0].claimToken).toBeNull();
        expect(result.jobs[0].leaseExpiresAt).toEqual(backoffExpiry);
      });

      it("leaves all fields completely untouched on duplicate-only replay", async () => {
        const punches: PunchWithInsertFlag[] = [
          {
            employeeCode: "EMP001",
            punchTime: new Date("2026-10-15T04:00:00.000Z"),
            isInserted: false, // duplicate replay
          },
        ];

        vi.spyOn(
          machineMappingModule,
          "resolveMachineEmployeeWithClient"
        ).mockResolvedValue({
          status: "MAPPED",
          mapping: {
            employeeId: 101,
            employeeCode: "EMP001",
            employeeName: "John Doe",
          },
          message: "Mapped",
        });

        const activeClaimToken = "d0eebc99-9c0b-4ef8-bb6d-6bb9bd380a44";
        const backoffExpiry = new Date("2026-10-15T04:05:00.000Z");

        // ON CONFLICT DO NOTHING returns 0 rows
        // SELECT returns untouched row
        mockQuery
          .mockResolvedValueOnce({ rows: [], rowCount: 0 })
          .mockResolvedValueOnce({
            rows: [
              {
                id: 1,
                employee_id: 101,
                device_serial: null,
                employee_code: null,
                work_date: "2026-10-14",
                status: "RETRY",
                version: 2,
                claim_token: activeClaimToken,
                claimed_at: null,
                lease_expires_at: backoffExpiry,
              },
            ],
            rowCount: 1,
          })
          .mockResolvedValueOnce({ rows: [], rowCount: 0 })
          .mockResolvedValueOnce({
            rows: [
              {
                id: 2,
                employee_id: 101,
                device_serial: null,
                employee_code: null,
                work_date: "2026-10-15",
                status: "RETRY",
                version: 2,
                claim_token: activeClaimToken,
                claimed_at: null,
                lease_expires_at: backoffExpiry,
              },
            ],
            rowCount: 1,
          });

        const result = await enqueueAttendanceJobsForPunches(
          mockClient,
          "DEV_01",
          punches
        );

        expect(result.jobs[0].action).toBe("UNCHANGED");
        expect(result.jobs[0].status).toBe("RETRY");
        expect(result.jobs[0].version).toBe(2);
        expect(result.jobs[0].claimToken).toBe(activeClaimToken);
        expect(result.jobs[0].leaseExpiresAt).toEqual(backoffExpiry);

        // Verify ON CONFLICT DO NOTHING query was executed
        const insertSql = String(mockQuery.mock.calls[0][0]).replace(/\s+/g, " ");
        expect(insertSql).toContain("ON CONFLICT (employee_id, work_date) WHERE employee_id IS NOT NULL DO NOTHING");
      });
    });

    describe("workDate serialization and text casting", () => {
      it("mapped UPSERT requests work_date::text in RETURNING and returns exact YYYY-MM-DD string", async () => {
        const punches: PunchWithInsertFlag[] = [
          {
            employeeCode: "EMP001",
            punchTime: new Date("2026-10-15T04:00:00.000Z"),
            isInserted: true,
          },
        ];

        vi.spyOn(
          machineMappingModule,
          "resolveMachineEmployeeWithClient"
        ).mockResolvedValue({
          status: "MAPPED",
          mapping: {
            employeeId: 101,
            employeeCode: "EMP001",
            employeeName: "John Doe",
          },
          message: "Mapped",
        });

        mockQuery
          .mockResolvedValueOnce({
            rows: [
              {
                id: 1,
                employee_id: 101,
                device_serial: null,
                employee_code: null,
                work_date: "2026-10-14",
                status: "PENDING",
                version: 1,
                claim_token: null,
                claimed_at: null,
                lease_expires_at: null,
              },
            ],
            rowCount: 1,
          })
          .mockResolvedValueOnce({
            rows: [
              {
                id: 2,
                employee_id: 101,
                device_serial: null,
                employee_code: null,
                work_date: "2026-10-15",
                status: "PENDING",
                version: 1,
                claim_token: null,
                claimed_at: null,
                lease_expires_at: null,
              },
            ],
            rowCount: 1,
          });

        const result = await enqueueAttendanceJobsForPunches(
          mockClient,
          "DEV_01",
          punches
        );

        // Verify SQL includes text cast in RETURNING
        const mappedSql = String(mockQuery.mock.calls[0][0]).replace(/\s+/g, " ");
        expect(mappedSql).toContain("attendance_processing_jobs.work_date::text AS work_date");

        // Verify exact YYYY-MM-DD string format
        expect(result.jobs[0].workDate).toBe("2026-10-14");
        expect(result.jobs[1].workDate).toBe("2026-10-15");
        expect(result.jobs[0].workDate).not.toContain("GMT");
        expect(result.jobs[1].workDate).not.toContain("GMT");
      });

      it("unmapped UPSERT requests work_date::text in RETURNING and returns exact YYYY-MM-DD string", async () => {
        const punches: PunchWithInsertFlag[] = [
          {
            employeeCode: "UNKNOWN_99",
            punchTime: new Date("2026-10-15T04:00:00.000Z"),
            isInserted: true,
          },
        ];

        vi.spyOn(
          machineMappingModule,
          "resolveMachineEmployeeWithClient"
        ).mockResolvedValue({
          status: "UNKNOWN_MACHINE_USER",
          mapping: null,
          message: "Unknown",
        });

        mockQuery
          .mockResolvedValueOnce({
            rows: [
              {
                id: 1,
                employee_id: null,
                device_serial: "DEV_01",
                employee_code: "UNKNOWN_99",
                work_date: "2026-10-14",
                status: "QUARANTINED",
                version: 1,
                claim_token: null,
                claimed_at: null,
                lease_expires_at: null,
              },
            ],
            rowCount: 1,
          })
          .mockResolvedValueOnce({
            rows: [
              {
                id: 2,
                employee_id: null,
                device_serial: "DEV_01",
                employee_code: "UNKNOWN_99",
                work_date: "2026-10-15",
                status: "QUARANTINED",
                version: 1,
                claim_token: null,
                claimed_at: null,
                lease_expires_at: null,
              },
            ],
            rowCount: 1,
          });

        const result = await enqueueAttendanceJobsForPunches(
          mockClient,
          "DEV_01",
          punches
        );

        // Verify unmapped SQL includes text cast in RETURNING
        const unmappedSql = String(mockQuery.mock.calls[0][0]).replace(/\s+/g, " ");
        expect(unmappedSql).toContain("attendance_processing_jobs.work_date::text AS work_date");

        // Verify exact YYYY-MM-DD string format
        expect(result.jobs[0].workDate).toBe("2026-10-14");
        expect(result.jobs[1].workDate).toBe("2026-10-15");
        expect(result.jobs[0].workDate).not.toContain("GMT");
        expect(result.jobs[1].workDate).not.toContain("GMT");
      });

      it("duplicate-only SELECT queries request work_date::text", async () => {
        const punches: PunchWithInsertFlag[] = [
          {
            employeeCode: "EMP001",
            punchTime: new Date("2026-10-15T04:00:00.000Z"),
            isInserted: false,
          },
        ];

        vi.spyOn(
          machineMappingModule,
          "resolveMachineEmployeeWithClient"
        ).mockResolvedValue({
          status: "MAPPED",
          mapping: {
            employeeId: 101,
            employeeCode: "EMP001",
            employeeName: "John Doe",
          },
          message: "Mapped",
        });

        mockQuery
          .mockResolvedValueOnce({ rows: [], rowCount: 0 })
          .mockResolvedValueOnce({
            rows: [
              {
                id: 1,
                employee_id: 101,
                device_serial: null,
                employee_code: null,
                work_date: "2026-10-14",
                status: "PENDING",
                version: 1,
                claim_token: null,
                claimed_at: null,
                lease_expires_at: null,
              },
            ],
            rowCount: 1,
          })
          .mockResolvedValueOnce({ rows: [], rowCount: 0 })
          .mockResolvedValueOnce({
            rows: [
              {
                id: 2,
                employee_id: 101,
                device_serial: null,
                employee_code: null,
                work_date: "2026-10-15",
                status: "PENDING",
                version: 1,
                claim_token: null,
                claimed_at: null,
                lease_expires_at: null,
              },
            ],
            rowCount: 1,
          });

        const result = await enqueueAttendanceJobsForPunches(
          mockClient,
          "DEV_01",
          punches
        );

        // Verify duplicate-only SELECT query uses work_date::text AS work_date
        const selectSql = String(mockQuery.mock.calls[1][0]).replace(/\s+/g, " ");
        expect(selectSql).toContain("work_date::text AS work_date");

        expect(result.jobs[0].workDate).toBe("2026-10-14");
        expect(result.jobs[1].workDate).toBe("2026-10-15");
      });
    });
  });
});
