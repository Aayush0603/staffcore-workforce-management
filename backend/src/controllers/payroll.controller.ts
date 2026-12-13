import { Request, Response } from "express";
import pool from "../config/db";
import { calculatePayroll } from "../services/payrollCalculation.service";
import { AuthRequest } from "../middleware/auth.middleware";
import { insertAuditLogInTransaction } from "../services/audit.service";
import { resolveEmployeeOvertimeEligibilityWithClient } from "../services/overtimeEligibility.service";

const roundToTwo = (value: number): number =>
  Math.round((value + Number.EPSILON) * 100) / 100;

const parseSafeNonNegativeHours = (value: unknown): number => {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    return 0;
  }
  return num;
};

const isSystemicTransactionError = (error: any): boolean => {
  const code = error?.code;
  if (
    typeof code === "string" &&
    (code === "25P02" ||
      code.startsWith("08") ||
      code.startsWith("57P"))
  ) {
    return true;
  }
  const msg = String(error?.message || "");
  return (
    msg.includes("Connection terminated") ||
    msg.includes("Client has encountered a connection error") ||
    msg.includes("ECONNRESET") ||
    msg.includes("ECONNREFUSED")
  );
};

export const generatePayroll = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const adminUserId = (req as AuthRequest).user?.id;
    if (!adminUserId) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });
      return;
    }

    const { month, year, cutoff_date, cutoffDate } = req.body;

    const payrollMonth = Number(month);
    const payrollYear = Number(year);

    if (
      !Number.isInteger(payrollMonth) ||
      payrollMonth < 1 ||
      payrollMonth > 12 ||
      !Number.isInteger(payrollYear)
    ) {
      res.status(400).json({
        success: false,
        message: "Invalid month or year",
      });
      return;
    }

    const currentDateParts =
      new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "numeric",
        day: "numeric",
      }).formatToParts(new Date());

    const currentYear = Number(
      currentDateParts.find(
        (part) => part.type === "year"
      )?.value
    );

    const currentMonth = Number(
      currentDateParts.find(
        (part) => part.type === "month"
      )?.value
    );

    const currentDay = Number(
      currentDateParts.find(
        (part) => part.type === "day"
      )?.value
    );

    /*
     * 1. Future months are never allowed.
     */
    if (
      payrollYear > currentYear ||
      (payrollYear === currentYear && payrollMonth > currentMonth)
    ) {
      res.status(400).json({
        success: false,
        message:
          "Cannot generate payroll for a future month.",
      });
      return;
    }

    const isCurrentMonth =
      payrollYear === currentYear && payrollMonth === currentMonth;
    const isHistoricalMonth =
      payrollYear < currentYear ||
      (payrollYear === currentYear && payrollMonth < currentMonth);

    const cutoffInput = cutoff_date || cutoffDate;

    /*
     * 2. Completed historical months must use their full calendar period.
     * Cutoff dates are not permitted for historical months.
     */
    if (isHistoricalMonth && cutoffInput) {
      res.status(400).json({
        success: false,
        message:
          "Cutoff date cannot be applied to completed historical payroll months.",
      });
      return;
    }

    /*
     * 3. Current month requires a cutoff date.
     */
    if (isCurrentMonth && !cutoffInput) {
      res.status(400).json({
        success: false,
        message:
          "Generating payroll for the ongoing month requires an explicit cutoff_date.",
      });
      return;
    }

    /*
     * 4. Deterministic cutoff date validation in Asia/Kolkata timezone.
     */
    let selectedCutoffDate: Date | null = null;
    let cutoffDateString: string | null = null;

    if (cutoffInput) {
      let cYear: number;
      let cMonth: number;
      let cDay: number;

      if (typeof cutoffInput === "string" && /^\d{4}-\d{2}-\d{2}$/.test(cutoffInput.trim())) {
        const parts = cutoffInput.trim().split("-").map(Number);
        cYear = parts[0];
        cMonth = parts[1];
        cDay = parts[2];
      } else {
        const parsed = new Date(cutoffInput);
        if (isNaN(parsed.getTime())) {
          res.status(400).json({
            success: false,
            message: "Invalid cutoff date format",
          });
          return;
        }
        const cutoffParts = new Intl.DateTimeFormat("en-US", {
          timeZone: "Asia/Kolkata",
          year: "numeric",
          month: "numeric",
          day: "numeric",
        }).formatToParts(parsed);

        cYear = Number(cutoffParts.find((p) => p.type === "year")?.value);
        cMonth = Number(cutoffParts.find((p) => p.type === "month")?.value);
        cDay = Number(cutoffParts.find((p) => p.type === "day")?.value);
      }

      const maxDaysInPayrollMonth = new Date(
        Date.UTC(payrollYear, payrollMonth, 0)
      ).getUTCDate();

      if (
        cYear !== payrollYear ||
        cMonth !== payrollMonth ||
        cDay < 1 ||
        cDay > maxDaysInPayrollMonth
      ) {
        res.status(400).json({
          success: false,
          message: "Cutoff date must be within the selected payroll month and year",
        });
        return;
      }

      if (
        cYear === currentYear &&
        cMonth === currentMonth &&
        cDay > currentDay
      ) {
        res.status(400).json({
          success: false,
          message: "Cutoff date cannot be later than current hospital-local date",
        });
        return;
      }

      cutoffDateString = `${cYear}-${String(cMonth).padStart(2, "0")}-${String(cDay).padStart(2, "0")}`;
      selectedCutoffDate = new Date(cYear, cMonth - 1, cDay);
    }

    /*
     * Calculate the calendar boundaries of the
     * selected payroll month.
     * The denominator for salary proration remains the full calendar month days.
     */
    const firstDayOfMonth = new Date(
      payrollYear,
      payrollMonth - 1,
      1
    );

    const lastDayOfMonth = new Date(
      payrollYear,
      payrollMonth,
      0
    );

    const daysInMonth =
      lastDayOfMonth.getDate();

    const periodStartDateString = `${payrollYear}-${String(payrollMonth).padStart(2, "0")}-01`;
    const periodEndDate = selectedCutoffDate || lastDayOfMonth;
    const periodEndDateString = cutoffDateString || `${payrollYear}-${String(payrollMonth).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`;



    /*
     * Only active employees are considered.
     *
     * Joining/leaving dates are handled below
     * when calculating each employee's eligible
     * payroll period.
     */
    const employeesResult =
      await pool.query(
        `
        SELECT *
        FROM employees
        WHERE status = 'ACTIVE'
        ORDER BY full_name
        `
      );

    const employees =
      employeesResult.rows;

    let generatedCount = 0;

    const skippedEmployees: {
      employee_id: number;
      employee_code: string;
      full_name: string;
      reason: string;
    }[] = [];

    const client = await pool.connect();
    let outerTransactionStarted = false;

    try {
      await client.query("BEGIN");
      outerTransactionStarted = true;

      for (let i = 0; i < employees.length; i++) {
        const employee = employees[i];
        const savepointName = `sp_emp_${i}`;
        let savepointActive = false;

        try {
          await client.query(`SAVEPOINT ${savepointName}`);
          savepointActive = true;

          /*
           * Serialize payroll generation per employee and period using transactional advisory lock.
           * Same lock-key convention as updatePayrollForEmployee, adjustments, and finalizePayroll:
           * key1 = employee.id, key2 = payrollYear * 100 + payrollMonth
           */
          const lockPeriod = payrollYear * 100 + payrollMonth;
          await client.query(
            "SELECT pg_advisory_xact_lock($1, $2)",
            [employee.id, lockPeriod]
          );

          /*
           * Prevent duplicate payroll for this employee and period under row lock.
           */
          const existingEmployeePayroll = await client.query(
            `
            SELECT id, status
            FROM payroll
            WHERE employee_id = $1
              AND payroll_month = $2
              AND payroll_year = $3
            FOR UPDATE
            `,
            [employee.id, payrollMonth, payrollYear]
          );

          if (existingEmployeePayroll.rows.length > 0) {
            await client.query(`ROLLBACK TO SAVEPOINT ${savepointName}`);
            await client.query(`RELEASE SAVEPOINT ${savepointName}`);
            savepointActive = false;
            const existingStatus = existingEmployeePayroll.rows[0].status;
            skippedEmployees.push({
              employee_id: employee.id,
              employee_code: employee.employee_code,
              full_name: employee.full_name,
              reason:
                existingStatus === "FINALIZED"
                  ? "Payroll is already finalized for this employee and month"
                  : "Payroll already generated for this employee and month",
            });
            continue;
          }

      /*
       * ----------------------------------------------------
       * 1. Determine employee's eligible employment period
       * ----------------------------------------------------
       */

      const joiningDate =
        employee.joining_date
          ? new Date(employee.joining_date)
          : null;

      const leavingDate =
        employee.leaving_date
          ? new Date(employee.leaving_date)
          : null;

      /*
       * If the employee joined after the end of
       * the payroll attendance period, they are not eligible for this run.
       */
      if (
        joiningDate &&
        joiningDate > periodEndDate
      ) {
        await client.query(`ROLLBACK TO SAVEPOINT ${savepointName}`);
        await client.query(`RELEASE SAVEPOINT ${savepointName}`);
        savepointActive = false;
        skippedEmployees.push({
          employee_id: employee.id,
          employee_code:
            employee.employee_code,
          full_name:
            employee.full_name,
          reason: selectedCutoffDate
            ? "Employee joined after the selected cutoff date"
            : "Employee joined after the selected payroll month",
        });

        continue;
      }

      /*
       * If the employee left before the beginning
       * of the payroll month, they are not eligible.
       */
      if (
        leavingDate &&
        leavingDate < firstDayOfMonth
      ) {
        await client.query(`ROLLBACK TO SAVEPOINT ${savepointName}`);
        await client.query(`RELEASE SAVEPOINT ${savepointName}`);
        savepointActive = false;
        skippedEmployees.push({
          employee_id: employee.id,
          employee_code:
            employee.employee_code,
          full_name:
            employee.full_name,
          reason:
            "Employee left before the selected payroll month",
        });

        continue;
      }

      /*
       * Effective employment start date.
       */
      const employmentStart =
        joiningDate &&
        joiningDate > firstDayOfMonth
          ? joiningDate
          : firstDayOfMonth;

      /*
       * Effective employment end date.
       * Attendance end is the earlier of the employee leaving date and the period cutoff.
       */
      const attendanceEnd =
        leavingDate &&
        leavingDate < periodEndDate
          ? leavingDate
          : periodEndDate;

      /*
       * Number of calendar days during which
       * the employee was employed in this month.
       */
      const eligibleDays =
        Math.floor(
          (
            attendanceEnd.getTime() -
            employmentStart.getTime()
          ) /
          (1000 * 60 * 60 * 24)
        ) + 1;

      if (eligibleDays <= 0) {
        await client.query(`ROLLBACK TO SAVEPOINT ${savepointName}`);
        await client.query(`RELEASE SAVEPOINT ${savepointName}`);
        savepointActive = false;
        skippedEmployees.push({
          employee_id: employee.id,
          employee_code:
            employee.employee_code,
          full_name:
            employee.full_name,
          reason:
            "No eligible employment days",
        });

        continue;
      }

      /*
       * ----------------------------------------------------
       * 2. Get applicable salary structure
       * ----------------------------------------------------
       *
       * Salary changes take effect only on the 1st day of a month.
       * Select the salary structure effective on the first calendar day
       * of the payroll month (periodStartDateString = YYYY-MM-01),
       * without LIMIT 1 so legacy overlaps are detected cleanly.
       */
      const salaryResult =
        await client.query(
          `
          SELECT *
          FROM salary_structures
          WHERE employee_id = $1
            AND effective_from <= $2::date
            AND (
              effective_to IS NULL
              OR effective_to >= $2::date
            )
          ORDER BY effective_from DESC, id DESC
          `,
          [
            employee.id,
            periodStartDateString,
          ]
        );

      if (
        salaryResult.rows.length === 0
      ) {
        await client.query(`ROLLBACK TO SAVEPOINT ${savepointName}`);
        await client.query(`RELEASE SAVEPOINT ${savepointName}`);
        savepointActive = false;
        skippedEmployees.push({
          employee_id: employee.id,
          employee_code:
            employee.employee_code,
          full_name:
            employee.full_name,
          reason:
            "No salary structure effective for this payroll month",
        });

        continue;
      }

      if (salaryResult.rows.length > 1) {
        await client.query(`ROLLBACK TO SAVEPOINT ${savepointName}`);
        await client.query(`RELEASE SAVEPOINT ${savepointName}`);
        savepointActive = false;
        skippedEmployees.push({
          employee_id: employee.id,
          employee_code:
            employee.employee_code,
          full_name:
            employee.full_name,
          reason:
            "Overlapping salary structures found for this payroll month",
        });

        continue;
      }

      const salary =
        salaryResult.rows[0];

      /*
       * ----------------------------------------------------
       * 3. Get payroll adjustments
       * ----------------------------------------------------
       */
      const adjustmentResult =
        await client.query(
          `
          SELECT *
          FROM payroll_adjustments
          WHERE employee_id = $1
          AND payroll_month = $2
          AND payroll_year = $3
          ORDER BY id DESC
          LIMIT 1
          `,
          [
            employee.id,
            payrollMonth,
            payrollYear,
          ]
        );

      const adjustment =
        adjustmentResult.rows[0] || {};

      /*
       * ----------------------------------------------------
       * 4. Get attendance for the employee
       * ----------------------------------------------------
       *
       * Only attendance inside the employee's
       * employment period is considered.
       *
       * Future attendance, UNMARKED and
       * MISSING_CHECKOUT are not payable days.
       */
      const attendanceResult =
        await client.query(
          `
          SELECT
            attendance_date::text AS work_date,
            status,
            overtime_hours,
            fine_minutes
          FROM attendance
          WHERE employee_id = $1
          AND attendance_date >= $2
          AND attendance_date <= $3
          AND attendance_date >= $4
          AND attendance_date <= $5
          ORDER BY attendance_date ASC
          `,
          [
            employee.id,
            periodStartDateString,
            periodEndDateString,
            employmentStart,
            attendanceEnd,
          ]
        );

      const attendanceRows = attendanceResult.rows;

      /*
       * ----------------------------------------------------
       * 5. Attendance/payable days
       * ----------------------------------------------------
       *
       * PRESENT     = 1
       * HALF_DAY    = 0.5
       * PAID_LEAVE  = 1
       *
       * ABSENT
       * UNMARKED
       * FUTURE
       * MISSING_CHECKOUT
       *
       * are all 0 payable days.
       */
      let presentDays = 0;
      let halfDays = 0;
      let paidLeaves = 0;
      let fineMinutes = 0;

      for (const row of attendanceRows) {
        if (row.status === "PRESENT") {
          presentDays++;
        } else if (row.status === "HALF_DAY") {
          halfDays++;
        } else if (row.status === "PAID_LEAVE") {
          paidLeaves++;
        }
        const rowFine = Number(row.fine_minutes || 0);
        if (Number.isFinite(rowFine)) {
          fineMinutes += rowFine;
        }
      }

      const payableDays =
        presentDays +
        paidLeaves +
        halfDays / 2;

      /*
       * Do not generate payroll for an employee
       * who has absolutely no payable attendance
       * or paid leave in the period.
       */
      if (payableDays <= 0) {
        await client.query(`ROLLBACK TO SAVEPOINT ${savepointName}`);
        await client.query(`RELEASE SAVEPOINT ${savepointName}`);
        savepointActive = false;
        skippedEmployees.push({
          employee_id: employee.id,
          employee_code:
            employee.employee_code,
          full_name:
            employee.full_name,
          reason:
            "No payable attendance or paid leave",
        });

        continue;
      }

      /*
       * ----------------------------------------------------
       * 6. Attendance overtime and late minutes
       * ----------------------------------------------------
       */
      let actualOvertimeHoursRaw = 0;
      let payableOvertimeHoursRaw = 0;
      let lookupFailed = false;

      for (const row of attendanceRows) {
        if (
          row.status === "FUTURE" ||
          row.status === "UNMARKED" ||
          row.status === "MISSING_CHECKOUT"
        ) {
          continue;
        }

        const dayHours = parseSafeNonNegativeHours(row.overtime_hours);
        actualOvertimeHoursRaw += dayHours;

        if (dayHours > 0) {
          const eligibility = await resolveEmployeeOvertimeEligibilityWithClient(
            client,
            employee.id,
            String(row.work_date ?? "")
          );

          if (eligibility.reason === "LOOKUP_ERROR") {
            lookupFailed = true;
            break;
          }

          if (eligibility.eligible === true) {
            payableOvertimeHoursRaw += dayHours;
          }
        }
      }

      if (lookupFailed) {
        await client.query(`ROLLBACK TO SAVEPOINT ${savepointName}`);
        await client.query(`RELEASE SAVEPOINT ${savepointName}`);
        savepointActive = false;
        skippedEmployees.push({
          employee_id: employee.id,
          employee_code: employee.employee_code,
          full_name: employee.full_name,
          reason: "Overtime eligibility lookup failed",
        });

        continue;
      }

      const actualOvertimeHours = roundToTwo(actualOvertimeHoursRaw);
      const payableOvertimeHours = roundToTwo(payableOvertimeHoursRaw);

      /*
       * ----------------------------------------------------
       * 7. Salary components
       * ----------------------------------------------------
       */
      const basic =
        Number(
          salary.basic_salary || 0
        );

      const hra =
        Number(
          salary.hra || 0
        );

      const otherAllowance =
        Number(
          salary.allowance || 0
        );

      /*
       * ----------------------------------------------------
       * 8. Payroll adjustments and deductions
       * ----------------------------------------------------
       */
      const electricityBill =
        Number(
          adjustment.electricity_bill || 0
        );

      const advanceAmount =
        Number(
          adjustment.advance_amount || 0
        );

      const bonus =
        Number(
          adjustment.bonus || 0
        );

      const specialAllowance =
        Number(
          adjustment.special_allowance || 0
        );

      const lic =
        Number(
          salary.lic || 0
        );

      const pf =
        Number(
          salary.pf || 0
        );

      const pt =
        Number(
          salary.pt || 0
        );

      const salaryDeduction =
        Number(
          salary.deduction || 0
        );

      /*
       * ----------------------------------------------------
       * 9. Pure payroll calculation
       * ----------------------------------------------------
       */
      const calcResult = calculatePayroll({
        daysInMonth,
        presentDays,
        halfDays,
        paidLeaves,
        fineMinutes,
        overtimeHours: payableOvertimeHours,
        basic,
        hra,
        otherAllowance,
        bonus,
        specialAllowance,
        electricityBill,
        lic,
        pf,
        advanceAmount,
        pt,
        salaryDeduction,
      });

      /*
       * ----------------------------------------------------
       * 10. Insert payroll
       * ----------------------------------------------------
       */
      await client.query(
        `
        INSERT INTO payroll
        (
          employee_id,
          payroll_month,
          payroll_year,
          gross_salary,
          payable_days,
          present_days,
          half_days,
          paid_leaves,
          fine_minutes,
          overtime_hours,
          basic,
          hra,
          other_allowance,
          system_overtime,
          bonus,
          special_allowance,
          electricity_bill,
          lic,
          pf,
          advance_amount,
          pt,
          system_fine,
          salary_structure_deduction,
          total_earnings,
          total_deductions,
          net_pay_amount,
          minus_hra,
          plus_ot_difference,
          net_salary,
          earned_basic,
          earned_hra,
          earned_allowance,
          payable_overtime_hours
        )
        VALUES
        (
          $1,$2,$3,$4,$5,
          $6,$7,$8,$9,$10,
          $11,$12,$13,$14,$15,
          $16,$17,$18,$19,$20,
          $21,$22,$23,$24,$25,
          $26,$27,$28,$29,$30,
          $31,$32,$33
        )
        `,
        [
          employee.id,
          payrollMonth,
          payrollYear,
          calcResult.grossSalary,
          calcResult.payableDays,

          calcResult.presentDays,
          calcResult.halfDays,
          calcResult.paidLeaves,
          calcResult.fineMinutes,

          actualOvertimeHours,

          calcResult.basic,

          calcResult.hra,

          calcResult.otherAllowance,

          calcResult.systemOvertime,

          calcResult.bonus,

          calcResult.specialAllowance,

          calcResult.electricityBill,

          calcResult.lic,

          calcResult.pf,

          calcResult.advanceAmount,

          calcResult.pt,

          calcResult.systemFine,

          calcResult.salaryDeduction,

          calcResult.totalEarnings,

          calcResult.totalDeductions,

          calcResult.netPayAmount,

          calcResult.minusHra,

          calcResult.plusOtDifference,

          calcResult.netSalary,

          calcResult.earnedBasic,

          calcResult.earnedHra,

          calcResult.earnedAllowance,

          payableOvertimeHours,
        ]
      );

      await client.query(`RELEASE SAVEPOINT ${savepointName}`);
      savepointActive = false;
      generatedCount++;
    } catch (employeeError: any) {
      if (isSystemicTransactionError(employeeError)) {
        throw employeeError;
      }
      if (savepointActive) {
        await client.query(`ROLLBACK TO SAVEPOINT ${savepointName}`);
        await client.query(`RELEASE SAVEPOINT ${savepointName}`);
        savepointActive = false;
      }
      console.error(
        `Error generating payroll for employee ${employee.id} (${employee.employee_code}):`,
        employeeError
      );
      skippedEmployees.push({
        employee_id: employee.id,
        employee_code: employee.employee_code,
        full_name: employee.full_name,
        reason: employeeError?.message || "Internal error generating payroll for employee",
      });
    }
  }

    /*
     * ----------------------------------------------------
     * 16. Final response & summary audit
     * ----------------------------------------------------
     */
    if (generatedCount === 0) {
      await client.query("ROLLBACK");
      outerTransactionStarted = false;
      res.status(400).json({
        success: false,
        message:
          "No payroll could be generated for the selected month",
        skippedEmployees,
      });
      return;
    }

    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "GENERATE",
      module: "PAYROLL",
      recordId: null,
      details: {
        payroll_month: payrollMonth,
        payroll_year: payrollYear,
        generated_count: generatedCount,
        skipped_count: skippedEmployees.length,
      },
    });

    await client.query("COMMIT");
    outerTransactionStarted = false;

    res.status(201).json({
      success: true,
      message:
        `Payroll generated for ${generatedCount} employees`,
      generatedCount,
      skippedCount:
        skippedEmployees.length,
      skippedEmployees,
    });
    } catch (outerError) {
      if (outerTransactionStarted) {
        await client.query("ROLLBACK").catch((rollbackErr) => {
          console.error("Outer payroll generation rollback error:", rollbackErr);
        });
      }
      throw outerError;
    } finally {
      client.release();
    }

  } catch (error: any) {
    console.error(
      "Payroll Generation Error:",
      error
    );

    res.status(500).json({
      success: false,
      message:
        error?.message ||
        "Payroll generation failed",
    });
  }
};


/*
 * Recalculate payroll after payroll adjustments
 * are changed.
 *
 * This endpoint intentionally does not recalculate
 * attendance. It recalculates the existing payroll
 * record using the latest adjustment values and the
 * shared pure calculation service.
 */
export const updatePayrollForEmployee = async (
  req: Request,
  res: Response
): Promise<void> => {
  const adminUserId = (req as AuthRequest).user?.id;
  if (!adminUserId) {
    res.status(401).json({
      success: false,
      message: "Authentication required",
    });
    return;
  }

  const {
    employee_id,
    month,
    year,
  } = req.body;

  const employeeId = Number(employee_id);
  const payrollMonth = Number(month);
  const payrollYear = Number(year);

  if (
    !Number.isInteger(employeeId) ||
    employeeId <= 0 ||
    !Number.isInteger(payrollMonth) ||
    payrollMonth < 1 ||
    payrollMonth > 12 ||
    !Number.isInteger(payrollYear)
  ) {
    res.status(400).json({
      success: false,
      message: "Invalid employee ID, month, or year",
    });
    return;
  }

  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;

    /*
     * Transaction-scoped PostgreSQL advisory lock based on employee ID,
     * payroll year and month to serialize recalculations for the same target record.
     */
    const lockPeriod = payrollYear * 100 + payrollMonth;
    await client.query(
      "SELECT pg_advisory_xact_lock($1, $2)",
      [employeeId, lockPeriod]
    );

    /*
     * Load existing payroll record with row-level lock.
     */
    const payrollResult = await client.query(
      `
      SELECT *
      FROM payroll
      WHERE employee_id = $1
      AND payroll_month = $2
      AND payroll_year = $3
      FOR UPDATE
      `,
      [
        employeeId,
        payrollMonth,
        payrollYear,
      ]
    );

    if (payrollResult.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(404).json({
        success: false,
        message: "Payroll record not found",
      });
      return;
    }

    const payroll = payrollResult.rows[0];

    if (payroll.status === "FINALIZED") {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(409).json({
        success: false,
        message: "Cannot recalculate payroll: Payroll record is already finalized.",
      });
      return;
    }

    /*
     * Lock and retrieve the latest payroll adjustment row when one exists.
     */
    const adjustmentResult = await client.query(
      `
      SELECT *
      FROM payroll_adjustments
      WHERE employee_id = $1
      AND payroll_month = $2
      AND payroll_year = $3
      ORDER BY id DESC
      LIMIT 1
      FOR UPDATE
      `,
      [
        employeeId,
        payrollMonth,
        payrollYear,
      ]
    );

    const adjustment = adjustmentResult.rows[0] || {};

    const bonus = Number(adjustment.bonus || 0);
    const specialAllowance = Number(adjustment.special_allowance || 0);
    const electricityBill = Number(adjustment.electricity_bill || 0);
    const advanceAmount = Number(adjustment.advance_amount || 0);

    const daysInMonth = new Date(
      Date.UTC(payrollYear, payrollMonth, 0)
    ).getUTCDate();

    /*
     * Recalculate using pure domain calculation engine, preserving frozen
     * payroll attendance and salary components.
     */
    const effectivePayableOvertimeHours =
      payroll.payable_overtime_hours !== null &&
      payroll.payable_overtime_hours !== undefined
        ? Number(payroll.payable_overtime_hours)
        : Number(payroll.overtime_hours || 0);

    const calcResult = calculatePayroll({
      daysInMonth,
      presentDays: Number(payroll.present_days || 0),
      halfDays: Number(payroll.half_days || 0),
      paidLeaves: Number(payroll.paid_leaves || 0),
      fineMinutes: Number(payroll.fine_minutes || 0),
      overtimeHours: effectivePayableOvertimeHours,
      basic: Number(payroll.basic || 0),
      hra: Number(payroll.hra || 0),
      otherAllowance: Number(payroll.other_allowance || 0),
      bonus,
      specialAllowance,
      electricityBill,
      lic: Number(payroll.lic || 0),
      pf: Number(payroll.pf || 0),
      advanceAmount,
      pt: Number(payroll.pt || 0),
      salaryDeduction: Number(payroll.salary_structure_deduction || 0),
      minusHra: Number(payroll.minus_hra || 0),
      plusOtDifference: Number(payroll.plus_ot_difference || 0),
    });

    await client.query(
      `
      UPDATE payroll
      SET
        bonus = $1,
        special_allowance = $2,
        electricity_bill = $3,
        advance_amount = $4,
        system_overtime = $5,
        system_fine = $6,
        total_earnings = $7,
        total_deductions = $8,
        net_pay_amount = $9,
        minus_hra = $10,
        plus_ot_difference = $11,
        net_salary = $12,
        updated_at = NOW()
      WHERE employee_id = $13
      AND payroll_month = $14
      AND payroll_year = $15
      `,
      [
        calcResult.bonus,
        calcResult.specialAllowance,
        calcResult.electricityBill,
        calcResult.advanceAmount,
        calcResult.systemOvertime,
        calcResult.systemFine,
        calcResult.totalEarnings,
        calcResult.totalDeductions,
        calcResult.netPayAmount,
        calcResult.minusHra,
        calcResult.plusOtDifference,
        calcResult.netSalary,
        employeeId,
        payrollMonth,
        payrollYear,
      ]
    );

    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "RECALCULATE",
      module: "PAYROLL",
      recordId: Number(payroll.id),
      details: {
        employee_id: employeeId,
        payroll_month: payrollMonth,
        payroll_year: payrollYear,
      },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(200).json({
      success: true,
      message: "Payroll recalculated successfully",
    });
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("Rollback failed:", rollbackError);
      }
    }
    console.error("Payroll Recalculation Error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to recalculate payroll",
    });
  } finally {
    client.release();
  }
};


/*
 * Get generated payroll records.
 */
export const getPayrolls = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const {
      month,
      year,
    } = req.query;

    if (!month || !year) {
      res.status(400).json({
        success: false,
        message:
          "Month and year are required",
      });
      return;
    }

    const result =
      await pool.query(
        `
        SELECT
          p.*,
          e.employee_code,
          e.full_name
        FROM payroll p
        LEFT JOIN employees e
          ON p.employee_id = e.id
        WHERE
          p.payroll_month = $1
        AND
          p.payroll_year = $2
        ORDER BY p.id DESC
        `,
        [
          month,
          year,
        ]
      );

    res.status(200).json({
      success: true,
      count:
        result.rows.length,
      data:
        result.rows,
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message:
        "Failed to fetch payroll",
    });
  }
};

/*
 * Individual Payroll Finalization
 *
 * Finalizes an individual employee's generated payroll for a given month and year.
 * Verifies that the payroll record exists, is currently GENERATED, and that the
 * employee has zero unresolved attendance exceptions (e.g. MISSING_CHECKOUT,
 * active machine conflicts, or quarantined attendance jobs).
 * Serializes with adjustments and recalculations using the shared advisory lock.
 */
export const finalizePayroll = async (
  req: Request,
  res: Response
): Promise<void> => {
  const adminUserId = (req as AuthRequest).user?.id;
  if (!adminUserId) {
    res.status(401).json({
      success: false,
      message: "Authentication required",
    });
    return;
  }

  const employeeId = Number(req.body.employee_id ?? req.body.employeeId);
  const payrollMonth = Number(
    req.body.month ?? req.body.payroll_month ?? req.body.payrollMonth
  );
  const payrollYear = Number(
    req.body.year ?? req.body.payroll_year ?? req.body.payrollYear
  );

  if (
    !Number.isInteger(employeeId) ||
    employeeId <= 0 ||
    !Number.isInteger(payrollMonth) ||
    payrollMonth < 1 ||
    payrollMonth > 12 ||
    !Number.isInteger(payrollYear) ||
    payrollYear < 2000
  ) {
    res.status(400).json({
      success: false,
      message: "Invalid employee ID, month, or year",
    });
    return;
  }

  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;

    /*
     * Transaction-scoped PostgreSQL advisory lock based on employee ID,
     * payroll year and month to serialize finalization with adjustments and recalculation.
     */
    const lockPeriod = payrollYear * 100 + payrollMonth;
    await client.query(
      "SELECT pg_advisory_xact_lock($1, $2)",
      [employeeId, lockPeriod]
    );

    /*
     * Lock and retrieve the employee's payroll record.
     */
    const payrollResult = await client.query(
      `
      SELECT *
      FROM payroll
      WHERE employee_id = $1
        AND payroll_month = $2
        AND payroll_year = $3
      FOR UPDATE
      `,
      [employeeId, payrollMonth, payrollYear]
    );

    if (payrollResult.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(404).json({
        success: false,
        message: "Payroll record not found for this employee and period",
      });
      return;
    }

    const payroll = payrollResult.rows[0];

    if (payroll.status === "FINALIZED") {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(409).json({
        success: false,
        message: "Payroll is already finalized for this employee and period",
      });
      return;
    }

    if (payroll.status !== "GENERATED") {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(409).json({
        success: false,
        message: `Payroll in status '${payroll.status}' cannot be finalized`,
      });
      return;
    }

    /*
     * Attendance Exception Verification
     *
     * An employee's payroll can only be finalized if all attendance in the
     * payroll month is complete and free of unresolved exceptions.
     */
    const daysInMonth = new Date(
      Date.UTC(payrollYear, payrollMonth, 0)
    ).getUTCDate();
    const startDate = `${payrollYear}-${String(payrollMonth).padStart(2, "0")}-01`;
    const endDate = `${payrollYear}-${String(payrollMonth).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`;

    // 1. Missing Checkouts in attendance
    const missingCheckoutRes = await client.query(
      `
      SELECT id, attendance_date, status, check_in, check_out
      FROM attendance
      WHERE employee_id = $1
        AND attendance_date >= $2
        AND attendance_date <= $3
        AND (
          status = 'MISSING_CHECKOUT'
          OR (check_in IS NOT NULL AND check_out IS NULL AND status NOT IN ('PRESENT', 'HALF_DAY', 'PAID_LEAVE', 'ABSENT'))
        )
      ORDER BY attendance_date ASC
      `,
      [employeeId, startDate, endDate]
    );

    // 2. Unresolved machine conflicts on manual overrides
    let machineConflictRes = { rows: [] as any[] };
    const colConflictCheck = await client.query(
      `
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'attendance'
        AND column_name = 'has_machine_conflict'
      `
    );
    if (colConflictCheck.rows.length > 0) {
      machineConflictRes = await client.query(
        `
        SELECT id, attendance_date, conflict_details
        FROM attendance
        WHERE employee_id = $1
          AND attendance_date >= $2
          AND attendance_date <= $3
          AND has_machine_conflict = TRUE
        ORDER BY attendance_date ASC
        `,
        [employeeId, startDate, endDate]
      );
    }

    // 3. Unresolved queued attendance processing jobs (if queue table exists)
    /*
     * 3. Check for anomalous processing jobs in attendance_processing_jobs.
     * The table is required by migration 004; fail closed if missing.
     */
    const jobTableCheck = await client.query(
      `SELECT to_regclass('public.attendance_processing_jobs') AS regclass`
    );

    if (!jobTableCheck.rows[0]?.regclass) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(500).json({
        success: false,
        message:
          "Server configuration error: Required table 'attendance_processing_jobs' is missing from schema.",
      });
      return;
    }

    const queueAnomaliesRes = await client.query(
      `
      SELECT id, work_date, status, last_error
      FROM attendance_processing_jobs
      WHERE employee_id = $1
        AND work_date >= $2
        AND work_date <= $3
        AND status IN ('PENDING', 'PROCESSING', 'RETRY', 'FAILED', 'QUARANTINED')
      ORDER BY work_date ASC
      `,
      [employeeId, startDate, endDate]
    );

    const missingCheckouts = missingCheckoutRes.rows;
    const machineConflicts = machineConflictRes.rows;
    const queueAnomalies = queueAnomaliesRes.rows;

    const totalUnresolvedExceptions =
      missingCheckouts.length + machineConflicts.length + queueAnomalies.length;

    if (totalUnresolvedExceptions > 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      res.status(409).json({
        success: false,
        message: `Cannot finalize payroll: Employee has ${totalUnresolvedExceptions} unresolved attendance exception(s)`,
        unresolved_exceptions_count: totalUnresolvedExceptions,
        exceptions: {
          missing_checkouts: missingCheckouts.map((row) => ({
            attendance_id: row.id,
            date: row.attendance_date,
            status: row.status,
          })),
          machine_conflicts: machineConflicts.map((row) => ({
            attendance_id: row.id,
            date: row.attendance_date,
            conflict_details: row.conflict_details,
          })),
          processing_queue_anomalies: queueAnomalies.map((row) => ({
            job_id: row.id,
            work_date: row.work_date,
            status: row.status,
            reason: row.last_error,
          })),
        },
      });
      return;
    }

    const authUser = (req as AuthRequest).user;
    if (!authUser || authUser.role !== "ADMIN" || !authUser.id) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(403).json({
        success: false,
        message:
          "Forbidden: Finalization requires an authenticated administrator user ID.",
      });
      return;
    }

    const adminId = Number(authUser.id);
    if (!Number.isInteger(adminId) || adminId <= 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(403).json({
        success: false,
        message:
          "Forbidden: Valid administrator user ID required for finalization audit.",
      });
      return;
    }

    // Fail-closed verification: audit columns MUST exist in schema
    const colAuditCheck = await client.query(
      `
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'payroll'
        AND column_name IN ('finalized_at', 'finalized_by')
      `
    );

    if (colAuditCheck.rows.length < 2) {
      await client.query("ROLLBACK");
      transactionStarted = false;
      res.status(500).json({
        success: false,
        message:
          "Server configuration error: Required audit columns (finalized_at, finalized_by) are missing from payroll schema.",
      });
      return;
    }

    const updateRes = await client.query(
      `
      UPDATE payroll
      SET
        status = 'FINALIZED',
        finalized_at = NOW(),
        finalized_by = $1,
        updated_at = NOW()
      WHERE id = $2
      RETURNING *
      `,
      [adminId, payroll.id]
    );

    const finalizedRow = updateRes.rows[0];

    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "FINALIZE",
      module: "PAYROLL",
      recordId: Number(finalizedRow.id),
      details: {
        employee_id: Number(finalizedRow.employee_id),
        payroll_month: Number(finalizedRow.payroll_month),
        payroll_year: Number(finalizedRow.payroll_year),
      },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(200).json({
      success: true,
      message: "Payroll finalized successfully",
      data: {
        payroll_id: finalizedRow.id,
        employee_id: finalizedRow.employee_id,
        payroll_month: finalizedRow.payroll_month,
        payroll_year: finalizedRow.payroll_year,
        status: "FINALIZED",
        finalized_at: finalizedRow.finalized_at,
        finalized_by: finalizedRow.finalized_by,
      },
    });
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("Rollback failed:", rollbackError);
      }
    }
    console.error("Payroll Finalization Error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to finalize payroll",
    });
  } finally {
    client.release();
  }
};
