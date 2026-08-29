export type CalculatedAttendanceStatus =
  | "PRESENT"
  | "HALF_DAY"
  | "ABSENT"
  | "UNMARKED";

export interface AttendanceCalculationResult {
  totalHours: number;
  requiredHours: number;
  overtimeHours: number;
  status: CalculatedAttendanceStatus;
}

/**
 * Calculate elapsed working hours from timestamps.
 *
 * This works correctly for overnight shifts because
 * it calculates the actual timestamp difference.
 */
export const calculateWorkedHours = (
  checkIn: Date,
  checkOut: Date
): number => {
  const milliseconds =
    checkOut.getTime() -
    checkIn.getTime();

  return milliseconds /
    (1000 * 60 * 60);
};

/**
 * Calculate attendance status using the employee's
 * assigned shift required hours.
 *
 * Business rules:
 *
 * actual >= required hours → PRESENT
 * actual >= 4 hours         → HALF_DAY
 * actual > 0 hours          → ABSENT
 * actual <= 0               → UNMARKED
 */
export const calculateAttendanceStatus = (
  totalHours: number,
  requiredHours: number
): CalculatedAttendanceStatus => {
  if (totalHours >= requiredHours) {
    return "PRESENT";
  }

  if (totalHours >= 4) {
    return "HALF_DAY";
  }

  if (totalHours > 0) {
    return "ABSENT";
  }

  return "UNMARKED";
};

/**
 * Calculate complete attendance information
 * from an already-known amount of worked time.
 *
 * This is useful for machine attendance where
 * multiple completed punch pairs are first
 * aggregated:
 *
 * 07:00 -> 12:00 = 5 hours
 * 13:00 -> 16:00 = 3 hours
 *
 * Total worked hours = 8 hours.
 */
export const calculateAttendanceFromHours = (
  workedHours: number,
  requiredHours: number
): AttendanceCalculationResult => {
  const totalHours = Number(
    workedHours.toFixed(2)
  );

  const overtimeHours = Number(
    Math.max(
      totalHours - requiredHours,
      0
    ).toFixed(2)
  );

  const status =
    calculateAttendanceStatus(
      totalHours,
      requiredHours
    );

  return {
    totalHours,
    requiredHours,
    overtimeHours,
    status,
  };
};

/**
 * Calculate complete attendance information
 * directly from check-in and check-out timestamps.
 *
 * Used by manual attendance.
 */
export const calculateAttendance = (
  checkIn: Date,
  checkOut: Date,
  requiredHours: number
): AttendanceCalculationResult => {
  const rawTotalHours =
    calculateWorkedHours(
      checkIn,
      checkOut
    );

  return calculateAttendanceFromHours(
    rawTotalHours,
    requiredHours
  );
};