/**
 * Agent Timestamp Utility
 *
 * Converts SQL Server datetime values from dbo.Atten into canonical ISO-8601
 * strings with an explicit +05:30 (Indian Standard Time) offset.
 *
 * CRITICAL SAFETY RULES:
 * 1. Do NOT parse the wall-clock value through the Windows host timezone.
 * 2. Do NOT append 'Z' (which would falsely mark hospital local time as UTC).
 * 3. Preserve the exact SQL Server hospital wall-clock values: year, month, day, hour, minute, second.
 */

export interface FormattedPunchTimestamp {
  /** Canonical wire format: YYYY-MM-DDTHH:mm:ss+05:30 (or with .sss) */
  wireTimestamp: string;
}

/**
 * Validates calendar components to reject dates like February 30th.
 */
function isValidCalendarDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number
): boolean {
  if (year < 1970 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  if (hour < 0 || hour > 23) return false;
  if (minute < 0 || minute > 59) return false;
  if (second < 0 || second > 59) return false;

  const daysInMonth = [
    31,
    (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];

  return day <= daysInMonth[month - 1];
}

/**
 * Formats a raw value (Date, string, or ODBC timestamp object) from SQL Server dbo.Atten
 * into the required canonical ISO string with explicit +05:30 offset.
 */
export function formatSqlServerTimestampToIST(rawValue: unknown): string {
  if (rawValue === null || rawValue === undefined) {
    throw new Error("Cannot format null or undefined SQL Server timestamp.");
  }

  let year: number;
  let month: number;
  let day: number;
  let hour: number;
  let minute: number;
  let second: number;
  let millisecond = 0;

  if (typeof rawValue === "string") {
    const trimmed = rawValue.trim();
    // Matches YYYY-MM-DD HH:mm:ss, YYYY-MM-DDTHH:mm:ss, YYYY/MM/DD, etc.
    const match =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/.exec(
    trimmed
  );

    if (!match) {
      throw new Error(
        `Invalid SQL Server timestamp string format: '${rawValue}'. Expected 'YYYY-MM-DD HH:mm:ss'.`
      );
    }

    year = parseInt(match[1], 10);
    month = parseInt(match[2], 10);
    day = parseInt(match[3], 10);
    hour = parseInt(match[4], 10);
    minute = parseInt(match[5], 10);
    second = parseInt(match[6], 10);

    if (match[7]) {
      millisecond = parseInt(match[7].padEnd(3, "0").slice(0, 3), 10);
    }
  } else if (rawValue instanceof Date) {
    /*
     * SAFETY INVARIANT:
     * A JavaScript Date object inherently represents a Unix epoch instant.
     * When an ODBC driver parses a timezone-naive SQL Server datetime into a Date,
     * whether it maps the wall-clock components into local OS time or UTC depends
     * on driver configuration and the host machine's timezone.
     *
     * If the host machine is running in a different timezone (e.g. UTC) while the
     * hospital punches were recorded in IST, rawValue.getHours() would shift the time,
     * corrupting attendance records.
     *
     * Therefore, we reject ambiguous Date objects and require either:
     * 1. Raw string format (e.g. "YYYY-MM-DD HH:mm:ss") directly from the driver/T-SQL, or
     * 2. An explicit ODBC row object with discrete { year, month, day, hour, minute, second } components.
     */
    throw new Error(
      "Ambiguous JavaScript Date object received for SQL Server timestamp. " +
        "To prevent Windows host timezone distortion, SQL Server datetime values must be retrieved " +
        "as raw strings (YYYY-MM-DD HH:mm:ss) or structured ODBC row objects with explicit calendar components."
    );
  } else if (typeof rawValue === "object") {
    // Structured ODBC drivers return an object with discrete calendar components
    const obj = rawValue as any;
    if (
      typeof obj.year === "number" &&
      typeof obj.month === "number" &&
      typeof obj.day === "number"
    ) {
      year = obj.year;
      month = obj.month;
      day = obj.day;
      hour = obj.hour ?? 0;
      minute = obj.minute ?? 0;
      second = obj.second ?? 0;
      millisecond = obj.millisecond ?? 0;
    } else {
      throw new Error(`Unrecognized SQL Server timestamp object shape: ${JSON.stringify(rawValue)}`);
    }
  } else {
    throw new Error(`Unsupported SQL Server timestamp type: ${typeof rawValue}`);
  }

  if (!isValidCalendarDate(year, month, day, hour, minute, second)) {
    throw new Error(
      `Invalid calendar date values: ${year}-${month}-${day} ${hour}:${minute}:${second}`
    );
  }

  const pad = (n: number, width = 2) => String(n).padStart(width, "0");

  const formattedDate = `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
  const formattedTime = `${pad(hour)}:${pad(minute)}:${pad(second)}`;
  const formattedMs = millisecond > 0 ? `.${pad(millisecond, 3)}` : "";

  return `${formattedDate}T${formattedTime}${formattedMs}+05:30`;
}
