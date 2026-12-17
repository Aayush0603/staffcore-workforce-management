import { PoolClient } from "pg";

export interface PayrollPeriodKey {
  employeeId: number;
  year: number;
  month: number;
  lockPeriod: number;
}

export interface FinalizedPayrollConflict {
  id: number;
  employeeId: number;
  payroll_month: number;
  payroll_year: number;
}

/**
 * Extracts year, month, and canonical `year * 100 + month` advisory-lock period
 * from a validated `YYYY-MM-DD` business date string.
 */
export function parseBusinessDatePeriod(dateStr: string): {
  year: number;
  month: number;
  lockPeriod: number;
} {
  const [yearStr, monthStr] = dateStr.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error(`Invalid business date for payroll lock: '${dateStr}'`);
  }
  return {
    year,
    month,
    lockPeriod: year * 100 + month,
  };
}

/**
 * Enumerates every `(year, month)` covered by `[startDate, endDate]` in ascending order.
 */
export function getPeriodsInRange(
  startDate: string,
  endDate: string,
): Array<{ year: number; month: number; lockPeriod: number }> {
  const start = parseBusinessDatePeriod(startDate);
  const end = parseBusinessDatePeriod(endDate);
  const periods: Array<{ year: number; month: number; lockPeriod: number }> = [];

  let year = start.year;
  let month = start.month;
  while (year < end.year || (year === end.year && month <= end.month)) {
    periods.push({ year, month, lockPeriod: year * 100 + month });
    month++;
    if (month > 12) {
      month = 1;
      year++;
    }
  }

  return periods;
}

/**
 * Acquires transaction-scoped PostgreSQL advisory locks `(employee_id, year * 100 + month)`
 * in deterministic ascending `(employeeId, lockPeriod)` order to prevent deadlocks.
 *
 * Must be called BEFORE locking `payroll`, `attendance_processing_jobs`, or `attendance` rows.
 */
export async function acquirePayrollAdvisoryLocks(
  client: PoolClient,
  targets: Array<{ employeeId: number; year: number; month: number }>,
): Promise<PayrollPeriodKey[]> {
  const deduped = new Map<string, PayrollPeriodKey>();
  for (const t of targets) {
    const lockPeriod = t.year * 100 + t.month;
    const key = `${t.employeeId}:${lockPeriod}`;
    if (!deduped.has(key)) {
      deduped.set(key, {
        employeeId: t.employeeId,
        year: t.year,
        month: t.month,
        lockPeriod,
      });
    }
  }

  const sorted = Array.from(deduped.values()).sort((a, b) =>
    a.employeeId !== b.employeeId
      ? a.employeeId - b.employeeId
      : a.lockPeriod - b.lockPeriod,
  );

  for (const entry of sorted) {
    await client.query("SELECT pg_advisory_xact_lock($1, $2)", [
      entry.employeeId,
      entry.lockPeriod,
    ]);
  }

  return sorted;
}

/**
 * Acquires canonical advisory locks for all `(employeeId, date)` targets and checks
 * whether any target period has a `FINALIZED` payroll record.
 */
export async function lockAndCheckFinalizedPayroll(
  client: PoolClient,
  targets: Array<{ employeeId: number; startDate: string; endDate?: string }>,
): Promise<FinalizedPayrollConflict | null> {
  if (targets.length === 0) {
    return null;
  }

  const periodTargets: Array<{ employeeId: number; year: number; month: number }> = [];
  for (const t of targets) {
    const end = t.endDate ?? t.startDate;
    for (const p of getPeriodsInRange(t.startDate, end)) {
      periodTargets.push({ employeeId: t.employeeId, year: p.year, month: p.month });
    }
  }

  const lockedPeriods = await acquirePayrollAdvisoryLocks(client, periodTargets);

  for (const entry of lockedPeriods) {
    const res = await client.query(
      `
      SELECT id, payroll_month, payroll_year
      FROM payroll
      WHERE employee_id = $1
        AND payroll_year = $2
        AND payroll_month = $3
        AND status = 'FINALIZED'
      LIMIT 1
      `,
      [entry.employeeId, entry.year, entry.month],
    );

    if (res && Array.isArray(res.rows) && res.rows.length > 0) {
      return {
        id: Number(res.rows[0].id),
        employeeId: entry.employeeId,
        payroll_month: Number(res.rows[0].payroll_month),
        payroll_year: Number(res.rows[0].payroll_year),
      };
    }
  }

  return null;
}
