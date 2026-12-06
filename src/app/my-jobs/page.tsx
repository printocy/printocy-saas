import Link from "next/link";
import { Suspense } from "react";
import {
  Clock,
  CircleCheck,
  Printer,
  CircleX,
  Inbox,
  UploadCloud,
  ChevronRight,
  FileText,
  FileCheck,
  FileMinus,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import Badge, { type BadgeVariant } from "@/components/ui/Badge";
import EmptyState from "@/components/ui/EmptyState";
import Skeleton from "@/components/ui/Skeleton";
import JobFileViewButton from "@/components/JobFileViewButton";
import JobActions from "@/components/JobActions";
import GuestMyJobs from "@/components/pages/GuestMyJobs";

// Status → badge mapping per docs/UI_UX_PLAN.md §1.2 — icon + text, never color alone.
const statusMap: Record<string, { label: string; variant: BadgeVariant; icon: LucideIcon }> = {
  pending_payment: { label: "Queued", variant: "info", icon: Clock },
  paid: { label: "Queued", variant: "info", icon: Clock }, // legacy rows from before payment was decoupled
  approved: { label: "Ready", variant: "primary", icon: CircleCheck },
  printing: { label: "Printing", variant: "primary", icon: Printer },
  printed: { label: "Done", variant: "success", icon: CircleCheck },
  failed: { label: "Failed", variant: "danger", icon: CircleX },
  cancelled: { label: "Cancelled", variant: "neutral", icon: CircleX },
  expired: { label: "Expired", variant: "neutral", icon: Clock },
};

const DONE_STATUSES = ["printed", "failed", "cancelled", "expired"];

type Filter = "all" | "active" | "done";

function formatRupees(paise: number) {
  return `₹${(paise / 100).toFixed(2)}`;
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function JobListSkeleton() {
  return (
    <div className="job-list" aria-busy="true" aria-label="Loading your orders">
      {[0, 1, 2].map((i) => (
        <div key={i} className="job-card jobs-skeleton-card">
          <div className="jobs-skeleton-lines">
            <Skeleton width="40%" height={18} />
            <Skeleton width="65%" height={13} />
          </div>
          <Skeleton width={72} height={24} style={{ borderRadius: 6 }} />
        </div>
      ))}
    </div>
  );
}

// Page size for the first load; "Show more" links re-render the server
// component with a larger limit. Keeps the query and the DOM bounded for
// heavy users instead of fetching every job they ever printed.
const PAGE_SIZE = 30;
const MAX_LIMIT = 300;
const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;

async function JobsList({ filter, limit }: { filter: Filter; limit: number }) {
  // Any failure (e.g. Supabase env not configured in pure-SQLite local dev)
  // is treated the same as an unauthenticated visitor: redirect to login
  // instead of letting the page 500.
  let user = null;
  let supabase: Awaited<ReturnType<typeof createClient>> | null = null;
  try {
    supabase = await createClient();
    const {
      data: { user: authUser },
    } = await supabase.auth.getUser();
    user = authUser;
  } catch {
    user = null;
    supabase = null;
  }

  if (!user || !supabase) {
    return <GuestMyJobs initialFilter={filter} initialLimit={limit} />;
  }

  // Defense-in-depth alongside RLS's "customers can view own jobs" policy.
  // Filter server-side and fetch limit+1 rows so we know whether to render
  // "Show more" without a separate count query.
  // Extended to include print spec columns for the detailed job card view.
  let query = supabase
    .from("jobs")
    .select(
      "id, token, status, print_type, copies, page_count, price_paise, created_at, paid_at, printed_at, delivery_method, delivery_status, paper_size, duplex, layout, pages_per_sheet, page_range"
    )
    .eq("customer_user_id", user.id);
  if (filter === "done") {
    query = query.in("status", DONE_STATUSES);
  } else if (filter === "active") {
    query = query.not("status", "in", `(${DONE_STATUSES.join(",")})`);
  }
  const { data, error } = await query
    .order("created_at", { ascending: false })
    .limit(limit + 1);

  if (error) {
    return (
      <div className="error-msg" role="alert">
        Could not load your jobs. Try again.
      </div>
    );
  }

  const fetched = data ?? [];
  const hasMore = fetched.length > limit;
  const jobs = hasMore ? fetched.slice(0, limit) : fetched;

  // Fetch file metadata using the service-role admin client so RLS on
  // job_files doesn't block it. This is safe: we only look up files for
  // job IDs that were already returned for the authenticated user above.
  const jobIds = jobs.map((j: any) => j.id);
  let filesMap: Record<string, { id: string; original_name: string; mime_type: string | null; storage_path: string; purged_at: string | null }[]> = {};
  if (jobIds.length > 0) {
    try {
      const adminClient = createAdminClient();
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
    } catch {
      // Admin client unavailable (e.g. SQLite-only local dev) — gracefully
      // skip file names; retention status still uses age-based logic.
    }
  }

  return (
    <>
      <nav className="jobs-filter-chips" aria-label="Filter orders">
        {(
          [
            ["all", "All"],
            ["active", "Active"],
            ["done", "Done"],
          ] as [Filter, string][]
        ).map(([key, label]) => (
          <Link
            key={key}
            href={key === "all" ? "/my-jobs" : `/my-jobs?filter=${key}`}
            className={`jobs-filter-chip ${filter === key ? "is-active" : ""}`}
            aria-current={filter === key ? "true" : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>

      {jobs.length === 0 && (
        <EmptyState
          icon={Inbox}
          title={filter === "all" ? "No orders yet" : `No ${filter} orders`}
          description={
            filter === "all"
              ? "Upload a file to get your first print token."
              : "Orders will show up here as their status changes."
          }
          action={
            filter === "all" ? (
              <Link href="/" className="jobs-empty-cta">
                <UploadCloud size={16} aria-hidden="true" /> Upload a file
              </Link>
            ) : undefined
          }
        />
      )}

      {jobs.length > 0 && (
        <div className="job-list">
          {jobs.map((job: any) => {
            const status = statusMap[job.status] || {
              label: job.status,
              variant: "neutral" as BadgeVariant,
              icon: Clock,
            };

            // File details — may be empty if RLS blocks the customer session
            // from reading job_files; fall back to "Document" for the name.
            const files = filesMap[job.id] ?? [];
            const firstFile = files[0] ?? null;
            const fileName = firstFile?.original_name ?? null;

            // 3-day retention: use age alone so a fresh job never shows as
            // purged just because the file metadata couldn't be fetched.
            // If we DO have the row, also honour the explicit purged_at flag.
            const ageMs = Date.now() - new Date(job.created_at).getTime();
            const isPurged =
              ageMs > THREE_DAYS_MS ||
              (firstFile != null && (Boolean(firstFile.purged_at) || !firstFile.storage_path));

            // Detailed specification labels
            const paperSize = job.paper_size ?? "A4";
            const duplexLabel =
              job.duplex === "simplex" || !job.duplex ? "Single-sided" : "Double-sided";
            const printTypeLabel = job.print_type === "color" ? "Color" : "B&W";
            const copiesLabel = `${job.copies} ${job.copies === 1 ? "copy" : "copies"}`;
            const pagesLabel = `${job.page_count} ${job.page_count === 1 ? "page" : "pages"}`;
            const layoutLabel = job.layout === "landscape" ? "Landscape" : "Portrait";
            const pagesPerSheetLabel =
              job.pages_per_sheet > 1 ? `${job.pages_per_sheet}-up` : null;

            return (
              <div
                key={job.id}
                className={`job-card jobs-list-card ${job.status}`}
              >
                <div className="jobs-card-main">
                  <div className="jobs-card-header">
                    <div className="jobs-token-group">
                      <Link
                        href={`/track?token=${job.token}`}
                        className="token-value-link"
                        title="Track this job"
                      >
                        <strong className="token-value">#{job.token}</strong>
                      </Link>
                      <span className="muted jobs-card-date">
                        {formatDate(String(job.created_at))}
                      </span>
                    </div>
                    <div className="jobs-header-meta">
                      <span className="result-meta-value jobs-price">
                        {formatRupees(Number(job.price_paise))}
                      </span>
                    </div>
                  </div>

                  {/* File Name & Retention Display */}
                  <div className="jobs-card-file-box">
                    <div className="jobs-card-file-info">
                      <div className="jobs-file-type-icon">
                        <FileText size={17} aria-hidden="true" />
                      </div>
                      <div className="jobs-filename-wrap">
                        <span className="jobs-filename" title={fileName ?? "Document"}>
                          {fileName ?? "Document"}
                        </span>
                        {files.length > 1 && (
                          <span className="jobs-file-count">+{files.length - 1} more files</span>
                        )}
                      </div>
                    </div>

                    {/* 3-Day File Retention Indicator */}
                    <div className="jobs-retention-wrap">
                      {isPurged ? (
                        <span
                          className="jobs-retention-tag purged"
                          title="File content purged after 3 days for privacy; filename and receipt remain saved"
                        >
                          <FileMinus size={12} aria-hidden="true" /> File purged · 3-day retention
                        </span>
                      ) : (
                        <span
                          className="jobs-retention-tag active"
                          title="File stored and available (3-day retention window)"
                        >
                          <FileCheck size={12} aria-hidden="true" /> File available
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Detailed Print Specifications */}
                  <div className="jobs-card-specs-tags">
                    <span className="jobs-spec-chip">{printTypeLabel}</span>
                    <span className="jobs-spec-chip">{paperSize}</span>
                    <span className="jobs-spec-chip">{duplexLabel}</span>
                    <span className="jobs-spec-chip">{copiesLabel}</span>
                    <span className="jobs-spec-chip">{pagesLabel}</span>
                    <span className="jobs-spec-chip">{layoutLabel}</span>
                    {pagesPerSheetLabel && (
                      <span className="jobs-spec-chip">{pagesPerSheetLabel}</span>
                    )}
                    {job.page_range && (
                      <span className="jobs-spec-chip">Pages: {job.page_range}</span>
                    )}
                  </div>
                </div>

                <div className="jobs-card-footer">
                  <div className="jobs-status-row">
                    <Badge variant={status.variant} icon={status.icon}>
                      {status.label}
                    </Badge>
                    <JobActions
                      token={job.token}
                      pricePaise={Number(job.price_paise)}
                      paidAt={job.paid_at}
                      status={job.status}
                    />
                  </div>

                  <div className="jobs-card-actions">
                    <JobFileViewButton
                      files={files.map((f) => ({
                        id: f.id,
                        name: f.original_name,
                        mimeType: f.mime_type,
                      }))}
                      disabled={isPurged || files.length === 0}
                      disabledReason={
                        isPurged ? "File retention period (3 days) expired" : "No files attached"
                      }
                      simplePdfControls
                      variant="primary"
                    />
                    <Link
                      href={`/track?token=${job.token}`}
                      className="jobs-action-btn jobs-track-btn"
                      title="View live order progress and receipt"
                    >
                      <span>Track</span>
                      <ChevronRight size={15} aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {hasMore && limit < MAX_LIMIT && (
        <Link
          href={`/my-jobs?filter=${filter}&limit=${Math.min(limit + PAGE_SIZE, MAX_LIMIT)}`}
          className="jobs-filter-chip jobs-load-more"
        >
          Show more
        </Link>
      )}
    </>
  );
}

export default async function MyJobsPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string; limit?: string }>;
}) {
  const params = await searchParams;
  const filter: Filter =
    params.filter === "active" || params.filter === "done" ? params.filter : "all";
  const parsedLimit = Number.parseInt(params.limit ?? "", 10);
  const limit = Number.isFinite(parsedLimit)
    ? Math.min(Math.max(parsedLimit, PAGE_SIZE), MAX_LIMIT)
    : PAGE_SIZE;

  return (
    <main className="customer-shell">
      <section className="panel stack jobs-page">
        <div className="intro">
          <h1>My Jobs</h1>
          <p className="muted">Everything you&apos;ve printed with this account.</p>
        </div>
        <Suspense key={`${filter}-${limit}`} fallback={<JobListSkeleton />}>
          <JobsList filter={filter} limit={limit} />
        </Suspense>
      </section>
    </main>
  );
}
