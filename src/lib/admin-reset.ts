import crypto from "crypto";
import { NextRequest } from "next/server";

export const DEFAULT_ADMIN_RESET_EMAIL = "prasenjithembram246@gmail.com";
export const ADMIN_RESET_TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutes

export const ADMIN_RESET_MESSAGES = {
  EMPTY_EMAIL: "Please enter your email address.",
  INVALID_FORMAT: "Please enter a valid email address.",
  AUTHENTICATED_INVALID_EMAIL:
    "Invalid email address. Please enter your registered Admin email address.",
  AUTHENTICATED_SUCCESS:
    "Password reset link has been sent to your registered email address. Please check your inbox.",
  PUBLIC_GENERIC_SUCCESS:
    "If that email address matches a registered administrator account, a secure password reset link has been sent. Please check your inbox.",
} as const;

export function validateAdminResetEmail(
  rawInput: unknown
): { ok: true; email: string } | { ok: false; error: string } {
  const email = String(rawInput ?? "")
    .trim()
    .toLowerCase();

  if (!email) {
    return { ok: false, error: ADMIN_RESET_MESSAGES.EMPTY_EMAIL };
  }

  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return { ok: false, error: ADMIN_RESET_MESSAGES.INVALID_FORMAT };
  }

  return { ok: true, email };
}

export function generateAdminResetToken(): {
  rawToken: string;
  tokenHash: string;
} {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashAdminResetToken(rawToken);
  return { rawToken, tokenHash };
}

export function hashAdminResetToken(rawToken: string): string {
  return crypto
    .createHash("sha256")
    .update(rawToken.trim())
    .digest("hex");
}

export function resolveAppPublicUrl(): string | null {
  const configured = process.env.APP_PUBLIC_URL?.trim();
  if (!configured) {
    return null;
  }
  try {
    const parsed = new URL(configured);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function buildAdminResetUrl(baseUrl: string, rawToken: string): string {
  const parsed = new URL(baseUrl);
  return `${parsed.origin}/admin/reset-password?token=${encodeURIComponent(
    rawToken
  )}`;
}

export function getClientIp(req: NextRequest): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "unknown"
  );
}
