import { Request, Response } from "express";
import pool from "../config/db";
import PDFDocument from "pdfkit";
import { AuthRequest } from "../middleware/auth.middleware";

const isCompletedPayrollMonth = (
  payrollMonth: number,
  payrollYear: number
): boolean => {
  const currentDateParts =
    new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "numeric",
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

  if (payrollYear < currentYear) {
    return true;
  }

  if (
    payrollYear === currentYear &&
    payrollMonth < currentMonth
  ) {
    return true;
  }

  return false;
};

export const downloadSalarySlip = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {

    const { id } = req.params;

    const result = await pool.query(
      `
     SELECT
  p.*,

  e.employee_code,
  e.full_name,
  e.designation,
  e.joining_date,

  d.name AS department_name,

  eed.pan_number,
  eed.uan_number,
  eed.pf_number,

  ebd.bank_name,
  ebd.ifsc_code,
  ebd.account_number,
  ebd.account_holder_name

FROM payroll p

JOIN employees e
ON p.employee_id = e.id

LEFT JOIN departments d
ON e.department_id = d.id

LEFT JOIN employee_employment_details eed
ON e.id = eed.employee_id

LEFT JOIN employee_bank_details ebd
ON e.id = ebd.employee_id

WHERE p.id = $1
      `,
      [id]
    );

    if (result.rows.length === 0) {
      res.status(404).json({
        success: false,
        message: "Salary slip not found",
      });
      return;
    }

    const payroll = result.rows[0];
    const authUser = (req as AuthRequest).user;

    /*
     * Authorization and Finalization Rules:
     * - ADMIN only:
     *   If payroll is already FINALIZED, it is immediately available without completed-month restriction.
     *   If not yet FINALIZED, completed payroll month check applies.
     */
       const isAdmin = authUser?.role === "ADMIN";
       const isEmployee = authUser?.role === "EMPLOYEE";

    if (!isAdmin && !isEmployee) {
      res.status(403).json({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      return;
    }

    // Employees can access only their own finalized salary slips.
    if (isEmployee) {
      const ownsPayroll =
        authUser?.employee_id != null &&
        Number(authUser.employee_id) === Number(payroll.employee_id);

      if (!ownsPayroll || payroll.status !== "FINALIZED") {
        res.status(403).json({
          success: false,
          message: "Forbidden: Salary slip access denied",
        });
        return;
      }
    }

    if (
      payroll.status !== "FINALIZED" &&
      !isCompletedPayrollMonth(
        Number(payroll.payroll_month),
        Number(payroll.payroll_year)
      )
    ) {
      res.status(400).json({
        success: false,
        message:
          "Salary slip can only be downloaded after the selected month has ended.",
      });
      return;
    }

    const organizationResult =
  await pool.query(`
    SELECT *
    FROM organization_settings
    LIMIT 1
  `);

const organization =
  organizationResult.rows[0];

    const daysInMonth =
  new Date(
    payroll.payroll_year,
    payroll.payroll_month,
    0
  ).getDate();

const absentDays =
  daysInMonth -
  Number(payroll.present_days || 0)
  -
  Number(payroll.paid_leaves || 0)
  -
  (
    Number(payroll.half_days || 0) / 2
  );

   const monthNames = [
  "",
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const monthYear =
  `${monthNames[
    payroll.payroll_month
  ]} ${payroll.payroll_year}`;

    const doc = new PDFDocument({
      margin: 40,
      size: "A4",
    });

    res.setHeader(
      "Content-Type",
      "application/pdf"
    );

    res.setHeader(
      "Content-Disposition",
      `attachment; filename=SalarySlip_${payroll.employee_code}_${payroll.payroll_month}_${payroll.payroll_year}.pdf`
    );

    doc.pipe(res);

  const formatCurrency = (
  amount: number
) =>
  `Rs. ${Number(
    amount || 0
  ).toLocaleString(
    "en-IN",
    {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }
  )}`;

const formatDate = (
  date: string
) =>
  date
    ? new Date(date)
        .toLocaleDateString(
          "en-GB",
          {
            day: "2-digit",
            month: "short",
            year: "numeric",
          }
        )
    : "-";

/* =========================================================
   SALARY SLIP PDF LAYOUT
   ========================================================= */

const pageLeft = 40;
const pageRight = 555;
const pageWidth = pageRight - pageLeft;

const drawLine = (y: number) => {
  doc
    .moveTo(pageLeft, y)
    .lineTo(pageRight, y)
    .strokeColor("#D1D5DB")
    .lineWidth(0.8)
    .stroke();
};

const drawSectionTitle = (
  title: string,
  y: number
) => {
  doc
    .fillColor("#0F766E")
    .font("Helvetica-Bold")
    .fontSize(11)
    .text(title, pageLeft, y, {
      width: pageWidth,
      align: "center",
    });

  doc.fillColor("black");

  return y + 18;
};

const drawLabelValue = (
  label: string,
  value: string,
  x: number,
  y: number,
  labelWidth = 105,
  valueWidth = 145
) => {
  doc
    .font("Helvetica-Bold")
    .fontSize(9)
    .text(label, x, y, {
      width: labelWidth,
    });

  doc
    .font("Helvetica")
    .fontSize(9)
    .text(value || "-", x + labelWidth, y, {
      width: valueWidth,
    });
};

/* =========================================================
   HEADER
   ========================================================= */

let y = 35;

if (organization?.logo_url) {
  try {
    doc.image(
      `.${organization.logo_url}`,
      pageLeft,
      y,
      {
        fit: [60, 60],
      }
    );
  } catch (error) {
    console.error("Logo not found");
  }
}

const headerX = organization?.logo_url
  ? 110
  : pageLeft;

doc
  .font("Helvetica-Bold")
  .fontSize(19)
  .text(
    organization?.organization_name ||
      "Hospital",
    headerX,
    y,
    {
      width: organization?.logo_url
        ? 445
        : pageWidth,
      align: "center",
    }
  );

doc
  .font("Helvetica")
  .fontSize(8.5)
  .text(
    organization?.address || "",
    headerX,
    y + 24,
    {
      width: organization?.logo_url
        ? 445
        : pageWidth,
      align: "center",
    }
  );

doc.text(
  `${organization?.city || ""}, ${
    organization?.state || ""
  } - ${organization?.pincode || ""}`,
  headerX,
  y + 36,
  {
    width: organization?.logo_url
      ? 445
      : pageWidth,
    align: "center",
  }
);

doc.text(
  `Phone: ${
    organization?.phone || "-"
  } | Email: ${
    organization?.email || "-"
  }`,
  headerX,
  y + 48,
  {
    width: organization?.logo_url
      ? 445
      : pageWidth,
    align: "center",
  }
);

y = 105;

drawLine(y);

/* =========================================================
   SALARY SLIP TITLE
   ========================================================= */

y += 12;

doc
  .font("Helvetica-Bold")
  .fontSize(16)
  .text(
    "SALARY SLIP",
    pageLeft,
    y,
    {
      width: pageWidth,
      align: "center",
    }
  );

y += 21;

doc
  .font("Helvetica")
  .fontSize(10)
  .text(
    monthYear,
    pageLeft,
    y,
    {
      width: pageWidth,
      align: "center",
    }
  );

y += 18;

drawLine(y);

/* =========================================================
   EMPLOYEE INFORMATION
   ========================================================= */

y += 10;

y = drawSectionTitle(
  "EMPLOYEE INFORMATION",
  y
);

y += 3;

drawLabelValue(
  "Employee Name:",
  payroll.full_name || "-",
  50,
  y
);

drawLabelValue(
  "Employee Code:",
  payroll.employee_code || "-",
  315,
  y,
  90,
  140
);

y += 17;

drawLabelValue(
  "Designation:",
  payroll.designation || "-",
  50,
  y
);

drawLabelValue(
  "Department:",
  payroll.department_name || "-",
  315,
  y,
  90,
  140
);

y += 17;

drawLabelValue(
  "Date Joined:",
  formatDate(payroll.joining_date),
  50,
  y
);

const isAdminUser = authUser && authUser.role === "ADMIN";

if (isAdminUser) {
  drawLabelValue(
    "PAN Number:",
    payroll.pan_number || "-",
    315,
    y,
    90,
    140
  );

  y += 17;

  drawLabelValue(
    "UAN Number:",
    payroll.uan_number || "-",
    50,
    y
  );

  drawLabelValue(
    "PF Number:",
    payroll.pf_number || "-",
    315,
    y,
    90,
    140
  );

  y += 17;

  drawLabelValue(
    "Bank Name:",
    payroll.bank_name || "-",
    50,
    y
  );

  drawLabelValue(
    "Account Number:",
    payroll.account_number || "-",
    315,
    y,
    90,
    140
  );

  y += 17;

  drawLabelValue(
    "IFSC Code:",
    payroll.ifsc_code || "-",
    50,
    y
  );

  drawLabelValue(
    "Account Holder:",
    payroll.account_holder_name || "-",
    315,
    y,
    90,
    140
  );
}

y += 14;

drawLine(y);

/* =========================================================
   ATTENDANCE SUMMARY
   ========================================================= */

y += 9;

y = drawSectionTitle(
  "ATTENDANCE SUMMARY",
  y
);

const attendanceColumns = [
  {
    label: "Present",
    value: String(
      payroll.present_days || 0
    ),
  },
  {
    label: "Half Days",
    value: String(
      payroll.half_days || 0
    ),
  },
  {
    label: "Paid Leaves",
    value: String(
      payroll.paid_leaves || 0
    ),
  },
  {
    label: "Absent",
    value: String(absentDays),
  },
  {
    label: "OT Hours",
    value: String(
      payroll.overtime_hours || 0
    ),
  },
  {
    label: "Fine Minutes",
    value: String(
      payroll.fine_minutes || 0
    ),
  },
];

const attendanceWidth =
  pageWidth / attendanceColumns.length;

attendanceColumns.forEach(
  (item, index) => {
    const x =
      pageLeft +
      index * attendanceWidth;

    doc
      .font("Helvetica-Bold")
      .fontSize(8)
      .text(
        item.label,
        x,
        y,
        {
          width: attendanceWidth,
          align: "center",
        }
      );

    doc
      .font("Helvetica")
      .fontSize(9)
      .text(
        item.value,
        x,
        y + 11,
        {
          width: attendanceWidth,
          align: "center",
        }
      );
  }
);

y += 32;

drawLine(y);

/* =========================================================
   EARNINGS / DEDUCTIONS
   ========================================================= */

y += 9;

const columnGap = 18;
const columnWidth =
  (pageWidth - columnGap) / 2;

const earningsX = pageLeft;
const deductionsX =
  pageLeft + columnWidth + columnGap;

doc
  .fillColor("#0F766E")
  .font("Helvetica-Bold")
  .fontSize(11)
  .text(
    "EARNINGS",
    earningsX,
    y,
    {
      width: columnWidth,
      align: "center",
    }
  );

doc
  .text(
    "DEDUCTIONS",
    deductionsX,
    y,
    {
      width: columnWidth,
      align: "center",
    }
  );

doc.fillColor("black");

y += 18;

const earnings = [
  [
    "Basic Earned",
    formatCurrency(
      payroll.earned_basic || 0
    ),
  ],
  [
    "HRA Earned",
    formatCurrency(
      payroll.earned_hra || 0
    ),
  ],
  [
    "Allowance Earned",
    formatCurrency(
      payroll.earned_allowance || 0
    ),
  ],
  [
    "Bonus",
    formatCurrency(
      payroll.bonus || 0
    ),
  ],
  [
    "Special Allowance",
    formatCurrency(
      payroll.special_allowance || 0
    ),
  ],
  [
    "Overtime",
    formatCurrency(
      payroll.system_overtime || 0
    ),
  ],
];

const deductions = [
  [
    "PF",
    formatCurrency(
      payroll.pf || 0
    ),
  ],
  [
    "PT",
    formatCurrency(
      payroll.pt || 0
    ),
  ],
  [
    "LIC",
    formatCurrency(
      payroll.lic || 0
    ),
  ],
  [
    "Advance",
    formatCurrency(
      payroll.advance_amount || 0
    ),
  ],
  [
    "Electricity Bill",
    formatCurrency(
      payroll.electricity_bill || 0
    ),
  ],
  [
    "Fixed Deduction",
    formatCurrency(
      payroll.salary_structure_deduction ||
        0
    ),
  ],
  [
    "System Fine",
    formatCurrency(
      payroll.system_fine || 0
    ),
  ],
];

const drawAmountRows = (
  rows: string[][],
  x: number,
  startY: number
) => {
  let rowY = startY;

  rows.forEach(
    ([label, value]) => {
      doc
        .font("Helvetica")
        .fontSize(8.5)
        .text(
          label,
          x,
          rowY,
          {
            width: columnWidth - 95,
          }
        );

      doc
        .text(
          value,
          x + columnWidth - 155,
          rowY,
          {
            width: 155,
            align: "right",
          }
        );

      rowY += 14;
    }
  );

  return rowY;
};

const earningsEndY =
  drawAmountRows(
    earnings,
    earningsX,
    y
  );

const deductionsEndY =
  drawAmountRows(
    deductions,
    deductionsX,
    y
  );

y =
  Math.max(
    earningsEndY,
    deductionsEndY
  ) + 3;

drawLine(y);

y += 7;

doc
  .font("Helvetica-Bold")
  .fontSize(9)
  .text(
    "Total Earnings",
    earningsX,
    y,
    {
      width: columnWidth - 100,
    }
  );

doc.text(
  formatCurrency(
    payroll.total_earnings || 0
  ),
  earningsX +
    columnWidth -
    155,
  y,
  {
    width: 155,
    align: "right",
  }
);

doc.text(
  "Total Deductions",
  deductionsX,
  y,
  {
    width: columnWidth - 100,
  }
);

doc.text(
  formatCurrency(
    payroll.total_deductions || 0
  ),
  deductionsX +
    columnWidth -
    155,
  y,
  {
    width: 155,
    align: "right",
  }
);

y += 20;

drawLine(y);

/* =========================================================
   NET PAYABLE
   ========================================================= */

y += 10;

doc
  .fillColor("#0F766E")
  .font("Helvetica-Bold")
  .fontSize(12)
  .text(
    "NET PAYABLE",
    pageLeft,
    y,
    {
      width: pageWidth,
      align: "center",
    }
  );

y += 18;

doc
  .fillColor("black")
  .font("Helvetica-Bold")
  .fontSize(18)
  .text(
    formatCurrency(
      payroll.net_salary || 0
    ),
    pageLeft,
    y,
    {
      width: pageWidth,
      align: "center",
    }
  );

y += 28;

/* =========================================================
   SIGNATURE + FOOTER
   ========================================================= */

const signatureAreaY = y;

if (
  organization?.signature_url
) {
  try {
    doc.image(
      `.${organization.signature_url}`,
      430,
      signatureAreaY,
      {
        fit: [90, 40],
      }
    );
  } catch (error) {
    console.error(
      "Signature not found"
    );
  }
}

doc
  .font("Helvetica")
  .fontSize(8)
  .fillColor("gray")
  .text(
    `Generated On: ${new Date().toLocaleDateString(
      "en-GB"
    )}`,
    pageLeft,
    signatureAreaY + 8,
    {
      width: 230,
    }
  );

doc
  .text(
    "Generated electronically by StaffCore Workforce Management System",
    pageLeft,
    signatureAreaY + 21,
    {
      width: 300,
    }
  );

doc
  .fillColor("black")
  .font("Helvetica-Bold")
  .fontSize(9)
  .text(
    organization?.authorized_signatory ||
      "Authorized Signatory",
    350,
    signatureAreaY + 43,
    {
      width: 205,
      align: "center",
    }
  );

doc
  .font("Helvetica")
  .fontSize(8)
  .text(
    organization?.authorized_designation ||
      "",
    350,
    signatureAreaY + 56,
    {
      width: 205,
      align: "center",
    }
  );

doc.end();

  } catch (error) {

    console.error(error);

    res.status(500).json({
      success: false,
      message: "Failed to download salary slip",
    });

  }
};

export const getSalarySlips = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const authUser = (req as AuthRequest).user;
    if (!authUser) {
      res.status(401).json({
        success: false,
        message: "Unauthorized",
      });
      return;
    }

    if (authUser.role !== "ADMIN") {
      res.status(403).json({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      return;
    }

    const currentDateParts =
  new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "numeric",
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

    const result = await pool.query(`
      SELECT
        p.id,
        p.employee_id,

        p.payroll_month,
        p.payroll_year,
        p.status,

        p.gross_salary,

        p.present_days,
        p.half_days,
        p.paid_leaves,
        p.payable_days,

        p.fine_minutes,
        p.overtime_hours,

        p.basic,
        p.hra,
        p.other_allowance,

        p.earned_basic,
        p.earned_hra,
        p.earned_allowance,

        p.bonus,
        p.special_allowance,

        p.system_overtime,

        p.pf,
        p.pt,
        p.lic,
        p.advance_amount,
        p.electricity_bill,
        p.salary_structure_deduction,
        p.system_fine,

        p.total_earnings,
        p.total_deductions,

        p.net_pay_amount,
        p.net_salary,

        e.employee_code,
        e.full_name,
        e.designation,

        d.name AS department

      FROM payroll p

      JOIN employees e
        ON p.employee_id = e.id

      LEFT JOIN departments d
        ON e.department_id = d.id

      WHERE
        p.payroll_year < $1
        OR (
          p.payroll_year = $1
          AND p.payroll_month < $2
        )
        OR p.status = 'FINALIZED'

      ORDER BY
        p.payroll_year DESC,
        p.payroll_month DESC,
        e.full_name ASC
    `,
    [
      currentYear,
      currentMonth,
    ]
  );

    res.status(200).json({
      success: true,
      count: result.rows.length,
      data: result.rows,
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Failed to fetch salary slips",
    });
  }
};