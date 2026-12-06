import { NextRequest, NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/cron-auth";
import {
  getRetentionConfig,
  getSmartCleanupCandidates,
  logCleanupRun,
  markJobFilesAutoDeleted,
} from "@/lib/db";
import { deleteFile, getBucketUsageBytes } from "@/lib/storage";

export const dynamic = "force-dynamic";

const DEFAULT_STORAGE_QUOTA_BYTES = 5 * 1024 * 1024 * 1024; // 5 GB Filebase free tier
const MAX_FILES_PER_RUN = 15; // Cap deletions per invocation to stay well within Vercel's 10-15s timeout

function getCurrentIstHour(): number {
  const now = new Date();
  const istMs = now.getTime() + 5.5 * 60 * 60 * 1000;
  return new Date(istMs).getUTCHours();
}

async function deleteCandidateFiles(
  candidates: Array<{ id: string; files: Array<{ storagePath: string }> }>,
  reason: string,
  budget: { remaining: number }
): Promise<{ jobsCleaned: number; filesDeleted: number }> {
  let jobsCleaned = 0;
  let filesDeleted = 0;

  for (const job of candidates) {
    if (budget.remaining <= 0) break;
    await Promise.all(job.files.map((f) => deleteFile(f.storagePath)));
    await markJobFilesAutoDeleted(job.id, reason);
    jobsCleaned++;
    filesDeleted += job.files.length;
    budget.remaining -= job.files.length;
  }

  return { jobsCleaned, filesDeleted };
}

async function runSmartCleanup() {
  try {
    const config = await getRetentionConfig();
    const nowMs = Date.now();
    const budget = { remaining: MAX_FILES_PER_RUN };
    const summary = {
      completedJobsCleaned: 0,
      pendingJobsCleaned: 0,
      storageJobsCleaned: 0,
      midnightJobsCleaned: 0,
      filesDeleted: 0,
    };

    // Rule 1 (Completed): auto_delete_completed -> delete completed files older than completed_time_minutes
    if ((config.autoDeleteCompleted ?? true) && budget.remaining > 0) {
      const minutes = Math.max(1, config.completedTimeMinutes ?? 1);
      const cutoffIso = new Date(nowMs - minutes * 60 * 1000).toISOString();
      const candidates = await getSmartCleanupCandidates("completed", cutoffIso);
      const res = await deleteCandidateFiles(candidates, "completed_auto_delete", budget);
      summary.completedJobsCleaned = res.jobsCleaned;
      summary.filesDeleted += res.filesDeleted;
    }

    // Rule 2 (Pending): auto_delete_pending -> delete unclaimed pending files older than pending_time_hours
    if ((config.autoDeletePending ?? true) && budget.remaining > 0) {
      const hours = Math.max(1, config.pendingTimeHours ?? 3);
      const cutoffIso = new Date(nowMs - hours * 60 * 60 * 1000).toISOString();
      const candidates = await getSmartCleanupCandidates("pending", cutoffIso);
      const res = await deleteCandidateFiles(candidates, "pending_expired", budget);
      summary.pendingJobsCleaned = res.jobsCleaned;
      summary.filesDeleted += res.filesDeleted;
    }

    // Rule 3 (Storage Limit): if usage exceeds storage_limit_percent, delete oldest pending jobs until < 80%
    if ((config.enableStorageCleanup ?? true) && budget.remaining > 0) {
      const quotaBytes = Number(process.env.FILEBASE_QUOTA_BYTES) || DEFAULT_STORAGE_QUOTA_BYTES;
      const limitPct = Math.min(99, Math.max(1, config.storageLimitPercent ?? 90));
      let usedBytes = await getBucketUsageBytes();
      const triggerBytes = (quotaBytes * limitPct) / 100;
      const targetBytes = (quotaBytes * 80) / 100;

      if (usedBytes > triggerBytes) {
        const oldestPending = await getSmartCleanupCandidates("oldest_pending");
        for (const job of oldestPending) {
          if (usedBytes <= targetBytes || budget.remaining <= 0) break;
          const reclaimedBytes = job.files.reduce((sum, f) => sum + f.sizeBytes, 0);
          const res = await deleteCandidateFiles([job], "storage_limit", budget);
          summary.storageJobsCleaned += res.jobsCleaned;
          summary.filesDeleted += res.filesDeleted;
          usedBytes = Math.max(0, usedBytes - reclaimedBytes);
        }
      }
    }

    // Rule 4 (Daily Sweep): during the configured IST hour (default 00:00 / 12:00 AM), if enabled, delete >24h unclaimed jobs
    const sweepHour = Number.parseInt((config.midnightCleanupTime ?? "00:00").split(":")[0] ?? "0", 10);
    const targetHour = Number.isFinite(sweepHour) && sweepHour >= 0 && sweepHour <= 23 ? sweepHour : 0;
    if ((config.midnightCleanupEnabled ?? true) && getCurrentIstHour() === targetHour && budget.remaining > 0) {
      const cutoffIso = new Date(nowMs - 24 * 60 * 60 * 1000).toISOString();
      const candidates = await getSmartCleanupCandidates("midnight", cutoffIso);
      const res = await deleteCandidateFiles(candidates, "midnight_sweep", budget);
      summary.midnightJobsCleaned = res.jobsCleaned;
      summary.filesDeleted += res.filesDeleted;
    }

    await logCleanupRun({
      deletedJobs:
        summary.completedJobsCleaned +
        summary.pendingJobsCleaned +
        summary.storageJobsCleaned +
        summary.midnightJobsCleaned,
      jobFilesRemoved: summary.filesDeleted,
      strayFilesRemoved: 0,
    });

    return NextResponse.json({
      success: true,
      deletedCount: summary.filesDeleted,
      ...summary,
    });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : "Cleanup failed" },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return runSmartCleanup();
}

export async function POST(request: NextRequest) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return runSmartCleanup();
}
