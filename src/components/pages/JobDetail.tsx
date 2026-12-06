"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { cloneElement, isValidElement, useEffect, useId, useState } from "react";
import {
  ChevronLeft, CreditCard, Printer, RotateCcw, Save, X,
  FileText, Image, CheckCircle2, AlertCircle, Loader2, Circle,
  Upload, Send, FileCheck, IndianRupee,
  Eye, SlidersHorizontal, ScrollText, Info, Clock, User, MessageSquare, Phone
} from "lucide-react";
import { billableSides, paperSizeLabels, selectedPageCount } from "@/lib/pricing";
import { maskPhone } from "@/lib/util";
import { manualPrint } from "@/lib/manualPrint";
import AdminManagementNav from "@/components/AdminManagementNav";
import JobFileViewButton from "@/components/JobFileViewButton";
import { createClient } from "@/lib/supabase/client";

type Detail = {
  job: {
    id: string;
    token: string;
    status: string;
    printType: string;
    copies: number;
    pageRange: string | null;
    paperSize: string;
    layout: string;
    scale: string;
    margins: string;
    pagesPerSheet: number;
    duplex: string;
    hasSpiralBinding: boolean;
    hasCoverFile: boolean;
    pageCount: number;
    pricePaise: number;
    needsConversion: 0 | 1;
    createdAt: string;
    paidAt: string | null;
    deliveryMethod?: "pickup" | "delivery";
    customerName?: string | null;
    customerPhone?: string | null;
    deliveryAddress?: string | null;
    deliveryPincode?: string | null;
    deliveryArea?: string | null;
    deliveryStatus?: "pending" | "packed" | "picked_up" | "out_for_delivery" | "delivered" | null;
    deliveryPersonId?: string | null;
    deliveryPersonName?: string | null;
    customNote?: string | null;
    deliveryLatitude?: number | null;
    deliveryLongitude?: number | null;
    deliveryAccuracyMeters?: number | null;
    deliveryLocationCapturedAt?: string | null;
  };
  file: { id: string; originalName: string; mimeType: string; fileKind: string; sizeBytes: number; purgedAt: string | null } | null;
  files: Array<{ id: string; originalName: string; mimeType: string; fileKind: string; sizeBytes: number; purgedAt: string | null; settings?: { copies?: number; printType?: string } | null }>;
  events: Array<{ id: string; event_type: string; message: string; created_at: string }>;
};

type PrintSettingsForm = {
  printType: string;
  copies: number;
  pageRange: string;
  paperSize: string;
  layout: string;
  scale: string;
  margins: string;
  pagesPerSheet: number;
  duplex: string;
  hasSpiralBinding: boolean;
  hasCoverFile: boolean;
};

const paperSizeOptions = ["A3", "A4", "A5", "A6", "B5", "Letter", "Legal", "Photo"];

export default function JobDetail({ id }: { id: string }) {
  const router = useRouter();
  const [cameFromQueue, setCameFromQueue] = useState(false);
  useEffect(() => {
    setCameFromQueue(document.referrer.includes("/admin") && !document.referrer.includes("/admin/jobs"));
  }, []);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [settings, setSettings] = useState<PrintSettingsForm | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [activeTab, setActiveTab] = useState<"details" | "preview" | "settings" | "log">("details");
  // Which action button is in flight ("paid", "printed", "packed", ...);
  // null when idle. Guards double-submits and drives per-button spinners.
  const [acting, setActing] = useState<string | null>(null);

  async function load(syncSettings = true) {
    const response = await fetch(`/api/admin/jobs/${id}`, { credentials: "include" });
    if (!response.ok) {
      setError("Unable to load job");
      return;
    }
    const nextDetail = await response.json() as Detail;
    setDetail(nextDetail);
    // Only refresh the settings form on explicit loads, never on background
    // polls — otherwise a poll would wipe an admin's unsaved edits.
    if (syncSettings) setSettings(settingsFromJob(nextDetail.job));
  }

  useEffect(() => {
    load();

    let supabaseChannel: ReturnType<ReturnType<typeof createClient>["channel"]> | null = null;
    try {
      const supabase = createClient();
      supabaseChannel = supabase
        .channel(`job-detail-${id}`)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "jobs", filter: `id=eq.${id}` },
          () => {
            if (document.visibilityState === "visible") void load(false);
          }
        )
        .subscribe();
    } catch {
      // Local dev mode fallback
    }

    // Live-refresh job + events fallback every 20s when tab is visible
    const poll = setInterval(() => {
      if (document.visibilityState !== "visible") return;

      setDetail((current) => {
        if (current) {
          if (current.job.status === "cancelled" || current.job.status === "printed") {
            return current;
          }
        }
        load(false);
        return current;
      });
    }, 20000);
    return () => {
      if (supabaseChannel) {
        try {
          const supabase = createClient();
          void supabase.removeChannel(supabaseChannel);
        } catch {}
      }
      clearInterval(poll);
    };
  }, [id]);

  async function setStatus(status: string) {
    if (acting) return;
    setActing(status);
    setError("");
    try {
      const response = await fetch(`/api/admin/jobs/${id}/status`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status })
      });
      const body = await response.json();
      if (!response.ok) {
        setError(body.error ?? "Action failed");
        return;
      }
      await load();
    } finally {
      setActing(null);
    }
  }

  async function reprint() {
    if (acting) return;
    setActing("reprint");
    try {
      const response = await fetch(`/api/admin/jobs/${id}/reprint`, { method: "POST", credentials: "include" });
      const body = await response.json();
      if (!response.ok) {
        setError(body.error ?? "Reprint failed");
        return;
      }
      await load();
    } finally {
      setActing(null);
    }
  }

  async function saveSettings(event: React.FormEvent) {
    event.preventDefault();
    if (!settings) return;
    setError("");
    setSavingSettings(true);
    setSettingsSaved(false);
    try {
      const response = await fetch(`/api/admin/jobs/${id}`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings)
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        setError(body?.error ?? "Unable to save print settings");
        return;
      }
      setSettingsSaved(true);
      setTimeout(() => setSettingsSaved(false), 2000);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save print settings");
    } finally {
      setSavingSettings(false);
    }
  }

  function statusBadge(status: string) {
    const map: Record<string, { label: string; cls: string }> = {
      pending_payment: { label: "Queued", cls: "warn" },
      paid: { label: "Queued", cls: "warn" }, // legacy rows from before payment was decoupled
      approved: { label: "Ready", cls: "ready" },
      printing: { label: "Printing", cls: "info" },
      printed: { label: "Done", cls: "ok" },
      failed: { label: "Failed", cls: "danger" },
      cancelled: { label: "Cancelled", cls: "danger" },
    };
    return map[status] ?? { label: status, cls: "" };
  }

  function formatRupees(paise: number) {
    return `₹ ${(paise / 100).toFixed(2)}`;
  }

  if (!detail) {
    return (
      <main className="shell">
        <div className="job-detail-loading">
          <Loader2 size={32} className="spin" />
          <p>Loading job details...</p>
        </div>
      </main>
    );
  }

  const { job } = detail;
  const files = detail.files ?? (detail.file ? [detail.file] : []);
  const settingsLocked = job.status === "approved" || job.status === "printing";
  const badge = statusBadge(job.status);

  return (
    <AdminManagementNav>
    <main className="admin-shell job-detail-shell">
      {/* Back navigation — router.back() when we arrived from the queue so
          its filter/sort state (kept in the URL) is preserved; plain Link
          otherwise (direct link, new tab). */}
      {cameFromQueue ? (
        <button type="button" onClick={() => router.back()} className="back-link">
          <ChevronLeft size={18} />
          <span>Back to Queue</span>
        </button>
      ) : (
        <Link href="/admin" className="back-link">
          <ChevronLeft size={18} />
          <span>Back to Queue</span>
        </Link>
      )}

      <div className="job-detail-header" data-status={job.status}>
        <div className="job-detail-left">
          <div className="job-detail-token">
            <span>Token</span>
            <strong>{job.token}</strong>
          </div>
          <span className={`status-badge ${badge.cls}`}>{badge.label}</span>
          {job.paidAt ? (
            <span className="status-badge ok">Paid</span>
          ) : job.status !== "cancelled" && (
            <span className="status-badge warn">Unpaid</span>
          )}
          {job.needsConversion === 1 && (
            <span className="conversion-note">Needs conversion</span>
          )}
          <div className="job-detail-sub">
            <Clock size={13} aria-hidden="true" />
            <span>{new Date(job.createdAt).toLocaleString()}</span>
            {job.customerName && (
              <>
                <span className="dot">·</span>
                <User size={13} aria-hidden="true" />
                <span>{job.customerName}</span>
              </>
            )}
            <span className="dot">·</span>
            <span>{maskPhone(job.customerPhone)}</span>
            {job.customerPhone && (
              <a className="call-pill-btn" href={`tel:${job.customerPhone}`} title={`Call ${job.customerName ?? "customer"}`}>
                <Phone size={12} aria-hidden="true" />
                <span>Call</span>
              </a>
            )}
          </div>
        </div>
        <div className="job-detail-right">
          <strong className="job-detail-price">{formatRupees(job.pricePaise)}</strong>
        </div>
      </div>

      {error && (
        <div className="error-banner">
          <AlertCircle size={16} />
          <span>{error}</span>
          <button type="button" onClick={() => setError("")}><X size={14} /></button>
        </div>
      )}

      <ProgressTracker job={job} events={detail.events} />

      <div className="mobile-tabs" role="tablist" aria-label="Job detail sections">
        {([
          { key: "details", label: "Details", icon: Info },
          { key: "preview", label: "Preview", icon: Eye },
          { key: "settings", label: "Settings", icon: SlidersHorizontal },
          { key: "log", label: "Log", icon: ScrollText }
        ] as const).map(({ key, label, icon: TabIcon }) => (
          <button
            type="button"
            key={key}
            id={`tab-${key}`}
            role="tab"
            aria-selected={activeTab === key}
            aria-controls={`panel-${key}`}
            className={`mobile-tab ${activeTab === key ? "active" : ""}`}
            onClick={() => setActiveTab(key)}
          >
            <TabIcon size={15} aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      <div className="job-detail-grid">
        <section
          id="panel-details"
          role="tabpanel"
          aria-labelledby="tab-details"
          aria-hidden={activeTab !== "details"}
          className={`detail-pane detail-pane-details ${activeTab === "details" ? "active" : ""}`}
        >
          <FileCard files={files} jobCopies={job.copies} />
          <SummaryCard job={job} files={files} />
          <CustomNoteCard job={job} />
          <ActionsCard job={job} acting={acting} setStatus={setStatus} reprint={reprint} />
        </section>

        <section
          id="panel-preview"
          role="tabpanel"
          aria-labelledby="tab-preview"
          aria-hidden={activeTab !== "preview"}
          className={`detail-pane detail-pane-preview ${activeTab === "preview" ? "active" : ""}`}
        >
          <PreviewCard files={files} job={job} />
        </section>

        <section
          id="panel-settings"
          role="tabpanel"
          aria-labelledby="tab-settings"
          aria-hidden={activeTab !== "settings"}
          className={`detail-pane detail-pane-settings ${activeTab === "settings" ? "active" : ""}`}
        >
          <SettingsCard
            settings={settings}
            settingsLocked={settingsLocked}
            savingSettings={savingSettings}
            settingsSaved={settingsSaved}
            setSettings={setSettings}
            saveSettings={saveSettings}
          />
        </section>

        <section
          id="panel-log"
          role="tabpanel"
          aria-labelledby="tab-log"
          aria-hidden={activeTab !== "log"}
          className={`detail-pane detail-pane-log ${activeTab === "log" ? "active" : ""}`}
        >
          <EventLogCard events={detail.events} />
        </section>
      </div>
    </main>
    </AdminManagementNav>
  );
}

function FileCard({ files, jobCopies }: { files: Detail["files"]; jobCopies: number }) {
  if (files.length === 0) return null;
  if (files.length === 1) {
    const file = files[0];
    const copies = file.settings?.copies ?? jobCopies;
    return (
      <div className="detail-card">
        <h3 className="card-title">
          {file.fileKind === "image" ? <Image size={16} /> : <FileText size={16} />}
          File
        </h3>
        <div className="file-info-row">
          <span className="file-name-display">{file.originalName}</span>
        </div>
        <div className="file-meta">
          <span>{(file.sizeBytes / 1024).toFixed(1)} KB</span>
          <span className="dot">·</span>
          <span>{file.fileKind.toUpperCase()}</span>
          {copies > 1 && (
            <>
              <span className="dot">·</span>
              <span>× {copies} copies</span>
            </>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="detail-card">
      <h3 className="card-title">
        <FileText size={16} />
        Files ({files.length})
      </h3>
      <div className="file-list">
        {files.map((file) => (
          <div className="file-info-row" key={file.id}>
            <span className="file-name-display">{file.originalName}</span>
            <div className="file-meta">
              <span>{(file.sizeBytes / 1024).toFixed(1)} KB</span>
              <span className="dot">·</span>
              <span>{file.fileKind.toUpperCase()}</span>
              <span className="dot">·</span>
              <span>× {file.settings?.copies ?? jobCopies} {(file.settings?.copies ?? jobCopies) === 1 ? "copy" : "copies"}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function SummaryCard({ job, files }: { job: Detail["job"]; files: Detail["files"] }) {
  // Bulk jobs can carry per-file copy counts (job_files.settings_json) that
  // differ from the job-level default — show each file's effective count so
  // staff see what the agent will actually print before releasing.
  const copiesLabel = files.length > 1 && files.some((f) => f.settings?.copies != null)
    ? files.map((f) => `×${f.settings?.copies ?? job.copies}`).join(" + ")
    : String(job.copies);
  // Pages after the customer's page range / N-up / copies — the count that
  // actually comes out of the printer, not the uploaded page count.
  const pages = selectedPageCount(job.pageCount, job.pageRange);
  const perCopy = billableSides(job.pageCount, job.pageRange, job.pagesPerSheet);
  const totalPages = perCopy * Math.max(1, job.copies);
  const rows = [
    ["Type", job.printType === "bw" ? "Black & White" : "Color"],
    ["Copies", copiesLabel],
    ["Pages", job.pageRange?.trim() ? `${pages} of ${job.pageCount} selected` : String(job.pageCount)],
    ["Total pages", perCopy !== pages || job.copies > 1 ? `${totalPages} (${perCopy} × ${job.copies})` : String(totalPages)],
    ["Paper", paperSizeLabels[job.paperSize as keyof typeof paperSizeLabels] || job.paperSize],
    ["Layout", titleCase(job.layout)],
    ["Scale", scaleLabel(job.scale)],
    ["Sides", job.duplex === "simplex" || !job.duplex ? "Single-sided" : "Double-sided"],
    ["Margins", titleCase(job.margins || "default")],
    ["Pages/Sheet", String(job.pagesPerSheet ?? 1)],
    ["Uploaded", new Date(job.createdAt).toLocaleString()]
  ];

  return (
    <div className="detail-card">
      <h3 className="card-title"><Printer size={16} /> Print Summary</h3>
      <div className="summary-list">
        {rows.map(([label, value]) => (
          <div className="summary-row" key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}

function CustomNoteCard({ job }: { job: Detail["job"] }) {
  if (!job.customNote) return null;
  return (
    <div className="detail-card" style={{ borderLeft: "3px solid var(--primary-color)" }}>
      <h3 className="card-title"><MessageSquare size={16} /> Customer Instructions</h3>
      <p style={{ margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{job.customNote}</p>
    </div>
  );
}

function ActionsCard({
  job,
  acting,
  setStatus,
  reprint
}: {
  job: Detail["job"];
  acting: string | null;
  setStatus: (status: string) => void;
  reprint: () => void;
}) {
  const [printing, setPrinting] = useState(false);
  const busy = acting !== null || printing;
  // Auto = release to the agent queue; Manual = print via the browser dialog
  // right now, no agent involved.
  const [printMode, setPrintMode] = useState<"auto" | "manual">("auto");

  async function handleManualPrint() {
    setPrinting(true);
    const res = await manualPrint(job.id);
    setPrinting(false);
    if (!res.ok) alert(res.error);
  }

  return (
    <div className="detail-card">
      <h3 className="card-title"><SlidersHorizontal size={16} /> Actions</h3>
      <div className="detail-action-grid">
        {(job.status === "pending_payment" || job.status === "paid") && (
          <div className="print-mode-group">
            <div className="print-mode-switch" role="group" aria-label="Print mode">
              <button type="button" className={`print-mode-opt ${printMode === "auto" ? "active" : ""}`} onClick={() => setPrintMode("auto")}>
                Auto
              </button>
              <button type="button" className={`print-mode-opt ${printMode === "manual" ? "active" : ""}`} onClick={() => setPrintMode("manual")}>
                Manual
              </button>
            </div>
            <button
              type="button"
              className="job-btn release"
              onClick={() => printMode === "manual" ? handleManualPrint() : setStatus("approved")}
              disabled={busy}
            >
              {((printMode === "manual" && printing) || acting === "approved") ? <Loader2 size={16} className="spin" /> : <Printer size={16} />}
              {printMode === "manual" ? "Manual Print" : "Release Print"}
            </button>
          </div>
        )}
        {!job.paidAt && job.status !== "cancelled" && (
          <button type="button" className="job-btn paid" onClick={() => setStatus("paid")} disabled={busy}>
            {acting === "paid" ? <Loader2 size={16} className="spin" /> : <CreditCard size={16} />} Mark as Paid
          </button>
        )}
        {(job.status === "approved" || job.status === "printing" || job.status === "failed") && (
          <button type="button" className="job-btn done" onClick={() => setStatus("printed")} disabled={busy}>
            {acting === "printed" ? <Loader2 size={16} className="spin" /> : <CheckCircle2 size={16} />} Mark Done
          </button>
        )}
        {(job.status === "printed" || job.status === "failed") && (
          <button type="button" className="job-btn reprint" onClick={reprint} disabled={busy}>
            {acting === "reprint" ? <Loader2 size={16} className="spin" /> : <RotateCcw size={16} />} {job.status === "failed" ? "Retry Print" : "Reprint"}
          </button>
        )}
        {!["pending_payment", "paid", "cancelled"].includes(job.status) && (
          <button
            type="button"
            className="job-btn manual"
            onClick={handleManualPrint}
            disabled={printing}
            title="Backup: print via the browser/Windows print dialog"
          >
            {printing ? <Loader2 size={16} className="spin" /> : <Printer size={16} />} Manual Print
          </button>
        )}
        {!["printed", "cancelled", "failed", "expired"].includes(job.status) && (
          <button type="button" className="job-btn cancel-text" onClick={() => setStatus("cancelled")} disabled={busy}>
            {acting === "cancelled" ? <Loader2 size={16} className="spin" /> : <X size={16} />} Cancel
          </button>
        )}
      </div>
    </div>
  );
}

function PreviewCard({ files, job }: { files: Detail["files"]; job: Detail["job"] }) {
  const [selectedFileId, setSelectedFileId] = useState<string | undefined>(files[0]?.id);

  if (files.length === 0) return null;
  const file = files.find((f) => f.id === selectedFileId) ?? files[0];
  const previewUrl = `/api/uploads/${file.id}`;
  const isBw = job.printType === "bw";

  return (
    <div className="detail-card">
      <div className="preview-card-head" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
        <h3 className="card-title" style={{ margin: 0 }}>
          {file.fileKind === "pdf" ? <FileText size={16} /> : <Image size={16} />}
          Preview
        </h3>
        <JobFileViewButton
          files={files.map((f) => ({ id: f.id, name: f.originalName, mimeType: f.mimeType }))}
          label="Open Fullscreen Viewer"
          variant="primary"
        />
      </div>
      {/* Mirror what the job actually prints as, not just the raw file */}
      <div className="print-sim-chips">
        <span className={`sim-chip ${isBw ? "sim-chip-bw" : "sim-chip-color"}`}>{isBw ? "Prints B&W" : "Prints color"}</span>
        <span className="sim-chip">{job.duplex === "simplex" || !job.duplex ? "Single-sided" : "Double-sided"}</span>
        {job.pagesPerSheet > 1 && <span className="sim-chip">{job.pagesPerSheet} pages/sheet</span>}
        {job.copies > 1 && <span className="sim-chip">{job.copies} copies</span>}
      </div>
      {files.length > 1 && (
        <div className="preview-file-switcher">
          {files.map((f, i) => (
            <button
              type="button"
              key={f.id}
              className={`preview-file-btn ${f.id === file.id ? "active" : ""}`}
              onClick={() => setSelectedFileId(f.id)}
              title={f.originalName}
            >
              {i + 1}
            </button>
          ))}
        </div>
      )}
      <div className={`admin-preview-area ${isBw ? "bw-sim" : ""}`}>
        {file.purgedAt ? (
          <div className="doc-preview-note">
            <FileText size={40} />
            <p>File removed for privacy</p>
            <span>Uploaded files are deleted after the retention period; order details are kept.</span>
          </div>
        ) : file.fileKind === "pdf" ? (
          <iframe src={previewUrl} className="preview-iframe" title="File Preview" />
        ) : file.fileKind === "image" ? (
          <img src={previewUrl} alt={file.originalName} className="preview-image" />
        ) : (
          <div className="doc-preview-note">
            <FileText size={40} />
            <p>DOC/DOCX preview not available</p>
            <span>File will be reviewed at the shop</span>
          </div>
        )}
      </div>
    </div>
  );
}

function SettingsCard({
  settings,
  settingsLocked,
  savingSettings,
  settingsSaved,
  setSettings,
  saveSettings
}: {
  settings: PrintSettingsForm | null;
  settingsLocked: boolean;
  savingSettings: boolean;
  settingsSaved: boolean;
  setSettings: React.Dispatch<React.SetStateAction<PrintSettingsForm | null>>;
  saveSettings: (event: React.FormEvent) => void;
}) {
  if (!settings) return null;

  return (
    <div className="detail-card settings-card">
      <h3 className="card-title"><Save size={16} /> Edit Settings</h3>
      {settingsLocked && (
        <div className="settings-locked-note">
          <AlertCircle size={14} />
          Settings are locked while job is being processed
        </div>
      )}
      <form className="settings-form" onSubmit={saveSettings}>
        <div className="settings-grid">
          <SettingsField label="Print Type">
            <div className="seg" role="group" aria-label="Print Type">
              <button type="button" className={`seg-btn ${settings.printType === "bw" ? "active" : ""}`} onClick={() => setSettings({ ...settings, printType: "bw" })} disabled={settingsLocked} aria-pressed={settings.printType === "bw"}>B&W</button>
              <button type="button" className={`seg-btn ${settings.printType === "color" ? "active" : ""}`} onClick={() => setSettings({ ...settings, printType: "color" })} disabled={settingsLocked} aria-pressed={settings.printType === "color"}>Color</button>
            </div>
          </SettingsField>
          <SettingsField label="Copies">
            <input type="number" min="1" max="99" value={settings.copies} disabled={settingsLocked} onChange={(e) => setSettings({ ...settings, copies: Number(e.target.value) })} />
          </SettingsField>
          <SettingsField label="Page Range">
            <input placeholder="All or 1-5" value={settings.pageRange} disabled={settingsLocked} onChange={(e) => setSettings({ ...settings, pageRange: e.target.value })} />
          </SettingsField>
          <SettingsField label="Paper Size">
            <select className="mobile-select" value={settings.paperSize} disabled={settingsLocked} onChange={(e) => setSettings({ ...settings, paperSize: e.target.value })}>
              {paperSizeOptions.map((size) => (
                <option key={size} value={size}>{paperSizeLabels[size as keyof typeof paperSizeLabels] || size}</option>
              ))}
            </select>
          </SettingsField>
          <SettingsField label="Layout">
            <div className="seg" role="group" aria-label="Layout">
              <button type="button" className={`seg-btn ${settings.layout === "portrait" ? "active" : ""}`} onClick={() => setSettings({ ...settings, layout: "portrait" })} disabled={settingsLocked} aria-pressed={settings.layout === "portrait"}>Portrait</button>
              <button type="button" className={`seg-btn ${settings.layout === "landscape" ? "active" : ""}`} onClick={() => setSettings({ ...settings, layout: "landscape" })} disabled={settingsLocked} aria-pressed={settings.layout === "landscape"}>Landscape</button>
            </div>
          </SettingsField>
          <SettingsField label="Scale">
            <select value={settings.scale} disabled={settingsLocked} onChange={(e) => setSettings({ ...settings, scale: e.target.value })}>
              <option value="default">Auto</option>
              <option value="fit">Fit to Page</option>
              <option value="shrink">Shrink if Oversized</option>
              <option value="noscale">Actual Size</option>
            </select>
          </SettingsField>
          <SettingsField label="Margins">
            <select value={settings.margins} disabled={settingsLocked} onChange={(e) => setSettings({ ...settings, margins: e.target.value })}>
              <option value="default">Default</option>
              <option value="minimum">Minimum</option>
              <option value="none">None</option>
            </select>
          </SettingsField>
          <SettingsField label="Pages per Sheet">
            <select value={settings.pagesPerSheet} disabled={settingsLocked} onChange={(e) => setSettings({ ...settings, pagesPerSheet: Number(e.target.value) })}>
              <option value={1}>1</option>
              <option value={2}>2</option>
              <option value={4}>4</option>
              <option value={6}>6</option>
              <option value={9}>9</option>
              <option value={16}>16</option>
            </select>
          </SettingsField>
          <SettingsField label="Sides">
            <select value={settings.duplex} disabled={settingsLocked} onChange={(e) => setSettings({ ...settings, duplex: e.target.value })}>
              <option value="simplex">Single-sided</option>
              <option value="long-edge">Double-sided (long edge)</option>
              <option value="short-edge">Double-sided (short edge)</option>
            </select>
          </SettingsField>
          <SettingsField label="Spiral Binding">
            <button type="button" role="switch" aria-checked={settings.hasSpiralBinding} className={`switch ${settings.hasSpiralBinding ? "on" : ""}`} onClick={() => setSettings({ ...settings, hasSpiralBinding: !settings.hasSpiralBinding })} disabled={settingsLocked} aria-label="Spiral Binding" />
          </SettingsField>
          <SettingsField label="Cover File">
            <button type="button" role="switch" aria-checked={settings.hasCoverFile} className={`switch ${settings.hasCoverFile ? "on" : ""}`} onClick={() => setSettings({ ...settings, hasCoverFile: !settings.hasCoverFile })} disabled={settingsLocked} aria-label="Cover File" />
          </SettingsField>
        </div>
        <div className="settings-actions">
          <button type="submit" className="job-btn release settings-save-btn" disabled={savingSettings || settingsLocked}>
            {savingSettings ? <><Loader2 size={15} className="spin" /> Saving...</> : <><Save size={15} /> Save Settings</>}
          </button>
          {settingsSaved && <span className="saved-msg"><CheckCircle2 size={14} /> Saved</span>}
        </div>
      </form>
    </div>
  );
}

function SettingsField({ label, children }: { label: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <div className="settings-field">
      <label htmlFor={id}>{label}</label>
      {isValidElement(children) ? cloneElement(children as React.ReactElement<{ id?: string }>, { id }) : children}
    </div>
  );
}

function ProgressTracker({ job, events }: { job: Detail["job"]; events: Detail["events"] }) {
  const types = new Set(events.map((e) => e.event_type));
  const fmt = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const eventTime = (type: string) => {
    const found = events.find((e) => e.event_type === type);
    return found ? fmt(found.created_at) : "";
  };

  const s = job.status;
  const failed = s === "failed";
  const cancelled = s === "cancelled";

  const steps = [
    { key: "created", label: "Submitted", icon: FileText, done: true, time: fmt(job.createdAt) },
    { key: "paid", label: "Payment received", icon: IndianRupee,
      done: Boolean(job.paidAt), time: eventTime("paid") },
    { key: "approved", label: "Released to print", icon: Printer,
      done: ["approved", "printing", "printed"].includes(s) || types.has("approved"), time: eventTime("approved") },
    { key: "downloaded", label: "File downloaded", icon: Upload,
      done: types.has("downloaded") || s === "printed", time: eventTime("downloaded") },
    { key: "spooling", label: "Sent to printer", icon: Send,
      done: types.has("spooling") || s === "printed", time: eventTime("spooling") },
    { key: "printed", label: "Printed successfully", icon: FileCheck,
      done: s === "printed" || types.has("printed"), time: eventTime("printed") },
  ];

  // The active step is the first not-yet-done one (unless terminal/failed).
  const activeIdx = failed || cancelled ? -1 : steps.findIndex((st) => !st.done);
  const failIdx = failed ? steps.findIndex((st) => !st.done) : -1;
  const lastFail = failed ? [...events].reverse().find((e) => e.event_type === "failed") : null;

  return (
    <div className="progress-tracker">
      <div className="pt-head">
        <h3 className="card-title">Print Progress</h3>
        {failed && <span className="status-badge danger">Failed</span>}
        {cancelled && <span className="status-badge danger">Cancelled</span>}
        {s === "printed" && <span className="status-badge ok">Completed</span>}
      </div>
      <div className="pt-steps">
        {steps.map((st, i) => {
          const isActive = i === activeIdx;
          const isFail = i === failIdx;
          const cls = st.done ? "done" : isFail ? "failed" : isActive ? "active" : "pending";
          const Icon = st.icon;
          return (
            <div className={`pt-step ${cls}`} key={st.key}>
              <span className="pt-marker">
                {st.done ? <CheckCircle2 size={16} />
                  : isFail ? <AlertCircle size={16} />
                  : isActive ? <Loader2 size={16} className="spin" />
                  : <Icon size={14} />}
              </span>
              <span className="pt-label">{st.label}</span>
              {st.time && <span className="pt-time">{st.time}</span>}
            </div>
          );
        })}
      </div>
      {lastFail && <div className="pt-error">{lastFail.message}</div>}
    </div>
  );
}

const EVENT_LABELS: Record<string, string> = {
  created: "Submitted",
  paid: "Payment received",
  approved: "Released to print",
  downloaded: "File downloaded",
  spooling: "Sent to printer",
  printed: "Printed",
  failed: "Failed",
  cancelled: "Cancelled",
  manual_print: "Manual print",
  retried: "Reprinted",
};

function eventLabel(type: string) {
  return EVENT_LABELS[type] ?? titleCase(type);
}

function EventLogCard({ events }: { events: Detail["events"] }) {
  return (
    <div className="detail-card">
      <h3 className="card-title"><ScrollText size={16} /> Event Log</h3>
      <div className="event-log">
        {events.length === 0 ? (
          <p className="empty-log">No events yet.</p>
        ) : (
          events.map((event) => (
            <div key={event.id} className="event-item">
              <span className="event-time">{new Date(event.created_at).toLocaleString()}</span>
              <span className="event-type">{eventLabel(event.event_type)}</span>
              <span className="event-msg">{event.message}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function settingsFromJob(job: Detail["job"]): PrintSettingsForm {
  return {
    printType: job.printType,
    copies: job.copies,
    pageRange: job.pageRange ?? "",
    paperSize: job.paperSize,
    layout: job.layout ?? "portrait",
    scale: job.scale ?? "default",
    margins: job.margins ?? "default",
    pagesPerSheet: job.pagesPerSheet ?? 1,
    duplex: job.duplex ?? "simplex",
    hasSpiralBinding: job.hasSpiralBinding ?? false,
    hasCoverFile: job.hasCoverFile ?? false,
  };
}

function scaleLabel(value: string) {
  const map: Record<string, string> = {
    default: "Auto", fit: "Fit to Page", shrink: "Shrink if Oversized", noscale: "Actual Size"
  };
  return map[value] ?? value;
}

function titleCase(value: string) {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

