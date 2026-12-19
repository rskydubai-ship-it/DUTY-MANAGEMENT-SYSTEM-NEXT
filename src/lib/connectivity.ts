// =============================================================================
// Minimal Connectivity & Error Classification Helper (Zero Dependencies)
//
// Strictly read-only / diagnostic: NO IndexedDB caching, NO write queues,
// NO automatic write retries, and NO authentication bypass.
// =============================================================================

export const OFFLINE_REQUIRED_MESSAGE =
  "Please connect to the internet to use this feature.";

export const CONNECTION_RESTORED_MESSAGE = "Internet connection restored.";

export const SERVER_UNAVAILABLE_MESSAGE =
  "Server is temporarily unavailable. Please try again shortly.";

export const REQUEST_TIMEOUT_MESSAGE =
  "Request timed out. The server did not respond in time. Please try again.";

export type FailureKind =
  | "offline"
  | "timeout"
  | "server_unavailable"
  | "client_error"
  | "invalid_response";

export interface ClassifiedError {
  kind: FailureKind;
  message: string;
}

export function isBrowserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/**
 * Performs a lightweight read-only reachability check against `/api/health`
 * with a strict timeout. Does NOT rely solely on `navigator.onLine`.
 */
export async function checkBackendReachability(
  timeoutMs = 5_000
): Promise<"reachable" | "server_unavailable" | "offline"> {
  if (isBrowserOffline()) return "offline";
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch("/api/health", {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    });
    if (res.ok) return "reachable";
    return res.status >= 500 ? "server_unavailable" : "reachable";
  } catch {
    return isBrowserOffline() ? "offline" : "server_unavailable";
  } finally {
    globalThis.clearTimeout(timer);
  }
}

/**
 * Distinguishes accurately between:
 *   - no internet ("Please connect to the internet to use this feature.")
 *   - request timeout ("Request timed out...")
 *   - server unavailable / HTTP 5xx ("Server is temporarily unavailable...")
 *   - malformed/unconfirmed response
 *   - invalid credentials / HTTP 4xx (caller displays exact server `json.error`)
 */
export function classifyHttpFailure(
  status: number,
  serverError: string | null | undefined,
  fallbackMessage: string
): ClassifiedError {
  if (status >= 500) {
    return {
      kind: "server_unavailable",
      message:
        typeof serverError === "string" && serverError.trim()
          ? `${serverError.trim()} (Server temporarily unavailable)`
          : SERVER_UNAVAILABLE_MESSAGE,
    };
  }
  return {
    kind: "client_error",
    message:
      typeof serverError === "string" && serverError.trim()
        ? serverError.trim()
        : fallbackMessage,
  };
}

export function classifyThrownError(
  error: unknown,
  options?: { timedOut?: boolean; invalidResponseMessage?: string }
): ClassifiedError {
  if (
    options?.timedOut ||
    (error instanceof DOMException && error.name === "AbortError")
  ) {
    return {
      kind: "timeout",
      message: REQUEST_TIMEOUT_MESSAGE,
    };
  }
  if (error instanceof SyntaxError) {
    return {
      kind: "invalid_response",
      message:
        options?.invalidResponseMessage ||
        "Unexpected server response. Please try again.",
    };
  }
  if (isBrowserOffline()) {
    return {
      kind: "offline",
      message: OFFLINE_REQUIRED_MESSAGE,
    };
  }
  return {
    kind: "server_unavailable",
    message: SERVER_UNAVAILABLE_MESSAGE,
  };
}

/**
 * Classifies a network error more accurately by probing `/api/health` ONLY
 * when `navigator.onLine` is `true` (since active Wi-Fi/cellular does not
 * guarantee backend reachability or valid DNS).
 */
export async function classifyNetworkFailureSmart(
  error: unknown,
  options?: { timedOut?: boolean; invalidResponseMessage?: string }
): Promise<ClassifiedError> {
  if (options?.timedOut || (error instanceof DOMException && error.name === "AbortError")) {
    return { kind: "timeout", message: REQUEST_TIMEOUT_MESSAGE };
  }
  if (error instanceof SyntaxError) {
    return {
      kind: "invalid_response",
      message:
        options?.invalidResponseMessage ||
        "Unexpected server response. Please try again.",
    };
  }
  if (isBrowserOffline()) {
    return { kind: "offline", message: OFFLINE_REQUIRED_MESSAGE };
  }
  const reachability = await checkBackendReachability(4_000);
  if (reachability === "offline") {
    return { kind: "offline", message: OFFLINE_REQUIRED_MESSAGE };
  }
  return { kind: "server_unavailable", message: SERVER_UNAVAILABLE_MESSAGE };
}
