import crypto from "crypto";
import { NextResponse } from "next/server";
import { getPool } from "@/db";

export interface RateLimitRule {
  scope: string;
  limit: number;
  windowMs: number;
  message?: string;
}

export const RATE_LIMIT_RULES = {
  DUTY_POST: {
    scope: "duty_post",
    limit: 30,
    windowMs: 60_000,
    message:
      "Too many duty punch requests from this network. Please wait a moment and try again.",
  },
  EMPLOYEES_VALIDATE_GET: {
    scope: "employees_validate_get",
    limit: 45,
    windowMs: 60_000,
    message:
      "Too many SP Number verification requests. Please wait a moment and try again.",
  },
  ADMIN_RESET_REQUEST: {
    scope: "admin_reset_request",
    limit: 5,
    windowMs: 15 * 60_000,
    message:
      "Too many password reset requests. Please wait 15 minutes and try again.",
  },
} as const satisfies Record<string, RateLimitRule>;

export function buildAuthActionRateLimitRule(action: string): RateLimitRule {
  const safeScope = action
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .slice(0, 32);
  return {
    scope: `auth_${safeScope || "action"}`,
    limit: 20,
    windowMs: 60_000,
    message: "Too many attempts. Please wait a minute and try again.",
  };
}

export interface RateLimitCheckResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  count: number;
  retryAfterSeconds: number;
  backend: "postgres" | "fallback_pre_migration";
}

export interface RateLimitStore {
  incrementAndGet(params: {
    bucketKey: string;
    routeScope: string;
    windowMs: number;
  }): Promise<{ count: number; retryAfterSeconds: number }>;
  pruneExpired?(gracePeriodMs: number): Promise<number>;
}

const MAX_IP_LENGTH = 64;
const VALID_IP_REGEX = /^[0-9a-fA-F:.]+$/;

let ephemeralDevKey: string | null = null;
let lastCleanupAtMs = 0;
let requestsSinceCleanup = 0;
let missingTableWarned = false;

// Temporary process-local store used ONLY when `public.api_rate_limits` has not
// yet been created (PostgreSQL 42P01 before migration 0004 is executed).
const preMigrationBuckets = new Map<
  string,
  { count: number; expiresAtMs: number }
>();

function getRateLimitHmacSecret(): string {
  const authSecret = process.env.AUTH_SECRET?.trim();
  if (authSecret && authSecret.length >= 16) {
    return crypto
      .createHmac("sha256", authSecret)
      .update("dms:rate-limit-hmac-key:v1")
      .digest("hex");
  }
  if (!ephemeralDevKey) {
    ephemeralDevKey = crypto.randomBytes(32).toString("hex");
  }
  return ephemeralDevKey;
}

function normalizeCandidateIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let candidate = raw.split(",")[0]?.trim() || "";
  if (!candidate) return null;

  // Strip IPv6 brackets and optional port (e.g. "[::1]:54321" or "1.2.3.4:1234")
  if (candidate.startsWith("[")) {
    const endBracket = candidate.indexOf("]");
    if (endBracket > 1) {
      candidate = candidate.slice(1, endBracket);
    }
  } else if (
    candidate.includes(".") &&
    candidate.indexOf(":") === candidate.lastIndexOf(":") &&
    candidate.includes(":")
  ) {
    candidate = candidate.split(":")[0] || "";
  }

  // Normalize IPv4-mapped IPv6 addresses (e.g. ::ffff:203.0.113.5 -> 203.0.113.5)
  if (candidate.toLowerCase().startsWith("::ffff:")) {
    candidate = candidate.slice(7);
  }

  if (
    candidate.length === 0 ||
    candidate.length > MAX_IP_LENGTH ||
    !VALID_IP_REGEX.test(candidate)
  ) {
    return null;
  }

  return candidate.toLowerCase();
}

export interface HeaderLookup {
  get(name: string): string | null;
}

/**
 * Extracts the client IP strictly from trusted Vercel edge headers:
 *   1. `x-vercel-forwarded-for` (overwritten by Vercel Edge Network; unforgeable)
 *   2. `x-real-ip` (also overwritten by Vercel Edge Network)
 *   3. `x-forwarded-for` ONLY outside Vercel (`process.env.VERCEL !== "1"`) for local dev/testing
 */
export function getTrustedClientIp(
  req: { headers: HeaderLookup },
  isVercelRuntime = process.env.VERCEL === "1"
): string {
  const vercelForwarded = normalizeCandidateIp(
    req.headers.get("x-vercel-forwarded-for")
  );
  if (vercelForwarded) {
    return vercelForwarded;
  }

  const realIp = normalizeCandidateIp(req.headers.get("x-real-ip"));
  if (realIp) {
    return realIp;
  }

  if (!isVercelRuntime) {
    const localForwarded = normalizeCandidateIp(
      req.headers.get("x-forwarded-for")
    );
    if (localForwarded) {
      return localForwarded;
    }
    return "127.0.0.1";
  }

  return "vercel-unidentified-peer";
}

/**
 * Produces a keyed, non-reversible HMAC-SHA256 rate-limit bucket key.
 * Guarantees raw client IP addresses are NEVER stored in PostgreSQL or logs.
 */
export function hashRateLimitBucketKey(
  routeScope: string,
  clientIp: string
): string {
  const safeScope = routeScope
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_:-]+/g, "_")
    .slice(0, 48);
  const digest = crypto
    .createHmac("sha256", getRateLimitHmacSecret())
    .update(`${safeScope}|${clientIp}`)
    .digest("hex")
    .slice(0, 48);
  return `${safeScope}:${digest}`;
}

/**
 * Atomic PostgreSQL fixed-window rate-limit store using the existing `pg` pool
 * (`DATABASE_URL`). Safe across concurrent Vercel serverless instances via
 * PostgreSQL row-level locking on `bucket_key` and database server time `NOW()`.
 */
export const postgresRateLimitStore: RateLimitStore = {
  async incrementAndGet({ bucketKey, routeScope, windowMs }) {
    const safeWindowMs = Math.max(1000, Math.floor(windowMs));
    const result = await getPool().query<{
      request_count: number;
      retry_after_seconds: number;
    }>(
      `
        INSERT INTO public.api_rate_limits (
          bucket_key,
          route_scope,
          window_start,
          expires_at,
          request_count,
          updated_at
        )
        VALUES (
          $1,
          $2,
          NOW(),
          NOW() + ($3 * INTERVAL '1 millisecond'),
          1,
          NOW()
        )
        ON CONFLICT (bucket_key) DO UPDATE
        SET
          window_start = CASE
            WHEN public.api_rate_limits.expires_at <= NOW() THEN NOW()
            ELSE public.api_rate_limits.window_start
          END,
          expires_at = CASE
            WHEN public.api_rate_limits.expires_at <= NOW()
              THEN NOW() + ($3 * INTERVAL '1 millisecond')
            ELSE public.api_rate_limits.expires_at
          END,
          request_count = CASE
            WHEN public.api_rate_limits.expires_at <= NOW() THEN 1
            ELSE public.api_rate_limits.request_count + 1
          END,
          updated_at = NOW()
        RETURNING
          request_count,
          GREATEST(
            1,
            CEIL(EXTRACT(EPOCH FROM (expires_at - NOW())))::integer
          ) AS retry_after_seconds
      `,
      [bucketKey, routeScope, safeWindowMs]
    );

    const row = result.rows[0];
    return {
      count: Number(row?.request_count ?? 1),
      retryAfterSeconds: Math.max(1, Number(row?.retry_after_seconds ?? 1)),
    };
  },

  async pruneExpired(gracePeriodMs = 5 * 60_000) {
    const safeGraceMs = Math.max(60_000, Math.floor(gracePeriodMs));
    const res = await getPool().query(
      `
        DELETE FROM public.api_rate_limits
        WHERE expires_at < NOW() - ($1 * INTERVAL '1 millisecond')
      `,
      [safeGraceMs]
    );
    return res.rowCount ?? 0;
  },
};

function consumePreMigrationFallback(
  bucketKey: string,
  windowMs: number
): { count: number; retryAfterSeconds: number } {
  const now = Date.now();
  const existing = preMigrationBuckets.get(bucketKey);

  if (!existing || existing.expiresAtMs <= now) {
    const expiresAtMs = now + windowMs;
    preMigrationBuckets.set(bucketKey, { count: 1, expiresAtMs });
    if (preMigrationBuckets.size > 5000) {
      for (const [k, v] of preMigrationBuckets.entries()) {
        if (v.expiresAtMs <= now) preMigrationBuckets.delete(k);
      }
    }
    return {
      count: 1,
      retryAfterSeconds: Math.max(1, Math.ceil(windowMs / 1000)),
    };
  }

  existing.count += 1;
  return {
    count: existing.count,
    retryAfterSeconds: Math.max(
      1,
      Math.ceil((existing.expiresAtMs - now) / 1000)
    ),
  };
}

function isMissingRelationError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const pgErr = err as { code?: string; message?: string };
  if (pgErr.code === "42P01") return true;
  if (
    typeof pgErr.message === "string" &&
    /relation\s+"?(?:public\.)?api_rate_limits"?\s+does not exist/i.test(
      pgErr.message
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Checks and increments the distributed rate-limit counter for `(rule.scope, trustedIp)`.
 * Periodically prunes expired buckets opportunistically so the table stays compact.
 */
export async function checkDistributedRateLimit(
  req: { headers: HeaderLookup },
  rule: RateLimitRule,
  options?: {
    store?: RateLimitStore;
    isVercelRuntime?: boolean;
  }
): Promise<RateLimitCheckResult> {
  const store = options?.store ?? postgresRateLimitStore;
  const clientIp = getTrustedClientIp(req, options?.isVercelRuntime);
  const bucketKey = hashRateLimitBucketKey(rule.scope, clientIp);

  try {
    const { count, retryAfterSeconds } = await store.incrementAndGet({
      bucketKey,
      routeScope: rule.scope,
      windowMs: rule.windowMs,
    });

    // Opportunistic non-blocking cleanup every 50 requests or 5 minutes
    requestsSinceCleanup += 1;
    const now = Date.now();
    if (
      store.pruneExpired &&
      (requestsSinceCleanup >= 50 || now - lastCleanupAtMs >= 5 * 60_000)
    ) {
      requestsSinceCleanup = 0;
      lastCleanupAtMs = now;
      void store.pruneExpired(5 * 60_000).catch(() => {});
    }

    const allowed = count <= rule.limit;
    return {
      allowed,
      limit: rule.limit,
      remaining: Math.max(0, rule.limit - count),
      count,
      retryAfterSeconds,
      backend: "postgres",
    };
  } catch (err) {
    if (isMissingRelationError(err)) {
      if (!missingTableWarned) {
        missingTableWarned = true;
        console.warn(
          "[RateLimit] Table public.api_rate_limits is not yet created (run drizzle/0004_api_rate_limits.sql); using temporary pre-migration limit."
        );
      }
      const { count, retryAfterSeconds } = consumePreMigrationFallback(
        bucketKey,
        rule.windowMs
      );
      return {
        allowed: count <= rule.limit,
        limit: rule.limit,
        remaining: Math.max(0, rule.limit - count),
        count,
        retryAfterSeconds,
        backend: "fallback_pre_migration",
      };
    }

    // Fail-safe on transient DB errors without logging sensitive headers/IPs
    console.error("[RateLimit] Distributed store check failed; applying temporary guard.");
    const { count, retryAfterSeconds } = consumePreMigrationFallback(
      bucketKey,
      rule.windowMs
    );
    return {
      allowed: count <= rule.limit,
      limit: rule.limit,
      remaining: Math.max(0, rule.limit - count),
      count,
      retryAfterSeconds,
      backend: "fallback_pre_migration",
    };
  }
}

/**
 * Builds a standardized HTTP 429 Too Many Requests response with accurate
 * `Retry-After` and rate-limit headers and no sensitive payload leakage.
 */
export function buildRateLimitExceededResponse(
  result: RateLimitCheckResult,
  rule: RateLimitRule
): NextResponse {
  const retryAfter = Math.max(1, Math.ceil(result.retryAfterSeconds));
  return NextResponse.json(
    {
      error:
        rule.message ||
        "Too many requests. Please wait a moment and try again.",
      code: "RATE_LIMIT_EXCEEDED",
      retryAfterSeconds: retryAfter,
    },
    {
      status: 429,
      headers: {
        "Retry-After": String(retryAfter),
        "X-RateLimit-Limit": String(result.limit),
        "X-RateLimit-Remaining": "0",
        "Cache-Control": "no-store",
      },
    }
  );
}
