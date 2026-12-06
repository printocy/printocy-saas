import { NextResponse } from "next/server";
import { getPricing } from "@/lib/db";

export const dynamic = "force-dynamic";

// Lightweight keep-alive endpoint — queries the DB so external cron services
// (cron-job.org, UptimeRobot, Vercel Cron) keep Supabase active on any domain.
export async function GET() {
  try {
    await getPricing();
    return NextResponse.json({ ok: true, db: "connected", ts: new Date().toISOString() });
  } catch (err) {
    return NextResponse.json(
      { ok: false, db: "error", error: err instanceof Error ? err.message : "Unknown error" },
      { status: 500 }
    );
  }
}
