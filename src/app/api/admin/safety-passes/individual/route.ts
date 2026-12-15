import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { auditLogs, employees, safetyPasses } from "@/db/schema";
import { getNowIST, SESSION_COOKIE, verifySessionToken } from "@/lib/duty-utils";
import {
  buildSafeSafetyPassDbError,
  hasSafetyPassManagement0012Schema,
  hasSafetyPassStorageSchema,
  selectSafetyPassBySp,
} from "@/lib/safety-pass-db";
import { resolveSafetyPassExpiryAlertsForEmployee } from "@/lib/safety-pass-expiry-service";
import {
  formatIsoDateToDDMMYYYY,
  inspectSafetyPassFilename,
  isRealUploadedSafetyPass,
  SAFETY_PASS_MAX_BYTES,
  validateSafetyPassImageBytes,
} from "@/lib/safety-pass-validation";
import {
  deleteSafetyPassFromPrivateStorage,
  isSupabaseStorageConfigured,
  SAFETY_PASS_BUCKET,
  uploadSafetyPassToPrivateStorage,
} from "@/lib/supabase";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

function verifyAdminRequest(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const session = verifySessionToken(token);
  if (!session) return { ok: false as const, status: 401 };
  if (session.role !== "ADMIN") return { ok: false as const, status: 403 };
  return { ok: true as const, session };
}

export async function POST(req: NextRequest) {
  try {
    const auth = verifyAdminRequest(req);
    if (!auth.ok) {
      return NextResponse.json(
        {
          error:
            auth.status === 401
              ? "Unauthorized: Administrator session required."
              : "Forbidden: Administrator privileges required.",
        },
        { status: auth.status, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const [has0007, has0012] = await Promise.all([
      hasSafetyPassStorageSchema(),
      hasSafetyPassManagement0012Schema(),
    ]);

    if (!has0007) {
      return NextResponse.json(
        {
          error:
            "Database migration 0007 (drizzle/0007_bulk_safety_pass_storage.sql) has not been applied yet.",
          errorCode: "MIGRATION_0007_REQUIRED",
        },
        { status: 503, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    if (!isSupabaseStorageConfigured()) {
      return NextResponse.json(
        {
          error:
            "Private Supabase Storage is not configured. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY before uploading Safety Passes.",
          errorCode: "STORAGE_NOT_CONFIGURED",
        },
        { status: 503, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      return NextResponse.json(
        { error: "Invalid multipart form data." },
        { status: 400, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const targetSp = String(formData.get("spNumber") || "")
      .trim()
      .toUpperCase();
    const modeRaw = String(formData.get("mode") || "VALIDATE")
      .trim()
      .toUpperCase();
    const mode = modeRaw === "COMMIT" ? "COMMIT" : "VALIDATE";
    const confirmReplace =
      String(formData.get("confirmReplace") || "false")
        .trim()
        .toLowerCase() === "true";

    const fileEntry = formData.get("file");
    if (!targetSp) {
      return NextResponse.json(
        { error: "Target employee SP Number is required." },
        { status: 400, headers: { "Cache-Control": "private, no-store" } }
      );
    }
    if (!fileEntry || typeof fileEntry === "string") {
      return NextResponse.json(
        { error: "Please select a Safety Pass JPG, JPEG, or PNG image file." },
        { status: 400, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    // 1. Validate filename format, SP Number, and expiry date
    const inspection = inspectSafetyPassFilename(fileEntry.name);
    if (
      inspection.status !== "VALID_FILENAME" ||
      !inspection.spNumber ||
      !inspection.expiryDate ||
      !inspection.expiryDateDisplay
    ) {
      return NextResponse.json(
        {
          valid: false,
          error:
            inspection.reason ||
            "Invalid Safety Pass filename. Use SP_<SP_NUMBER>_VALID_DD_MM_YYYY.jpg (or legacy <SP_NUMBER>_GP_Valid_DD_MM_YYYY.png).",
          status: inspection.status,
          fileName: fileEntry.name,
        },
        { status: 400, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    // Enforce exact SP match between target employee and filename SP Number
    if (inspection.spNumber !== targetSp) {
      return NextResponse.json(
        {
          valid: false,
          error: `Filename SP Number (${inspection.spNumber}) does not match selected employee SP Number (${targetSp}).`,
          fileName: fileEntry.name,
          parsedSpNumber: inspection.spNumber,
          expectedSpNumber: targetSp,
        },
        { status: 400, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    // 2. Validate size & actual binary image bytes matching extension
    if (fileEntry.size <= 0 || fileEntry.size > SAFETY_PASS_MAX_BYTES) {
      return NextResponse.json(
        {
          valid: false,
          error: "Safety Pass image must be between 1 byte and 5 MB.",
        },
        { status: 400, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const bytes = new Uint8Array(await fileEntry.arrayBuffer());
    const imgCheck = validateSafetyPassImageBytes(bytes, inspection.extension);
    if (!imgCheck.valid || !imgCheck.mimeType || !imgCheck.ext) {
      return NextResponse.json(
        {
          valid: false,
          error:
            imgCheck.error ||
            "Corrupted or unsupported image content. File must be a valid JPG/JPEG or PNG.",
        },
        { status: 400, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    // 3. Look up target employee and existing Safety Pass
    const [[emp], existingPass] = await Promise.all([
      db
        .select({
          id: employees.id,
          spNumber: employees.spNumber,
          fullName: employees.fullName,
          department: employees.department,
          isMasterActive: employees.isMasterActive,
        })
        .from(employees)
        .where(sql`UPPER(${employees.spNumber}) = ${targetSp}`)
        .limit(1),
      selectSafetyPassBySp(targetSp),
    ]);

    if (!emp) {
      return NextResponse.json(
        {
          valid: false,
          error: `No employee found in database with SP Number ${targetSp}.`,
        },
        { status: 404, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const hasExistingRealPass =
      Boolean(existingPass?.isActive) && isRealUploadedSafetyPass(existingPass);

    const previousPassInfo = hasExistingRealPass
      ? {
          originalFilename: existingPass?.originalFilename || null,
          expiryDate: existingPass?.expiryDateVerified
            ? existingPass.expiryDate
            : null,
          expiryDateDisplay: existingPass?.expiryDateVerified
            ? formatIsoDateToDDMMYYYY(existingPass.expiryDate)
            : null,
          expiryDateVerified: Boolean(existingPass?.expiryDateVerified),
          uploadedAtIst: existingPass?.uploadedAtIst || null,
          issuedByAdmin: existingPass?.issuedByAdmin || null,
        }
      : null;

    if (mode === "VALIDATE") {
      return NextResponse.json(
        {
          valid: true,
          mode: "VALIDATE",
          employee: {
            id: emp.id,
            spNumber: emp.spNumber,
            fullName: emp.fullName,
            department: emp.department,
          },
          parsed: {
            fileName: inspection.fileName,
            spNumber: inspection.spNumber,
            expiryDate: inspection.expiryDate,
            expiryDateDisplay: inspection.expiryDateDisplay,
            formatType: inspection.formatType,
            mimeType: imgCheck.mimeType,
            sizeBytes: imgCheck.sizeBytes,
            width: imgCheck.width,
            height: imgCheck.height,
          },
          willReplaceExisting: hasExistingRealPass,
          previousPass: previousPassInfo,
        },
        { headers: { "Cache-Control": "private, no-store" } }
      );
    }

    // COMMIT mode: require explicit confirmation when replacing an existing valid Safety Pass
    if (hasExistingRealPass && !confirmReplace) {
      return NextResponse.json(
        {
          error: `Employee ${emp.fullName} (${emp.spNumber}) already has an active Safety Pass. Confirm replacement before overwriting.`,
          requiresReplaceConfirmation: true,
          previousPass: previousPassInfo,
          newPass: {
            fileName: inspection.fileName,
            expiryDate: inspection.expiryDate,
            expiryDateDisplay: inspection.expiryDateDisplay,
          },
        },
        { status: 409, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const nowIst = getNowIST();
    const adminUsername = auth.session.identifier;
    const expirySource = inspection.formatType || "FILENAME_STANDARD";

    // STEP 1: Upload new image to a NEW versioned path in private Storage first
    // (Old image remains 100% intact if upload or DB commit fails!)
    let uploaded: Awaited<
      ReturnType<typeof uploadSafetyPassToPrivateStorage>
    > | null = null;

    try {
      uploaded = await uploadSafetyPassToPrivateStorage({
        spNumber: emp.spNumber,
        bytes,
        mimeType: imgCheck.mimeType,
        ext: imgCheck.ext,
      });

      // STEP 2: Atomic DB upsert + audit log (handles both 0012 and pre-0012 safely)
      await db.transaction(async (tx) => {
        if (has0012) {
          await tx
            .insert(safetyPasses)
            .values({
              spNumber: emp.spNumber,
              employeeId: emp.id,
              passNumber:
                existingPass?.passNumber ||
                `SP-PASS-${emp.spNumber.slice(-4)}`,
              issueDate: nowIst.dateStr,
              expiryDate: inspection.expiryDate!,
              expiryDateVerified: true,
              expirySource,
              uploadedAtIst: nowIst.isoIst,
              hazardClearanceLevel:
                existingPass?.hazardClearanceLevel ||
                "LEVEL-4 PLANT SAFETY CLEARANCE",
              passImageData: `storage://${uploaded!.bucket}/${uploaded!.path}`,
              storageBucket: uploaded!.bucket,
              storagePath: uploaded!.path,
              mimeType: uploaded!.mimeType,
              fileSizeBytes: uploaded!.sizeBytes,
              originalFilename: inspection.fileName.slice(0, 200),
              uploadedVia: "SINGLE",
              issuedByAdmin: adminUsername,
              isActive: true,
            })
            .onConflictDoUpdate({
              target: safetyPasses.spNumber,
              set: {
                employeeId: emp.id,
                issueDate: nowIst.dateStr,
                expiryDate: inspection.expiryDate!,
                expiryDateVerified: true,
                expirySource,
                uploadedAtIst: nowIst.isoIst,
                passImageData: `storage://${uploaded!.bucket}/${uploaded!.path}`,
                storageBucket: uploaded!.bucket,
                storagePath: uploaded!.path,
                mimeType: uploaded!.mimeType,
                fileSizeBytes: uploaded!.sizeBytes,
                originalFilename: inspection.fileName.slice(0, 200),
                uploadedVia: "SINGLE",
                issuedByAdmin: adminUsername,
                isActive: true,
                updatedAt: new Date(),
              },
            });
        } else {
          await tx.execute(sql`
            INSERT INTO public.safety_passes (
              sp_number, employee_id, pass_number, issue_date, expiry_date,
              hazard_clearance_level, pass_image_data, storage_bucket, storage_path,
              mime_type, file_size_bytes, original_filename, uploaded_via,
              issued_by_admin, is_active
            )
            VALUES (
              ${emp.spNumber}, ${emp.id}, ${existingPass?.passNumber || `SP-PASS-${emp.spNumber.slice(-4)}`},
              ${nowIst.dateStr}, ${inspection.expiryDate!},
              ${existingPass?.hazardClearanceLevel || "LEVEL-4 PLANT SAFETY CLEARANCE"},
              ${`storage://${uploaded!.bucket}/${uploaded!.path}`},
              ${uploaded!.bucket}, ${uploaded!.path},
              ${uploaded!.mimeType}, ${uploaded!.sizeBytes},
              ${inspection.fileName.slice(0, 200)}, ${"SINGLE"},
              ${adminUsername}, ${true}
            )
            ON CONFLICT (sp_number) DO UPDATE SET
              employee_id = EXCLUDED.employee_id,
              issue_date = EXCLUDED.issue_date,
              expiry_date = EXCLUDED.expiry_date,
              pass_image_data = EXCLUDED.pass_image_data,
              storage_bucket = EXCLUDED.storage_bucket,
              storage_path = EXCLUDED.storage_path,
              mime_type = EXCLUDED.mime_type,
              file_size_bytes = EXCLUDED.file_size_bytes,
              original_filename = EXCLUDED.original_filename,
              uploaded_via = EXCLUDED.uploaded_via,
              issued_by_admin = EXCLUDED.issued_by_admin,
              is_active = TRUE,
              updated_at = NOW()
          `);
        }

        await tx.insert(auditLogs).values({
          actorRole: "ADMIN",
          actorIdentifier: adminUsername,
          actionType: hasExistingRealPass
            ? "SAFETY_PASS_INDIVIDUAL_REPLACED"
            : "SAFETY_PASS_INDIVIDUAL_UPLOADED",
          targetEntity: "safety_passes",
          targetIdentifier: emp.spNumber,
          beforeSnapshot: existingPass
            ? JSON.stringify({
                storagePath: existingPass.storagePath,
                originalFilename: existingPass.originalFilename,
                expiryDate: existingPass.expiryDate,
                expiryDateVerified: existingPass.expiryDateVerified,
              })
            : null,
          afterSnapshot: JSON.stringify({
            storageBucket: uploaded!.bucket,
            storagePath: uploaded!.path,
            originalFilename: inspection.fileName.slice(0, 200),
            expiryDate: inspection.expiryDate,
            expirySource,
            uploadedAtIst: nowIst.isoIst,
          }),
          timestampIst: nowIst.isoIst,
        });
      });

      // Resolve any active expired-pass alert if the newly uploaded pass is valid today or later
      if (inspection.expiryDate >= nowIst.dateStr) {
        await resolveSafetyPassExpiryAlertsForEmployee({
          spNumber: emp.spNumber,
          resolvedBy: adminUsername,
        }).catch(() => {});
      }

      // STEP 3: ONLY AFTER DB commit succeeds, remove the superseded old Storage object
      if (
        existingPass?.storagePath &&
        existingPass.storagePath !== uploaded.path
      ) {
        await deleteSafetyPassFromPrivateStorage(
          existingPass.storagePath,
          existingPass.storageBucket || SAFETY_PASS_BUCKET
        );
      }

      const message = hasExistingRealPass
        ? "Safety Pass replaced successfully."
        : "Safety Pass uploaded successfully.";

      return NextResponse.json(
        {
          ok: true,
          isReplacement: hasExistingRealPass,
          message,
          employee: {
            id: emp.id,
            spNumber: emp.spNumber,
            fullName: emp.fullName,
          },
          safetyPass: {
            originalFilename: inspection.fileName,
            expiryDate: inspection.expiryDate,
            expiryDateDisplay: inspection.expiryDateDisplay,
            expirySource,
            uploadedAtIst: nowIst.isoIst,
            issuedByAdmin: adminUsername,
            storagePath: uploaded.path,
          },
          previousPass: previousPassInfo,
        },
        { headers: { "Cache-Control": "private, no-store" } }
      );
    } catch (err) {
      // ROLLBACK: Remove only the newly uploaded orphan file; old image & expiry remain untouched
      if (uploaded?.path) {
        await deleteSafetyPassFromPrivateStorage(uploaded.path, uploaded.bucket);
      }
      throw err;
    }
  } catch (error) {
    console.error("[Admin Individual Safety Pass Upload] Error:", error);
    const safeErr = buildSafeSafetyPassDbError(
      error,
      "Failed to upload Safety Pass. Any previous valid Safety Pass remains unchanged."
    );
    return NextResponse.json(
      { error: safeErr.message, errorCode: safeErr.code },
      { status: safeErr.status, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}
