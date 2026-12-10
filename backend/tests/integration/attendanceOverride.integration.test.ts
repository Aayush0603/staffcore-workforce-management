import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import request from "supertest";
import { Pool } from "pg";
import {
  createIntegrationTestPool,
  verifyIntegrationDatabasePreflight,
} from "./testDbConfig";
import {
  createEmptyTrackedFixtures,
  generateRunId,
  createTestDepartment,
  createTestShift,
  createTestEmployee,
  createTestUser,
  generateTestAuthToken,
  assignTestDailyDuty,
  createTestAttendance,
  cleanupTrackedFixtures,
  type TrackedFixtures,
} from "./fixtureTracker";
import {
  syncAttendanceToDatabaseWithClient,
  type AttendanceSyncResult,
} from "../../src/services/attendanceMachine/attendanceSync.service";
import type { ProcessedAttendance } from "../../src/services/attendanceMachine/types";
import app from "../../src/app";

/**
 * Diagnostic helper to format error details from syncAttendanceToDatabaseWithClient
 * extracting exact property names (employeeId, machineUserId, workDate, action, message, and code).
 */
function formatSyncDetails(details: AttendanceSyncResult["details"]): string {
  return details
    .map((d: any) => {
      const empId = d.employeeId !== undefined && d.employeeId !== null ? d.employeeId : "null";
      const mUserId = d.machineUserId ?? "null";
      const wDate = d.workDate ?? "null";
      const action = d.action ?? "UNKNOWN";
      const msg = d.message ?? "No message";
      const code = d.code ?? d.errorCode ?? (d as any).error?.code ?? "N/A";
      return `[employeeId=${empId}, machineUserId=${mUserId}, workDate=${wDate}, action=${action}, message=${msg}, code=${code}]`;
    })
    .join("; ");
}

// Dynamic active integration pool reference for top-level Vitest mocking
let activeIntegrationPool: Pool | null = null;
let shouldFailAuditInsert = false;

vi.mock("../../src/config/db", () => ({
  default: new Proxy(
    {},
    {
      get(_target, prop) {
        if (!activeIntegrationPool) {
          throw new Error(
            "FATAL: Application attempted to query database before integration test pool was initialized."
          );
        }
        return (activeIntegrationPool as any)[prop];
      },
    }
  ),
  __esModule: true,
}));

// Safety Guard: Require explicit opt-in environment variable.
const isIntegrationOptIn =
  process.env.RUN_LOCAL_ATTENDANCE_INTEGRATION_TESTS === "true";

describe.skipIf(!isIntegrationOptIn)(
  "Task 3.4.5.6 — Local PostgreSQL Attendance Manual Override Integration Tests",
  () => {
    let testPool: Pool;
    let RUN_ID: string;
    let tracked: TrackedFixtures;

    let adminUser: { id: number; username: string; role: string; employee_id: number | null; token_version: number };
    let employeeUser: { id: number; username: string; role: string; employee_id: number | null; token_version: number };
    let adminToken: string;
    let employeeToken: string;

    let testDeptId: number;
    let testShiftId: number;
    let testEmployeeId: number;
    let attendanceDate: string;

    beforeAll(async () => {
      // 1. Initialize dedicated integration test pool
      testPool = createIntegrationTestPool();

      // Helper function to attach audit INSERT interceptor to a PoolClient idempotently
      const attachAuditInterceptor = (client: any) => {
        if (!client || client.__auditInterceptorAttached) {
          return client;
        }
        client.__auditInterceptorAttached = true;
        const originalClientQuery = client.query.bind(client);

        client.query = function (queryText: any, ...queryParams: any[]) {
          const text =
            typeof queryText === "string"
              ? queryText
              : queryText && typeof queryText.text === "string"
              ? queryText.text
              : "";

          if (shouldFailAuditInsert && text.includes("INSERT INTO audit_logs")) {
            const simulatedError = new Error(
              "Simulated database failure during transactional audit log insertion"
            );
            const lastArg = queryParams[queryParams.length - 1];
            if (typeof lastArg === "function") {
              return lastArg(simulatedError);
            }
            return Promise.reject(simulatedError);
          }

          return originalClientQuery(queryText, ...queryParams);
        };

        return client;
      };

      // Wrap testPool.connect to safely support BOTH Promise and Callback calling conventions
      const originalPoolConnect = testPool.connect.bind(testPool);

      (testPool as any).connect = function (...args: any[]) {
        // Calling convention 1: Callback provided -> connect(callback) (used internally by pg-pool's pool.query)
        if (typeof args[0] === "function") {
          const callback = args[0];
          return (originalPoolConnect as any)((err: any, client: any, release: any) => {
            if (err || !client) {
              return callback(err, client, release);
            }
            attachAuditInterceptor(client);
            return callback(null, client, release);
          });
        }

        // Calling convention 2: Promise-based -> connect(): Promise<PoolClient>
        return (originalPoolConnect as any)().then((client: any) => {
          attachAuditInterceptor(client);
          return client;
        });
      };

      activeIntegrationPool = testPool;

      // 2. Strict read-only database preflight check
      const preflight = await verifyIntegrationDatabasePreflight(testPool);
      expect(preflight.currentDatabase.endsWith("_test")).toBe(true);

      // 3. Initialize tracked fixtures
      RUN_ID = generateRunId();
      tracked = createEmptyTrackedFixtures(RUN_ID);
      attendanceDate = "2026-11-20";

      // 4. Create core fixtures
      testDeptId = await createTestDepartment(testPool, tracked, `${RUN_ID}_DEPT`);
      testShiftId = await createTestShift(
        testPool,
        tracked,
        `${RUN_ID}_SHIFT_8H`,
        "09:00:00",
        "17:00:00",
        8.00
      );
      testEmployeeId = await createTestEmployee(
        testPool,
        tracked,
        `${RUN_ID}_EMP01`,
        "Test Integration Employee",
        testDeptId,
        testShiftId
      );

      adminUser = await createTestUser(
        testPool,
        tracked,
        `${RUN_ID}_admin`,
        "ADMIN",
        null
      );
      employeeUser = await createTestUser(
        testPool,
        tracked,
        `${RUN_ID}_emp`,
        "EMPLOYEE",
        testEmployeeId
      );

      adminToken = generateTestAuthToken(adminUser);
      employeeToken = generateTestAuthToken(employeeUser);

      // Assign daily duty for shift resolution
      await assignTestDailyDuty(testPool, tracked, testEmployeeId, testShiftId, attendanceDate);
    });

    afterAll(async () => {
      if (testPool && tracked) {
        try {
          await cleanupTrackedFixtures(testPool, tracked);
        } finally {
          activeIntegrationPool = null;
          await testPool.end();
        }
      }
    });

    let primaryAttendanceId: number;

    it("Scenario A: Machine attendance record creation", async () => {
      const client = await testPool.connect();
      let transactionOpen = false;
      try {
        await client.query("BEGIN");
        transactionOpen = true;

        const initialMachineRecord: ProcessedAttendance = {
          employeeId: testEmployeeId,
          employeeCode: `${RUN_ID}_EMP01`,
          employeeName: "Test Integration Employee",
          machineUserId: `${RUN_ID}_M01`,
          workDate: attendanceDate,
          checkIn: `${attendanceDate} 09:00:00`,
          checkOut: `${attendanceDate} 17:00:00`,
          totalHours: 8.00,
          overtimeHours: 0.00,
          attendanceStatus: "PRESENT",
          requiredHours: 8.00,
          processingStatus: "PROCESSED",
          message: "Attendance processed successfully",
        };

        const syncResult = await syncAttendanceToDatabaseWithClient(client, [initialMachineRecord]);
        if (syncResult.errors > 0) {
          throw new Error(
            `Scenario A sync failed with ${syncResult.errors} error(s): ${formatSyncDetails(syncResult.details)}`
          );
        }
        expect(syncResult.inserted).toBe(1);

        await client.query("COMMIT");
        transactionOpen = false;

        // Verify inserted row in database
        const res = await testPool.query(
          `SELECT id, status, total_hours, overtime_hours, fine_minutes,
                  is_manual_override, override_user_id, machine_status, machine_total_hours,
                  has_machine_conflict
           FROM attendance
           WHERE employee_id = $1 AND attendance_date = $2`,
          [testEmployeeId, attendanceDate]
        );
        expect(res.rows.length).toBe(1);
        const row = res.rows[0];
        primaryAttendanceId = row.id;
        tracked.attendanceIds.push(primaryAttendanceId);

        expect(row.status).toBe("PRESENT");
        expect(Number(row.total_hours)).toBe(8.00);
        expect(Number(row.overtime_hours)).toBe(0.00);
        expect(row.is_manual_override).toBe(false);
        expect(row.override_user_id).toBeNull();
        expect(row.machine_status).toBe("PRESENT");
        expect(Number(row.machine_total_hours)).toBe(8.00);
        expect(row.has_machine_conflict).toBe(false);
      } catch (err) {
        if (transactionOpen) {
          try {
            await client.query("ROLLBACK");
          } catch {
            // Safely ignore rollback failure if transaction was already aborted/closed
          }
          transactionOpen = false;
        }
        throw err;
      } finally {
        client.release();
      }
    });

    it("Scenario B: ADMIN manual override with valid reason", async () => {
      expect(primaryAttendanceId, "Scenario B blocked: Scenario A did not complete successfully").toBeDefined();

      const payload = {
        status: "PRESENT",
        remarks: "Approved administrative review and fine",
        overtime_hours: 0,
        fine_minutes: 30,
        override_reason: "Family medical emergency verification",
      };

      const res = await request(app)
        .put(`/api/attendance/${primaryAttendanceId}`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send(payload);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.status).toBe("PRESENT");
      expect(res.body.data.is_manual_override).toBe(true);
      expect(res.body.data.override_user_id).toBe(adminUser.id);
      expect(res.body.data.override_reason).toBe("Family medical emergency verification");
      expect(res.body.data.fine_minutes).toBe(30);

      // Verify directly in DB: total_hours remains 8.00 (not manually editable)
      const dbRes = await testPool.query(
        `SELECT status, remarks, overtime_hours, fine_minutes, total_hours,
                is_manual_override, override_user_id, override_reason,
                machine_status, machine_total_hours, has_machine_conflict
         FROM attendance WHERE id = $1`,
        [primaryAttendanceId]
      );
      const row = dbRes.rows[0];
      expect(row.status).toBe("PRESENT");
      expect(row.remarks).toBe("Approved administrative review and fine");
      expect(Number(row.fine_minutes)).toBe(30);
      expect(Number(row.total_hours)).toBe(8.00); // Unaltered by manual override
      expect(row.is_manual_override).toBe(true);
      expect(row.override_reason).toBe("Family medical emergency verification");
      expect(row.has_machine_conflict).toBe(false); // Initially false before sync
    });

    it("Scenario C.1: Unchanged machine synchronization while override is active (no false conflict)", async () => {
      expect(primaryAttendanceId, "Scenario C.1 blocked: Scenario A did not complete successfully").toBeDefined();

      const client = await testPool.connect();
      let transactionOpen = false;
      try {
        await client.query("BEGIN");
        transactionOpen = true;

        // Device resends exact same punches and calculations (8.00h, 0.00h OT, PRESENT)
        const unchangedMachineRecord: ProcessedAttendance = {
          employeeId: testEmployeeId,
          employeeCode: `${RUN_ID}_EMP01`,
          employeeName: "Test Integration Employee",
          machineUserId: `${RUN_ID}_M01`,
          workDate: attendanceDate,
          checkIn: `${attendanceDate} 09:00:00`,
          checkOut: `${attendanceDate} 17:00:00`,
          totalHours: 8.00,
          overtimeHours: 0.00,
          attendanceStatus: "PRESENT",
          requiredHours: 8.00,
          processingStatus: "PROCESSED",
          message: "Attendance processed successfully",
        };

        const syncResult = await syncAttendanceToDatabaseWithClient(client, [unchangedMachineRecord]);
        if (syncResult.errors > 0) {
          throw new Error(
            `Scenario C.1 sync failed with ${syncResult.errors} error(s): ${formatSyncDetails(syncResult.details)}`
          );
        }
        expect(syncResult.updated).toBe(1);

        await client.query("COMMIT");
        transactionOpen = false;

        // Verify in database:
        // - Manual HR primary fields remain unchanged
        // - Machine shadow fields remain unchanged
        // - has_machine_conflict remains false
        // - conflict_details remains null (no false conflict generated)
        const dbRes = await testPool.query(
          `SELECT status, remarks, overtime_hours, fine_minutes, total_hours,
                  is_manual_override, machine_status, machine_total_hours, machine_overtime_hours,
                  machine_check_out::text AS machine_check_out, has_machine_conflict, conflict_details
           FROM attendance WHERE id = $1`,
          [primaryAttendanceId]
        );
        const row = dbRes.rows[0];

        expect(row.status).toBe("PRESENT");
        expect(row.remarks).toBe("Approved administrative review and fine");
        expect(Number(row.fine_minutes)).toBe(30);
        expect(Number(row.overtime_hours)).toBe(0.00);
        expect(Number(row.total_hours)).toBe(8.00);
        expect(row.is_manual_override).toBe(true);

        expect(row.machine_status).toBe("PRESENT");
        expect(Number(row.machine_total_hours)).toBe(8.00);
        expect(Number(row.machine_overtime_hours)).toBe(0.00);
        expect(row.machine_check_out).toContain("17:00:00");

        expect(row.has_machine_conflict).toBe(false);
        expect(row.conflict_details).toBeNull();
      } catch (err) {
        if (transactionOpen) {
          try {
            await client.query("ROLLBACK");
          } catch {
            // ignore rollback error
          }
          transactionOpen = false;
        }
        throw err;
      } finally {
        client.release();
      }
    });

    it("Scenario C.2: Changed machine synchronization while override is active (genuine conflict detected)", async () => {
      expect(primaryAttendanceId, "Scenario C.2 blocked: Scenario A did not complete successfully").toBeDefined();

      const client = await testPool.connect();
      let transactionOpen = false;
      try {
        await client.query("BEGIN");
        transactionOpen = true;

        // Device reports updated punch extending to 18:00 (9h total, 1h OT)
        const updatedMachineRecord: ProcessedAttendance = {
          employeeId: testEmployeeId,
          employeeCode: `${RUN_ID}_EMP01`,
          employeeName: "Test Integration Employee",
          machineUserId: `${RUN_ID}_M01`,
          workDate: attendanceDate,
          checkIn: `${attendanceDate} 09:00:00`,
          checkOut: `${attendanceDate} 18:00:00`,
          totalHours: 9.00,
          overtimeHours: 1.00,
          attendanceStatus: "PRESENT",
          requiredHours: 8.00,
          processingStatus: "PROCESSED",
          message: "Attendance processed successfully",
        };

        const syncResult = await syncAttendanceToDatabaseWithClient(client, [updatedMachineRecord]);
        if (syncResult.errors > 0) {
          throw new Error(
            `Scenario C.2 sync failed with ${syncResult.errors} error(s): ${formatSyncDetails(syncResult.details)}`
          );
        }
        expect(syncResult.updated).toBe(1);

        await client.query("COMMIT");
        transactionOpen = false;
      } catch (err) {
        if (transactionOpen) {
          try {
            await client.query("ROLLBACK");
          } catch {
            // ignore rollback error
          }
          transactionOpen = false;
        }
        throw err;
      } finally {
        client.release();
      }
    });

    it("Scenario D: Verification that primary HR values remain unchanged and machine shadow values update", async () => {
      expect(primaryAttendanceId, "Scenario D blocked: Scenario A did not complete successfully").toBeDefined();

      const dbRes = await testPool.query(
        `SELECT status, remarks, overtime_hours, fine_minutes, total_hours,
                is_manual_override, machine_status, machine_total_hours, machine_overtime_hours,
                machine_check_out::text AS machine_check_out
         FROM attendance WHERE id = $1`,
        [primaryAttendanceId]
      );
      const row = dbRes.rows[0];

      // Primary HR fields strictly preserved
      expect(row.status).toBe("PRESENT");
      expect(row.remarks).toBe("Approved administrative review and fine");
      expect(Number(row.overtime_hours)).toBe(0.00);
      expect(Number(row.fine_minutes)).toBe(30);
      expect(Number(row.total_hours)).toBe(8.00);
      expect(row.is_manual_override).toBe(true);

      // Machine shadow columns updated with biometric truth
      expect(row.machine_status).toBe("PRESENT");
      expect(Number(row.machine_total_hours)).toBe(9.00);
      expect(Number(row.machine_overtime_hours)).toBe(1.00);
      expect(row.machine_check_out).toContain("18:00:00");
    });

    it("Scenario E: Conflict detection", async () => {
      expect(primaryAttendanceId, "Scenario E blocked: Scenario A did not complete successfully").toBeDefined();

      const dbRes = await testPool.query(
        `SELECT has_machine_conflict, conflict_details
         FROM attendance WHERE id = $1`,
        [primaryAttendanceId]
      );
      const row = dbRes.rows[0];

      expect(row.has_machine_conflict).toBe(true);
      expect(row.conflict_details).toBeTruthy();

      const details = JSON.parse(row.conflict_details);
      expect(Array.isArray(details.differences)).toBe(true);
      expect(details.differences.some((d: string) => d.includes("total_hours: manual 8.00 vs machine 9.00"))).toBe(true);
      expect(details.differences.some((d: string) => d.includes("overtime_hours: manual 0.00 vs machine 1.00"))).toBe(true);
    });

    it("Scenario F: Successful clear override with a valid shift and machine snapshot", async () => {
      expect(primaryAttendanceId, "Scenario F blocked: Scenario A did not complete successfully").toBeDefined();

      const res = await request(app)
        .post(`/api/attendance/${primaryAttendanceId}/clear-override`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({
          clear_reason: "Biometric supervisor reconciled attendance with device log",
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.message).toContain("cleared and machine calculation restored successfully");
    });

    it("Scenario G: Verification of restored machine values, fine reset to 0, and remarks notice append", async () => {
      expect(primaryAttendanceId, "Scenario G blocked: Scenario A did not complete successfully").toBeDefined();

      const dbRes = await testPool.query(
        `SELECT status, total_hours, overtime_hours, fine_minutes, remarks,
                is_manual_override, override_user_id, override_at, override_reason,
                has_machine_conflict, conflict_details
         FROM attendance WHERE id = $1`,
        [primaryAttendanceId]
      );
      const row = dbRes.rows[0];

      // Machine calculation restored
      expect(row.status).toBe("PRESENT");
      expect(Number(row.total_hours)).toBe(9.00);
      expect(Number(row.overtime_hours)).toBe(1.00);

      // Fine minutes strictly reset to zero
      expect(Number(row.fine_minutes)).toBe(0);

      // Override metadata cleared
      expect(row.is_manual_override).toBe(false);
      expect(row.override_user_id).toBeNull();
      expect(row.override_at).toBeNull();
      expect(row.override_reason).toBeNull();

      // Conflict cleared
      expect(row.has_machine_conflict).toBe(false);
      expect(row.conflict_details).toBeNull();

      // Remarks preserved byte-for-byte with notice appended
      expect(row.remarks).toContain("Approved administrative review and fine");
      expect(row.remarks).toContain("[Manual override cleared on ");
    });

    it("Scenario H: Audit event verification for both manual override and clear override", async () => {
      expect(primaryAttendanceId, "Scenario H blocked: Scenario A did not complete successfully").toBeDefined();

      const dbRes = await testPool.query(
        `SELECT action, user_id, details
         FROM audit_logs
         WHERE module = 'ATTENDANCE' AND record_id = $1
         ORDER BY id ASC`,
        [primaryAttendanceId]
      );

      expect(dbRes.rows.length).toBe(2);

      const [overrideLog, clearLog] = dbRes.rows;

      expect(overrideLog.action).toBe("ATTENDANCE_MANUAL_OVERRIDE");
      expect(overrideLog.user_id).toBe(adminUser.id);
      const overrideDetails = typeof overrideLog.details === "string" ? JSON.parse(overrideLog.details) : overrideLog.details;
      expect(overrideDetails.override_reason).toBe("Family medical emergency verification");
      expect(overrideDetails.updated.fine_minutes).toBe(30);

      expect(clearLog.action).toBe("ATTENDANCE_OVERRIDE_CLEARED");
      expect(clearLog.user_id).toBe(adminUser.id);
      const clearDetails = typeof clearLog.details === "string" ? JSON.parse(clearLog.details) : clearLog.details;
      expect(clearDetails.clear_reason).toBe("Biometric supervisor reconciled attendance with device log");
      expect(clearDetails.restored_machine.status).toBe("PRESENT");
      expect(clearDetails.restored_machine.fine_minutes).toBe(0);
    });

    describe("Scenario I: Failure and rollback cases", () => {
      it("I.1: Unresolved shift rejects clearing with HTTP 422", async () => {
        // Create an unshifted employee
        const unshiftedEmpId = await createTestEmployee(
          testPool,
          tracked,
          `${RUN_ID}_UNSHIFTED`,
          "Unshifted Employee",
          testDeptId
        );
        const unshiftedAttId = await createTestAttendance(testPool, tracked, {
          employeeId: unshiftedEmpId,
          attendanceDate: "2026-11-21",
          status: "ABSENT",
          isManualOverride: true,
          overrideUserId: adminUser.id,
          overrideAt: new Date(),
          overrideReason: "Manually marked absent",
          machineStatus: "PRESENT",
          machineTotalHours: 8.00,
          machineOvertimeHours: 0.00,
          machineCheckIn: "2026-11-21 09:00:00",
          machineCheckOut: "2026-11-21 17:00:00",
        });

        const res = await request(app)
          .post(`/api/attendance/${unshiftedAttId}/clear-override`)
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ clear_reason: "Valid reason for unshifted" });

        expect(res.status).toBe(422);
        expect(res.body.message).toContain("no assigned daily duty or shift");

        // Verify rollback: row remains overridden
        const row = (await testPool.query("SELECT is_manual_override FROM attendance WHERE id = $1", [unshiftedAttId])).rows[0];
        expect(row.is_manual_override).toBe(true);
      });

      it("I.2: Incomplete machine snapshot rejects clearing with HTTP 422", async () => {
        const date2 = "2026-11-22";
        await assignTestDailyDuty(testPool, tracked, testEmployeeId, testShiftId, date2);

        const noSnapshotAttId = await createTestAttendance(testPool, tracked, {
          employeeId: testEmployeeId,
          attendanceDate: date2,
          status: "PRESENT",
          isManualOverride: true,
          overrideUserId: adminUser.id,
          overrideAt: new Date(),
          overrideReason: "Overridden",
          machineStatus: null, // Incomplete snapshot
          machineTotalHours: null,
          machineCheckIn: `${date2} 09:00:00`,
        });

        const res = await request(app)
          .post(`/api/attendance/${noSnapshotAttId}/clear-override`)
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ clear_reason: "Valid reason for clear" });

        expect(res.status).toBe(422);
        expect(res.body.message).toContain("Incomplete machine attendance snapshot");
      });

      it("I.3a: Manual override transaction rolls back completely when audit log insertion fails", async () => {
        const dateI3a = "2026-11-25";
        await assignTestDailyDuty(testPool, tracked, testEmployeeId, testShiftId, dateI3a);

        const attId = await createTestAttendance(testPool, tracked, {
          employeeId: testEmployeeId,
          attendanceDate: dateI3a,
          status: "PRESENT",
          checkIn: `${dateI3a} 09:00:00`,
          checkOut: `${dateI3a} 17:00:00`,
          totalHours: 8.00,
          overtimeHours: 0.00,
          fineMinutes: 0,
          remarks: "Pre-override remarks",
          isManualOverride: false,
          machineStatus: "PRESENT",
          machineTotalHours: 8.00,
          machineOvertimeHours: 0.00,
          machineCheckIn: `${dateI3a} 09:00:00`,
          machineCheckOut: `${dateI3a} 17:00:00`,
        });

        // Capture pre-request snapshot
        const snapshot = (await testPool.query("SELECT * FROM attendance WHERE id = $1", [attId])).rows[0];

        try {
          shouldFailAuditInsert = true;

          const res = await request(app)
            .put(`/api/attendance/${attId}`)
            .set("Authorization", `Bearer ${adminToken}`)
            .send({
              status: "HALF_DAY",
              remarks: "Mutated remarks that should roll back",
              overtime_hours: 0,
              fine_minutes: 45,
              override_reason: "Should not be persisted",
            });

          expect(res.status).toBe(500);
          expect(res.body.success).toBe(false);
          expect(res.body.message).toContain("Attendance update failed");
        } finally {
          shouldFailAuditInsert = false;
        }

        // Prove that every attendance field remains strictly identical to pre-request state
        const dbRes = await testPool.query("SELECT * FROM attendance WHERE id = $1", [attId]);
        const postRollback = dbRes.rows[0];

        expect(postRollback.status).toBe(snapshot.status);
        expect(postRollback.remarks).toBe(snapshot.remarks);
        expect(postRollback.fine_minutes).toBe(snapshot.fine_minutes);
        expect(postRollback.is_manual_override).toBe(false);
        expect(postRollback.override_user_id).toBeNull();
        expect(postRollback.override_reason).toBeNull();
        expect(postRollback.override_at).toBeNull();
        expect(Number(postRollback.total_hours)).toBe(Number(snapshot.total_hours));

        // Verify zero audit records were committed
        const auditRes = await testPool.query(
          "SELECT id FROM audit_logs WHERE module = 'ATTENDANCE' AND record_id = $1",
          [attId]
        );
        expect(auditRes.rows.length).toBe(0);
      });

      it("I.3b: Clear override transaction rolls back completely when audit log insertion fails", async () => {
        const dateI3b = "2026-11-26";
        await assignTestDailyDuty(testPool, tracked, testEmployeeId, testShiftId, dateI3b);

        const attId = await createTestAttendance(testPool, tracked, {
          employeeId: testEmployeeId,
          attendanceDate: dateI3b,
          status: "HALF_DAY",
          checkIn: `${dateI3b} 09:00:00`,
          checkOut: `${dateI3b} 17:00:00`,
          totalHours: 8.00,
          overtimeHours: 0.00,
          fineMinutes: 50,
          remarks: "Original manual remarks",
          isManualOverride: true,
          overrideUserId: adminUser.id,
          overrideAt: new Date(),
          overrideReason: "Pre-existing override justification",
          hasMachineConflict: true,
          conflictDetails: '{"differences":["status mismatch"]}',
          machineStatus: "PRESENT",
          machineTotalHours: 8.00,
          machineOvertimeHours: 0.00,
          machineCheckIn: `${dateI3b} 09:00:00`,
          machineCheckOut: `${dateI3b} 17:00:00`,
        });

        // Capture pre-request snapshot
        const snapshot = (await testPool.query("SELECT * FROM attendance WHERE id = $1", [attId])).rows[0];

        try {
          shouldFailAuditInsert = true;

          const res = await request(app)
            .post(`/api/attendance/${attId}/clear-override`)
            .set("Authorization", `Bearer ${adminToken}`)
            .send({ clear_reason: "Valid clear reason that should roll back" });

          expect(res.status).toBe(500);
          expect(res.body.success).toBe(false);
          expect(res.body.message).toContain("Failed to clear attendance manual override");
        } finally {
          shouldFailAuditInsert = false;
        }

        // Prove that manual override remains active and every relevant field is unchanged
        const dbRes = await testPool.query("SELECT * FROM attendance WHERE id = $1", [attId]);
        const postRollback = dbRes.rows[0];

        expect(postRollback.is_manual_override).toBe(true);
        expect(postRollback.status).toBe(snapshot.status);
        expect(postRollback.remarks).toBe(snapshot.remarks); // Notice not appended
        expect(postRollback.fine_minutes).toBe(snapshot.fine_minutes);
        expect(postRollback.override_user_id).toBe(snapshot.override_user_id);
        expect(postRollback.override_reason).toBe(snapshot.override_reason);
        expect(postRollback.has_machine_conflict).toBe(true);
        expect(postRollback.conflict_details).toBe(snapshot.conflict_details);

        // Verify zero clear audit records were committed
        const auditRes = await testPool.query(
          "SELECT id FROM audit_logs WHERE module = 'ATTENDANCE' AND record_id = $1 AND action = 'ATTENDANCE_OVERRIDE_CLEARED'",
          [attId]
        );
        expect(auditRes.rows.length).toBe(0);
      });

      it("I.4: Invalid clear_reason (< 5 chars) rejects with HTTP 400", async () => {
        const dateI4 = "2026-11-27";
        await assignTestDailyDuty(testPool, tracked, testEmployeeId, testShiftId, dateI4);
        const attIdI4 = await createTestAttendance(testPool, tracked, {
          employeeId: testEmployeeId,
          attendanceDate: dateI4,
          status: "PRESENT",
          isManualOverride: true,
          overrideUserId: adminUser.id,
          overrideAt: new Date(),
          overrideReason: "Overridden record for I.4 validation",
          machineStatus: "PRESENT",
          machineTotalHours: 8.00,
          machineOvertimeHours: 0.00,
          machineCheckIn: `${dateI4} 09:00:00`,
          machineCheckOut: `${dateI4} 17:00:00`,
        });

        const res = await request(app)
          .post(`/api/attendance/${attIdI4}/clear-override`)
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ clear_reason: "abc" });

        expect(res.status).toBe(400);
        expect(res.body.message).toContain("must be at least 5 characters long");
      });

      it("I.5: Remarks overflow (> 2000 chars) rejects with HTTP 422", async () => {
        const date3 = "2026-11-23";
        await assignTestDailyDuty(testPool, tracked, testEmployeeId, testShiftId, date3);

        const longRemarks = "x".repeat(1975); // 1975 + 1 space + 41 notice = 2017 > 2000
        const overflowAttId = await createTestAttendance(testPool, tracked, {
          employeeId: testEmployeeId,
          attendanceDate: date3,
          status: "PRESENT",
          remarks: longRemarks,
          isManualOverride: true,
          overrideUserId: adminUser.id,
          overrideAt: new Date(),
          overrideReason: "Overridden",
          machineStatus: "PRESENT",
          machineTotalHours: 8.00,
          machineOvertimeHours: 0.00,
          machineCheckIn: `${date3} 09:00:00`,
          machineCheckOut: `${date3} 17:00:00`,
        });

        const res = await request(app)
          .post(`/api/attendance/${overflowAttId}/clear-override`)
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ clear_reason: "Valid reason for overflow" });

        expect(res.status).toBe(422);
        expect(res.body.message).toContain("exceed the maximum length limit of 2,000 characters");
      });

      it("I.6: Not currently overridden record rejects with HTTP 409 Conflict", async () => {
        const dateI6 = "2026-11-28";
        await assignTestDailyDuty(testPool, tracked, testEmployeeId, testShiftId, dateI6);
        const attIdI6 = await createTestAttendance(testPool, tracked, {
          employeeId: testEmployeeId,
          attendanceDate: dateI6,
          status: "PRESENT",
          isManualOverride: false, // Explicitly not overridden
          machineStatus: "PRESENT",
          machineTotalHours: 8.00,
          machineOvertimeHours: 0.00,
          machineCheckIn: `${dateI6} 09:00:00`,
          machineCheckOut: `${dateI6} 17:00:00`,
        });

        const res = await request(app)
          .post(`/api/attendance/${attIdI6}/clear-override`)
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ clear_reason: "Clear reason on already cleared record" });

        expect(res.status).toBe(409);
        expect(res.body.message).toContain("does not have an active manual override");
      });

      it("I.7: Non-existent attendance record rejects with HTTP 404", async () => {
        const res = await request(app)
          .post("/api/attendance/99999999/clear-override")
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ clear_reason: "Valid clear reason" });

        expect(res.status).toBe(404);
        expect(res.body.message).toContain("Attendance record not found");
      });
    });

    it("Scenario J: ADMIN versus EMPLOYEE response privacy", async () => {
      expect(primaryAttendanceId, "Scenario J blocked: Scenario A did not complete successfully").toBeDefined();

      // 1. Query as ADMIN
      const adminRes = await request(app)
        .get("/api/attendance")
        .set("Authorization", `Bearer ${adminToken}`);

      expect(adminRes.status).toBe(200);
      expect(Array.isArray(adminRes.body.data)).toBe(true);
      const adminRecord = adminRes.body.data.find((r: any) => r.id === primaryAttendanceId);
      expect(adminRecord).toBeDefined();
      expect("is_manual_override" in adminRecord).toBe(true);
      expect("machine_status" in adminRecord).toBe(true);
      expect("machine_total_hours" in adminRecord).toBe(true);
      expect("has_machine_conflict" in adminRecord).toBe(true);

      // 2. Query as EMPLOYEE
      const empRes = await request(app)
        .get("/api/attendance")
        .set("Authorization", `Bearer ${employeeToken}`);

      expect(empRes.status).toBe(200);
      expect(Array.isArray(empRes.body.data)).toBe(true);
      const empRecord = empRes.body.data.find((r: any) => r.id === primaryAttendanceId);
      expect(empRecord).toBeDefined();

      // Verify privacy: all 11 override and machine fields are completely omitted
      expect(empRecord.is_manual_override).toBeUndefined();
      expect(empRecord.override_user_id).toBeUndefined();
      expect(empRecord.override_at).toBeUndefined();
      expect(empRecord.override_reason).toBeUndefined();
      expect(empRecord.has_machine_conflict).toBeUndefined();
      expect(empRecord.conflict_details).toBeUndefined();
      expect(empRecord.machine_status).toBeUndefined();
      expect(empRecord.machine_total_hours).toBeUndefined();
      expect(empRecord.machine_overtime_hours).toBeUndefined();
      expect(empRecord.machine_check_in).toBeUndefined();
      expect(empRecord.machine_check_out).toBeUndefined();
    });

    it("Scenario K: Missing-checkout with completed machine hours", async () => {
      const date4 = "2026-11-24";
      await assignTestDailyDuty(testPool, tracked, testEmployeeId, testShiftId, date4);

      // Record with completed 8.00 total hours and check-in, but missing check-out
      const missingCheckoutAttId = await createTestAttendance(testPool, tracked, {
        employeeId: testEmployeeId,
        attendanceDate: date4,
        status: "ABSENT",
        isManualOverride: true,
        overrideUserId: adminUser.id,
        overrideAt: new Date(),
        overrideReason: "Overridden before device sync completed",
        machineStatus: "PRESENT",
        machineTotalHours: 8.00,
        machineOvertimeHours: 0.00,
        machineCheckIn: `${date4} 09:00:00`,
        machineCheckOut: null, // Null checkout
      });

      const res = await request(app)
        .post(`/api/attendance/${missingCheckoutAttId}/clear-override`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ clear_reason: "Supervisor approved duration-only machine attendance" });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const dbRes = await testPool.query(
        `SELECT status, total_hours, check_in::text AS check_in, check_out::text AS check_out, is_manual_override
         FROM attendance WHERE id = $1`,
        [missingCheckoutAttId]
      );
      const row = dbRes.rows[0];

      expect(row.status).toBe("PRESENT");
      expect(Number(row.total_hours)).toBe(8.00);
      expect(row.check_in).toContain("09:00:00");
      expect(row.check_out).toBeNull(); // Cleanly preserved as null
      expect(row.is_manual_override).toBe(false);
    });
  }
);
