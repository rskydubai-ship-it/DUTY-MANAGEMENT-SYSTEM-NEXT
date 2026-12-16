import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { auditLogs, employees, safetyPasses } from "@/db/schema";
import { getNowIST, SESSION_COOKIE, verifySessionToken } from "@/lib/duty-utils";
import {
  buildSafeSafetyPassDbError,
  hasSafetyPassManagement0012Schema,
  hasSafetyPassStorageSchema,
} from "@/lib/safety-pass-db";
import { resolveSafetyPassExpiryAlertsForEmployee } from "@/lib/safety-pass-expiry-service";
import {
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

const MAX_FILES_PER_BATCH = 10;

function verifyAdminRequest(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const session = verifySessionToken(token);
  return session?.role === "ADMIN" ? session : null;
}

export interface BulkUploadItemOutcome {
  entryKey: string;
  fileName: string;
  spNumber: string;
  employeeName?: string;
  status: "UPLOADED" | "REPLACED" | "SKIPPED" | "FAILED";
  error?: string;
}

export async function POST(req: NextRequest) {
  try {
    const adminSession = verifyAdminRequest(req);
    if (!adminSession) {
      return NextResponse.json(
        { error: "Unauthorized: Administrator session required." },
        { status: 401 }
      );
    }

    const [migration0007Applied, migration0012Applied] = await Promise.all([
      hasSafetyPassStorageSchema(),
      hasSafetyPassManagement0012Schema(),
    ]);
    if (!migration0007Applied) {
      return NextResponse.json(
        {
          error:
            "Database migration 0007 (drizzle/0007_bulk_safety_pass_storage.sql) has not been applied to this environment's database yet. Apply migration 0007 before running Bulk Safety Pass Upload.",
          errorCode: "MIGRATION_0007_REQUIRED",
        },
        { status: 503, headers: { "Cache-Control": "no-store" } }
      );
    }

    if (!isSupabaseStorageConfigured()) {
      return NextResponse.json(
        {
          error:
            "Private Supabase Storage is not configured. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on the server before uploading Safety Passes.",
          errorCode: "STORAGE_NOT_CONFIGURED",
        },
        { status: 503, headers: { "Cache-Control": "no-store" } }
      );
    }

    const formData = await req.formData();
    const allowOverwrite =
      String(formData.get("allowOverwrite") || "false").toLowerCase() === "true";
    const expiryDate =
      String(formData.get("expiryDate") || "2028-12-31").trim() || "2028-12-31";
    const hazardClearanceLevel =
      String(
        formData.get("hazardClearanceLevel") || "LEVEL-4 PLANT SAFETY CLEARANCE"
      ).trim() || "LEVEL-4 PLANT SAFETY CLEARANCE";
    const batchLabel = String(formData.get("batchLabel") || "Bulk ZIP Upload").slice(
      0,
      160
    );

    const files = formData
      .getAll("files")
      .filter((entry): entry is File => entry instanceof File);
    const entryKeys = formData.getAll("entryKeys").map((v) => String(v || ""));

    if (files.length === 0) {
      return NextResponse.json(
        { error: "No Safety Pass image files were received in this batch." },
        { status: 400 }
      );
    }

    if (files.length > MAX_FILES_PER_BATCH) {
      return NextResponse.json(
        {
          error: `Batch exceeds ${MAX_FILES_PER_BATCH} files per request. Split into smaller batches.`,
        },
        { status: 400 }
      );
    }

    // Pre-parse filenames and detect intra-batch duplicates
    const parsedEntries = files.map((file, idx) => {
      const entryKey = entryKeys[idx] || file.name;
      const inspection = inspectSafetyPassFilename(file.name);
      return { file, entryKey, inspection };
    });

    const spCountInBatch = new Map<string, number>();
    for (const entry of parsedEntries) {
      if (entry.inspection.status === "VALID_FILENAME" && entry.inspection.spNumber) {
        spCountInBatch.set(
          entry.inspection.spNumber,
          (spCountInBatch.get(entry.inspection.spNumber) || 0) + 1
        );
      }
    }

    const candidateSps = Array.from(
      new Set(
        parsedEntries
          .filter(
            (e) =>
              e.inspection.status === "VALID_FILENAME" &&
              e.inspection.spNumber &&
              (spCountInBatch.get(e.inspection.spNumber) || 0) === 1
          )
          .map((e) => e.inspection.spNumber!)
      )
    );

    const empBySp = new Map<
      string,
      { id: number; spNumber: string; fullName: string }
    >();
    const existingPassBySp = new Map<
      string,
      {
        id: number;
        spNumber: string;
        storageBucket: string | null;
        storagePath: string | null;
        originalFilename: string | null;
        expiryDate: string | null;
        uploadedVia: string | null;
        passImageData: string;
      }
    >();

    if (candidateSps.length > 0) {
      const spArrayLiteral = `{${candidateSps
        .map((s) => `"${s.replace(/["\\]/g, "")}"`)
        .join(",")}}`;

      const [empRows, passRows] = await Promise.all([
        db
          .select({
            id: employees.id,
            spNumber: employees.spNumber,
            fullName: employees.fullName,
          })
          .from(employees)
          .where(sql`UPPER(${employees.spNumber}) = ANY(${spArrayLiteral}::text[])`),
        db
          .select({
            id: safetyPasses.id,
            spNumber: safetyPasses.spNumber,
            storageBucket: safetyPasses.storageBucket,
            storagePath: safetyPasses.storagePath,
            originalFilename: safetyPasses.originalFilename,
            expiryDate: safetyPasses.expiryDate,
            uploadedVia: safetyPasses.uploadedVia,
            passImageData: safetyPasses.passImageData,
          })
          .from(safetyPasses)
          .where(
            sql`UPPER(${safetyPasses.spNumber}) = ANY(${spArrayLiteral}::text[])`
          ),
      ]);

      for (const emp of empRows) {
        empBySp.set(emp.spNumber.trim().toUpperCase(), emp);
      }
      for (const pass of passRows) {
        existingPassBySp.set(pass.spNumber.trim().toUpperCase(), pass);
      }
    }

    const nowIst = getNowIST();
    const adminUsername = adminSession.identifier;
    const results: BulkUploadItemOutcome[] = [];

    for (const { file, entryKey, inspection } of parsedEntries) {
      if (
        inspection.status !== "VALID_FILENAME" ||
        !inspection.spNumber ||
        !inspection.expiryDate ||
        !inspection.formatType
      ) {
        results.push({
          entryKey,
          fileName: file.name,
          spNumber: inspection.spNumber || "",
          status: "FAILED",
          error:
            inspection.reason ||
            "Invalid Safety Pass filename or missing/invalid expiry date.",
        });
        continue;
      }

      const spKey = inspection.spNumber;
      const parsedExpiryDate = inspection.expiryDate;
      const parsedExpirySource = inspection.formatType;

      if ((spCountInBatch.get(spKey) || 0) > 1) {
        results.push({
          entryKey,
          fileName: file.name,
          spNumber: spKey,
          status: "FAILED",
          error: `Duplicate SP Number ${spKey} inside upload batch.`,
        });
        continue;
      }

      const emp = empBySp.get(spKey);
      if (!emp) {
        results.push({
          entryKey,
          fileName: file.name,
          spNumber: spKey,
          status: "FAILED",
          error: `Unmatched SP Number: no employee record found for ${spKey}.`,
        });
        continue;
      }

      if (file.size <= 0 || file.size > SAFETY_PASS_MAX_BYTES) {
        results.push({
          entryKey,
          fileName: file.name,
          spNumber: emp.spNumber,
          employeeName: emp.fullName,
          status: "FAILED",
          error: "File size must be between 1 byte and 5 MB.",
        });
        continue;
      }

      const existingPass = existingPassBySp.get(spKey);
      const hasExistingRealPass = isRealUploadedSafetyPass(existingPass);

      if (hasExistingRealPass && !allowOverwrite) {
        results.push({
          entryKey,
          fileName: file.name,
          spNumber: emp.spNumber,
          employeeName: emp.fullName,
          status: "SKIPPED",
          error: "Existing Safety Pass preserved (replacement not confirmed).",
        });
        continue;
      }

      // Server-side authoritative binary signature, structure & extension-match validation
      const arrayBuffer = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);
      const imgCheck = validateSafetyPassImageBytes(bytes, inspection.extension);

      if (!imgCheck.valid || !imgCheck.mimeType || !imgCheck.ext) {
        results.push({
          entryKey,
          fileName: file.name,
          spNumber: emp.spNumber,
          employeeName: emp.fullName,
          status: "FAILED",
          error: imgCheck.error || "Invalid JPG/PNG binary signature.",
        });
        continue;
      }

      // STEP 1: Upload to a NEW versioned path in private Storage.
      // Old Storage object remains 100% intact if upload or DB commit fails!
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

        // STEP 2: Atomic DB upsert + audit log (updates parsed expiry date & preserves pre-0012 safety)
        await db.transaction(async (tx) => {
          if (migration0012Applied) {
            await tx
              .insert(safetyPasses)
              .values({
                spNumber: emp.spNumber,
                employeeId: emp.id,
                passNumber: `SP-PASS-${emp.spNumber.slice(-4)}`,
                issueDate: nowIst.dateStr,
                expiryDate: parsedExpiryDate,
                expiryDateVerified: true,
                expirySource: parsedExpirySource,
                uploadedAtIst: nowIst.isoIst,
                hazardClearanceLevel,
                passImageData: `storage://${uploaded!.bucket}/${uploaded!.path}`,
                storageBucket: uploaded!.bucket,
                storagePath: uploaded!.path,
                mimeType: uploaded!.mimeType,
                fileSizeBytes: uploaded!.sizeBytes,
                originalFilename: file.name.slice(0, 200),
                uploadedVia: "BULK_ZIP",
                issuedByAdmin: adminUsername,
                isActive: true,
              })
              .onConflictDoUpdate({
                target: safetyPasses.spNumber,
                set: {
                  employeeId: emp.id,
                  issueDate: nowIst.dateStr,
                  expiryDate: parsedExpiryDate,
                  expiryDateVerified: true,
                  expirySource: parsedExpirySource,
                  uploadedAtIst: nowIst.isoIst,
                  passImageData: `storage://${uploaded!.bucket}/${uploaded!.path}`,
                  storageBucket: uploaded!.bucket,
                  storagePath: uploaded!.path,
                  mimeType: uploaded!.mimeType,
                  fileSizeBytes: uploaded!.sizeBytes,
                  originalFilename: file.name.slice(0, 200),
                  uploadedVia: "BULK_ZIP",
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
                ${emp.spNumber}, ${emp.id}, ${`SP-PASS-${emp.spNumber.slice(-4)}`},
                ${nowIst.dateStr}, ${parsedExpiryDate || expiryDate},
                ${hazardClearanceLevel},
                ${`storage://${uploaded!.bucket}/${uploaded!.path}`},
                ${uploaded!.bucket}, ${uploaded!.path},
                ${uploaded!.mimeType}, ${uploaded!.sizeBytes},
                ${file.name.slice(0, 200)}, ${"BULK_ZIP"},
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
              ? "SAFETY_PASS_BULK_REPLACED"
              : "SAFETY_PASS_BULK_UPLOADED",
            targetEntity: "safety_passes",
            targetIdentifier: emp.spNumber,
            beforeSnapshot: existingPass
              ? JSON.stringify({
                  storagePath: existingPass.storagePath,
                  originalFilename: existingPass.originalFilename,
                  expiryDate: existingPass.expiryDate,
                  uploadedVia: existingPass.uploadedVia,
                })
              : null,
            afterSnapshot: JSON.stringify({
              batchLabel,
              storageBucket: uploaded!.bucket,
              storagePath: uploaded!.path,
              mimeType: uploaded!.mimeType,
              fileSizeBytes: uploaded!.sizeBytes,
              originalFilename: file.name.slice(0, 200),
              expiryDate: parsedExpiryDate,
              expirySource: parsedExpirySource,
              uploadedAtIst: nowIst.isoIst,
            }),
            timestampIst: nowIst.isoIst,
          });
        });

        // Auto-resolve active expiry alert if the newly uploaded pass is valid today or later
        if (parsedExpiryDate >= nowIst.dateStr) {
          await resolveSafetyPassExpiryAlertsForEmployee({
            spNumber: emp.spNumber,
            resolvedBy: adminUsername,
          }).catch(() => {});
        }

        // STEP 3: ONLY AFTER DB commit succeeds, clean up the replaced old object
        if (
          existingPass?.storagePath &&
          existingPass.storagePath !== uploaded.path
        ) {
          await deleteSafetyPassFromPrivateStorage(
            existingPass.storagePath,
            existingPass.storageBucket || SAFETY_PASS_BUCKET
          );
        }

        results.push({
          entryKey,
          fileName: file.name,
          spNumber: emp.spNumber,
          employeeName: emp.fullName,
          status: hasExistingRealPass ? "REPLACED" : "UPLOADED",
        });
      } catch (err) {
        // ROLLBACK: Delete only the newly uploaded orphan file; old image & DB row stay untouched!
        if (uploaded?.path) {
          await deleteSafetyPassFromPrivateStorage(
            uploaded.path,
            uploaded.bucket
          );
        }

        const msg =
          err instanceof Error ? err.message : "Failed to save Safety Pass.";
        results.push({
          entryKey,
          fileName: file.name,
          spNumber: emp.spNumber,
          employeeName: emp.fullName,
          status: "FAILED",
          error: msg,
        });
      }
    }

    const summary = {
      uploaded: results.filter((r) => r.status === "UPLOADED").length,
      replaced: results.filter((r) => r.status === "REPLACED").length,
      skipped: results.filter((r) => r.status === "SKIPPED").length,
      failed: results.filter((r) => r.status === "FAILED").length,
    };

    return NextResponse.json(
      { results, summary },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[Admin Bulk Safety Pass Upload] Error:", error);
    const safeErr = buildSafeSafetyPassDbError(
      error,
      "Failed to process Safety Pass upload batch."
    );
    return NextResponse.json(
      { error: safeErr.message, errorCode: safeErr.code },
      { status: safeErr.status, headers: { "Cache-Control": "no-store" } }
    );
  }
}
