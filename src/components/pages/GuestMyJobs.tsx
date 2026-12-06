"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ChevronRight,
  CircleCheck,
  CircleX,
  Clock,
  FileCheck,
  FileMinus,
  FileText,
  Inbox,
  Printer,
  UploadCloud,
  UserRound,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import Badge, { type BadgeVariant } from "@/components/ui/Badge";
import EmptyState from "@/components/ui/EmptyState";
import Skeleton from "@/components/ui/Skeleton";
import JobActions from "@/components/JobActions";

type Filter = "all" | "active" | "done";

const PAGE_SIZE = 30;
const MAX_LIMIT = 300;
const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;

const statusMap: Record<string, { label: string; variant: BadgeVariant; icon: LucideIcon }> = {
  pending_payment: { label: "Queued", variant: "info", icon: Clock },
  paid: { label: "Queued", variant: "info", icon: Clock },
  approved: { label: "Ready", variant: "primary", icon: CircleCheck },
  printing: { label: "Printing", variant: "primary", icon: Printer },
  printed: { label: "Done", variant: "success", icon: CircleCheck },
  failed: { label: "Failed", variant: "danger", icon: CircleX },
  cancelled: { label: "Cancelled", variant: "neutral", icon: CircleX },
  expired: { label: "Expired", variant: "neutral", icon: Clock },
};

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

type GuestFile = {
  id: string;
  original_name: string;
  mime_type: string | null;
  storage_path: string;
  purged_at: string | null;
};

export default function GuestMyJobs({
  initialFilter,
  initialLimit,
}: {
  initialFilter: Filter;
  initialLimit: number;
}) {
  const [mounted, setMounted] = useState(false);
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [formName, setFormName] = useState("");
  const [formPhone, setFormPhone] = useState("");
  const [formError, setFormError] = useState("");
  const [editingProfile, setEditingProfile] = useState(false);

  const [filter, setFilter] = useState<Filter>(initialFilter);
  const [limit, setLimit] = useState<number>(initialLimit);
  const [jobs, setJobs] = useState<any[]>([]);
  const [filesMap, setFilesMap] = useState<Record<string, GuestFile[]>>({});
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setMounted(true);
    try {
      const raw = localStorage.getItem("selfprint:guestProfile");
      if (raw) {
        const parsed = JSON.parse(raw);
        const name = String(parsed?.name ?? "").trim();
        const phone = String(parsed?.phone ?? "").replace(/\D/g, "").slice(0, 10);
        if (phone.length === 10) {
          setGuestName(name);
          setGuestPhone(phone);
          setFormName(name);
          setFormPhone(phone);
        }
      }
    } catch {
      /* private mode */
    }
  }, []);

  const loadJobs = useCallback(async (phone: string, f: Filter, l: number) => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/user/guest-jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, filter: f, limit: l }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Could not load your jobs. Try again.");
        return;
      }
      setJobs(data.jobs ?? []);
      setFilesMap(data.filesMap ?? {});
      setHasMore(Boolean(data.hasMore));
    } catch {
      setError("Could not load your jobs. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (guestPhone.length === 10 && !editingProfile) {
      void loadJobs(guestPhone, filter, limit);
    }
  }, [guestPhone, editingProfile, filter, limit, loadJobs]);

  const handleLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = formName.trim();
    const cleanPhone = formPhone.replace(/\D/g, "").slice(0, 10);
    if (!cleanName) {
      setFormError("Please enter your name.");
      return;
    }
    if (cleanPhone.length !== 10) {
      setFormError("Enter a valid 10-digit mobile number.");
      return;
    }
    setFormError("");
    try {
      localStorage.setItem(
        "selfprint:guestProfile",
        JSON.stringify({ name: cleanName, phone: cleanPhone })
      );
      fetch("/api/user/guest-session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: cleanName, phone: cleanPhone }),
      }).catch(() => {});
    } catch {}
    setGuestName(cleanName);
    setGuestPhone(cleanPhone);
    setEditingProfile(false);
  };

  if (!mounted) {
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

  if (guestPhone.length !== 10 || editingProfile) {
    return (
      <div className="guest-details-card" style={{ marginTop: 4 }}>
        <div className="guest-details-head">
          <span className="guest-details-title">Find Your Print Orders</span>
          <span className="guest-details-sub">Use the name &amp; mobile number you ordered with</span>
        </div>
        <form onSubmit={handleLookupSubmit} noValidate>
          <div className="guest-details-grid">
            <div className="form-group">
              <label htmlFor="myjobs-guest-name">Your Name</label>
              <input
                id="myjobs-guest-name"
                type="text"
                placeholder="e.g., Rahul Sharma"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                autoComplete="name"
                maxLength={80}
              />
            </div>
            <div className="form-group">
              <label htmlFor="myjobs-guest-phone">Mobile Number</label>
              <input
                id="myjobs-guest-phone"
                type="tel"
                inputMode="numeric"
                maxLength={10}
                placeholder="10-digit mobile"
                value={formPhone}
                onChange={(e) => setFormPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
                autoComplete="tel-national"
              />
            </div>
          </div>
          {formError && (
            <div className="error-msg" role="alert" style={{ marginTop: 12 }}>
              {formError}
            </div>
          )}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", marginTop: 14 }}>
            <button type="submit" className="btn-primary" style={{ padding: "10px 18px" }}>
              View My Jobs
            </button>
            {editingProfile && guestPhone.length === 10 && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setFormError("");
                  setEditingProfile(false);
                }}
              >
                Cancel
              </button>
            )}
            <Link href="/login" style={{ marginLeft: "auto", fontSize: 13, fontWeight: 600, color: "var(--accent)" }}>
              Log in with Mobile →
            </Link>
          </div>
        </form>
      </div>
    );
  }

  return (
    <>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          padding: "10px 14px",
          borderRadius: 12,
          background: "var(--surface-2, #f4f6f8)",
          border: "1px solid var(--line)",
          fontSize: 13.5,
        }}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8, color: "var(--ink)" }}>
          <UserRound size={15} aria-hidden="true" style={{ color: "var(--accent)" }} />
          <span>
            Showing orders for <strong>{guestName || "Guest"}</strong> · {guestPhone}
          </span>
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 12 }}>
          <button
            type="button"
            onClick={() => {
              setFormName(guestName);
              setFormPhone(guestPhone);
              setEditingProfile(true);
            }}
            style={{
              background: "none",
              border: "none",
              padding: 0,
              color: "var(--accent)",
              fontWeight: 600,
              fontSize: 13,
              cursor: "pointer",
            }}
          >
            Change number
          </button>
          <Link href="/login" style={{ color: "var(--muted)", fontWeight: 600, fontSize: 13 }}>
            Sign in
          </Link>
        </span>
      </div>

      <nav className="jobs-filter-chips" aria-label="Filter orders">
        {(
          [
            ["all", "All"],
            ["active", "Active"],
            ["done", "Done"],
          ] as [Filter, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setFilter(key);
              setLimit(PAGE_SIZE);
            }}
            className={`jobs-filter-chip ${filter === key ? "is-active" : ""}`}
            aria-current={filter === key ? "true" : undefined}
          >
            {label}
          </button>
        ))}
      </nav>

      {error && (
        <div className="error-msg" role="alert">
          {error}
        </div>
      )}

      {loading && jobs.length === 0 ? (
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
      ) : jobs.length === 0 ? (
        <EmptyState
          icon={Inbox}
          title={filter === "all" ? "No orders yet" : `No ${filter} orders`}
          description={
            filter === "all"
              ? `No print jobs found for ${guestPhone}. Upload a file to get your first print token.`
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
      ) : (
        <div className="job-list">
          {jobs.map((job) => {
            const status = statusMap[job.status] || {
              label: job.status,
              variant: "neutral" as BadgeVariant,
              icon: Clock,
            };
            const files = filesMap[job.id] ?? [];
            const firstFile = files[0] ?? null;
            const fileName = firstFile?.original_name ?? null;
            const ageMs = Date.now() - new Date(job.created_at).getTime();
            const isPurged =
              ageMs > THREE_DAYS_MS ||
              (firstFile != null && (Boolean(firstFile.purged_at) || !firstFile.storage_path));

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
              <div key={job.id} className={`job-card jobs-list-card ${job.status}`}>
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
        <button
          type="button"
          onClick={() => setLimit((prev) => Math.min(prev + PAGE_SIZE, MAX_LIMIT))}
          className="jobs-filter-chip jobs-load-more"
        >
          Show more
        </button>
      )}
    </>
  );
}
