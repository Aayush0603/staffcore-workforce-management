import { describe, expect, it } from "vitest";
import { calculatePayroll } from "../../src/services/payrollCalculation.service";
import type { PayrollCalculationInput } from "../../src/services/payrollCalculation.service";

const validInput: PayrollCalculationInput = {
  daysInMonth: 31,

  presentDays: 20,
  halfDays: 2,
  paidLeaves: 1,
  fineMinutes: 60,
  overtimeHours: 2,

  basic: 5000,
  hra: 1000,
  otherAllowance: 500,

  bonus: 100,
  specialAllowance: 50,

  electricityBill: 20,
  lic: 30,
  pf: 40,
  advanceAmount: 50,
  pt: 10,
  salaryDeduction: 5,
};

describe("payroll calculation service", () => {
  it("calculates payable days using present days, paid leaves and half-days", () => {
    const result = calculatePayroll(validInput);

    expect(result.payableDays).toBe(22);
    expect(result.presentDays).toBe(20);
    expect(result.halfDays).toBe(2);
    expect(result.paidLeaves).toBe(1);
  });

  it("prorates salary components using calendar days in the month and ensures component sum equals earnedSalary", () => {
    const result = calculatePayroll(validInput);

    expect(result.grossSalary).toBe(6500);
    expect(result.earnedBasic).toBe(3548.39);
    expect(result.earnedHra).toBe(709.68);
    expect(result.earnedAllowance).toBe(354.84);
    expect(result.earnedSalary).toBe(4612.91);
    expect(result.earnedSalary).toBe(
      Math.round((result.earnedBasic + result.earnedHra + result.earnedAllowance) * 100) / 100,
    );
  });

  it("calculates overtime using the provisional basic-salary formula", () => {
    const result = calculatePayroll(validInput);

    // 5000 / 31 / 8 = 20.16129 per hour; 2 hours = 40.32.
    expect(result.systemOvertime).toBe(40.32);
  });

  it("calculates system fine using the existing gross-salary basis", () => {
    const result = calculatePayroll(validInput);

    // 6500 / 31 / 8 = hourly rate; 60 minutes = 26.21.
    expect(result.systemFine).toBe(26.21);
  });

  it("calculates earnings, deductions and net salary with strict component sum consistency", () => {
    const result = calculatePayroll(validInput);

    // earnedSalary (4612.91) + systemOvertime (40.32) + bonus (100) + specialAllowance (50) = 4803.23
    expect(result.totalEarnings).toBe(4803.23);
    expect(result.totalDeductions).toBe(181.21);
    expect(result.netPayAmount).toBe(4622.02);
    expect(result.netSalary).toBe(4622.02);

    // Verify exact equality of components and earnings
    const sumOfComponents = result.earnedBasic + result.earnedHra + result.earnedAllowance;
    expect(result.earnedSalary).toBe(Math.round(sumOfComponents * 100) / 100);
    expect(result.totalEarnings).toBe(
      Math.round((result.earnedSalary + result.systemOvertime + validInput.bonus + validInput.specialAllowance) * 100) / 100,
    );
  });

  it("produces zero earned components and zero earnedSalary when payable days is zero", () => {
    const zeroDaysInput: PayrollCalculationInput = {
      ...validInput,
      presentDays: 0,
      halfDays: 0,
      paidLeaves: 0,
      fineMinutes: 0,
      overtimeHours: 0,
    };

    const result = calculatePayroll(zeroDaysInput);

    expect(result.payableDays).toBe(0);
    expect(result.earnedBasic).toBe(0);
    expect(result.earnedHra).toBe(0);
    expect(result.earnedAllowance).toBe(0);
    expect(result.earnedSalary).toBe(0);
    expect(result.systemOvertime).toBe(0);
    expect(result.systemFine).toBe(0);
    expect(result.totalEarnings).toBe(150); // bonus (100) + specialAllowance (50)
  });

  it("does not include weekly-off calculations", () => {
    const result = calculatePayroll(validInput);

    expect(result.payableDays).toBe(22);
    expect(result).not.toHaveProperty("weeklyOffDays");
    expect(result).not.toHaveProperty("weeklyOffDeduction");
  });

  it("rejects a month length outside the valid calendar range", () => {
    expect(() =>
      calculatePayroll({ ...validInput, daysInMonth: 32 }),
    ).toThrow("daysInMonth must be an integer between 1 and 31.");
  });

  it("rejects negative salary or attendance inputs", () => {
    expect(() =>
      calculatePayroll({ ...validInput, basic: -500 }),
    ).toThrow("basic must be a finite, non-negative number.");
  });

  it("rejects non-finite or NaN inputs", () => {
    expect(() =>
      calculatePayroll({ ...validInput, basic: NaN }),
    ).toThrow("basic must be a finite, non-negative number.");

    expect(() =>
      calculatePayroll({ ...validInput, overtimeHours: Infinity }),
    ).toThrow("overtimeHours must be a finite, non-negative number.");
  });

  it("rejects payable days greater than the calendar days in the month", () => {
    expect(() =>
      calculatePayroll({
        ...validInput,
        presentDays: 31,
        halfDays: 2,
        paidLeaves: 0,
      }),
    ).toThrow("Payable days cannot exceed the calendar days in the month.");
  });

  it("strictly enforces basic-salary for overtime and gross-salary for fines", () => {
    const inputWithDistinctRates: PayrollCalculationInput = {
      ...validInput,
      daysInMonth: 30,
      basic: 24000,
      hra: 12000,
      otherAllowance: 12000, // gross = 48000 (basic is half of gross)
      overtimeHours: 10,
      fineMinutes: 60,
    };

    const result = calculatePayroll(inputWithDistinctRates);

    // Basic hourly rate = 24000 / 30 / 8 = 100/hr -> 10 hours * 100 = 1000
    // If gross were used: 48000 / 30 / 8 = 200/hr -> 10 hours * 200 = 2000
    expect(result.systemOvertime).toBe(1000);

    // Fine uses gross hourly rate: 48000 / 30 / 8 = 200/hr -> 60 mins = 200
    // If basic were used: 100/hr -> 60 mins = 100
    expect(result.systemFine).toBe(200);
  });

  it("guarantees component sum equality across awkward fractional splits", () => {
    const awkwardInput: PayrollCalculationInput = {
      ...validInput,
      daysInMonth: 29, // February leap year
      presentDays: 13,
      halfDays: 7, // 3.5 days -> 16.5 payable days
      paidLeaves: 0,
      basic: 13333.33,
      hra: 3333.33,
      otherAllowance: 1666.67,
    };

    const result = calculatePayroll(awkwardInput);

    const sumOfComponents =
      Math.round((result.earnedBasic + result.earnedHra + result.earnedAllowance) * 100) / 100;

    expect(result.earnedSalary).toBe(sumOfComponents);
    expect(result.totalEarnings).toBe(
      Math.round((result.earnedSalary + result.systemOvertime + awkwardInput.bonus + awkwardInput.specialAllowance) * 100) / 100,
    );
  });

  it("applies optional minusHra and plusOtDifference correctly to netSalary", () => {
    const inputWithHraAndOtDiff: PayrollCalculationInput = {
      ...validInput,
      minusHra: 100,
      plusOtDifference: 50,
    };

    const result = calculatePayroll(inputWithHraAndOtDiff);

    expect(result.minusHra).toBe(100);
    expect(result.plusOtDifference).toBe(50);
    // netPayAmount = 4622.02 -> netSalary = 4622.02 - 100 + 50 = 4572.02
    expect(result.netPayAmount).toBe(4622.02);
    expect(result.netSalary).toBe(4572.02);
  });

  it("accepts signed (positive and negative) finite minusHra and plusOtDifference values", () => {
    const inputWithSignedOverrides: PayrollCalculationInput = {
      ...validInput,
      minusHra: -100, // Negative deduction effectively adds 100
      plusOtDifference: -50, // Negative difference reduces by 50
    };

    const result = calculatePayroll(inputWithSignedOverrides);

    expect(result.minusHra).toBe(-100);
    expect(result.plusOtDifference).toBe(-50);
    // netPayAmount = 4622.02 -> netSalary = 4622.02 - (-100) + (-50) = 4672.02
    expect(result.netPayAmount).toBe(4622.02);
    expect(result.netSalary).toBe(4672.02);
  });

  it("rejects non-finite minusHra or plusOtDifference values", () => {
    expect(() =>
      calculatePayroll({ ...validInput, minusHra: NaN }),
    ).toThrow("minusHra must be a finite number.");

    expect(() =>
      calculatePayroll({ ...validInput, plusOtDifference: Infinity }),
    ).toThrow("plusOtDifference must be a finite number.");
  });

  it("calculates non-leap-year February 28-day overtime using Basic / 28 / 8", () => {
    const result = calculatePayroll({
      ...validInput,
      daysInMonth: 28,
      presentDays: 28,
      halfDays: 0,
      paidLeaves: 0,
      fineMinutes: 0,
      basic: 8400,
      hra: 0,
      otherAllowance: 0,
      overtimeHours: 8,
    });

    // 8400 / 28 / 8 = 37.50/hr -> 8 * 37.50 = 300.00
    expect(result.systemOvertime).toBe(300);
  });
});
