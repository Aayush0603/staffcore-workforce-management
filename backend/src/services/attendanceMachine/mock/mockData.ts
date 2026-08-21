import { MockMachineTransaction } from "./types";

export const mockTransactions: MockMachineTransaction[] = [
  // ========================================
  // Employee 2 - Normal Night Shift
  // Shift: 22:00 → 07:00
  // 8 hours worked
  // ========================================
  {
    machineUserId: "2",
    transactionTime: "2026-08-03T22:00:00+05:30",
    verificationType: "FINGERPRINT",
    deviceSerial: "MOCK-X2008",
  },
  {
    machineUserId: "2",
    transactionTime: "2026-08-04T06:00:00+05:30",
    verificationType: "FINGERPRINT",
    deviceSerial: "MOCK-X2008",
  },

  // ========================================
  // Employee 2 - Night Shift Overtime
  // Shift: 22:00 → 07:00
  // 10 hours worked
  // 8 regular + 2 overtime
  // ========================================
  {
    machineUserId: "2",
    transactionTime: "2026-08-05T22:00:00+05:30",
    verificationType: "FINGERPRINT",
    deviceSerial: "MOCK-X2008",
  },
  {
    machineUserId: "2",
    transactionTime: "2026-08-06T08:00:00+05:30",
    verificationType: "FINGERPRINT",
    deviceSerial: "MOCK-X2008",
  },

  // ========================================
  // Employee 2 - Night Shift Half Day
  // Shift: 22:00 → 07:00
  // 4 hours worked
  // ========================================
  {
    machineUserId: "2",
    transactionTime: "2026-08-07T22:00:00+05:30",
    verificationType: "FINGERPRINT",
    deviceSerial: "MOCK-X2008",
  },
  {
    machineUserId: "2",
    transactionTime: "2026-08-08T02:00:00+05:30",
    verificationType: "FINGERPRINT",
    deviceSerial: "MOCK-X2008",
  },

  // ========================================
  // Employee 2 - Night Shift Ending Exactly
  // Shift: 22:00 → 07:00
  // 9 hours worked
  // 8 regular + 1 overtime
  // ========================================
  {
    machineUserId: "2",
    transactionTime: "2026-08-10T22:00:00+05:30",
    verificationType: "FINGERPRINT",
    deviceSerial: "MOCK-X2008",
  },
  {
    machineUserId: "2",
    transactionTime: "2026-08-11T07:00:00+05:30",
    verificationType: "FINGERPRINT",
    deviceSerial: "MOCK-X2008",
  },

  // ========================================
  // Employee 3 - Extended 12-hour Shift
  // Shift: 08:00 → 20:00
  // 12 hours worked
  // 0 overtime
  // ========================================
  {
    machineUserId: "3",
    transactionTime: "2026-08-12T08:00:00+05:30",
    verificationType: "FINGERPRINT",
    deviceSerial: "MOCK-X2008",
  },
  {
    machineUserId: "3",
    transactionTime: "2026-08-12T20:00:00+05:30",
    verificationType: "FINGERPRINT",
    deviceSerial: "MOCK-X2008",
  },

  // ========================================
  // Employee 3 - Missing Checkout
  // ========================================
  {
    machineUserId: "3",
    transactionTime: "2026-08-13T08:00:00+05:30",
    verificationType: "FINGERPRINT",
    deviceSerial: "MOCK-X2008",
  },

  // ========================================
  // Duplicate Transaction
  // Same punch appears twice
  // Processor must remove the duplicate
  // ========================================
  {
    machineUserId: "2",
    transactionTime: "2026-08-10T22:00:00+05:30",
    verificationType: "FINGERPRINT",
    deviceSerial: "MOCK-X2008",
  },

  // ========================================
  // Unknown Machine Employee
  // Processor must NOT create attendance
  // ========================================
  {
    machineUserId: "999",
    transactionTime: "2026-08-14T07:00:00+05:30",
    verificationType: "FINGERPRINT",
    deviceSerial: "MOCK-X2008",
  },

    // ========================================
  // Employee 5 - PostgreSQL 12-hour Shift
  // Shift: 08:00 → 20:00
  // Required hours resolved from PostgreSQL
  // 12 hours worked
  // 0 overtime
  // ========================================
  {
    machineUserId: "5",
    transactionTime: "2026-08-15T08:00:00+05:30",
    verificationType: "FINGERPRINT",
    deviceSerial: "MOCK-X2008",
  },
  {
    machineUserId: "5",
    transactionTime: "2026-08-15T20:00:00+05:30",
    verificationType: "FINGERPRINT",
    deviceSerial: "MOCK-X2008",
  },
];