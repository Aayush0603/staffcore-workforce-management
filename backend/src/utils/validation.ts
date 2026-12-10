export function parsePositiveInteger(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isInteger(value) && Number.isSafeInteger(value) && value > 0
      ? value
      : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^[1-9]\d*$/.test(trimmed)) {
      const num = Number(trimmed);
      return Number.isSafeInteger(num) ? num : null;
    }
  }
  return null;
}

export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;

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

export function isValidTimeString(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  return /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.test(trimmed);
}

export function parseFiniteNonNegativeNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length === 0) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }
  return null;
}

export function parseOptionalNonNegativeNumber(
  value: unknown,
  defaultValue = 0,
): { valid: boolean; value: number } {
  if (value === undefined || value === null) {
    return { valid: true, value: defaultValue };
  }
  if (typeof value === "string" && value.trim().length === 0) {
    return { valid: true, value: defaultValue };
  }
  const parsed = parseFiniteNonNegativeNumber(value);
  if (parsed === null) {
    return { valid: false, value: defaultValue };
  }
  return { valid: true, value: parsed };
}

export function parseOptionalTrimmedString(value: unknown): {
  valid: boolean;
  value: string | null;
} {
  if (value === undefined || value === null) {
    return { valid: true, value: null };
  }
  if (typeof value !== "string") {
    return { valid: false, value: null };
  }
  const trimmed = value.trim();
  return { valid: true, value: trimmed.length > 0 ? trimmed : null };
}

export function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}
