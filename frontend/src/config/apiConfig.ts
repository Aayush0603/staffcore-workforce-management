const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function resolveApiBaseUrl(
  rawUrl: string | undefined,
  isProd: boolean
): string {
  if (!isProd) {
    if (!rawUrl || rawUrl.trim().length === 0) {
      return "http://localhost:5000";
    }
    return rawUrl.trim().replace(/\/+$/, "");
  }

  if (!rawUrl || rawUrl.trim().length === 0) {
    throw new Error(
      "VITE_API_URL is required for production builds and cannot be empty."
    );
  }

  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      "Invalid VITE_API_URL for production: must be a well-formed HTTPS origin."
    );
  }

  if (parsed.protocol !== "https:") {
    throw new Error(
      "Invalid VITE_API_URL for production: HTTPS protocol is required."
    );
  }

  const hostname = parsed.hostname.toLowerCase();
  if (LOOPBACK_HOSTS.has(hostname) || hostname.startsWith("127.")) {
    throw new Error(
      "Invalid VITE_API_URL for production: localhost and loopback addresses are forbidden."
    );
  }

  if (
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.pathname !== "/" ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    throw new Error(
      "Invalid VITE_API_URL for production: provide only the backend origin without path, query, fragment, or credentials."
    );
  }

  return parsed.origin;
}

const metaEnv = (
  import.meta as unknown as {
    env?: { VITE_API_URL?: string; PROD?: boolean };
  }
).env;

export const API_URL: string = resolveApiBaseUrl(
  metaEnv?.VITE_API_URL,
  Boolean(metaEnv?.PROD)
);
