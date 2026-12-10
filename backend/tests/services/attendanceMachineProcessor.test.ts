
import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { PoolClient } from "pg";

const { mockResolveMapping, mockResolveShift } =
  vi.hoisted(() => ({
    mockResolveMapping: vi.fn(),
    mockResolveShift: vi.fn(),
  }));

vi.mock(
  "../../src/services/attendanceMachine/machineMapping.service",
  () => ({
    resolveMachineEmployeeWithClient: mockResolveMapping,
  }),
);

vi.mock(
  "../../src/services/attendanceMachine/shiftResolution.service",
  () => ({
    resolveEmployeeShiftWithClient: mockResolveShift,
  }),
);

import type { MachineTransaction } from
  "../../src/services/attendanceMachine/types";

import { processTransactionsWithClient } from
  "../../src/services/attendanceMachine/attendanceMachineProcessor.service";

const fakeClient = {} as PoolClient;

const employeeMapping = {
  status: "MAPPED",
  mapping: {
    employeeId: 10,
    employeeCode: "EMP-010",
    employeeName: "Test Employee",
  },
  message: "Machine user mapped successfully.",
};

const assignedShift = {
  status: "SHIFT_FOUND",
  shift: {
    employeeId: 10,
    shiftId: 1,
    shiftName: "General Shift",
    startTime: "07:00:00",
    endTime: "15:00:00",
    requiredHours: 8,
  },
  message: "Employee shift resolved successfully.",
};

function punch(
  transactionTime: string,
): MachineTransaction {
  return {
    machineUserId: "10",
    transactionTime,
    verificationType: "FINGERPRINT",
    deviceSerial: "TEST-DEVICE",
  };
}

describe("attendance machine processor", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mockResolveMapping.mockResolvedValue(
      employeeMapping,
    );

    mockResolveShift.mockResolvedValue(
      assignedShift,
    );
  });

  it("processes a normal eight-hour shift", async () => {
    const result = await processTransactionsWithClient(
      fakeClient,
      [
        punch("2026-10-12T07:00:00+05:30"),
        punch("2026-10-12T15:00:00+05:30"),
      ],
    );

    expect(result).toHaveLength(1);
    expect(result[0].employeeId).toBe(10);
    expect(result[0].workDate).toBe("2026-10-12");
    expect(result[0].totalHours).toBe(8);
    expect(result[0].attendanceStatus).toBe("PRESENT");
    expect(result[0].processingStatus).toBe("PROCESSED");

    expect(mockResolveMapping).toHaveBeenCalledWith(
      fakeClient,
      "10",
      "TEST-DEVICE",
      "2026-10-12",
    );

    expect(mockResolveShift).toHaveBeenCalledWith(
      fakeClient,
      10,
      "2026-10-12",
    );
  });

  it("attributes an overnight shift to its starting date", async () => {
    const result = await processTransactionsWithClient(
      fakeClient,
      [
        punch("2026-10-12T22:00:00+05:30"),
        punch("2026-10-13T06:00:00+05:30"),
      ],
    );

    expect(result).toHaveLength(1);
    expect(result[0].workDate).toBe("2026-10-12");
    expect(result[0].totalHours).toBe(8);
    expect(result[0].attendanceStatus).toBe("PRESENT");
  });

  it("aggregates two completed punch periods", async () => {
    const result = await processTransactionsWithClient(
      fakeClient,
      [
        punch("2026-10-12T07:00:00+05:30"),
        punch("2026-10-12T12:00:00+05:30"),
        punch("2026-10-12T13:00:00+05:30"),
        punch("2026-10-12T16:00:00+05:30"),
      ],
    );

    expect(result).toHaveLength(1);
    expect(result[0].checkIn).toBe(
      "2026-10-12T07:00:00+05:30",
    );
    expect(result[0].checkOut).toBe(
      "2026-10-12T16:00:00+05:30",
    );
    expect(result[0].totalHours).toBe(8);
    expect(result[0].attendanceStatus).toBe("PRESENT");
  });

  it("three punches: preserves completed pair hours and retains missing checkout for unmatched final punch", async () => {
    const result = await processTransactionsWithClient(
      fakeClient,
      [
        punch("2026-10-12T08:00:00+05:30"),
        punch("2026-10-12T12:00:00+05:30"),
        punch("2026-10-12T13:00:00+05:30"),
      ],
    );

    expect(result).toHaveLength(1);
    expect(result[0].processingStatus).toBe("MISSING_CHECKOUT");
    expect(result[0].checkIn).toBe("2026-10-12T08:00:00+05:30");
    expect(result[0].checkOut).toBeNull();
    expect(result[0].totalHours).toBe(4);
    expect(result[0].attendanceStatus).toBe("HALF_DAY");
    expect(result[0].unmatchedPunch).toBe("2026-10-12T13:00:00+05:30");
    expect(result[0].pairs).toHaveLength(1);
    expect(result[0].pairs![0]).toEqual({
      checkIn: "2026-10-12T08:00:00+05:30",
      checkOut: "2026-10-12T12:00:00+05:30",
      hours: 4,
    });
  });

  it("five punches: preserves two completed pairs and flags unmatched fifth punch as missing checkout", async () => {
    const result = await processTransactionsWithClient(
      fakeClient,
      [
        punch("2026-10-12T07:00:00+05:30"),
        punch("2026-10-12T12:00:00+05:30"),
        punch("2026-10-12T13:00:00+05:30"),
        punch("2026-10-12T16:00:00+05:30"),
        punch("2026-10-12T17:00:00+05:30"),
      ],
    );

    expect(result).toHaveLength(1);
    expect(result[0].processingStatus).toBe("MISSING_CHECKOUT");
    expect(result[0].checkIn).toBe("2026-10-12T07:00:00+05:30");
    expect(result[0].checkOut).toBeNull();
    expect(result[0].totalHours).toBe(8);
    expect(result[0].attendanceStatus).toBe("PRESENT");
    expect(result[0].unmatchedPunch).toBe("2026-10-12T17:00:00+05:30");
    expect(result[0].pairs).toHaveLength(2);
    expect(result[0].pairs![0]).toEqual({
      checkIn: "2026-10-12T07:00:00+05:30",
      checkOut: "2026-10-12T12:00:00+05:30",
      hours: 5,
    });
    expect(result[0].pairs![1]).toEqual({
      checkIn: "2026-10-12T13:00:00+05:30",
      checkOut: "2026-10-12T16:00:00+05:30",
      hours: 3,
    });
  });

  it("one punch only: records zero completed hours and flags missing checkout", async () => {
    const result = await processTransactionsWithClient(
      fakeClient,
      [punch("2026-10-12T07:00:00+05:30")],
    );

    expect(result).toHaveLength(1);
    expect(result[0].processingStatus).toBe("MISSING_CHECKOUT");
    expect(result[0].checkIn).toBe("2026-10-12T07:00:00+05:30");
    expect(result[0].checkOut).toBeNull();
    expect(result[0].totalHours).toBe(0);
    expect(result[0].attendanceStatus).toBe("UNMARKED");
    expect(result[0].unmatchedPunch).toBe("2026-10-12T07:00:00+05:30");
    expect(result[0].pairs).toHaveLength(0);
  });

  it("four punches: two completed pairs process normally as completed attendance", async () => {
    const result = await processTransactionsWithClient(
      fakeClient,
      [
        punch("2026-10-12T07:00:00+05:30"),
        punch("2026-10-12T12:00:00+05:30"),
        punch("2026-10-12T13:00:00+05:30"),
        punch("2026-10-12T16:00:00+05:30"),
      ],
    );

    expect(result).toHaveLength(1);
    expect(result[0].processingStatus).toBe("PROCESSED");
    expect(result[0].checkIn).toBe("2026-10-12T07:00:00+05:30");
    expect(result[0].checkOut).toBe("2026-10-12T16:00:00+05:30");
    expect(result[0].totalHours).toBe(8);
    expect(result[0].attendanceStatus).toBe("PRESENT");
    expect(result[0].unmatchedPunch).toBeNull();
    expect(result[0].pairs).toHaveLength(2);
  });

  it("later checkout: previously incomplete workday recalculates using all punches and preserves earlier completed pair", async () => {
    // Step 1: Initial run with 3 punches (unmatched afternoon check-in)
    const initialResult = await processTransactionsWithClient(
      fakeClient,
      [
        punch("2026-10-12T08:00:00+05:30"),
        punch("2026-10-12T12:00:00+05:30"),
        punch("2026-10-12T13:00:00+05:30"),
      ],
    );

    expect(initialResult).toHaveLength(1);
    expect(initialResult[0].processingStatus).toBe("MISSING_CHECKOUT");
    expect(initialResult[0].totalHours).toBe(4);
    expect(initialResult[0].unmatchedPunch).toBe("2026-10-12T13:00:00+05:30");
    expect(initialResult[0].checkOut).toBeNull();

    // Step 2: Later checkout arrives at 17:00; full-day recalculation includes all 4 punches
    const recalculationResult = await processTransactionsWithClient(
      fakeClient,
      [
        punch("2026-10-12T08:00:00+05:30"),
        punch("2026-10-12T12:00:00+05:30"),
        punch("2026-10-12T13:00:00+05:30"),
        punch("2026-10-12T17:00:00+05:30"),
      ],
    );

    expect(recalculationResult).toHaveLength(1);
    expect(recalculationResult[0].processingStatus).toBe("PROCESSED");
    expect(recalculationResult[0].checkIn).toBe("2026-10-12T08:00:00+05:30");
    expect(recalculationResult[0].checkOut).toBe("2026-10-12T17:00:00+05:30");
    expect(recalculationResult[0].totalHours).toBe(8);
    expect(recalculationResult[0].attendanceStatus).toBe("PRESENT");
    expect(recalculationResult[0].unmatchedPunch).toBeNull();
    expect(recalculationResult[0].pairs).toHaveLength(2);
    expect(recalculationResult[0].pairs![0]).toEqual({
      checkIn: "2026-10-12T08:00:00+05:30",
      checkOut: "2026-10-12T12:00:00+05:30",
      hours: 4,
    });
    expect(recalculationResult[0].pairs![1]).toEqual({
      checkIn: "2026-10-12T13:00:00+05:30",
      checkOut: "2026-10-12T17:00:00+05:30",
      hours: 4,
    });
  });

  it("does not resolve a shift for an unknown machine user", async () => {
    mockResolveMapping.mockResolvedValue({
      status: "UNKNOWN_MACHINE_USER",
      mapping: null,
      message: "Machine user is not mapped.",
    });

    const result = await processTransactionsWithClient(
      fakeClient,
      [punch("2026-10-12T07:00:00+05:30")],
    );

    expect(result).toHaveLength(1);
    expect(result[0].processingStatus).toBe(
      "UNKNOWN_MACHINE_USER",
    );
    expect(result[0].employeeId).toBeNull();
    expect(mockResolveShift).not.toHaveBeenCalled();
  });


  it("ignores exact duplicate punches", async () => {
    const morningCheckIn = punch(
      "2026-10-12T07:00:00+05:30",
    );
    const morningCheckOut = punch(
      "2026-10-12T15:00:00+05:30",
    );

    const result = await processTransactionsWithClient(
      fakeClient,
      [
        morningCheckIn,
        morningCheckIn,
        morningCheckOut,
        morningCheckOut,
      ],
    );

    expect(result).toHaveLength(1);
    expect(result[0].totalHours).toBe(8);
    expect(result[0].attendanceStatus).toBe("PRESENT");
  });

  it("does not guess when machine mapping is ambiguous", async () => {
    mockResolveMapping.mockResolvedValue({
      status: "AMBIGUOUS_MACHINE_MAPPING",
      mapping: null,
      message: "Multiple active employee mappings found.",
    });

    const result = await processTransactionsWithClient(
      fakeClient,
      [
        punch("2026-10-12T07:00:00+05:30"),
        punch("2026-10-12T15:00:00+05:30"),
      ],
    );

    expect(result).toHaveLength(1);
    expect(result[0].processingStatus).toBe(
      "AMBIGUOUS_MACHINE_MAPPING",
    );
    expect(result[0].employeeId).toBeNull();
    expect(mockResolveShift).not.toHaveBeenCalled();
  });

  it("does not mark attendance when no shift is assigned", async () => {
    mockResolveShift.mockResolvedValue({
      status: "NO_SHIFT_ASSIGNMENT",
      shift: null,
      message: "No shift assignment found.",
    });

    const result = await processTransactionsWithClient(
      fakeClient,
      [
        punch("2026-10-12T07:00:00+05:30"),
        punch("2026-10-12T15:00:00+05:30"),
      ],
    );

    expect(result).toHaveLength(1);
    expect(result[0].processingStatus).toBe(
      "NO_SHIFT_ASSIGNMENT",
    );
    expect(result[0].attendanceStatus).toBe("UNMARKED");
    expect(result[0].totalHours).toBe(0);
  });


it("sorts out-of-order punches chronologically", async () => {
  const result = await processTransactionsWithClient(
    fakeClient,
    [
      punch("2026-10-12T15:00:00+05:30"),
      punch("2026-10-12T07:00:00+05:30"),
    ],
  );

  expect(result).toHaveLength(1);
  expect(result[0].checkIn).toBe(
    "2026-10-12T07:00:00+05:30",
  );
  expect(result[0].checkOut).toBe(
    "2026-10-12T15:00:00+05:30",
  );
  expect(result[0].totalHours).toBe(8);
  expect(result[0].attendanceStatus).toBe("PRESENT");
});

it("does not count a zero-duration punch pair as worked attendance", async () => {
  const result = await processTransactionsWithClient(
    fakeClient,
    [
      punch("2026-10-12T07:00:00+05:30"),
      punch("2026-10-12T07:00:00+05:30"),
    ],
  );

  expect(result).toHaveLength(1);
  expect(result[0].processingStatus).toBe("MISSING_CHECKOUT");
  expect(result[0].totalHours).toBe(0);
  expect(result[0].attendanceStatus).toBe("UNMARKED");
});


  it("keeps two separate workdays in separate attendance records", async () => {
    const result = await processTransactionsWithClient(
      fakeClient,
      [
        punch("2026-10-12T07:00:00+05:30"),
        punch("2026-10-12T15:00:00+05:30"),
        punch("2026-10-13T07:00:00+05:30"),
        punch("2026-10-13T15:00:00+05:30"),
      ],
    );

    expect(result).toHaveLength(2);

    expect(result[0].workDate).toBe("2026-10-12");
    expect(result[0].totalHours).toBe(8);
    expect(result[0].attendanceStatus).toBe("PRESENT");

    expect(result[1].workDate).toBe("2026-10-13");
    expect(result[1].totalHours).toBe(8);
    expect(result[1].attendanceStatus).toBe("PRESENT");
  });

  it("resolves the assigned shift separately for each workday", async () => {
  mockResolveShift
    .mockResolvedValueOnce({
      status: "SHIFT_FOUND",
      shift: {
        employeeId: 10,
        shiftId: 1,
        shiftName: "Morning Shift",
        startTime: "07:00:00",
        endTime: "15:00:00",
        requiredHours: 8,
      },
      message: "Daily-duty shift resolved successfully.",
    })
    .mockResolvedValueOnce({
      status: "SHIFT_FOUND",
      shift: {
        employeeId: 10,
        shiftId: 2,
        shiftName: "Evening Shift",
        startTime: "15:00:00",
        endTime: "23:00:00",
        requiredHours: 8,
      },
      message: "Daily-duty shift resolved successfully.",
    });

  const result = await processTransactionsWithClient(
    fakeClient,
    [
      punch("2026-10-12T07:00:00+05:30"),
      punch("2026-10-12T15:00:00+05:30"),
      punch("2026-10-13T15:00:00+05:30"),
      punch("2026-10-13T23:00:00+05:30"),
    ],
  );

  expect(result).toHaveLength(2);

  expect(result[0].workDate).toBe("2026-10-12");
  expect(result[0].totalHours).toBe(8);
  expect(result[0].requiredHours).toBe(8);

  expect(result[1].workDate).toBe("2026-10-13");
  expect(result[1].totalHours).toBe(8);
  expect(result[1].requiredHours).toBe(8);

  expect(mockResolveShift).toHaveBeenCalledTimes(2);

  expect(mockResolveShift).toHaveBeenNthCalledWith(
    1,
    fakeClient,
    10,
    "2026-10-12",
  );

  expect(mockResolveShift).toHaveBeenNthCalledWith(
    2,
    fakeClient,
    10,
    "2026-10-13",
  );
});

});
