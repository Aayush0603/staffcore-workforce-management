import { beforeEach, describe, expect, it, vi } from "vitest";
import { PassThrough } from "stream";
import type { Request, Response } from "express";

const { mockPoolQuery } = vi.hoisted(() => ({
  mockPoolQuery: vi.fn(),
}));

vi.mock("../../src/config/db", () => ({
  default: {
    query: mockPoolQuery,
  },
}));

const pdfTextMock = vi.fn().mockReturnThis();

vi.mock("pdfkit", () => {
  return {
    default: class MockPDFDocument {
      pipe = vi.fn().mockReturnThis();
      rect = vi.fn().mockReturnThis();
      fillAndStroke = vi.fn().mockReturnThis();
      stroke = vi.fn().mockReturnThis();
      fill = vi.fn().mockReturnThis();
      fontSize = vi.fn().mockReturnThis();
      font = vi.fn().mockReturnThis();
      text = pdfTextMock;
      moveTo = vi.fn().mockReturnThis();
      lineTo = vi.fn().mockReturnThis();
      lineWidth = vi.fn().mockReturnThis();
      fillColor = vi.fn().mockReturnThis();
      strokeColor = vi.fn().mockReturnThis();
      image = vi.fn().mockReturnThis();
      addPage = vi.fn().mockReturnThis();
      registerFont = vi.fn().mockReturnThis();
      moveDown = vi.fn().mockReturnThis();
      end = vi.fn().mockReturnThis();
      y = 100;
      x = 100;
      page = { width: 595.28, height: 841.89, margins: { top: 40, bottom: 40, left: 40, right: 40 } };
    },
  };
});

import {
  downloadSalarySlip,
  getSalarySlips,
} from "../../src/controllers/salarySlip.controller";
import {
  downloadPayrollExcel,
  downloadPayrollPdf,
} from "../../src/controllers/payrollExport.controller";

describe("salarySlip controller", () => {
  let req: Partial<Request> & { user?: any };
  let res: Partial<Response>;
  let statusMock: ReturnType<typeof vi.fn>;
  let jsonMock: ReturnType<typeof vi.fn>;
  let setHeaderMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    statusMock = vi.fn().mockReturnThis();
    jsonMock = vi.fn().mockReturnThis();
    setHeaderMock = vi.fn().mockReturnThis();
    res = {
      status: statusMock as unknown as Response["status"],
      json: jsonMock as unknown as Response["json"],
      setHeader: setHeaderMock as unknown as Response["setHeader"],
    };
  });

  describe("downloadSalarySlip", () => {
    const samplePayroll = {
      id: 1,
      employee_id: 101,
      payroll_month: 4,
      payroll_year: 2026,
      status: "GENERATED",
      gross_salary: "50000.00",
      present_days: "26.00",
      half_days: "0.00",
      paid_leaves: "0.00",
      payable_days: "30.00",
      basic: "25000.00",
      hra: "10000.00",
      other_allowance: "15000.00",
      bonus: "0.00",
      special_allowance: "0.00",
      total_earnings: "50000.00",
      total_deductions: "2000.00",
      net_salary: "48000.00",
      employee_code: "EMP101",
      full_name: "Alice Smith",
      designation: "Nurse",
      department_name: "Emergency",
      pan_number: "ABCDE1234F",
      uan_number: "100200300400",
      pf_number: "PF12345",
      bank_name: "State Bank",
      account_number: "1234567890",
    };

    it("returns 404 when salary slip does not exist", async () => {
      req = {
        params: { id: "999" },
        user: { id: 1, role: "ADMIN", employee_id: 1 },
      };

      mockPoolQuery.mockResolvedValueOnce({
        rowCount: 0,
        rows: [],
      });

      await downloadSalarySlip(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(404);
      expect(jsonMock).toHaveBeenCalledWith({
        success: false,
        message: "Salary slip not found",
      });
    });

    it("returns 403 when user is missing or role is unauthorized", async () => {
      req = {
        params: { id: "1" },
        user: undefined,
      };

      mockPoolQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [samplePayroll],
      });

      await downloadSalarySlip(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(403);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: expect.stringContaining("Forbidden"),
        }),
      );
    });

    it("returns 403 when EMPLOYEE attempts to download another employee's salary slip", async () => {
      req = {
        params: { id: "1" },
        user: { id: 2, role: "EMPLOYEE", employee_id: 999 }, // Different employee
      };

      mockPoolQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [samplePayroll], // employee_id = 101
      });

      await downloadSalarySlip(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(403);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: expect.stringContaining("Forbidden"),
        }),
      );
    });

    it("returns 403 when EMPLOYEE attempts to download an unfinalized (GENERATED) salary slip", async () => {
      req = {
        params: { id: "1" },
        user: { id: 101, role: "EMPLOYEE", employee_id: 101 },
      };

      mockPoolQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ ...samplePayroll, status: "GENERATED" }],
      });

      await downloadSalarySlip(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(403);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: expect.stringContaining("Forbidden"),
        }),
      );
    });

    it("returns 403 when EMPLOYEE attempts to download their own FINALIZED salary slip", async () => {
      req = {
        params: { id: "1" },
        user: { id: 101, role: "EMPLOYEE", employee_id: 101 },
      };

      mockPoolQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ ...samplePayroll, status: "FINALIZED" }],
      });

      await downloadSalarySlip(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(403);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: expect.stringContaining("Forbidden"),
        }),
      );
    });

    it("rejects ADMIN download of a GENERATED payroll slip during the current month", async () => {
      const now = new Date();
      req = {
        params: { id: "1" },
        user: { id: 1, role: "ADMIN", employee_id: null },
      };

      mockPoolQuery.mockResolvedValueOnce({
        rows: [
          {
            ...samplePayroll,
            status: "GENERATED",
            payroll_month: now.getUTCMonth() + 1,
            payroll_year: now.getUTCFullYear(),
          },
        ],
      });

      await downloadSalarySlip(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(400);
      expect(jsonMock).toHaveBeenCalledWith({
        success: false,
        message: "Salary slip can only be downloaded after payroll is finalized.",
      });
    });

    it("rejects ADMIN download of a GENERATED payroll slip even after month-end", async () => {
      req = {
        params: { id: "1" },
        user: { id: 1, role: "ADMIN", employee_id: null },
      };

      mockPoolQuery.mockResolvedValueOnce({
        rows: [
          {
            ...samplePayroll,
            status: "GENERATED",
            payroll_month: 1,
            payroll_year: 2025,
          },
        ],
      });

      await downloadSalarySlip(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(400);
      expect(jsonMock).toHaveBeenCalledWith({
        success: false,
        message: "Salary slip can only be downloaded after payroll is finalized.",
      });
    });

    it("fails closed when payroll has an unexpected status", async () => {
      req = {
        params: { id: "1" },
        user: { id: 1, role: "ADMIN", employee_id: null },
      };

      mockPoolQuery.mockResolvedValueOnce({
        rows: [
          {
            ...samplePayroll,
            status: "DRAFT",
            payroll_month: 1,
            payroll_year: 2025,
          },
        ],
      });

      await downloadSalarySlip(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(400);
      expect(jsonMock).toHaveBeenCalledWith({
        success: false,
        message: "Salary slip can only be downloaded after payroll is finalized.",
      });
    });

    it("allows ADMIN to download a FINALIZED salary slip and renders full PAN, PF, Bank details", async () => {
      req = {
        params: { id: "1" },
        user: { id: 1, role: "ADMIN", employee_id: 1 },
      };

      mockPoolQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ ...samplePayroll, status: "FINALIZED" }],
      });

      mockPoolQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ hospital_name: "StaffCore Hospital" }],
      });

      await downloadSalarySlip(req as Request, res as Response);

      expect(setHeaderMock).toHaveBeenCalledWith("Content-Type", "application/pdf");
      expect(setHeaderMock).toHaveBeenCalledWith(
        "Content-Disposition",
        expect.stringContaining("SalarySlip_EMP101_4_2026.pdf"),
      );

      // Verify that ADMIN receives full PAN, PF, UAN and Bank details
      const renderedTexts = pdfTextMock.mock.calls.map((c) => String(c[0]));
      expect(renderedTexts).toContain("PAN Number:");
      expect(renderedTexts).toContain("ABCDE1234F");
      expect(renderedTexts).toContain("UAN Number:");
      expect(renderedTexts).toContain("100200300400");
      expect(renderedTexts).toContain("PF Number:");
      expect(renderedTexts).toContain("PF12345");
      expect(renderedTexts).toContain("Bank Name:");
      expect(renderedTexts).toContain("State Bank");
      expect(renderedTexts).toContain("Account Number:");
      expect(renderedTexts).toContain("1234567890");
    });

    it("renders actual OT Hours (8.00) and Rs. 0.00 monetary Overtime for ineligible employee", async () => {
      req = {
        params: { id: "1" },
        user: { id: 1, role: "ADMIN", employee_id: 1 },
      };

      mockPoolQuery
        .mockResolvedValueOnce({
          rowCount: 1,
          rows: [
            {
              ...samplePayroll,
              status: "FINALIZED",
              overtime_hours: "8.00",
              payable_overtime_hours: "0.00",
              system_overtime: "0.00",
            },
          ],
        })
        .mockResolvedValueOnce({
          rowCount: 1,
          rows: [{ hospital_name: "StaffCore Hospital" }],
        });

      await downloadSalarySlip(req as Request, res as Response);

      const renderedTexts = pdfTextMock.mock.calls.map((c) => String(c[0]));
      expect(renderedTexts).toContain("OT Hours");
      expect(renderedTexts).toContain("8.00");
      expect(renderedTexts).toContain("Overtime");
      expect(renderedTexts).toContain("Rs. 0.00");
    });

    it("renders actual OT Hours (8.00) and positive monetary Overtime independently for eligible employee", async () => {
      req = {
        params: { id: "1" },
        user: { id: 1, role: "ADMIN", employee_id: 1 },
      };

      mockPoolQuery
        .mockResolvedValueOnce({
          rowCount: 1,
          rows: [
            {
              ...samplePayroll,
              status: "FINALIZED",
              overtime_hours: "8.00",
              payable_overtime_hours: "8.00",
              system_overtime: "800.00",
            },
          ],
        })
        .mockResolvedValueOnce({
          rowCount: 1,
          rows: [{ hospital_name: "StaffCore Hospital" }],
        });

      await downloadSalarySlip(req as Request, res as Response);

      const renderedTexts = pdfTextMock.mock.calls.map((c) => String(c[0]));
      expect(renderedTexts).toContain("OT Hours");
      expect(renderedTexts).toContain("8.00");
      expect(renderedTexts).toContain("Overtime");
      expect(renderedTexts).toContain("Rs. 800.00");
    });
  });

  describe("getSalarySlips", () => {
    const finalizedRows = [
      {
        id: 1,
        employee_id: 101,
        payroll_month: 4,
        payroll_year: 2026,
        status: "FINALIZED",
        gross_salary: "50000.00",
        net_salary: "48000.00",
        employee_code: "EMP101",
        full_name: "Alice Smith",
      },
    ];

    it("queries only FINALIZED slips for ADMIN and never includes unfinalized past-month records", async () => {
      req = {
        user: { id: 1, role: "ADMIN", employee_id: 1 },
      };

      mockPoolQuery.mockResolvedValueOnce({
        rowCount: finalizedRows.length,
        rows: finalizedRows,
      });

      await getSalarySlips(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(200);
      expect(jsonMock).toHaveBeenCalledWith({
        success: true,
        count: 1,
        data: finalizedRows,
      });

      const queryCall = String(mockPoolQuery.mock.calls[0][0]);
      expect(queryCall).toContain("WHERE p.status = 'FINALIZED'");
      expect(queryCall).not.toContain("p.payroll_month <");
      expect(queryCall).not.toContain("WHERE p.employee_id = $1");
    });

    it("rejects EMPLOYEE role on getSalarySlips with 403", async () => {
      req = {
        user: { id: 101, role: "EMPLOYEE", employee_id: 101 },
      };

      await getSalarySlips(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(403);
      expect(jsonMock).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("rejects EMPLOYEE without employee_id on getSalarySlips with 403", async () => {
      req = {
        user: { id: 101, role: "EMPLOYEE" },
      };

      await getSalarySlips(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(403);
      expect(jsonMock).toHaveBeenCalledWith({
        success: false,
        message: "Forbidden: Insufficient privileges",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });

    it("returns 401 when req.user is undefined", async () => {
      req = {
        user: undefined,
      };

      await getSalarySlips(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(401);
      expect(jsonMock).toHaveBeenCalledWith({
        success: false,
        message: "Unauthorized",
      });
      expect(mockPoolQuery).not.toHaveBeenCalled();
    });
  });

  describe("monthly payroll report exports (finalized-only)", () => {
    it("downloadPayrollPdf filters strictly to FINALIZED rows and preserves finalized records in a mixed month", async () => {
      req = {
        query: { month: "12", year: "2026" },
      };

      mockPoolQuery
        .mockResolvedValueOnce({
          rows: [
            {
              id: 10,
              employee_id: 101,
              payroll_month: 12,
              payroll_year: 2026,
              status: "FINALIZED",
              employee_code: "EMP101",
              full_name: "Alice Smith",
              payable_days: "31",
              basic: "25000",
              hra: "10000",
              other_allowance: "5000",
              overtime_hours: "0",
              system_overtime: "0",
              bonus: "0",
              electricity_bill: "0",
              advance_amount: "0",
              system_fine: "0",
              total_earnings: "40000",
              total_deductions: "0",
              net_salary: "40000",
              remarks: null,
            },
          ],
        })
        .mockResolvedValueOnce({
          rows: [{ hospital_name: "StaffCore Hospital" }],
        });

      await downloadPayrollPdf(req as Request, res as Response);

      const queryCall = String(mockPoolQuery.mock.calls[0][0]);
      expect(queryCall).toContain("AND p.status = 'FINALIZED'");
      expect(setHeaderMock).toHaveBeenCalledWith("Content-Type", "application/pdf");
      expect(statusMock).not.toHaveBeenCalledWith(500);
    });

    it("downloadPayrollPdf returns 404 when no finalized payroll records exist", async () => {
      req = {
        query: { month: "12", year: "2026" },
      };

      mockPoolQuery.mockResolvedValueOnce({ rows: [] });

      await downloadPayrollPdf(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(404);
      expect(jsonMock).toHaveBeenCalledWith({
        success: false,
        message: "No finalized payroll records found for the selected month and year.",
      });
    });

    it("downloadPayrollExcel filters strictly to FINALIZED rows and returns 404 when none are finalized", async () => {
      req = {
        query: { month: "12", year: "2026" },
      };

      mockPoolQuery.mockResolvedValueOnce({ rows: [] });

      await downloadPayrollExcel(req as Request, res as Response);

      const queryCall = String(mockPoolQuery.mock.calls[0][0]);
      expect(queryCall).toContain("AND p.status = 'FINALIZED'");
      expect(statusMock).toHaveBeenCalledWith(404);
      expect(jsonMock).toHaveBeenCalledWith({
        success: false,
        message: "No finalized payroll records found for the selected month and year.",
      });
    });

    it("downloadPayrollExcel returns HTTP 200 with .xlsx headers and workbook output for FINALIZED payroll rows", async () => {
      req = {
        query: { month: "12", year: "2026" },
      };

      const stream = new PassThrough();
      const chunks: Buffer[] = [];
      stream.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));

      const excelRes = Object.assign(stream, {
        statusCode: 200,
        status: statusMock as unknown as Response["status"],
        json: jsonMock as unknown as Response["json"],
        setHeader: setHeaderMock as unknown as Response["setHeader"],
      });

      mockPoolQuery.mockResolvedValueOnce({
        rows: [
          {
            id: 10,
            employee_id: 101,
            payroll_month: 12,
            payroll_year: 2026,
            status: "FINALIZED",
            employee_code: "EMP101",
            full_name: "Alice Smith",
            gross_salary: "40000",
            payable_days: "31",
            basic: "25000",
            hra: "10000",
            other_allowance: "5000",
            overtime_hours: "0",
            system_overtime: "0",
            bonus: "0",
            electricity_bill: "0",
            advance_amount: "0",
            system_fine: "0",
            total_earnings: "40000",
            total_deductions: "0",
            net_salary: "40000",
            remarks: null,
          },
        ],
      });

      await downloadPayrollExcel(req as Request, excelRes as unknown as Response);

      const queryCall = String(mockPoolQuery.mock.calls[0][0]);
      expect(queryCall).toContain("AND p.status = 'FINALIZED'");
      expect(excelRes.statusCode).toBe(200);
      expect(statusMock).not.toHaveBeenCalledWith(400);
      expect(statusMock).not.toHaveBeenCalledWith(404);
      expect(statusMock).not.toHaveBeenCalledWith(500);
      expect(setHeaderMock).toHaveBeenCalledWith(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
      expect(setHeaderMock).toHaveBeenCalledWith(
        "Content-Disposition",
        "attachment; filename=Payroll_12_2026.xlsx",
      );

      const workbookBuffer = Buffer.concat(chunks);
      expect(workbookBuffer.length).toBeGreaterThan(0);
      // XLSX files are ZIP archives starting with "PK"
      expect(workbookBuffer.subarray(0, 2).toString("utf8")).toBe("PK");
    });
  });
});
