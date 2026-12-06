"use client";

import { memo, useEffect, useRef, useState } from "react";
import {
  AlertTriangle, Check, Clock, CreditCard, Eye, FileText, Loader2,
  MessageCircleWarning, Phone, Printer, RefreshCw, X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { manualPrint } from "@/lib/manualPrint";
import { billableSides, selectedPageCount } from "@/lib/pricing";
import { maskPhone } from "@/lib/util";
import Badge, { type BadgeVariant } from "@/components/ui/Badge";
import type { Job, PrinterOption } from "@/lib/types";

// What the agent will actually feed the printer after the customer's page
// range, N-up layout and copies are applied. Job-level values only — bulk
// per-file overrides aren't on the queue payload.
function pageTotalsLabel(job: Job) {
  const pages = selectedPageCount(job.pageCount, job.pageRange);
  const perCopy = billableSides(job.pageCount, job.pageRange, job.pagesPerSheet);
  const copies = Math.max(1, job.copies);
  const total = perCopy * copies;
  const plural = (n: number) => (n === 1 ? "page" : "pages");
  if (total === pages) return `${total} ${plural(total)} total`;
  const parts = [`${pages} ${plural(pages)}`];
  if (job.pageRange?.trim()) parts[0] += " selected";
  if (perCopy !== pages) parts.push(`${perCopy}/copy`);
  if (copies > 1) parts.push(`× ${copies}`);
  return `${parts.join(" · ")} = ${total} ${plural(total)} total`;
}

// Memoized (see export below): the dashboard re-renders on every poll tick /
// poll, and without memo every card re-rendered each time. Callbacks take the
// job id so the parent can pass stable useCallback references.
function JobCard({
  job,
  selectionIndex,
  index,
  onToggleSelect,
  onAction,
  onView,
  actionLoading,
  onNotify,
  agentOffline,
  printers = [],
  defaultPrinter = "",
  printerCanDuplex
}: {
  job: Job;
  selectionIndex: number;   // 0 = not selected; 1+ = print order position
  index: number;
  onToggleSelect: (jobId: string) => void;
  onAction: (jobId: string, action: string, targetPrinter?: string) => void;
  onView: (jobId: string) => void;
  actionLoading: boolean;
  onNotify: (kind: "ok" | "err", msg: string) => void;
  agentOffline?: boolean;
  printers?: PrinterOption[];
  defaultPrinter?: string;
  // Whether the printer currently assigned to this job's mode (B/W or Color)
  // supports duplex. Undefined = unknown (printer list not loaded yet) — no warning shown.
  printerCanDuplex?: boolean;
}) {
  const isSelected = selectionIndex > 0;
  // Print-progress status only — payment is tracked separately via job.paidAt
  // (see the paid pill below) so a job can be released/printed before it's paid.
  // Variant mapping follows docs/UI_UX_PLAN.md §1.2.
  const statusMap: Record<string, { label: string; variant: BadgeVariant; icon: LucideIcon }> = {
    pending_payment: { label: "Queued", variant: "info", icon: Clock },
    paid: { label: "Queued", variant: "info", icon: Clock }, // legacy rows from before payment was decoupled
    approved: { label: "Ready", variant: "primary", icon: Check },
    printing: { label: "Printing", variant: "primary", icon: Printer },
    printed: { label: "Done", variant: "success", icon: Check },
    failed: { label: "Failed", variant: "danger", icon: AlertTriangle },
    cancelled: { label: "Cancelled", variant: "neutral", icon: X },
  };

  const status = statusMap[job.status] || { label: job.status, variant: "neutral" as BadgeVariant, icon: Clock };
  const formatRupees = (paise: number) => `₹${(paise / 100).toFixed(2)}`;
  const [selectedPrinter, setSelectedPrinter] = useState(
    () => job.targetPrinter || defaultPrinter || printers[0]?.name || ""
  );
  useEffect(() => {
    setSelectedPrinter((prev) => prev || job.targetPrinter || defaultPrinter || printers[0]?.name || "");
  }, [job.targetPrinter, defaultPrinter, printers]);

  const handleActionClick = (action: string) => {
    if (action === "approved") {
      onAction(job.id, action, selectedPrinter || defaultPrinter || undefined);
    } else {
      onAction(job.id, action);
    }
  };

  const [printing, setPrinting] = useState(false);
  // Auto = release to the agent queue; Manual = print via the browser dialog
  // right now, no agent involved. Sticky per-card while it's on screen.
  const [printMode, setPrintMode] = useState<"auto" | "manual">("auto");
  const handleManualPrint = async (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setPrinting(true);
    const res = await manualPrint(job.id);
    setPrinting(false);
    if (!res.ok) onNotify("err", res.error ?? "Manual print failed");
  };

  // Flash the card briefly whenever its status changes (poll refresh or action) so
  // staff notice updates without watching every row.
  const [flash, setFlash] = useState(false);
  const prevStatusRef = useRef(job.status);
  useEffect(() => {
    if (prevStatusRef.current === job.status) return;
    prevStatusRef.current = job.status;
    setFlash(true);
    const t = setTimeout(() => setFlash(false), 900);
    return () => clearTimeout(t);
  }, [job.status]);

  return (
    <div className={`job-card ${job.status} ${flash ? "flash" : ""}`} style={{ animationDelay: `${Math.min(index, 8) * 35}ms` }}>
      <button
        className={`job-checkbox ${isSelected ? "selected" : ""}`}
        onClick={(e) => { e.stopPropagation(); onToggleSelect(job.id); }}
        aria-label={isSelected ? `Deselect job (position ${selectionIndex})` : "Select job"}
        type="button"
      >
        <span className={`checkbox-circle ${isSelected ? "checked numbered" : ""}`}>
          {isSelected ? selectionIndex : null}
        </span>
      </button>

      <div className="job-content">
        <div className="job-header">
          <div className="job-title">
            <span className="queue-num">#{job.queuePosition}</span>
            <span className="job-token">Token {job.token}</span>
            {job.customerName && <span className="job-customer-name">{job.customerName}</span>}
            {job.customerPhone ? (
              <span className="job-phone-wrap" onClick={(e) => e.stopPropagation()}>
                <span className="job-customer-name">· {maskPhone(job.customerPhone)}</span>
                <a
                  className="call-pill-btn"
                  href={`tel:${job.customerPhone}`}
                  title={`Call ${job.customerName ?? "customer"}`}
                >
                  <Phone size={12} aria-hidden="true" />
                  <span>Call</span>
                </a>
              </span>
            ) : (
              <span className="job-customer-muted">· No number provided</span>
            )}
          </div>
        </div>

        <div className="job-details">
          <span className="file-name">
            {job.fileCount != null && job.fileCount > 1 && (
              <span className="file-count-pill">
                <FileText size={11} aria-hidden="true" />
                {job.fileCount} files
              </span>
            )}
            {job.file?.originalName || "No file"}
          </span>
          <div className="job-time">
            <span>{new Date(job.createdAt).toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "2-digit" })} at {new Date(job.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
          </div>
          <div className="job-time job-total-pages" title="Total pages the printer will produce after page range, pages per sheet and copies">
            <span>{pageTotalsLabel(job)}</span>
          </div>
        </div>

        {/* Duplex-capability warning disabled for now — Windows detection is
            unreliable for host-based drivers (e.g. Konica Minolta reports no
            duplex despite supporting it). Re-enable if wanted:
        {job.duplex !== "simplex" && printerCanDuplex === false && (
          <div className="job-warning">
            <AlertTriangle size={14} aria-hidden="true" />
            Double-sided job — the assigned printer reports no duplex support.
          </div>
        )} */}

        {job.needsConversion === 1 && (
          <div className="job-warning">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
              <line x1="12" y1="9" x2="12" y2="13"></line>
              <line x1="12" y1="17" x2="12.01" y2="17"></line>
            </svg>
            Needs conversion before printing
          </div>
        )}

        {(job.hasSpiralBinding || job.hasCoverFile || job.hasBondPaper) && (
          <div className="job-addons-row">
            {job.hasSpiralBinding && <span className="job-addon-chip">Spiral Bound</span>}
            {job.hasCoverFile && <span className="job-addon-chip">Cover File</span>}
            {job.hasBondPaper && <span className="job-addon-chip">Bond Paper</span>}
          </div>
        )}

        {/* Customer-reported issue from /track — surfaced until staff resolves it. */}
        {job.issueReportedAt && !job.issueResolvedAt && (
          <div className="job-issue-flag" role="alert">
            <MessageCircleWarning size={14} aria-hidden="true" />
            <span className="job-issue-note" title={job.issueNote ?? undefined}>{job.issueNote || "Customer reported an issue"}</span>
            <button
              type="button"
              className="job-issue-resolve"
              onClick={(e) => { e.stopPropagation(); onAction(job.id, "resolve_issue"); }}
              disabled={actionLoading}
            >
              {actionLoading ? <Loader2 size={12} className="spin" /> : null}
              Resolve
            </button>
          </div>
        )}
      </div>

      <div className="job-side">
        <div className="job-actions">

          {/* Zone 1 — status: what state this job is in right now. */}
          <div className="job-actions-status">
            <Badge variant={status.variant} icon={status.icon}>{status.label}</Badge>
            {job.fileDeleted && (
              <Badge variant="neutral">File Auto-Deleted by System</Badge>
            )}
          </div>

          {/* Zone 2 — primary action: the one thing to do next for this job. */}
          <div className="job-actions-primary">
            {(job.status === "pending_payment" || job.status === "paid") && (
              <div className="print-mode-group">
                <div className="print-mode-switch" role="group" aria-label="Print mode">
                  <button type="button" className={`print-mode-opt ${printMode === "auto" ? "active" : ""}`} onClick={() => setPrintMode("auto")} disabled={job.fileDeleted}>
                    Auto
                  </button>
                  <button type="button" className={`print-mode-opt ${printMode === "manual" ? "active" : ""}`} onClick={() => setPrintMode("manual")} disabled={job.fileDeleted}>
                    Manual
                  </button>
                </div>
                {printMode === "auto" && !agentOffline && !job.fileDeleted && printers.length > 1 && (
                  <select
                    className="job-printer-select"
                    aria-label="Select machine/printer for this job"
                    title="Choose which printer/Xerox machine to send this job to"
                    value={selectedPrinter}
                    onChange={(e) => setSelectedPrinter(e.target.value)}
                    style={{
                      height: 34,
                      maxWidth: 160,
                      padding: "0 8px",
                      borderRadius: 8,
                      border: "1px solid var(--line)",
                      background: "var(--panel, #fff)",
                      color: "var(--ink)",
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    {printers.map((p) => (
                      <option key={p.name} value={p.name}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  className="job-btn release"
                  onClick={(e) => printMode === "manual" ? handleManualPrint(e) : handleActionClick("approved")}
                  disabled={Boolean(job.fileDeleted) || (printMode === "manual" ? printing : actionLoading)}
                >
                  {(printMode === "manual" ? printing : actionLoading) ? <Loader2 size={14} className="spin" /> : <Printer size={14} />}
                  <span>{printMode === "manual" ? "Manual Print" : "Release"}</span>
                </button>
              </div>
            )}
            {(job.status === "approved" || job.status === "printing" || job.status === "failed") && (
              <button type="button" className="job-btn done" onClick={() => handleActionClick("printed")} disabled={actionLoading}>
                {actionLoading ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
                <span>Done</span>
              </button>
            )}
            {(job.status === "printed" || job.status === "failed") && (
              <button type="button" className="job-btn reprint" onClick={() => handleActionClick("reprint")} disabled={Boolean(job.fileDeleted) || actionLoading}>
                {actionLoading ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
                <span>{job.status === "failed" ? "Retry" : "Reprint"}</span>
              </button>
            )}
            {agentOffline && (job.status === "pending_payment" || job.status === "paid" || job.status === "approved" || job.status === "printing" || job.status === "failed") && (
              <button
                type="button"
                className="job-btn reprint"
                onClick={handleManualPrint}
                disabled={Boolean(job.fileDeleted) || printing}
                title={job.fileDeleted ? "File was auto-deleted by system" : "Print agent is offline — open browser print dialog directly without downloading"}
              >
                {printing ? <Loader2 size={14} className="spin" /> : <Printer size={14} />}
                <span>Print via Browser</span>
              </button>
            )}
          </div>

          {/* Zone 3 — utility + destructive: secondary, icon-only, visually
            demoted behind a divider so they never compete with the primary
            action. Cancel stays red and last, but now reads as "the other
            group" instead of just another button in the same row. */}
          <div className="job-actions-utility">
            {!["pending_payment", "paid", "cancelled"].includes(job.status) && !(agentOffline && ["approved", "printing", "failed"].includes(job.status)) && (
              <button
                type="button"
                className="job-btn manual"
                onClick={handleManualPrint}
                disabled={Boolean(job.fileDeleted) || printing}
                aria-label="Manual print via browser dialog"
                title={job.fileDeleted ? "File was auto-deleted by system" : "Backup: print via the browser/Windows print dialog"}
              >
                {printing ? <Loader2 size={14} className="spin" /> : <Printer size={14} />}
              </button>
            )}
            <button type="button" className="job-btn view" onClick={(event) => { event.preventDefault(); event.stopPropagation(); onView(job.id); }} aria-label="Open job details">
              <Eye size={14} />
            </button>
            {job.status !== "printed" && job.status !== "cancelled" && (
              <button type="button" className="job-btn cancel" onClick={() => handleActionClick("cancelled")} disabled={actionLoading} aria-label="Cancel job">
                {actionLoading ? <Loader2 size={14} className="spin" /> : <X size={14} />}
              </button>
            )}
          </div>
        </div>

        {/* Payment strip: right-aligned under the action row — amount, then
          payment status, then the pay action. One glance, one place. */}
        <div className="job-pay-row">
          <span className="job-price">
            {job.paidAt ? formatRupees(job.pricePaise) : `Amount to Collect: ${formatRupees(job.pricePaise)}`}
          </span>
          {job.paidAt ? (
            <Badge variant="success" icon={Check}>
              {job.paidVia === "online" ? "Paid online" : "Paid"}
            </Badge>
          ) : job.status !== "cancelled" ? (
            <Badge variant="warning" icon={CreditCard}>Unpaid</Badge>
          ) : null}
          {!job.paidAt && job.status !== "cancelled" && (
            <button type="button" className="job-btn paid" onClick={() => handleActionClick("paid")} disabled={actionLoading} aria-label="Mark as paid">
              {actionLoading ? <Loader2 size={14} className="spin" /> : <CreditCard size={14} />}
              <span>Mark as Paid</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default memo(JobCard);
