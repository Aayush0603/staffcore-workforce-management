import { Request, Response } from "express";
import pool from "../config/db";

export const generatePayroll = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const { month, year } = req.body;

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

    /*
 * Payroll can only be generated for a
 * completed payroll month.
 *
 * Example:
 * If the current month is August 2026:
 * - June 2026  -> allowed
 * - July 2026  -> allowed
 * - August 2026 -> not allowed
 * - September 2026 -> not allowed
 *
 * India time is used because the hospital operates
 * in the Indian timezone.
 */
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

/*
 * Compare the selected payroll period with
 * the current month.
 *
 * Current month and future months are not
 * considered completed yet.
 */
if (
  payrollYear > currentYear ||
  (
    payrollYear === currentYear &&
    payrollMonth >= currentMonth
  )
) {
  res.status(400).json({
    success: false,
    message:
      "Payroll can only be generated after the selected month has ended.",
  });
  return;
}

    /*
     * Calculate the calendar boundaries of the
     * selected payroll month.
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

    for (const employee of employees) {



      /*
 * Prevent duplicate payroll for this employee
 * and payroll period.
 *
 * Payroll generation is employee-specific.
 * Other employees may still need payroll generated
 * for the same month.
 */
const existingEmployeePayroll =
  await pool.query(
    `
    SELECT id
    FROM payroll
    WHERE employee_id = $1
    AND payroll_month = $2
    AND payroll_year = $3
    LIMIT 1
    `,
    [
      employee.id,
      payrollMonth,
      payrollYear,
    ]
  );

if (existingEmployeePayroll.rows.length > 0) {
  skippedEmployees.push({
    employee_id: employee.id,
    employee_code:
      employee.employee_code,
    full_name:
      employee.full_name,
    reason:
      "Payroll already generated for this employee and month",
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
       * the payroll month, they are not eligible.
       */
      if (
        joiningDate &&
        joiningDate > lastDayOfMonth
      ) {
        skippedEmployees.push({
          employee_id: employee.id,
          employee_code:
            employee.employee_code,
          full_name:
            employee.full_name,
          reason:
            "Employee joined after the selected payroll month",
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
       */
      const employmentEnd =
        leavingDate &&
        leavingDate < lastDayOfMonth
          ? leavingDate
          : lastDayOfMonth;

      /*
       * Number of calendar days during which
       * the employee was employed in this month.
       */
      const eligibleDays =
        Math.floor(
          (
            employmentEnd.getTime() -
            employmentStart.getTime()
          ) /
          (1000 * 60 * 60 * 24)
        ) + 1;

      if (eligibleDays <= 0) {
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
       * Latest salary structure effective on or before
       * the end of the selected payroll month.
       */
      const salaryResult =
        await pool.query(
          `
          SELECT *
          FROM salary_structures
          WHERE employee_id = $1
          AND effective_from <=
          (
            MAKE_DATE(
              $2::int,
              $3::int,
              1
            )
            + INTERVAL '1 month'
            - INTERVAL '1 day'
          )
          ORDER BY effective_from DESC
          LIMIT 1
          `,
          [
            employee.id,
            payrollYear,
            payrollMonth,
          ]
        );

      if (
        salaryResult.rows.length === 0
      ) {
        skippedEmployees.push({
          employee_id: employee.id,
          employee_code:
            employee.employee_code,
          full_name:
            employee.full_name,
          reason:
            "No salary structure found",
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
        await pool.query(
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
        await pool.query(
          `
          SELECT

            COUNT(*) FILTER (
              WHERE status = 'PRESENT'
            ) AS present_days,

            COUNT(*) FILTER (
              WHERE status = 'HALF_DAY'
            ) AS half_days,

            COUNT(*) FILTER (
              WHERE status = 'PAID_LEAVE'
            ) AS paid_leaves,

            COALESCE(
              SUM(
                CASE
                  WHEN status NOT IN (
                    'FUTURE',
                    'UNMARKED',
                    'MISSING_CHECKOUT'
                  )
                  THEN overtime_hours
                  ELSE 0
                END
              ),
              0
            ) AS overtime_hours,

            COALESCE(
              SUM(fine_minutes),
              0
            ) AS fine_minutes

          FROM attendance

          WHERE employee_id = $1

          AND attendance_date >= $2

          AND attendance_date <= $3

          AND attendance_date >= $4

          AND attendance_date <= $5
          `,
          [
            employee.id,

            `${payrollYear}-${String(
              payrollMonth
            ).padStart(2, "0")}-01`,

            `${payrollYear}-${String(
              payrollMonth
            ).padStart(2, "0")}-${String(
              daysInMonth
            ).padStart(2, "0")}`,

            employmentStart,

            employmentEnd,
          ]
        );

      const attendance =
        attendanceResult.rows[0];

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
      const presentDays =
        Number(
          attendance.present_days || 0
        );

      const halfDays =
        Number(
          attendance.half_days || 0
        );

      const paidLeaves =
        Number(
          attendance.paid_leaves || 0
        );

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
      const overtimeHours =
        Number(
          attendance.overtime_hours || 0
        );

      const fineMinutes =
        Number(
          attendance.fine_minutes || 0
        );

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
       * Gross monthly salary.
       */
      const grossSalary =
        basic +
        hra +
        otherAllowance;

      /*
       * ----------------------------------------------------
       * 8. Regular salary proration
       * ----------------------------------------------------
       *
       * Salary is earned only for payable days.
       *
       * The employee's joining/leaving period has
       * already restricted the attendance period.
       */
      const oneDaySalary =
        grossSalary /
        daysInMonth;

      const earnedSalary =
        oneDaySalary *
        payableDays;

      /*
       * Individual earned components.
       */
      const oneDayBasic =
        basic /
        daysInMonth;

      const oneDayHra =
        hra /
        daysInMonth;

      const oneDayAllowance =
        otherAllowance /
        daysInMonth;

      const earnedBasic =
        Number(
          (
            oneDayBasic *
            payableDays
          ).toFixed(2)
        );

      const earnedHra =
        Number(
          (
            oneDayHra *
            payableDays
          ).toFixed(2)
        );

      const earnedAllowance =
        Number(
          (
            oneDayAllowance *
            payableDays
          ).toFixed(2)
        );

      /*
       * ----------------------------------------------------
       * 9. Automatic overtime rate
       * ----------------------------------------------------
       *
       * Gross monthly salary
       * ÷ calendar days in month
       * ÷ 8 hours
       *
       * The salary_structure.overtime_rate field
       * is intentionally NOT used.
       */
      const hourlyRate =
        grossSalary /
        daysInMonth /
        8;

      /*
       * Overtime pay.
       */
      const systemOvertime =
        Number(
          (
            overtimeHours *
            hourlyRate
          ).toFixed(2)
        );

      /*
       * ----------------------------------------------------
       * 10. Late-minute deduction
       * ----------------------------------------------------
       *
       * fine_minutes represents the total number
       * of minutes the employee was late.
       *
       * Convert those minutes into hours and multiply
       * by the normal hourly salary rate.
       */
      const systemFine =
        Number(
          (
            hourlyRate *
            (fineMinutes / 60)
          ).toFixed(2)
        );

      /*
       * ----------------------------------------------------
       * 11. Payroll adjustments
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

      /*
       * Salary structure deductions.
       */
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
       * 12. Earnings
       * ----------------------------------------------------
       */
      const totalEarnings =
        earnedSalary +
        systemOvertime +
        bonus +
        specialAllowance;

      /*
       * ----------------------------------------------------
       * 13. Deductions
       * ----------------------------------------------------
       */
      const totalDeductions =
        electricityBill +
        lic +
        pf +
        advanceAmount +
        pt +
        systemFine +
        salaryDeduction;

      /*
       * ----------------------------------------------------
       * 14. Net salary
       * ----------------------------------------------------
       */
      const netPayAmount =
        totalEarnings -
        totalDeductions;

      const minusHra = 0;

      const plusOtDifference = 0;

      const netSalary =
        netPayAmount -
        minusHra +
        plusOtDifference;

      /*
       * ----------------------------------------------------
       * 15. Insert payroll
       * ----------------------------------------------------
       */
      await pool.query(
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
          earned_allowance
        )
        VALUES
        (
          $1,$2,$3,$4,$5,
          $6,$7,$8,$9,$10,
          $11,$12,$13,$14,$15,
          $16,$17,$18,$19,$20,
          $21,$22,$23,$24,$25,
          $26,$27,$28,$29,$30,
          $31,$32
        )
        `,
        [
          employee.id,
          payrollMonth,
          payrollYear,
          Number(
            grossSalary.toFixed(2)
          ),
          Number(
            payableDays.toFixed(2)
          ),

          presentDays,
          halfDays,
          paidLeaves,
          fineMinutes,

          Number(
            overtimeHours.toFixed(2)
          ),

          Number(
            basic.toFixed(2)
          ),

          Number(
            hra.toFixed(2)
          ),

          Number(
            otherAllowance.toFixed(2)
          ),

          systemOvertime,

          Number(
            bonus.toFixed(2)
          ),

          Number(
            specialAllowance.toFixed(2)
          ),

          Number(
            electricityBill.toFixed(2)
          ),

          Number(
            lic.toFixed(2)
          ),

          Number(
            pf.toFixed(2)
          ),

          Number(
            advanceAmount.toFixed(2)
          ),

          Number(
            pt.toFixed(2)
          ),

          systemFine,

          Number(
            salaryDeduction.toFixed(2)
          ),

          Number(
            totalEarnings.toFixed(2)
          ),

          Number(
            totalDeductions.toFixed(2)
          ),

          Number(
            netPayAmount.toFixed(2)
          ),

          minusHra,

          plusOtDifference,

          Number(
            netSalary.toFixed(2)
          ),

          earnedBasic,

          earnedHra,

          earnedAllowance,
        ]
      );

      generatedCount++;
    }

    /*
     * ----------------------------------------------------
     * 16. Final response
     * ----------------------------------------------------
     */
    if (generatedCount === 0) {
      res.status(400).json({
        success: false,
        message:
          "No payroll could be generated for the selected month",
        skippedEmployees,
      });
      return;
    }

    res.status(201).json({
      success: true,
      message:
        `Payroll generated for ${generatedCount} employees`,
      generatedCount,
      skippedCount:
        skippedEmployees.length,
      skippedEmployees,
    });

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
 * record using the latest adjustment values.
 */
export const updatePayrollForEmployee = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const {
      employee_id,
      month,
      year,
    } = req.body;

    const payrollResult =
      await pool.query(
        `
        SELECT *
        FROM payroll
        WHERE employee_id = $1
        AND payroll_month = $2
        AND payroll_year = $3
        LIMIT 1
        `,
        [
          employee_id,
          month,
          year,
        ]
      );

    if (
      payrollResult.rows.length === 0
    ) {
      res.status(404).json({
        success: false,
        message:
          "Payroll record not found",
      });
      return;
    }

    const payroll =
      payrollResult.rows[0];

    const adjustmentResult =
      await pool.query(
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
          employee_id,
          month,
          year,
        ]
      );

    const adjustment =
      adjustmentResult.rows[0] || {};

    const bonus =
      Number(
        adjustment.bonus || 0
      );

    const specialAllowance =
      Number(
        adjustment.special_allowance || 0
      );

    const electricityBill =
      Number(
        adjustment.electricity_bill || 0
      );

    const advanceAmount =
      Number(
        adjustment.advance_amount || 0
      );

    /*
     * Remove the old adjustment amounts from
     * the stored totals and replace them with
     * the latest adjustment amounts.
     */
    const totalEarnings =
      (
        Number(
          payroll.total_earnings || 0
        )
        -
        Number(
          payroll.bonus || 0
        )
        -
        Number(
          payroll.special_allowance || 0
        )
      )
      +
      bonus
      +
      specialAllowance;

    const totalDeductions =
      (
        Number(
          payroll.total_deductions || 0
        )
        -
        Number(
          payroll.electricity_bill || 0
        )
        -
        Number(
          payroll.advance_amount || 0
        )
      )
      +
      electricityBill
      +
      advanceAmount;

    const netPayAmount =
      totalEarnings -
      totalDeductions;

    const netSalary =
      netPayAmount
      -
      Number(
        payroll.minus_hra || 0
      )
      +
      Number(
        payroll.plus_ot_difference || 0
      );

    await pool.query(
      `
      UPDATE payroll
      SET
        bonus = $1,
        special_allowance = $2,
        electricity_bill = $3,
        advance_amount = $4,
        total_earnings = $5,
        total_deductions = $6,
        net_pay_amount = $7,
        net_salary = $8,
        updated_at = NOW()
      WHERE employee_id = $9
      AND payroll_month = $10
      AND payroll_year = $11
      `,
      [
        Number(
          bonus.toFixed(2)
        ),

        Number(
          specialAllowance.toFixed(2)
        ),

        Number(
          electricityBill.toFixed(2)
        ),

        Number(
          advanceAmount.toFixed(2)
        ),

        Number(
          totalEarnings.toFixed(2)
        ),

        Number(
          totalDeductions.toFixed(2)
        ),

        Number(
          netPayAmount.toFixed(2)
        ),

        Number(
          netSalary.toFixed(2)
        ),

        employee_id,
        month,
        year,
      ]
    );

    res.status(200).json({
      success: true,
      message:
        "Payroll recalculated successfully",
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message:
        "Failed to recalculate payroll",
    });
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
