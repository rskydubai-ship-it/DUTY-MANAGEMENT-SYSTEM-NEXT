import { handleSchedule } from "@vercel/schedules";
import { processOverdueAutoPunchOuts } from "@/lib/auto-punch-out";
import { processExpiredSafetyPassAlertsAndNotify } from "@/lib/safety-pass-expiry-service";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

/**
 * Private Vercel Scheduled Function (`schedule/v1beta` in vercel.json).
 * Runs every 15 minutes in Asia/Kolkata (IST) on the server, completely
 * independent of whether employees or Admins have the app open.
 */
export const POST = handleSchedule(async (metadata) => {
  const result = await processOverdueAutoPunchOuts({
    executionId: metadata.executionId,
    scheduleName: metadata.name,
    scheduledAt: metadata.scheduledAt.toISOString(),
  });

  // Idempotent expired Safety Pass Admin alert sweep (never duplicates per SP + expiry date)
  let expirySummary = "skipped";
  try {
    const expRes = await processExpiredSafetyPassAlertsAndNotify();
    expirySummary = `expired=${expRes.checkedExpiredCount} newAlerts=${expRes.newlyAlertedCount} pushSent=${expRes.pushSentCount}`;
  } catch (err) {
    console.error("[SafetyPass Expiry Schedule] Non-blocking error:", err);
    expirySummary = "error";
  }

  console.log(
    `[AutoPunchOut Schedule] name=${metadata.name} exec=${metadata.executionId} checked=${result.checkedOpenCount} autoClosed=${result.autoClosedCount} skippedDup=${result.skippedDuplicateExecution} safetyPass=(${expirySummary})`
  );
});
