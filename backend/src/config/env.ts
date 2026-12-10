
const jwtSecret = process.env.JWT_SECRET;

if (!jwtSecret || jwtSecret.trim().length === 0) {
  throw new Error(
    "JWT_SECRET is missing or empty. Check your backend environment configuration."
  );
}

export const JWT_SECRET: string = jwtSecret;
