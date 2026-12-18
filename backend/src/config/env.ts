
const INSECURE_JWT_PLACEHOLDERS = new Set([
  "secret",
  "jwt_secret",
  "changeme",
  "change-me",
  "change_me",
  "default",
  "password",
  "123456",
  "test",
  "test_secret",
  "your-secret-key",
  "your_secret_key",
  "replace-me",
  "replace_me",
  "dev-secret",
  "development-secret",
  "supersecret",
  "mysecret",
  "hospital-secret",
  "staffcore-secret",
]);

export function validateJwtSecret(env: NodeJS.ProcessEnv = process.env): string {
  const jwtSecret = env.JWT_SECRET;

  if (!jwtSecret || jwtSecret.trim().length === 0) {
    throw new Error(
      "JWT_SECRET is missing or empty. Check your backend environment configuration."
    );
  }

  const isProduction = env.NODE_ENV?.trim().toLowerCase() === "production";
  if (isProduction) {
    const trimmed = jwtSecret.trim();
    if (Buffer.byteLength(trimmed, "utf8") < 32) {
      throw new Error(
        "JWT_SECRET must be at least 32 bytes in production."
      );
    }

    const lower = trimmed.toLowerCase();
    const isRepeatedSingleChar = new Set(lower).size === 1;
    if (INSECURE_JWT_PLACEHOLDERS.has(lower) || isRepeatedSingleChar) {
      throw new Error(
        "JWT_SECRET uses an insecure or placeholder value in production."
      );
    }
  }

  return jwtSecret;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function resolveFrontendOrigin(
  env: NodeJS.ProcessEnv = process.env
): string {
  const isProduction = env.NODE_ENV?.trim().toLowerCase() === "production";
  const raw = env.FRONTEND_URL;

  if (!isProduction) {
    if (!raw || raw.trim().length === 0) {
      return "http://localhost:5173";
    }
    return raw.trim();
  }

  if (!raw || raw.trim().length === 0) {
    throw new Error(
      "FRONTEND_URL is required in production and cannot be empty."
    );
  }

  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      "Invalid FRONTEND_URL in production: must be a valid HTTPS origin."
    );
  }

  if (parsed.protocol !== "https:") {
    throw new Error(
      "Invalid FRONTEND_URL in production: HTTPS protocol is required."
    );
  }

  const hostname = parsed.hostname.toLowerCase();
  if (LOOPBACK_HOSTS.has(hostname) || hostname.startsWith("127.")) {
    throw new Error(
      "Invalid FRONTEND_URL in production: localhost and loopback origins are forbidden."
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
      "Invalid FRONTEND_URL in production: provide only the origin without path, query, fragment, or credentials."
    );
  }

  return parsed.origin;
}

export const JWT_SECRET: string = validateJwtSecret(process.env);
