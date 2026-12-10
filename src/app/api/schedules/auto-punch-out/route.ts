import { handleSchedule } from "@vercel/schedules";
import { processOverdueAutoPunchOuts } from "@/lib/auto-punch-out";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

/**
 * Private Vercel Scheduled Function (`schedule/v1beta` in vercel.json).
 * Runs every 15 minutes in Asia/Kolkata (IST) on the server, completely
 * independent of whether employees have the app open.
 */
export const POST = handleSchedule(async (metadata) => {
  const result = await processOverdueAutoPunchOuts({
    executionId: metadata.executionId,
    scheduleName: metadata.name,
    scheduledAt: metadata.scheduledAt.toISOString(),
  });

  console.log(
    `[AutoPunchOut Schedule] name=${metadata.name} exec=${metadata.executionId} checked=${result.checkedOpenCount} autoClosed=${result.autoClosedCount} skippedDup=${result.skippedDuplicateExecution}`
  );
});
