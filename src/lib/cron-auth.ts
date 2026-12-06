import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

/**
 * Validates cron requests from external schedulers (e.g. cron-job.org sending
 * `x-cron-secret`) or Vercel Cron (`Authorization: Bearer <CRON_SECRET>`).
 */
export function isCronAuthorized(request: NextRequest): boolean {
  const isProd = process.env.NODE_ENV === "production";
  const secret = (process.env.CRON_SECRET ?? (isProd ? "" : process.env.AGENT_TOKEN ?? "")).trim();
  if (!secret) return false;

  const header =
    request.headers.get("x-cron-secret")?.trim() ||
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ||
    "";
  if (!header) return false;

  const a = Buffer.from(header);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}
