import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  adminUsers,
  auditLogs,
  employees,
  faceProfiles,
  userAccounts,
} from "@/db/schema";
import { ensureAdminBootstrapped } from "@/lib/bootstrap";
import { resolveAdminEmployee } from "@/lib/admin-employee";
import {
  findAdminAccountByUsername,
  notifyAllAuthorizedAdminsForApproval,
} from "@/lib/admin-push-service";
import {
  resolveSafetyPassForClient,
  uploadPrivateImageIfConfigured,
} from "@/lib/supabase";
import { selectSafetyPassBySp } from "@/lib/safety-pass-db";
import {
  getNowIST,
  hashPassword,
  isValidImageDataUrl,
  SESSION_COOKIE,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from "@/lib/duty-utils";
import {
  BIOMETRIC_MODEL_VERSION,
  FACE_NOT_DETECTED_MESSAGE,
  findDuplicateBiometricOwner,
  resolveIndependentProfilePhotoUrl,
  validateBiometricProbe,
} from "@/lib/biometrics";
import {
  evaluateEmployeeAccountAccess,
  resolvePublicRegistrationApprovalState,
} from "@/lib/account-guards";
import {
  buildAuthActionRateLimitRule,
  buildRateLimitExceededResponse,
  checkDistributedRateLimit,
} from "@/lib/rate-limit";
import { eq } from "drizzle-orm";

export const preferredRegion = "sin1";

export async function GET(req: NextRequest) {
  try {
    // Verify signed session cookie FIRST — unauthenticated visitors require ZERO DB queries.
    const token = req.cookies.get(SESSION_COOKIE)?.value;
    const session = verifySessionToken(token);

    if (!session) {
      return NextResponse.json(
        { authenticated: false, session: null },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const { searchParams } = new URL(req.url);
    const lite = searchParams.get("lite") === "1";

    if (session.role === "ADMIN") {
      // Parallelize admin lookup and linked employee lookup (1 DB round-trip instead of 2)
      const [[admin], { linkedEmployee, linkedSpNumber }] = await Promise.all([
        db
          .select({
            username: adminUsers.username,
            fullName: adminUsers.fullName,
            role: adminUsers.role,
            lastLoginAt: adminUsers.lastLoginAt,
          })
          .from(adminUsers)
          .where(eq(adminUsers.username, session.identifier)),
        resolveAdminEmployee(session.identifier),
      ]);

      if (!admin) {
        const res = NextResponse.json({ authenticated: false, session: null });
        res.cookies.delete(SESSION_COOKIE);
        return res;
      }

      return NextResponse.json(
        {
          authenticated: true,
          session: {
            role: "ADMIN",
            identifier: admin.username,
            name: admin.fullName,
            adminRole: admin.role,
            lastLoginAt: admin.lastLoginAt,
            linkedSpNumber,
          },
          ...(lite ? {} : { linkedEmployee }),
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    // Fast path for initial page mount (?lite=1): validates ACTIVE status using lean columns
    // ONLY (omits multi-megabyte profile_photo_url, pass_image_data, reference_photo_data blobs).
    if (lite) {
      const [[emp], [account]] = await Promise.all([
        db
          .select({
            spNumber: employees.spNumber,
            fullName: employees.fullName,
            isMasterActive: employees.isMasterActive,
          })
          .from(employees)
          .where(eq(employees.spNumber, session.identifier)),
        db
          .select({ accountStatus: userAccounts.accountStatus })
          .from(userAccounts)
          .where(eq(userAccounts.spNumber, session.identifier)),
      ]);

      const accessCheck = evaluateEmployeeAccountAccess({
        isMasterActive: emp?.isMasterActive,
        accountStatus: account?.accountStatus,
      });

      if (!emp || !account || !accessCheck.allowed) {
        const blocked = NextResponse.json({
          authenticated: false,
          session: null,
        });
        blocked.cookies.delete(SESSION_COOKIE);
        return blocked;
      }

      return NextResponse.json(
        {
          authenticated: true,
          session: {
            role: "EMPLOYEE",
            identifier: emp.spNumber,
            name: emp.fullName,
          },
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    // Full path (backward-compatible): fetch all 4 tables in ONE parallel round-trip
    const [[emp], [account], pass, [face]] = await Promise.all([
      db
        .select()
        .from(employees)
        .where(eq(employees.spNumber, session.identifier)),
      db
        .select({
          phoneNumber: userAccounts.phoneNumber,
          accountStatus: userAccounts.accountStatus,
          lastLoginAt: userAccounts.lastLoginAt,
        })
        .from(userAccounts)
        .where(eq(userAccounts.spNumber, session.identifier)),
      selectSafetyPassBySp(session.identifier),
      db
        .select({
          id: faceProfiles.id,
          referencePhotoData: faceProfiles.referencePhotoData,
        })
        .from(faceProfiles)
        .where(eq(faceProfiles.spNumber, session.identifier)),
    ]);

    const accessCheck = evaluateEmployeeAccountAccess({
      isMasterActive: emp?.isMasterActive,
      accountStatus: account?.accountStatus,
    });

    if (!emp || !account || !accessCheck.allowed) {
      const blocked = NextResponse.json({
        authenticated: false,
        session: null,
      });
      blocked.cookies.delete(SESSION_COOKIE);
      return blocked;
    }

    const resolvedPass = await resolveSafetyPassForClient(pass);

    return NextResponse.json(
      {
        authenticated: true,
        session: {
          role: "EMPLOYEE",
          identifier: emp.spNumber,
          name: emp.fullName,
        },
        employee: {
          ...emp,
          // STRICT SEPARATION: Never return biometric registration face image as employee DP
          profilePhotoUrl: resolveIndependentProfilePhotoUrl(
            emp.profilePhotoUrl,
            face?.referencePhotoData
          ),
          department: emp.department || "DISPATCH",
          skillMatrix: emp.skillMatrix || "UNVERIFIED",
          phoneNumber: account.phoneNumber || emp.phoneNumber,
          accountStatus: account.accountStatus,
          lastLoginAt: account.lastLoginAt,
        },
        safetyPass: resolvedPass,
        hasFaceProfile: Boolean(face),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[Auth GET] Error:", error);
    return NextResponse.json(
      { authenticated: false, error: "Session verification failed." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = String(body.action || "");
    const nowIst = getNowIST();

    // Fast path: LOGOUT needs zero DB calls
    if (action === "LOGOUT") {
      const res = NextResponse.json({
        success: true,
        message: "Signed out successfully.",
      });
      res.cookies.delete(SESSION_COOKIE);
      return res;
    }

    if (action === "ADMIN_LOGIN") {
      await ensureAdminBootstrapped();
    }

    if (
      ["EMPLOYEE_LOGIN", "ADMIN_LOGIN", "FORGOT_PASSWORD", "REGISTER"].includes(
        action
      )
    ) {
      const authLimitRule = buildAuthActionRateLimitRule(action);
      const rateResult = await checkDistributedRateLimit(req, authLimitRule);
      if (!rateResult.allowed) {
        return buildRateLimitExceededResponse(rateResult, authLimitRule);
      }
    }

    if (action === "REGISTER") {
      const spNumber = String(body.spNumber || "").trim().toUpperCase();
      const phoneNumber = String(body.phoneNumber || "").replace(/[^\d]/g, "");
      const rawSkillMatrix = String(body.skillMatrix || "")
        .trim()
        .toUpperCase();
      const password = String(body.password || "");
      const confirmPassword = String(body.confirmPassword || "");
      const facePhotoData = String(body.facePhotoData || "");
      const probeValidation = validateBiometricProbe(
        body.faceDescriptor,
        "REGISTER"
      );
      const ALLOWED_SKILLS = new Set(["SKILLED", "SEMISKILLED", "UNSKILLED"]);

      if (!spNumber) {
        return NextResponse.json(
          { error: "SP Number is required." },
          { status: 400 }
        );
      }
      if (!ALLOWED_SKILLS.has(rawSkillMatrix)) {
        return NextResponse.json(
          {
            error:
              "Please select a verified Skill Matrix (SKILLED, SEMISKILLED, or UNSKILLED).",
          },
          { status: 400 }
        );
      }
      if (!/^\d{10,15}$/.test(phoneNumber)) {
        return NextResponse.json(
          { error: "Please enter a valid 10–15 digit phone number." },
          { status: 400 }
        );
      }
      if (password.length < 6) {
        return NextResponse.json(
          { error: "Password must be at least 6 characters long." },
          { status: 400 }
        );
      }
      if (password !== confirmPassword) {
        return NextResponse.json(
          { error: "Password and Confirm Password do not match." },
          { status: 400 }
        );
      }
      if (
        !facePhotoData ||
        !isValidImageDataUrl(facePhotoData, ["png", "jpeg", "jpg", "webp"])
      ) {
        return NextResponse.json(
          {
            error:
              "Face capture is mandatory. Please capture a valid reference photo.",
          },
          { status: 400 }
        );
      }
      if (facePhotoData.length > 7_500_000) {
        return NextResponse.json(
          { error: "Captured face image exceeds maximum 5 MB size." },
          { status: 400 }
        );
      }
      if (
        !probeValidation.ok ||
        !probeValidation.descriptor ||
        !probeValidation.payload
      ) {
        return NextResponse.json(
          {
            code: probeValidation.code || "FACE_NOT_DETECTED",
            error: probeValidation.error || FACE_NOT_DETECTED_MESSAGE,
          },
          { status: 400 }
        );
      }

      const [masterEmp] = await db
        .select()
        .from(employees)
        .where(eq(employees.spNumber, spNumber));

      if (!masterEmp) {
        return NextResponse.json(
          {
            error: `SP Number ${spNumber} was not found in the authorized Employee Master.`,
          },
          { status: 404 }
        );
      }
      if (!masterEmp.isMasterActive) {
        return NextResponse.json(
          {
            error:
              "This employee record is inactive. Please contact the Administrator.",
          },
          { status: 403 }
        );
      }

      const [existingAcc] = await db
        .select()
        .from(userAccounts)
        .where(eq(userAccounts.spNumber, spNumber));

      if (existingAcc) {
        return NextResponse.json(
          {
            error: `SP Number ${spNumber} (${masterEmp.fullName}) is already registered.`,
          },
          { status: 409 }
        );
      }

      // Prevent duplicate biometric association across two different active employee SP Numbers
      const [existingProfiles, activeEmpRows] = await Promise.all([
        db
          .select({
            spNumber: faceProfiles.spNumber,
            faceDescriptor: faceProfiles.faceDescriptor,
          })
          .from(faceProfiles),
        db
          .select({ spNumber: employees.spNumber })
          .from(employees)
          .where(eq(employees.isMasterActive, true)),
      ]);
      const activeEmpSet = new Set(activeEmpRows.map((r) => r.spNumber));
      const duplicateOwner = findDuplicateBiometricOwner(
        probeValidation.descriptor,
        spNumber,
        existingProfiles.filter((fp) => activeEmpSet.has(fp.spNumber))
      );
      if (duplicateOwner) {
        return NextResponse.json(
          {
            code: "DUPLICATE_BIOMETRIC_FACE",
            error:
              "This face is already registered under another active employee account. Please contact your Administrator if you need assistance.",
          },
          { status: 409 }
        );
      }

      const validatedPayload = probeValidation.payload;
      const serializedBiometricEnvelope = JSON.stringify(validatedPayload);

      const resolvedSkillMatrix = rawSkillMatrix;

      // SECURITY: Always force PENDING_APPROVAL server-side on public REGISTER.
      // Never trust any client-supplied requireAdminApproval / accountStatus / approvedBy field.
      const approvalState = resolvePublicRegistrationApprovalState(body);

      await uploadPrivateImageIfConfigured({
        bucket: "face-profiles",
        path: `${spNumber}/reference.png`,
        dataUrl: facePhotoData,
      });

      const createdAccountId = await db.transaction(async (tx) => {
        const [insertedAcc] = await tx
          .insert(userAccounts)
          .values({
            employeeId: masterEmp.id,
            spNumber,
            phoneNumber,
            passwordHash: hashPassword(password),
            accountStatus: approvalState.accountStatus,
            approvedBy: approvalState.approvedBy,
            approvedAt: approvalState.approvedAt,
            lastLoginAt: null,
          })
          .returning({ id: userAccounts.id });

        // STRICT IMAGE SEPARATION: Registration face capture is stored ONLY
        // inside `face_profiles` for biometric verification, NEVER copied to
        // `employees.profile_photo_url` (employee DP).
        await tx
          .insert(faceProfiles)
          .values({
            spNumber,
            employeeId: masterEmp.id,
            referencePhotoData: facePhotoData,
            faceDescriptor: serializedBiometricEnvelope,
            captureDevice: String(
              body.captureDevice || `Biometric ${validatedPayload.detector}`
            ).slice(0, 100),
            verifiedStatus: "VERIFIED",
          })
          .onConflictDoUpdate({
            target: faceProfiles.spNumber,
            set: {
              referencePhotoData: facePhotoData,
              faceDescriptor: serializedBiometricEnvelope,
              captureDevice: String(
                body.captureDevice || `Biometric ${validatedPayload.detector}`
              ).slice(0, 100),
              verifiedStatus: "VERIFIED",
              updatedAt: new Date(),
            },
          });

        const nextDepartment =
          !masterEmp.department || !masterEmp.department.trim()
            ? "DISPATCH"
            : masterEmp.department;

        await tx
          .update(employees)
          .set({
            phoneNumber,
            skillMatrix: resolvedSkillMatrix,
            department: nextDepartment,
            updatedAt: new Date(),
          })
          .where(eq(employees.id, masterEmp.id));

        await tx.insert(auditLogs).values({
          actorRole: "EMPLOYEE",
          actorIdentifier: spNumber,
          actionType: "EMPLOYEE_REGISTRATION",
          targetEntity: "user_accounts",
          targetIdentifier: spNumber,
          afterSnapshot: JSON.stringify({
            fullName: masterEmp.fullName,
            skillMatrix: resolvedSkillMatrix,
            accountStatus: approvalState.accountStatus,
            faceEnrolled: true,
            biometricModel: BIOMETRIC_MODEL_VERSION,
            livenessVerified: validatedPayload.liveness.verified,
          }),
          timestampIst: nowIst.isoIst,
        });

        return insertedAcc.id;
      });

      // Notify ALL active authorized Admins strictly AFTER DB commit (non-blocking on FCM failure)
      if (approvalState.accountStatus === "PENDING_APPROVAL") {
        await notifyAllAuthorizedAdminsForApproval({
          eventKey: `registration:${spNumber}:${createdAccountId}`,
          eventType: "REGISTRATION_APPROVAL",
          approvalRequestId: spNumber,
          title: "New Employee Registration Approval",
          body: `${masterEmp.fullName} (${spNumber}) submitted a registration request awaiting approval.`,
          targetSubSection: "REGISTRATION",
        });
      }

      return NextResponse.json({
        success: true,
        accountStatus: approvalState.accountStatus,
        employeeName: masterEmp.fullName,
        spNumber,
        message: `Registration submitted for ${masterEmp.fullName} (${spNumber}). Pending Administrator approval.`,
      });
    }

    if (action === "EMPLOYEE_LOGIN") {
      const spNumber = String(body.spNumber || "").trim().toUpperCase();
      const password = String(body.password || "");

      if (!spNumber || !password) {
        return NextResponse.json(
          { error: "SP Number and Password are required." },
          { status: 400 }
        );
      }

      // Parallelize user_accounts and lean employees lookup (omits multi-MB profile_photo_url)
      const [[account], [emp]] = await Promise.all([
        db
          .select({
            id: userAccounts.id,
            passwordHash: userAccounts.passwordHash,
            accountStatus: userAccounts.accountStatus,
          })
          .from(userAccounts)
          .where(eq(userAccounts.spNumber, spNumber)),
        db
          .select({
            id: employees.id,
            fullName: employees.fullName,
            isMasterActive: employees.isMasterActive,
          })
          .from(employees)
          .where(eq(employees.spNumber, spNumber)),
      ]);

      if (!account || !verifyPassword(password, account.passwordHash)) {
        return NextResponse.json(
          { error: "Invalid SP Number or Password." },
          { status: 401 }
        );
      }

      const loginAccess = evaluateEmployeeAccountAccess({
        isMasterActive: emp?.isMasterActive,
        accountStatus: account.accountStatus,
      });

      if (!emp || !loginAccess.allowed) {
        return NextResponse.json(
          { error: loginAccess.error },
          { status: loginAccess.status }
        );
      }

      await db
        .update(userAccounts)
        .set({ lastLoginAt: nowIst.isoIst, updatedAt: new Date() })
        .where(eq(userAccounts.id, account.id));

      const token = signSessionToken({
        role: "EMPLOYEE",
        identifier: spNumber,
        name: emp.fullName,
      });

      const res = NextResponse.json({
        success: true,
        role: "EMPLOYEE",
        spNumber,
        fullName: emp.fullName,
      });

      res.cookies.set(SESSION_COOKIE, token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        path: "/",
        sameSite: "lax",
        maxAge: 60 * 60 * 24 * 5,
      });

      return res;
    }

    if (action === "ADMIN_LOGIN") {
      const username = String(body.username || "").trim().toUpperCase();
      const password = String(body.password || "");

      if (!username || !password) {
        return NextResponse.json(
          { error: "Admin username and password are required." },
          { status: 400 }
        );
      }

      const [admin] = await db
        .select({
          id: adminUsers.id,
          username: adminUsers.username,
          fullName: adminUsers.fullName,
          passwordHash: adminUsers.passwordHash,
        })
        .from(adminUsers)
        .where(eq(adminUsers.username, username));

      if (!admin || !verifyPassword(password, admin.passwordHash)) {
        return NextResponse.json(
          { error: "Invalid administrator credentials." },
          { status: 401 }
        );
      }

      const adminActiveState = await findAdminAccountByUsername(admin.username);
      if (adminActiveState && !adminActiveState.isActive) {
        return NextResponse.json(
          { error: "This administrator account is disabled." },
          { status: 403 }
        );
      }

      // Parallelize 3 independent post-verification DB operations (saves 2 sequential round-trips)
      const [, , { linkedEmployee, linkedSpNumber }] = await Promise.all([
        db
          .update(adminUsers)
          .set({ lastLoginAt: nowIst.isoIst })
          .where(eq(adminUsers.id, admin.id)),
        db.insert(auditLogs).values({
          actorRole: "ADMIN",
          actorIdentifier: admin.username,
          actionType: "ADMIN_LOGIN_SUCCESS",
          targetEntity: "admin_users",
          targetIdentifier: admin.username,
          timestampIst: nowIst.isoIst,
        }),
        resolveAdminEmployee(admin.username),
      ]);

      const token = signSessionToken({
        role: "ADMIN",
        identifier: admin.username,
        name: admin.fullName,
      });

      const res = NextResponse.json({
        success: true,
        role: "ADMIN",
        username: admin.username,
        fullName: admin.fullName,
        linkedSpNumber,
        linkedEmployee,
      });

      res.cookies.set(SESSION_COOKIE, token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        path: "/",
        sameSite: "lax",
        maxAge: 60 * 60 * 24 * 5,
      });

      return res;
    }

    if (action === "FORGOT_PASSWORD") {
      const spNumber = String(body.spNumber || "").trim().toUpperCase();
      const phoneNumber = String(body.phoneNumber || "").replace(/[^\d]/g, "");
      const newPassword = String(body.newPassword || "");

      if (!spNumber || !phoneNumber || newPassword.length < 6) {
        return NextResponse.json(
          {
            error:
              "Provide your SP Number, registered Phone Number, and a new password (min 6 chars).",
          },
          { status: 400 }
        );
      }

      const [[account], [emp]] = await Promise.all([
        db
          .select({
            id: userAccounts.id,
            phoneNumber: userAccounts.phoneNumber,
            accountStatus: userAccounts.accountStatus,
          })
          .from(userAccounts)
          .where(eq(userAccounts.spNumber, spNumber)),
        db
          .select({ isMasterActive: employees.isMasterActive })
          .from(employees)
          .where(eq(employees.spNumber, spNumber)),
      ]);

      if (!account || account.phoneNumber !== phoneNumber) {
        return NextResponse.json(
          {
            error:
              "Verification failed: SP Number and registered phone number do not match.",
          },
          { status: 400 }
        );
      }

      const resetAccess = evaluateEmployeeAccountAccess({
        isMasterActive: emp?.isMasterActive,
        accountStatus: account.accountStatus,
      });

      if (!resetAccess.allowed) {
        return NextResponse.json(
          { error: resetAccess.error },
          { status: resetAccess.status }
        );
      }

      await Promise.all([
        db
          .update(userAccounts)
          .set({
            passwordHash: hashPassword(newPassword),
            updatedAt: new Date(),
          })
          .where(eq(userAccounts.id, account.id)),
        db.insert(auditLogs).values({
          actorRole: "EMPLOYEE",
          actorIdentifier: spNumber,
          actionType: "SELF_PASSWORD_RESET",
          targetEntity: "user_accounts",
          targetIdentifier: spNumber,
          timestampIst: nowIst.isoIst,
        }),
      ]);

      return NextResponse.json({
        success: true,
        message: "Password updated successfully. You may now sign in.",
      });
    }

    if (action === "UPDATE_PROFILE_PHOTO") {
      const token = req.cookies.get(SESSION_COOKIE)?.value;
      const session = verifySessionToken(token);
      if (!session) {
        return NextResponse.json(
          { error: "Unauthorized: Sign in to update profile photograph." },
          { status: 401 }
        );
      }

      let targetSp = session.identifier;
      if (session.role === "ADMIN") {
        const requestedSp = String(body.spNumber || "").trim().toUpperCase();
        if (requestedSp) {
          targetSp = requestedSp;
        } else {
          const { linkedSpNumber } = await resolveAdminEmployee(
            session.identifier
          );
          targetSp = linkedSpNumber || "";
        }
      }

      const profilePhotoUrl = String(body.profilePhotoUrl || "");
      if (!targetSp || !profilePhotoUrl) {
        return NextResponse.json(
          { error: "Target employee and photograph data are required." },
          { status: 400 }
        );
      }
      if (
        !isValidImageDataUrl(profilePhotoUrl, [
          "png",
          "jpeg",
          "jpg",
          "webp",
          "gif",
        ])
      ) {
        return NextResponse.json(
          { error: "Photograph must be PNG, JPG, WEBP, or GIF." },
          { status: 400 }
        );
      }
      if (profilePhotoUrl.length > 7_500_000) {
        return NextResponse.json(
          { error: "Photograph exceeds maximum 5 MB limit." },
          { status: 400 }
        );
      }

      const [emp] = await db
        .select()
        .from(employees)
        .where(eq(employees.spNumber, targetSp));

      if (!emp || !emp.isMasterActive) {
        return NextResponse.json(
          { error: "Active employee record not found." },
          { status: 404 }
        );
      }

      if (session.role === "EMPLOYEE") {
        const [empAcc] = await db
          .select({ accountStatus: userAccounts.accountStatus })
          .from(userAccounts)
          .where(eq(userAccounts.spNumber, targetSp));
        const access = evaluateEmployeeAccountAccess({
          isMasterActive: emp.isMasterActive,
          accountStatus: empAcc?.accountStatus,
        });
        if (!access.allowed) {
          return NextResponse.json(
            { error: access.error },
            { status: access.status }
          );
        }
      }

      await uploadPrivateImageIfConfigured({
        bucket: "profile-photos",
        path: `${targetSp}/avatar.png`,
        dataUrl: profilePhotoUrl,
      });

      // STRICT IMAGE SEPARATION: Profile Photo (DP) updates ONLY
      // `employees.profile_photo_url` and NEVER modifies `face_profiles`.
      await db.transaction(async (tx) => {
        await tx
          .update(employees)
          .set({ profilePhotoUrl, updatedAt: new Date() })
          .where(eq(employees.id, emp.id));

        await tx.insert(auditLogs).values({
          actorRole: session.role,
          actorIdentifier: session.identifier,
          actionType: "UPDATE_PROFILE_PHOTO",
          targetEntity: "employees",
          targetIdentifier: targetSp,
          timestampIst: nowIst.isoIst,
        });
      });

      return NextResponse.json({
        success: true,
        message: "Profile photograph updated successfully.",
      });
    }

    if (action === "DELETE_PROFILE_PHOTO") {
      const token = req.cookies.get(SESSION_COOKIE)?.value;
      const session = verifySessionToken(token);
      if (!session) {
        return NextResponse.json(
          { error: "Unauthorized: Sign in to remove profile photograph." },
          { status: 401 }
        );
      }

      let targetSp = session.identifier;
      if (session.role === "ADMIN") {
        const requestedSp = String(body.spNumber || "").trim().toUpperCase();
        if (requestedSp) {
          targetSp = requestedSp;
        } else {
          const { linkedSpNumber } = await resolveAdminEmployee(
            session.identifier
          );
          targetSp = linkedSpNumber || "";
        }
      }

      if (!targetSp) {
        return NextResponse.json(
          { error: "Target employee is required." },
          { status: 400 }
        );
      }

      const [emp] = await db
        .select()
        .from(employees)
        .where(eq(employees.spNumber, targetSp));

      if (!emp || !emp.isMasterActive) {
        return NextResponse.json(
          { error: "Active employee record not found." },
          { status: 404 }
        );
      }

      if (session.role === "EMPLOYEE") {
        const [empAcc] = await db
          .select({ accountStatus: userAccounts.accountStatus })
          .from(userAccounts)
          .where(eq(userAccounts.spNumber, targetSp));
        const access = evaluateEmployeeAccountAccess({
          isMasterActive: emp.isMasterActive,
          accountStatus: empAcc?.accountStatus,
        });
        if (!access.allowed) {
          return NextResponse.json(
            { error: access.error },
            { status: access.status }
          );
        }
      }

      // STRICT IMAGE SEPARATION: Removing DP clears ONLY `employees.profile_photo_url`
      // and NEVER alters or deletes `face_profiles` biometric recognition data.
      await db.transaction(async (tx) => {
        await tx
          .update(employees)
          .set({ profilePhotoUrl: null, updatedAt: new Date() })
          .where(eq(employees.id, emp.id));

        await tx.insert(auditLogs).values({
          actorRole: session.role,
          actorIdentifier: session.identifier,
          actionType: "DELETE_PROFILE_PHOTO",
          targetEntity: "employees",
          targetIdentifier: targetSp,
          timestampIst: nowIst.isoIst,
        });
      });

      return NextResponse.json({
        success: true,
        message: "Profile photograph removed. Biometric face recognition remains active.",
      });
    }

    if (action === "UPDATE_PROFILE") {
      const token = req.cookies.get(SESSION_COOKIE)?.value;
      const session = verifySessionToken(token);
      if (!session || session.role !== "EMPLOYEE") {
        return NextResponse.json(
          { error: "Unauthorized: Employee session required." },
          { status: 401 }
        );
      }

      const phoneNumber = String(body.phoneNumber || "").replace(/[^\d]/g, "");
      if (!/^\d{10,15}$/.test(phoneNumber)) {
        return NextResponse.json(
          { error: "Phone number must be 10–15 digits." },
          { status: 400 }
        );
      }

      const [emp] = await db
        .select()
        .from(employees)
        .where(eq(employees.spNumber, session.identifier));

      const [empAcc] = await db
        .select({ accountStatus: userAccounts.accountStatus })
        .from(userAccounts)
        .where(eq(userAccounts.spNumber, session.identifier));

      const profileAccess = evaluateEmployeeAccountAccess({
        isMasterActive: emp?.isMasterActive,
        accountStatus: empAcc?.accountStatus,
      });

      if (!emp || !profileAccess.allowed) {
        return NextResponse.json(
          { error: profileAccess.error || "Active employee record not found." },
          { status: emp ? profileAccess.status : 404 }
        );
      }

      await db.transaction(async (tx) => {
        await tx
          .update(employees)
          .set({ phoneNumber, updatedAt: new Date() })
          .where(eq(employees.id, emp.id));

        await tx
          .update(userAccounts)
          .set({ phoneNumber, updatedAt: new Date() })
          .where(eq(userAccounts.spNumber, session.identifier));

        await tx.insert(auditLogs).values({
          actorRole: "EMPLOYEE",
          actorIdentifier: session.identifier,
          actionType: "UPDATE_SELF_PHONE",
          targetEntity: "employees",
          targetIdentifier: session.identifier,
          beforeSnapshot: JSON.stringify({ phoneNumber: emp.phoneNumber }),
          afterSnapshot: JSON.stringify({ phoneNumber }),
          timestampIst: nowIst.isoIst,
        });
      });

      return NextResponse.json({
        success: true,
        message: "Phone number updated successfully.",
      });
    }

    return NextResponse.json({ error: "Unsupported action." }, { status: 400 });
  } catch (error) {
    console.error("[Auth POST] Error:", error);
    return NextResponse.json(
      { error: "Authentication service error." },
      { status: 500 }
    );
  }
}
