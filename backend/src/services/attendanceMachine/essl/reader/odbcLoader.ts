/**
 * Error thrown when the optional native `odbc` package or its runtime
 * driver is unavailable in the current environment (e.g., cloud Linux API).
 */
export class OdbcUnavailableError extends Error {
  readonly code = "ODBC_UNAVAILABLE";

  constructor(
    message =
      "ODBC support is unavailable in this environment. Direct SQL Server synchronization requires the optional 'odbc' package and local ODBC drivers.",
  ) {
    super(message);
    this.name = "OdbcUnavailableError";
  }
}

export interface OdbcConnectionLike {
  query<T = Record<string, unknown>>(
    sql: string,
    parameters?: unknown[],
  ): Promise<T[]>;
  close(): Promise<void>;
}

export interface OdbcModuleLike {
  connect(connectionString: string): Promise<OdbcConnectionLike>;
}

function isMissingOdbcLoadError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }

  const code = (error as { code?: unknown }).code;
  if (code === "ERR_DLOPEN_FAILED") {
    return true;
  }

  if (code === "MODULE_NOT_FOUND") {
    const message =
      typeof (error as { message?: unknown }).message === "string"
        ? (error as { message: string }).message
        : "";
    return /['"](?:[^'"]*[/\\])?odbc(?:\.node)?['"]/i.test(message);
  }

  return false;
}

/**
 * Lazily loads the optional `odbc` native module without introducing a
 * compile-time TypeScript dependency on `node_modules/odbc`.
 */
export function loadOdbcModule(
  requireOverride?: (id: string) => unknown,
): OdbcModuleLike {
  let loaded: unknown;
  try {
    const loader = requireOverride ?? require;
    loaded = loader("odbc");
  } catch (error) {
    if (isMissingOdbcLoadError(error)) {
      throw new OdbcUnavailableError();
    }
    throw error;
  }

  const candidate = loaded as Partial<OdbcModuleLike> | null | undefined;
  if (!candidate || typeof candidate.connect !== "function") {
    throw new OdbcUnavailableError();
  }

  return candidate as OdbcModuleLike;
}

export function isOdbcUnavailableError(
  error: unknown,
): error is OdbcUnavailableError {
  return (
    error instanceof OdbcUnavailableError ||
    (typeof error === "object" &&
      error !== null &&
      (error as { code?: unknown }).code === "ODBC_UNAVAILABLE")
  );
}
