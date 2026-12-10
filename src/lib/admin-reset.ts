import crypto from "crypto";
import { NextRequest } from "next/server";

export const DEFAULT_ADMIN_RESET_EMAIL = "prasenjithembram246@gmail.com";
export const ADMIN_RESET_TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutes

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

export function resolvePublicOrigin(req: NextRequest): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured.replace(/\/+$/, "");
  }
  const forwardedHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const forwardedProto =
    req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https";
  if (forwardedHost) {
    return `${forwardedProto}://${forwardedHost}`;
  }
  return req.nextUrl.origin;
}

export function getClientIp(req: NextRequest): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "unknown"
  );
}
