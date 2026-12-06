"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Clock3,
  Eye,
  IndianRupee,
  Loader2,
  Lock,
  MessageCircle,
  PackageCheck,
  Phone,
  RefreshCw,
  Search,
  WalletCards,
} from "lucide-react";
import AdminManagementNav from "../AdminManagementNav";
import ManagementSkeleton from "../ui/ManagementSkeleton";
import { useJobs } from "@/hooks/useAdmin";
import type { Job } from "@/lib/types";
import { maskPhone } from "@/lib/util";

type PrintFilter = "all" | "new" | "printing" | "ready";
type PaymentFilter = "all" | "paid" | "unpaid";
type DateFilter = "today" | "yesterday" | "all";

const PRINT_FILTERS: Array<{ value: PrintFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "new", label: "New" },
  { value: "printing", label: "Printing" },
  { value: "ready", label: "Ready" },
];

const PAYMENT_FILTERS: Array<{ value: PaymentFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "paid", label: "Paid" },
  { value: "unpaid", label: "Unpaid" },
];

const DATE_FILTERS: Array<{ value: DateFilter; label: string }> = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "all", label: "All Time" },
];

function getOrderStatusInfo(job: Job): { label: string; className: string } {
  const isPaid = Boolean(job.paidAt);
  switch (job.status) {
    case "printed":
      return isPaid
        ? { label: "Completed", className: "completed" }
        : { label: "Ready (Unpaid)", className: "ready-unpaid" };
    case "approved":
    case "printing":
      return { label: "Printing", className: "printing" };
    case "pending_payment":
    case "paid":
      return { label: "New", className: "new" };
    case "failed":
      return { label: "Needs attention", className: "failed" };
    case "cancelled":
      return { label: "Cancelled", className: "cancelled" };
    case "expired":
      return { label: "Expired", className: "cancelled" };
    default:
      return { label: job.status, className: "new" };
  }
}

function getLocalDayKey(isoDate: string): string {
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function formatCompactDate(isoDate: string): string {
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatToken(token: string): string {
  return token.startsWith("#") ? token : `#${token}`;
}

export default function OrderManagementPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data, error, isLoading, mutate } = useJobs();
  const [query, setQueryState] = useState(() => searchParams.get("customer") ?? searchParams.get("q") ?? "");
  const [printFilter, setPrintFilterState] = useState<PrintFilter>(
    () => (searchParams.get("print") as PrintFilter | null) ?? "all"
  );
  const [paymentFilter, setPaymentFilterState] = useState<PaymentFilter>(
    () => (searchParams.get("payment") as PaymentFilter | null) ?? "all"
  );
  const [dateFilter, setDateFilterState] = useState<DateFilter>(
    () => (searchParams.get("date") as DateFilter | null) ?? "all"
  );
  const [loadingMore, setLoadingMore] = useState(false);
  const [payingJobId, setPayingJobId] = useState<string | null>(null);

  const syncUrlParams = (q: string, p: PrintFilter, pay: PaymentFilter, dt: DateFilter) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (p !== "all") params.set("print", p);
    if (pay !== "all") params.set("payment", pay);
    if (dt !== "all") params.set("date", dt);
    const qs = params.toString();
    router.replace(qs ? `/admin/orders?${qs}` : "/admin/orders", { scroll: false });
  };

  const urlSyncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (urlSyncTimer.current) clearTimeout(urlSyncTimer.current); }, []);

  const setQuery = (value: string) => {
    setQueryState(value);
    if (urlSyncTimer.current) clearTimeout(urlSyncTimer.current);
    urlSyncTimer.current = setTimeout(() => syncUrlParams(value, printFilter, paymentFilter, dateFilter), 300);
  };

  const setPrintFilter = (value: PrintFilter) => {
    setPrintFilterState(value);
    syncUrlParams(query, value, paymentFilter, dateFilter);
  };

  const setPaymentFilter = (value: PaymentFilter) => {
    setPaymentFilterState(value);
    syncUrlParams(query, printFilter, value, dateFilter);
  };

  const setDateFilter = (value: DateFilter) => {
    setDateFilterState(value);
    syncUrlParams(query, printFilter, paymentFilter, value);
  };

  const jobs: Job[] = data?.jobs ?? [];
  const total = data?.total ?? 0;
  const cursor = data?.cursor ?? null;
  const hasMore = !!cursor;
  const authExpired = error?.message === "401";

  async function loadMore() {
    if (!hasMore || loadingMore || !cursor) return;
    setLoadingMore(true);
    try {
      const response = await fetch(`/api/admin/jobs?cursor=${encodeURIComponent(cursor)}`, {
        credentials: "include",
      });
      if (!response.ok) return;
      const body = await response.json();
      mutate((prev) => {
        if (!prev) return prev;
        return { ...prev, jobs: [...prev.jobs, ...(body.jobs ?? [])], cursor: body.cursor ?? null, total: body.total ?? prev.total };
      }, { revalidate: false });
    } finally {
      setLoadingMore(false);
    }
  }

  async function handleMarkAsPaid(jobId: string) {
    setPayingJobId(jobId);
    try {
      const response = await fetch(`/api/admin/jobs/${jobId}/status`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "paid" }),
      });
      if (response.status === 401) {
        router.push("/admin");
        return;
      }
      if (response.ok) {
        await mutate();
      }
    } finally {
      setPayingJobId(null);
    }
  }

  const { todayKey, yesterdayKey } = useMemo(() => {
    const now = new Date();
    const yest = new Date(now);
    yest.setDate(now.getDate() - 1);
    return {
      todayKey: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`,
      yesterdayKey: `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, "0")}-${String(yest.getDate()).padStart(2, "0")}`,
    };
  }, []);

  const summary = useMemo(() => {
    const activeJobs = jobs.filter((job) =>
      ["pending_payment", "paid", "approved", "printing"].includes(job.status)
    ).length;

    const readyForPickup = jobs.filter((job) =>
      job.status === "printed" && !job.paidAt
    ).length;

    const todaysRevenuePaise = jobs.reduce((sum, job) => {
      if (!job.paidAt || job.status === "cancelled" || job.status === "expired") return sum;
      if (getLocalDayKey(job.paidAt) !== todayKey) return sum;
      return sum + job.pricePaise;
    }, 0);

    return {
      activeJobs,
      readyForPickup,
      todaysRevenueRupees: (todaysRevenuePaise / 100).toFixed(2),
    };
  }, [jobs, todayKey]);

  const filteredJobs = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return jobs.filter((job) => {
      if (printFilter === "new" && !["pending_payment", "paid"].includes(job.status)) return false;
      if (printFilter === "printing" && !["approved", "printing"].includes(job.status)) return false;
      if (printFilter === "ready" && job.status !== "printed") return false;

      if (paymentFilter === "paid" && !job.paidAt) return false;
      if (paymentFilter === "unpaid" && Boolean(job.paidAt)) return false;

      if (dateFilter !== "all") {
        const dayKey = getLocalDayKey(job.createdAt);
        if (dateFilter === "today" && dayKey !== todayKey) return false;
        if (dateFilter === "yesterday" && dayKey !== yesterdayKey) return false;
      }

      if (!normalizedQuery) return true;
      return [
        job.token,
        job.customerName,
        job.customerPhone,
        job.file?.originalName,
      ].some((value) => value?.toLowerCase().includes(normalizedQuery));
    });
  }, [jobs, query, printFilter, paymentFilter, dateFilter, todayKey, yesterdayKey]);

  const hasActiveFilters = Boolean(query) || printFilter !== "all" || paymentFilter !== "all" || dateFilter !== "all";

  return (
    <AdminManagementNav
      title="Order management"
      subtitle="Search, collect payments, and track print status from one compact view."
      actions={
        <button type="button" className="management-refresh" onClick={() => mutate()} disabled={isLoading}>
          <RefreshCw size={16} className={isLoading ? "spin" : ""} aria-hidden="true" />
          Refresh
        </button>
      }
    >
      <main className="management-page">
        {authExpired ? (
          <div className="management-locked">
            <Lock size={30} aria-hidden="true" />
            <h2>Admin session expired</h2>
            <p>Sign in again to manage orders.</p>
            <Link href="/admin" className="management-primary-link">Go to admin login</Link>
          </div>
        ) : (
          <>
            <section className="management-kpis order-kpis-3" aria-label="Order overview">
              <article>
                <span className="kpi-icon active"><Clock3 size={19} /></span>
                <div>
                  <strong>{summary.activeJobs}</strong>
                  <small>Active Jobs</small>
                </div>
              </article>
              <article>
                <span className="kpi-icon dispatch"><PackageCheck size={19} /></span>
                <div>
                  <strong>{summary.readyForPickup}</strong>
                  <small>Ready for Pickup</small>
                </div>
              </article>
              <article>
                <span className="kpi-icon revenue"><IndianRupee size={19} /></span>
                <div>
                  <strong>₹{summary.todaysRevenueRupees}</strong>
                  <small>Today&apos;s Revenue</small>
                </div>
              </article>
            </section>

            <section className="management-workspace">
              <div className="order-toolbar">
                <label className="management-search">
                  <Search size={17} aria-hidden="true" />
                  <span className="sr-only">Search orders</span>
                  <input
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search token, customer, phone or file"
                  />
                </label>

                <div className="order-filter-bar" aria-label="Order filters">
                  <div className="order-filter-group">
                    <span className="order-filter-label">Print</span>
                    <div className="order-segmented" role="group" aria-label="Print Status">
                      {PRINT_FILTERS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={printFilter === opt.value ? "active" : ""}
                          onClick={() => setPrintFilter(opt.value)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="order-filter-group">
                    <span className="order-filter-label">Payment</span>
                    <div className="order-segmented" role="group" aria-label="Payment Status">
                      {PAYMENT_FILTERS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={paymentFilter === opt.value ? "active" : ""}
                          onClick={() => setPaymentFilter(opt.value)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="order-filter-group">
                    <span className="order-filter-label">Date</span>
                    <div className="order-segmented" role="group" aria-label="Date Filter">
                      {DATE_FILTERS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={dateFilter === opt.value ? "active" : ""}
                          onClick={() => setDateFilter(opt.value)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {error && <div className="management-error" role="alert">{error.message}</div>}

              {isLoading && jobs.length === 0 ? (
                <ManagementSkeleton rows={5} />
              ) : filteredJobs.length === 0 ? (
                <div className="management-empty">
                  <Search size={28} aria-hidden="true" />
                  <h2>No matching orders</h2>
                  <p>Try a different search or filter.</p>
                </div>
              ) : (
                <div className="order-compact-list">
                  {filteredJobs.map((job) => {
                    const statusInfo = getOrderStatusInfo(job);
                    const isPaid = Boolean(job.paidAt);
                    const canMarkPaid = !isPaid && job.status !== "cancelled" && job.status !== "expired";
                    const fileLabel =
                      job.fileCount && job.fileCount > 1
                        ? `${job.fileCount} PDF files`
                        : job.file?.originalName || "Print file";

                    return (
                      <article className="order-compact-card" key={job.id}>
                        {/* Left Side: Token + Date/Time */}
                        <div className="order-compact-left">
                          <strong className="order-compact-token">{formatToken(job.token)}</strong>
                          <time className="order-compact-time" dateTime={job.createdAt}>
                            {formatCompactDate(job.createdAt)}
                          </time>
                        </div>

                        {/* Middle: Customer, Masked Phone, File Name, Print Specs */}
                        <div className="order-compact-middle">
                          <div className="order-compact-customer">
                            <strong>{job.customerName || "Walk-in customer"}</strong>
                            {job.customerPhone && (
                              <span className="order-compact-phone">{maskPhone(job.customerPhone)}</span>
                            )}
                          </div>
                          <div className="order-compact-file" title={fileLabel}>
                            {fileLabel}
                          </div>
                          <div className="order-compact-specs">
                            {job.copies} {job.copies === 1 ? "copy" : "copies"} · {job.paperSize}
                          </div>
                        </div>

                        {/* Right Side: Total Price, 2 Badges, Quick Actions */}
                        <div className="order-compact-right">
                          <div className="order-compact-summary">
                            <div className="order-compact-price-row">
                              <strong className="order-compact-price">₹{(job.pricePaise / 100).toFixed(2)}</strong>
                            </div>

                            <div className="order-compact-badges">
                              <span className={`order-status ${statusInfo.className}`}>
                                {statusInfo.label}
                              </span>
                              <span className={`order-pay-badge ${isPaid ? "paid" : "unpaid"}`}>
                                {isPaid ? <CheckCircle2 size={12} aria-hidden="true" /> : <WalletCards size={12} aria-hidden="true" />}
                                {isPaid ? "Paid" : "Unpaid"}
                              </span>
                            </div>
                          </div>

                          <div className="order-compact-actions">
                            {canMarkPaid && (
                              <button
                                type="button"
                                className="order-mark-paid-btn"
                                onClick={() => handleMarkAsPaid(job.id)}
                                disabled={payingJobId === job.id}
                              >
                                {payingJobId === job.id ? (
                                  <Loader2 size={13} className="spin" aria-hidden="true" />
                                ) : (
                                  <WalletCards size={13} aria-hidden="true" />
                                )}
                                <span>Mark as Paid</span>
                              </button>
                            )}

                            <div className="order-icon-toolbar" role="toolbar" aria-label="Order quick actions">
                              {job.customerPhone && (
                                <>
                                  <a
                                    href={`tel:${job.customerPhone}`}
                                    className="order-icon-btn"
                                    title={`Call ${maskPhone(job.customerPhone)}`}
                                    aria-label={`Call ${job.customerName || "customer"}`}
                                  >
                                    <Phone size={15} aria-hidden="true" />
                                  </a>
                                  <button
                                    type="button"
                                    className="order-icon-btn"
                                    title="Send SMS update"
                                    aria-label="Send SMS update"
                                    onClick={async () => {
                                      try {
                                        const res = await fetch(`/api/admin/jobs/${job.id}/send-sms`, {
                                          method: "POST",
                                          headers: { "Content-Type": "application/json" },
                                          body: JSON.stringify({ type: "custom" }),
                                        });
                                        if (res.ok) alert(`SMS update sent to ${job.customerPhone}`);
                                        else alert("Failed to dispatch SMS.");
                                      } catch {
                                        alert("Error sending SMS update.");
                                      }
                                    }}
                                  >
                                    <MessageCircle size={15} aria-hidden="true" />
                                  </button>
                                </>
                              )}
                              <Link
                                href={`/admin/jobs/${job.id}`}
                                className="order-icon-btn"
                                title="View order details"
                                aria-label="View order details"
                              >
                                <Eye size={15} aria-hidden="true" />
                              </Link>
                            </div>
                          </div>
                        </div>
                      </article>
                    );
                  })}

                  {total > 0 && (
                    <div className="jobs-count">
                      <span>
                        {hasActiveFilters
                          ? `${filteredJobs.length} matching · ${jobs.length} of ${total} loaded`
                          : `${jobs.length} of ${total} orders`}
                      </span>
                      {hasMore && (
                        <button type="button" className="load-more-btn" onClick={loadMore} disabled={loadingMore}>
                          {loadingMore ? <><Loader2 size={14} className="spin" /> Loading...</> : "Load more"}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </AdminManagementNav>
  );
}
