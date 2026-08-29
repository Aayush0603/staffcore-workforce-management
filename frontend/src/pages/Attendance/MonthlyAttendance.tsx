import { useEffect, useMemo, useState } from "react";

import * as XLSX from "xlsx";
import { saveAs } from "file-saver";

import {
  Box,
  Paper,
  TextField,
  MenuItem,
  CircularProgress,
  Table,
  TableHead,
  TableRow,
  TableCell,
  TableBody,
  TableContainer,
  Menu,
  Button,
  Chip,
} from "@mui/material";

import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

import AdminLayout from "../../layouts/AdminLayout/AdminLayout";

import ArrowDropDownIcon from "@mui/icons-material/ArrowDropDown";

import {
  getMonthlyAttendance,
} from "../../services/attendanceService";

interface AttendanceRow {
  id: number | null;
  employee_code: string;
  full_name: string;
  designation: string;
  attendance_date: string;
  status: string;
  check_in: string | null;
  check_out: string | null;
  total_hours: number | string;
  overtime_hours: number | string;
  fine_minutes: number | string;
  remarks: string | null;
}

interface Employee {
  employee_code: string;
  full_name: string;
  designation: string;
}

type DayAttendance = {
  code: string;
  status: string | null;
};

const MONTHS = [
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

const MonthlyAttendance = () => {
  const currentDate = new Date();

  const [month, setMonth] = useState(
    currentDate.getMonth() + 1
  );

  const [year, setYear] = useState(
    currentDate.getFullYear()
  );

  const [loading, setLoading] = useState(true);

  const [attendance, setAttendance] =
    useState<AttendanceRow[]>([]);

  const [anchorEl, setAnchorEl] =
    useState<null | HTMLElement>(null);

  const openMenu = Boolean(anchorEl);

  useEffect(() => {
    fetchAttendance();
  }, [month, year]);

  const fetchAttendance = async () => {
    try {
      setLoading(true);

      const response =
        await getMonthlyAttendance(
          month,
          year
        );

      setAttendance(response.data || []);
    } catch (error) {
      console.error(
        "Failed to fetch monthly attendance:",
        error
      );

      setAttendance([]);
    } finally {
      setLoading(false);
    }
  };

  const daysInMonth = new Date(
    year,
    month,
    0
  ).getDate();

  const employees = useMemo<Employee[]>(() => {
    return Array.from(
      new Map(
        attendance.map((item) => [
          item.employee_code,
          {
            employee_code:
              item.employee_code,
            full_name:
              item.full_name,
            designation:
              item.designation,
          },
        ])
      ).values()
    );
  }, [attendance]);

  const attendanceMap = useMemo(() => {
    const map = new Map<
      string,
      AttendanceRow
    >();

    attendance.forEach((item) => {
      const date =
        item.attendance_date.split("T")[0];

      map.set(
        `${item.employee_code}_${date}`,
        item
      );
    });

    return map;
  }, [attendance]);

  const getDateKey = (day: number) => {
    return `${year}-${String(month).padStart(
      2,
      "0"
    )}-${String(day).padStart(2, "0")}`;
  };

  const getDayAttendance = (
    employeeCode: string,
    day: number
  ): DayAttendance => {
    const record = attendanceMap.get(
      `${employeeCode}_${getDateKey(day)}`
    );

    if (!record) {
  return {
    code: "UM",
    status: "UNMARKED",
  };
}

    /*
     * Check-in exists but checkout is missing.
     *
     * This takes priority over the stored status
     * because the actual attendance situation is
     * more important for the monthly display.
     */
    if (
      record.check_in &&
      !record.check_out
    ) {
      return {
        code: "MC",
        status: "MISSING_CHECKOUT",
      };
    }

    switch (record.status) {
      case "PRESENT":
        return {
          code: "P",
          status: "PRESENT",
        };

      case "ABSENT":
        return {
          code: "A",
          status: "ABSENT",
        };

      case "HALF_DAY":
        return {
          code: "HD",
          status: "HALF_DAY",
        };

      case "PAID_LEAVE":
        return {
          code: "PL",
          status: "PAID_LEAVE",
        };

      case "UNMARKED":
        return {
          code: "UM",
          status: "UNMARKED",
        };

      /*
       * Future dates are displayed as UM.
       *
       * The backend uses FUTURE internally so that
       * future dates are not treated as ABSENT.
       */
      case "FUTURE":
        return {
          code: "UM",
          status: "FUTURE",
        };

      default:
        return {
          code: "UM",
          status: record.status,
        };
    }
  };

  const getEmployeeRecords = (
    employeeCode: string
  ) => {
    return attendance.filter(
      (item) =>
        item.employee_code ===
        employeeCode
    );
  };

  const getEmployeeSummary = (
    employeeCode: string
  ) => {
    const records =
      getEmployeeRecords(
        employeeCode
      );

    return {
      totalHours:
        records.reduce(
          (sum, item) =>
            sum +
            Number(
              item.total_hours || 0
            ),
          0
        ),

      present:
        records.filter(
          (item) =>
            item.status ===
            "PRESENT"
        ).length,

      absent:
        records.filter(
          (item) =>
            item.status ===
            "ABSENT"
        ).length,

      halfDay:
        records.filter(
          (item) =>
            item.status ===
            "HALF_DAY"
        ).length,

      paidLeave:
        records.filter(
          (item) =>
            item.status ===
            "PAID_LEAVE"
        ).length,

      /*
       * FUTURE dates are counted as UM
       * until the actual date arrives.
       *
       * Example:
       * Today = Aug 22
       * Aug 23-31 = FUTURE
       * Therefore those 9 days are included in UM.
       */
      unmarked:
        records.filter(
          (item) =>
            item.status === "UNMARKED" ||
            item.status === "FUTURE"
        ).length,

      /*
       * Missing checkout is counted separately.
       */
      missingCheckout:
        records.filter(
          (item) =>
            item.status ===
              "MISSING_CHECKOUT" ||
            (
              Boolean(item.check_in) &&
              !item.check_out
            )
        ).length,

      overtime:
        records.reduce(
          (sum, item) =>
            sum +
            Number(
              item.overtime_hours ||
                0
            ),
          0
        ),

      fine:
        records.reduce(
          (sum, item) =>
            sum +
            Number(
              item.fine_minutes ||
                0
            ),
          0
        ),
    };
  };

  const getDayCellStyle = (
    status: string | null
  ) => {
    switch (status) {
      case "PRESENT":
        return {
          color: "#16A34A",
          backgroundColor:
            "#F0FDF4",
        };

      case "ABSENT":
        return {
          color: "#DC2626",
          backgroundColor:
            "#FEF2F2",
        };

      case "HALF_DAY":
        return {
          color: "#EA580C",
          backgroundColor:
            "#FFF7ED",
        };

      case "PAID_LEAVE":
        return {
          color: "#2563EB",
          backgroundColor:
            "#EFF6FF",
        };

      case "UNMARKED":
      case "FUTURE":
        return {
          color: "#6B7280",
          backgroundColor:
            "#F3F4F6",
        };

      case "MISSING_CHECKOUT":
        return {
          color: "#B91C1C",
          backgroundColor:
            "#FEF2F2",
        };

      default:
        return {
          color: "#9CA3AF",
          backgroundColor:
            "transparent",
        };
    }
  };

  const handleMenuOpen = (
    event: React.MouseEvent<HTMLButtonElement>
  ) => {
    setAnchorEl(
      event.currentTarget
    );
  };

  const handleMenuClose = () => {
    setAnchorEl(null);
  };

  const exportToExcel = () => {
    const excelData = employees.map(
      (employee, index) => {
        const summary =
          getEmployeeSummary(
            employee.employee_code
          );

        const row: Record<
          string,
          string | number
        > = {};

        row["Sr"] = index + 1;
        row["Staff Code"] =
          employee.employee_code;
        row["Staff Name"] =
          employee.full_name;
        row["Staff Type"] =
          employee.designation;

        for (
          let day = 1;
          day <= daysInMonth;
          day++
        ) {
          row[
            String(day).padStart(
              2,
              "0"
            )
          ] = getDayAttendance(
            employee.employee_code,
            day
          ).code;
        }

        row["Total Hours"] =
          Number(
            summary.totalHours.toFixed(2)
          );

        row["Present"] =
          summary.present;

        row["Absent"] =
          summary.absent;

        row["Half Day"] =
          summary.halfDay;

        row["Paid Leave"] =
          summary.paidLeave;

        row["Unmarked"] =
          summary.unmarked;

        row["Missing Checkout"] =
          summary.missingCheckout;

        row["OT Hours"] =
          Number(
            summary.overtime.toFixed(2)
          );

        row["Fine Minutes"] =
          summary.fine;

        row["Remarks"] =
          getEmployeeRecords(
            employee.employee_code
          )
            .map(
              (item) =>
                item.remarks || ""
            )
            .filter(Boolean)
            .join(", ");

        return row;
      }
    );

    const headers = [
      "Sr",
      "Staff Code",
      "Staff Name",
      "Staff Type",
      ...Array.from(
        { length: daysInMonth },
        (_, i) =>
          String(i + 1).padStart(
            2,
            "0"
          )
      ),
      "Total Hours",
      "Present",
      "Absent",
      "Half Day",
      "Paid Leave",
      "Unmarked",
      "Missing Checkout",
      "OT Hours",
      "Fine Minutes",
      "Remarks",
    ];

    const worksheet =
      XLSX.utils.json_to_sheet(
        excelData,
        {
          header: headers,
        }
      );

    const workbook =
      XLSX.utils.book_new();

    XLSX.utils.book_append_sheet(
      workbook,
      worksheet,
      "Attendance"
    );

    const excelBuffer =
      XLSX.write(
        workbook,
        {
          bookType: "xlsx",
          type: "array",
        }
      );

    const fileData =
      new Blob(
        [excelBuffer],
        {
          type:
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }
      );

    saveAs(
      fileData,
      `Attendance_${month}_${year}.xlsx`
    );
  };

  const exportToPDF = () => {
    const doc = new jsPDF(
      "landscape"
    );

    doc.setFontSize(16);

    doc.text(
      "Hospital Attendance Report",
      14,
      15
    );

    doc.setFontSize(10);

    doc.text(
      `Month: ${MONTHS[month - 1]} ${year}`,
      14,
      22
    );

    const tableData =
      employees.map(
        (employee, index) => {
          const summary =
            getEmployeeSummary(
              employee.employee_code
            );

          return [
            index + 1,
            employee.employee_code,
            employee.full_name,
            employee.designation,
            summary.present,
            summary.absent,
            summary.halfDay,
            summary.paidLeave,
            summary.unmarked,
            summary.missingCheckout,
            summary.overtime.toFixed(2),
            summary.fine,
          ];
        }
      );

    autoTable(doc, {
      startY: 30,

      head: [[
        "Sr",
        "Code",
        "Name",
        "Type",
        "Present",
        "Absent",
        "Half Day",
        "Paid Leave",
        "Unmarked",
        "Missing Checkout",
        "OT",
        "Fine",
      ]],

      body: tableData,
    });

    doc.save(
      `Attendance_${month}_${year}.pdf`
    );
  };

  return (
    <AdminLayout>
      <Box sx={{ mt: 2 }}>
        {/* Filters / Export */}
        <Paper
          sx={{
            p: 3,
            mb: 3,
            display: "flex",
            gap: 2,
            alignItems: "center",
            flexWrap: "wrap",
          }}
        >
          <TextField
            select
            label="Month"
            value={month}
            onChange={(e) =>
              setMonth(
                Number(
                  e.target.value
                )
              )
            }
            sx={{
              minWidth: 180,
            }}
          >
            {MONTHS.map(
              (monthName, index) => (
                <MenuItem
                  key={index + 1}
                  value={index + 1}
                >
                  {monthName}
                </MenuItem>
              )
            )}
          </TextField>

          <TextField
            label="Year"
            type="number"
            value={year}
            onChange={(e) => {
              const value =
                Number(
                  e.target.value
                );

              if (
                Number.isInteger(
                  value
                ) &&
                value >= 2000 &&
                value <= 2100
              ) {
                setYear(value);
              }
            }}
            sx={{
              width: 150,
            }}
          />

          <Button
            variant="contained"
            endIcon={
              <ArrowDropDownIcon />
            }
            onClick={
              handleMenuOpen
            }
            sx={{
              height: 56,
              textTransform:
                "none",
              fontWeight: 600,
            }}
          >
            Download
          </Button>

          <Menu
            anchorEl={anchorEl}
            open={openMenu}
            onClose={
              handleMenuClose
            }
          >
            <MenuItem
              onClick={() => {
                exportToExcel();
                handleMenuClose();
              }}
            >
              Excel
            </MenuItem>

            <MenuItem
              onClick={() => {
                exportToPDF();
                handleMenuClose();
              }}
            >
              PDF
            </MenuItem>
          </Menu>

          <Box
            sx={{
              ml: "auto",
              display: "flex",
              gap: 1,
              flexWrap: "wrap",
            }}
          >
            <Chip
              label="P = Present"
              size="small"
              sx={{
                color: "#16A34A",
                backgroundColor:
                  "#F0FDF4",
                fontWeight: 600,
              }}
            />

            <Chip
              label="A = Absent"
              size="small"
              sx={{
                color: "#DC2626",
                backgroundColor:
                  "#FEF2F2",
                fontWeight: 600,
              }}
            />

            <Chip
              label="HD = Half Day"
              size="small"
              sx={{
                color: "#EA580C",
                backgroundColor:
                  "#FFF7ED",
                fontWeight: 600,
              }}
            />

            <Chip
              label="PL = Paid Leave"
              size="small"
              sx={{
                color: "#2563EB",
                backgroundColor:
                  "#EFF6FF",
                fontWeight: 600,
              }}
            />

            <Chip
              label="UM = Unmarked"
              size="small"
              sx={{
                color: "#6B7280",
                backgroundColor:
                  "#F3F4F6",
                fontWeight: 600,
              }}
            />

            <Chip
              label="MC = Missing Checkout"
              size="small"
              sx={{
                color: "#B91C1C",
                backgroundColor:
                  "#FEF2F2",
                fontWeight: 600,
              }}
            />
          </Box>
        </Paper>

        <Paper>
          {loading ? (
            <Box
              sx={{
                py: 5,
                display: "flex",
                justifyContent:
                  "center",
              }}
            >
              <CircularProgress />
            </Box>
          ) : (
            <TableContainer
              sx={{
                overflowX: "auto",
                maxWidth: "100%",
              }}
            >
              <Table
                size="small"
                sx={{
                  minWidth: 1400,
                }}
              >
                <TableHead>
                  <TableRow>
                    <TableCell
                      sx={{
                        position:
                          "sticky",
                        left: 0,
                        top: 0,
                        background:
                          "#F8FAFC",
                        zIndex: 4,
                        minWidth: 60,
                      }}
                    >
                      Sr
                    </TableCell>

                    <TableCell
                      sx={{
                        position:
                          "sticky",
                        left: 60,
                        top: 0,
                        background:
                          "#F8FAFC",
                        zIndex: 4,
                        minWidth: 110,
                      }}
                    >
                      Staff Code
                    </TableCell>

                    <TableCell
                      sx={{
                        position:
                          "sticky",
                        left: 170,
                        top: 0,
                        background:
                          "#F8FAFC",
                        zIndex: 4,
                        minWidth: 200,
                      }}
                    >
                      Staff Name
                    </TableCell>

                    <TableCell
                      sx={{
                        position:
                          "sticky",
                        left: 370,
                        top: 0,
                        background:
                          "#F8FAFC",
                        zIndex: 4,
                        minWidth: 150,
                      }}
                    >
                      Staff Type
                    </TableCell>

                    {Array.from(
                      {
                        length:
                          daysInMonth,
                      },
                      (_, i) => (
                        <TableCell
                          key={i}
                          align="center"
                          sx={{
                            minWidth: 48,
                            fontWeight: 700,
                            background:
                              "#F8FAFC",
                          }}
                        >
                          {i + 1}
                        </TableCell>
                      )
                    )}

                    <TableCell
                      sx={{
                        fontWeight: 700,
                        whiteSpace:
                          "nowrap",
                        background:
                          "#F8FAFC",
                      }}
                    >
                      Total Hrs
                    </TableCell>

                    <TableCell
                      sx={{
                        fontWeight: 700,
                        background:
                          "#F8FAFC",
                      }}
                    >
                      P
                    </TableCell>

                    <TableCell
                      sx={{
                        fontWeight: 700,
                        background:
                          "#F8FAFC",
                      }}
                    >
                      A
                    </TableCell>

                    <TableCell
                      sx={{
                        fontWeight: 700,
                        background:
                          "#F8FAFC",
                      }}
                    >
                      HD
                    </TableCell>

                    <TableCell
                      sx={{
                        fontWeight: 700,
                        background:
                          "#F8FAFC",
                      }}
                    >
                      PL
                    </TableCell>

                    <TableCell
                      sx={{
                        fontWeight: 700,
                        background:
                          "#F8FAFC",
                      }}
                    >
                      UM
                    </TableCell>

                    <TableCell
                      sx={{
                        fontWeight: 700,
                        background:
                          "#F8FAFC",
                        whiteSpace:
                          "nowrap",
                      }}
                    >
                      MC
                    </TableCell>

                    <TableCell
                      sx={{
                        fontWeight: 700,
                        background:
                          "#F8FAFC",
                      }}
                    >
                      OT
                    </TableCell>

                    <TableCell
                      sx={{
                        fontWeight: 700,
                        background:
                          "#F8FAFC",
                      }}
                    >
                      Fine
                    </TableCell>
                  </TableRow>
                </TableHead>

                <TableBody>
                  {employees.map(
                    (
                      employee,
                      index
                    ) => {
                      const summary =
                        getEmployeeSummary(
                          employee.employee_code
                        );

                      return (
                        <TableRow
                          key={
                            employee.employee_code
                          }
                        >
                          <TableCell
                            sx={{
                              position:
                                "sticky",
                              left: 0,
                              background:
                                "#fff",
                              zIndex: 3,
                            }}
                          >
                            {index + 1}
                          </TableCell>

                          <TableCell
                            sx={{
                              position:
                                "sticky",
                              left: 60,
                              background:
                                "#fff",
                              zIndex: 3,
                            }}
                          >
                            {
                              employee.employee_code
                            }
                          </TableCell>

                          <TableCell
                            sx={{
                              position:
                                "sticky",
                              left: 170,
                              background:
                                "#fff",
                              zIndex: 3,
                              minWidth: 200,
                              fontWeight: 500,
                            }}
                          >
                            {
                              employee.full_name
                            }
                          </TableCell>

                          <TableCell
                            sx={{
                              position:
                                "sticky",
                              left: 370,
                              background:
                                "#fff",
                              zIndex: 3,
                              minWidth: 150,
                            }}
                          >
                            {
                              employee.designation
                            }
                          </TableCell>

                          {Array.from(
                            {
                              length:
                                daysInMonth,
                            },
                            (_, i) => {
                              const day =
                                i + 1;

                              const dayAttendance =
                                getDayAttendance(
                                  employee.employee_code,
                                  day
                                );

                              const style =
                                getDayCellStyle(
                                  dayAttendance.status
                                );

                              return (
                                <TableCell
                                  key={day}
                                  align="center"
                                  title={
                                    dayAttendance.status ||
                                    "No attendance record"
                                  }
                                  sx={{
                                    fontWeight: 700,
                                    color:
                                      style.color,
                                    backgroundColor:
                                      style.backgroundColor,
                                    minWidth: 48,
                                    borderBottom:
                                      "1px solid #f1f5f9",
                                  }}
                                >
                                  {
                                    dayAttendance.code
                                  }
                                </TableCell>
                              );
                            }
                          )}

                          <TableCell
                            sx={{
                              fontWeight: 600,
                              whiteSpace:
                                "nowrap",
                            }}
                          >
                            {summary.totalHours.toFixed(
                              2
                            )}
                          </TableCell>

                          <TableCell
                            sx={{
                              color:
                                "#16A34A",
                              fontWeight: 700,
                            }}
                          >
                            {
                              summary.present
                            }
                          </TableCell>

                          <TableCell
                            sx={{
                              color:
                                "#DC2626",
                              fontWeight: 700,
                            }}
                          >
                            {
                              summary.absent
                            }
                          </TableCell>

                          <TableCell
                            sx={{
                              color:
                                "#EA580C",
                              fontWeight: 700,
                            }}
                          >
                            {
                              summary.halfDay
                            }
                          </TableCell>

                          <TableCell
                            sx={{
                              color:
                                "#2563EB",
                              fontWeight: 700,
                            }}
                          >
                            {
                              summary.paidLeave
                            }
                          </TableCell>

                          <TableCell
                            sx={{
                              color:
                                "#6B7280",
                              fontWeight: 700,
                            }}
                          >
                            {
                              summary.unmarked
                            }
                          </TableCell>

                          <TableCell
                            sx={{
                              color:
                                "#B91C1C",
                              fontWeight: 700,
                            }}
                          >
                            {
                              summary.missingCheckout
                            }
                          </TableCell>

                          <TableCell
                            sx={{
                              fontWeight:
                                700,
                              color:
                                summary.overtime >
                                0
                                  ? "#047857"
                                  : "#555",
                            }}
                          >
                            {summary.overtime.toFixed(
                              2
                            )}
                          </TableCell>

                          <TableCell
                            sx={{
                              fontWeight:
                                700,
                              color:
                                summary.fine >
                                0
                                  ? "#B45309"
                                  : "#555",
                            }}
                          >
                            {
                              summary.fine
                            }
                          </TableCell>
                        </TableRow>
                      );
                    }
                  )}

                  {employees.length ===
                    0 && (
                    <TableRow>
                      <TableCell
                        colSpan={
                          daysInMonth +
                          12
                        }
                        align="center"
                        sx={{
                          py: 5,
                          color:
                            "#888",
                        }}
                      >
                        No attendance
                        records found
                        for{" "}
                        {
                          MONTHS[
                            month - 1
                          ]
                        }{" "}
                        {year}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </Paper>
      </Box>
    </AdminLayout>
  );
};

export default MonthlyAttendance;