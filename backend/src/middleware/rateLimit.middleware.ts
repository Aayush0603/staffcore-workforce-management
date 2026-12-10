import rateLimit from "express-rate-limit";

export interface LoginRateLimiterOptions {
  windowMs?: number;
  limit?: number;
}

export function createLoginRateLimiter(options?: LoginRateLimiterOptions) {
  return rateLimit({
    windowMs: options?.windowMs ?? 15 * 60 * 1000,
    limit: options?.limit ?? 15,
    skipSuccessfulRequests: true,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
      success: false,
      message: "Too many failed login attempts. Please try again later.",
    },
  });
}

export const loginRateLimiter = createLoginRateLimiter();
