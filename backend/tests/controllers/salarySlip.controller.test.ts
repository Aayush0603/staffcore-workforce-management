import { beforeEach, describe, expect, it, vi } from "vitest";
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
    const adminRows = [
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
      {
        id: 2,
        employee_id: 102,
        payroll_month: 4,
        payroll_year: 2026,
        status: "GENERATED",
        gross_salary: "60000.00",
        net_salary: "57000.00",
        employee_code: "EMP102",
        full_name: "Bob Jones",
      },
    ];

    it("returns all slips for ADMIN including unfinalized records", async () => {
      req = {
        user: { id: 1, role: "ADMIN", employee_id: 1 },
      };

      mockPoolQuery.mockResolvedValueOnce({
        rowCount: adminRows.length,
        rows: adminRows,
      });

      await getSalarySlips(req as Request, res as Response);

      expect(statusMock).toHaveBeenCalledWith(200);
      expect(jsonMock).toHaveBeenCalledWith({
        success: true,
        count: 2,
        data: adminRows,
      });

      // Verify admin query does not filter to single employee
      const queryCall = mockPoolQuery.mock.calls[0][0];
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
  });
});
