import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { clientIp, isRateLimited } from "@/lib/ratelimit";
import { getJobFilesByJob, getJobs } from "@/lib/db";

const DONE_STATUSES = ["printed", "failed", "cancelled", "expired"];
const PAGE_SIZE = 30;
const MAX_LIMIT = 300;

export async function POST(request: NextRequest) {
  if (isRateLimited("guest-jobs", clientIp(request.headers), 30, 60 * 1000)) {
    return NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 });
  }

  const body = await request.json().catch(() => null);
  const phone = String(body?.phone ?? "").replace(/\D/g, "").slice(0, 10);
  if (phone.length !== 10) {
    return NextResponse.json({ error: "Enter a valid 10-digit mobile number." }, { status: 400 });
  }

  const filter = body?.filter === "active" || body?.filter === "done" ? body.filter : "all";
  const parsedLimit = Number.parseInt(String(body?.limit ?? ""), 10);
  const limit = Number.isFinite(parsedLimit)
    ? Math.min(Math.max(parsedLimit, PAGE_SIZE), MAX_LIMIT)
    : PAGE_SIZE;

  try {
    const adminClient = createAdminClient();
    let query = adminClient
      .from("jobs")
      .select(
        "id, token, status, print_type, copies, page_count, price_paise, created_at, paid_at, printed_at, paper_size, duplex, layout, pages_per_sheet, page_range"
      )
      .eq("customer_phone", phone);

    if (filter === "done") {
      query = query.in("status", DONE_STATUSES);
    } else if (filter === "active") {
      query = query.not("status", "in", `(${DONE_STATUSES.join(",")})`);
    }

    const { data, error } = await query
      .order("created_at", { ascending: false })
      .limit(limit + 1);

    if (error) {
      return NextResponse.json({ error: "Could not load your jobs." }, { status: 500 });
    }

    const fetched = data ?? [];
    const hasMore = fetched.length > limit;
    const jobs = hasMore ? fetched.slice(0, limit) : fetched;

    const jobIds = jobs.map((j: any) => j.id);
    const filesMap: Record<string, { id: string; original_name: string; mime_type: string | null; storage_path: string; purged_at: string | null }[]> = {};
    if (jobIds.length > 0) {
      const { data: filesData } = await adminClient
        .from("job_files")
        .select("id, job_id, original_name, mime_type, storage_path, purged_at")
        .in("job_id", jobIds);
      if (filesData) {
        for (const f of filesData as any[]) {
          if (!filesMap[f.job_id]) filesMap[f.job_id] = [];
          filesMap[f.job_id].push(f);
        }
      }
    }

    return NextResponse.json({ jobs, filesMap, hasMore });
  } catch {
    // Local SQLite fallback when Supabase is not configured
    try {
      const allJobs = await getJobs();
      const matching = allJobs
        .filter((j) => (j.customerPhone ?? "").replace(/\D/g, "") === phone)
        .filter((j) => {
          if (filter === "done") return DONE_STATUSES.includes(j.status);
          if (filter === "active") return !DONE_STATUSES.includes(j.status);
          return true;
        })
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

      const hasMore = matching.length > limit;
      const sliced = hasMore ? matching.slice(0, limit) : matching;
      const filesMap: Record<string, { id: string; original_name: string; mime_type: string | null; storage_path: string; purged_at: string | null }[]> = {};

      await Promise.all(
        sliced.map(async (j) => {
          const files = await getJobFilesByJob(j.id).catch(() => []);
          filesMap[j.id] = files.map((f) => ({
            id: f.id,
            original_name: f.originalName,
            mime_type: f.mimeType,
            storage_path: f.storagePath,
            purged_at: f.purgedAt ?? null,
          }));
        })
      );

      const jobs = sliced.map((j) => ({
        id: j.id,
        token: j.token,
        status: j.status,
        print_type: j.printType,
        copies: j.copies,
        page_count: j.pageCount,
        price_paise: j.pricePaise,
        created_at: j.createdAt,
        paid_at: j.paidAt,
        printed_at: j.printedAt,
        paper_size: j.paperSize,
        duplex: j.duplex,
        layout: j.layout,
        pages_per_sheet: j.pagesPerSheet,
        page_range: j.pageRange,
      }));

      return NextResponse.json({ jobs, filesMap, hasMore });
    } catch {
      return NextResponse.json({ error: "Could not load your jobs." }, { status: 500 });
    }
  }
}
