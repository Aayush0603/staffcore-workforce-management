import type { PayrollCalculationResult } from "./payroll.service";

export interface PayrollCalculationInput {
  daysInMonth: number;

  presentDays: number;
  halfDays: number;
  paidLeaves: number;
  fineMinutes: number;
  overtimeHours: number;

  basic: number;
  hra: number;
  otherAllowance: number;

  bonus: number;
  specialAllowance: number;

  electricityBill: number;
  lic: number;
  pf: number;
  advanceAmount: number;
  pt: number;
  salaryDeduction: number;

  minusHra?: number;
  plusOtDifference?: number;
}

export interface PayrollCalculationOutput extends PayrollCalculationResult {
  salaryDeduction: number;
  earnedBasic: number;
  earnedHra: number;
  earnedAllowance: number;
  earnedSalary: number;
}

const roundToTwo = (value: number): number =>
  Math.round((value + Number.EPSILON) * 100) / 100;

export function calculatePayroll(
  input: PayrollCalculationInput,
): PayrollCalculationOutput {
  const minusHra = input.minusHra ?? 0;
  const plusOtDifference = input.plusOtDifference ?? 0;

  if (!Number.isFinite(minusHra)) {
    throw new Error("minusHra must be a finite number.");
  }
  if (!Number.isFinite(plusOtDifference)) {
    throw new Error("plusOtDifference must be a finite number.");
  }

  for (const [field, value] of Object.entries(input)) {
    if (field === "minusHra" || field === "plusOtDifference") {
      continue;
    }
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(`${field} must be a finite, non-negative number.`);
    }
  }

  if (!Number.isInteger(input.daysInMonth) || input.daysInMonth < 1 || input.daysInMonth > 31) {
    throw new Error("daysInMonth must be an integer between 1 and 31.");
  }

  const payableDays =
    input.presentDays + input.paidLeaves + input.halfDays / 2;

  if (payableDays > input.daysInMonth) {
    throw new Error("Payable days cannot exceed the calendar days in the month.");
  }

  const grossSalary =
    input.basic + input.hra + input.otherAllowance;

  const earnedBasic = roundToTwo(
    (input.basic / input.daysInMonth) * payableDays,
  );

  const earnedHra = roundToTwo(
    (input.hra / input.daysInMonth) * payableDays,
  );

  const earnedAllowance = roundToTwo(
    (input.otherAllowance / input.daysInMonth) * payableDays,
  );

  const earnedSalary = roundToTwo(
    earnedBasic + earnedHra + earnedAllowance,
  );

  // Provisional hospital-approved overtime basis: Basic Salary.
  const overtimeHourlyRate =
    input.basic / input.daysInMonth / 8;

  const systemOvertime = roundToTwo(
    input.overtimeHours * overtimeHourlyRate,
  );

  // Preserve the existing system-fine basis pending a separate policy decision.
  const fineHourlyRate =
    grossSalary / input.daysInMonth / 8;

  const systemFine = roundToTwo(
    fineHourlyRate * (input.fineMinutes / 60),
  );

  const totalEarnings = roundToTwo(
    earnedSalary +
      systemOvertime +
      input.bonus +
      input.specialAllowance,
  );

  const totalDeductions = roundToTwo(
    input.electricityBill +
      input.lic +
      input.pf +
      input.advanceAmount +
      input.pt +
      systemFine +
      input.salaryDeduction,
  );

  const netPayAmount = roundToTwo(
    totalEarnings - totalDeductions,
  );

  const netSalary = roundToTwo(
    netPayAmount - minusHra + plusOtDifference,
  );

  return {
    grossSalary: roundToTwo(grossSalary),
    payableDays: roundToTwo(payableDays),
    presentDays: input.presentDays,
    halfDays: input.halfDays,
    paidLeaves: input.paidLeaves,
    fineMinutes: input.fineMinutes,
    overtimeHours: input.overtimeHours,

    basic: input.basic,
    hra: input.hra,
    otherAllowance: input.otherAllowance,

    systemOvertime,

    bonus: input.bonus,
    specialAllowance: input.specialAllowance,

    electricityBill: input.electricityBill,
    lic: input.lic,
    pf: input.pf,
    advanceAmount: input.advanceAmount,
    pt: input.pt,

    systemFine,

    totalEarnings,
    totalDeductions,

    netPayAmount,
    minusHra: roundToTwo(minusHra),
    plusOtDifference: roundToTwo(plusOtDifference),
    netSalary,

    salaryDeduction: input.salaryDeduction,
    earnedBasic,
    earnedHra,
    earnedAllowance,
    earnedSalary,
  };
}
