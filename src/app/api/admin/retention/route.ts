import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/security";
import { getRetentionConfig, updateRetentionConfig, getLatestCleanupEvent } from "@/lib/db";

export async function GET() {
  const admin = await requireAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Admin login required" }, { status: 401 });
  }
  if (admin.role !== "super_admin") {
    return NextResponse.json({ error: "Only super admins can view data retention settings" }, { status: 403 });
  }

  const config = await getRetentionConfig();
  const lastRun = await getLatestCleanupEvent();
  return NextResponse.json({ config, lastRun });
}

export async function PUT(request: NextRequest) {
  const admin = await requireAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Admin login required" }, { status: 401 });
  }
  if (admin.role !== "super_admin") {
    return NextResponse.json({ error: "Only super admins can change data retention settings" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const current = await getRetentionConfig();

  const cartAbandonMinutes = body?.cartAbandonMinutes ?? current.cartAbandonMinutes;
  const fileRetentionDays = body?.fileRetentionDays ?? current.fileRetentionDays;
  const strayFileRetentionHours = body?.strayFileRetentionHours ?? current.strayFileRetentionHours;
  const loginEventRetentionDays = body?.loginEventRetentionDays ?? current.loginEventRetentionDays;
  const enableCartAbandon = typeof body?.enableCartAbandon === "boolean" ? body.enableCartAbandon : current.enableCartAbandon;
  const enableFileRetention = typeof body?.enableFileRetention === "boolean" ? body.enableFileRetention : current.enableFileRetention;
  const enableStrayFileRetention = typeof body?.enableStrayFileRetention === "boolean" ? body.enableStrayFileRetention : current.enableStrayFileRetention;
  const enableLoginEventRetention = typeof body?.enableLoginEventRetention === "boolean" ? body.enableLoginEventRetention : current.enableLoginEventRetention;

  const autoDeleteCompleted = typeof body?.autoDeleteCompleted === "boolean" ? body.autoDeleteCompleted : (current.autoDeleteCompleted ?? true);
  const completedTimeMinutes = body?.completedTimeMinutes ?? current.completedTimeMinutes ?? 1;
  const autoDeletePending = typeof body?.autoDeletePending === "boolean" ? body.autoDeletePending : (current.autoDeletePending ?? true);
  const pendingTimeHours = body?.pendingTimeHours ?? current.pendingTimeHours ?? 3;
  const enableStorageCleanup = typeof body?.enableStorageCleanup === "boolean" ? body.enableStorageCleanup : (current.enableStorageCleanup ?? true);
  const storageLimitPercent = body?.storageLimitPercent ?? current.storageLimitPercent ?? 90;
  const midnightCleanupEnabled = typeof body?.midnightCleanupEnabled === "boolean" ? body.midnightCleanupEnabled : (current.midnightCleanupEnabled ?? true);
  const rawMidnightTime = typeof body?.midnightCleanupTime === "string" ? body.midnightCleanupTime.trim() : (current.midnightCleanupTime ?? "00:00");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(rawMidnightTime)) {
    return NextResponse.json({ error: "midnightCleanupTime must be in HH:MM format" }, { status: 400 });
  }
  const midnightCleanupTime = rawMidnightTime;

  const numericFields = {
    cartAbandonMinutes,
    fileRetentionDays,
    strayFileRetentionHours,
    loginEventRetentionDays,
    completedTimeMinutes,
    pendingTimeHours,
    storageLimitPercent,
  };

  for (const [key, value] of Object.entries(numericFields)) {
    if (!Number.isInteger(value) || value <= 0) {
      return NextResponse.json({ error: `${key} must be a positive integer` }, { status: 400 });
    }
  }
  if (storageLimitPercent > 99) {
    return NextResponse.json({ error: "storageLimitPercent must be between 1 and 99" }, { status: 400 });
  }

  await updateRetentionConfig({
    enableCartAbandon,
    cartAbandonMinutes,
    enableFileRetention,
    fileRetentionDays,
    enableStrayFileRetention,
    strayFileRetentionHours,
    enableLoginEventRetention,
    loginEventRetentionDays,
    autoDeleteCompleted,
    completedTimeMinutes,
    autoDeletePending,
    pendingTimeHours,
    enableStorageCleanup,
    storageLimitPercent,
    midnightCleanupEnabled,
    midnightCleanupTime,
  });

  return NextResponse.json({ ok: true });
}
