export type AttendanceStatus =
  | "PRESENT"
  | "HALF_DAY"
  | "ABSENT"
  | "UNMARKED";

export type ProcessingStatus =
  | "PROCESSED"
  | "MISSING_CHECKOUT"
  | "UNKNOWN_MACHINE_USER"
  | "AMBIGUOUS_MACHINE_MAPPING"
  | "NO_SHIFT_ASSIGNMENT"
  | "AMBIGUOUS_SHIFT_ASSIGNMENT";

export interface PunchPair {
  checkIn: string;
  checkOut: string;
  hours: number;
}

export interface ProcessedAttendance {
  employeeId: number | null;
  employeeCode: string | null;
  employeeName: string | null;

  machineUserId: string;

  workDate: string;

  checkIn: string | null;
  checkOut: string | null;

  totalHours: number;

  requiredHours: number | null;

  overtimeHours: number;

  attendanceStatus: AttendanceStatus;

  processingStatus: ProcessingStatus;

  message: string;

  pairs?: PunchPair[];

  unmatchedPunch?: string | null;
}

export interface MachineTransaction {
  machineUserId: string;
  transactionTime: string;
  verificationType: string;
  deviceSerial: string;
}

export type MachineMappingStatus =
  | "MAPPED"
  | "UNKNOWN_MACHINE_USER"
  | "AMBIGUOUS_MACHINE_MAPPING";

export interface MachineEmployeeMapping {
  employeeId: number;
  employeeCode: string;
  employeeName: string;
}

export interface MachineMappingResult {
  status: MachineMappingStatus;
  mapping: MachineEmployeeMapping | null;
  message: string;
}

export type ShiftResolutionStatus =
  | "SHIFT_FOUND"
  | "NO_SHIFT_ASSIGNMENT"
  | "AMBIGUOUS_SHIFT_ASSIGNMENT";

export interface ShiftMapping {
  employeeId: number;
  shiftId: number;
  shiftName: string;
  startTime: string;
  endTime: string;
  requiredHours: number;
  overtimeAllowed?: boolean;
}

export interface ShiftResolutionResult {
  status: ShiftResolutionStatus;
  shift: ShiftMapping | null;
  message: string;
}