// =============================================================================
// Server-Side Employee Registration & Account Status Security Guards
// =============================================================================

export const PUBLIC_REGISTRATION_INITIAL_STATUS = "PENDING_APPROVAL" as const;

/**
 * Server-enforced initial account approval state for ALL public REGISTER requests.
 * Explicitly ignores any client-supplied approval/status fields such as
 * `requireAdminApproval`, `accountStatus`, `status`, `approvedBy`, `approvedAt`,
 * or `isApproved`. Only an authenticated Administrator can activate an account.
 */
export function resolvePublicRegistrationApprovalState(
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _untrustedClientInput?: Record<string, unknown>
): {
  accountStatus: typeof PUBLIC_REGISTRATION_INITIAL_STATUS;
  approvedBy: null;
  approvedAt: null;
} {
  return {
    accountStatus: PUBLIC_REGISTRATION_INITIAL_STATUS,
    approvedBy: null,
    approvedAt: null,
  };
}

export interface EmployeeAccessCheckResult {
  allowed: boolean;
  status: number;
  error?: string;
}

/**
 * Strictly requires `isMasterActive === true` AND `accountStatus === "ACTIVE"`
 * for all authenticated employee access and profile mutation operations.
 * Blocks `PENDING_APPROVAL`, `REJECTED`, `DEACTIVATED`, and any other non-ACTIVE state.
 */
export function evaluateEmployeeAccountAccess(params: {
  isMasterActive: boolean | null | undefined;
  accountStatus: string | null | undefined;
}): EmployeeAccessCheckResult {
  if (!params.isMasterActive) {
    return {
      allowed: false,
      status: 403,
      error: "Your employee record is inactive. Contact the Administrator.",
    };
  }

  const normalized = String(params.accountStatus ?? "")
    .trim()
    .toUpperCase();

  if (normalized === "ACTIVE") {
    return { allowed: true, status: 200 };
  }

  if (normalized === "PENDING_APPROVAL") {
    return {
      allowed: false,
      status: 403,
      error:
        "Your registration is Pending Administrator Approval. Please wait for approval before accessing your account.",
    };
  }

  if (normalized === "DEACTIVATED" || normalized === "REJECTED") {
    return {
      allowed: false,
      status: 403,
      error: `Your account is ${normalized}. Please contact the Administrator.`,
    };
  }

  return {
    allowed: false,
    status: 403,
    error:
      "Your employee account is not active. Please contact the Administrator.",
  };
}
