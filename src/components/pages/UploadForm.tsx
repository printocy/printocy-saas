"use client";

import { useEffect, useMemo, useState, useRef } from "react";
import Link from "next/link";
import { UploadCloud, FileText, Image, ArrowLeft, ArrowRight, Check, Eye, Loader2, File, Settings2, Printer, Copy, X, Search, CreditCard, RefreshCw, Info, AlertCircle, Heart } from "lucide-react";
import { DEFAULT_PAPER_SIZE_PRICES, formatRupees, paperSizeExtraPaise, paperSizeLabels, calculateSpiralBindingPrice, calculatePrice, effectiveFileSettings, isAcceptingOrders, weeklyScheduleLines, WEEKDAY_ISO } from "@/lib/pricing";
import { estimatePdfPages } from "@/lib/pdf-pages";
import { MAX_BULK_FILES } from "@/lib/limits";
import type { FileSettingsOverride } from "@/lib/types";

import BulkThumb from "../upload/BulkThumb";
import PdfCanvasPreview from "../upload/PdfCanvasPreview";
import ImageSheetPreview from "../upload/ImageSheetPreview";
import ResultScreen from "../upload/ResultScreen";
import { estimateRange, fallbackUploadLimit, formatMb, MAX_UPLOAD_BYTES, MAX_UPLOAD_MB, type Pricing } from "../upload/shared";
import LoginNudgePopup from "@/components/ui/LoginNudgePopup";
import { createClient } from "@/lib/supabase/client";
import { chunkedUpload, CHUNK_THRESHOLD_BYTES } from "@/lib/chunked-upload";
import { compressImageInWorker } from "@/lib/image-compress";
import { extractPagesFromPDF } from "@/lib/pdf-split";

type Step = "upload" | "settings" | "preview" | "converting" | "done" | "docx-warning";
type PageRangeMode = "all" | "custom";
type AdvancedPageRules = {
  colorPages: string;
  bwPages: string;
  skipPages: string;
  blankAfterPage: string;
  coverPageMode: boolean;
};

function parsePageSet(expr: string, maxPages: number): Set<number> {
  const pages = new Set<number>();
  if (!expr.trim() || maxPages < 1) return pages;
  for (const part of expr.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const [startRaw, endRaw] = trimmed.split("-");
    const start = Number(startRaw);
    const end = Number(endRaw ?? startRaw);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) continue;
    for (let p = start; p <= Math.min(end, maxPages); p += 1) pages.add(p);
  }
  return pages;
}

// Per-file settings panel for bulk uploads — shared between the mobile
// wizard's inline row list and the desktop thumbnail grid's drawer, so the
// two surfaces can't drift apart on which fields are editable. See
// docs/bulk-per-file-customization-plan.md.
function BulkFileCustomizePanel({
  override,
  jobDefaults,
  pageCount,
  pricing,
  onChange,
  onReset,
}: {
  override: FileSettingsOverride | undefined;
  jobDefaults: { printType: string; duplex: string; paperSize: string; layout: string; copies: number; pagesPerSheet: number };
  // This file's own page count — double-sided needs at least 2 pages to mean
  // anything, same rule as the job-level Sides control (see canDuplex above).
  pageCount: number;
  // Present = show this file's own live estimate inside the panel, computed
  // with the exact helpers the grand-total breakdown uses (no drift).
  pricing?: Pricing | null;
  onChange: (patch: Partial<FileSettingsOverride>) => void;
  onReset: () => void;
}) {
  const printType = override?.printType ?? jobDefaults.printType;
  const canDuplex = pageCount >= 2;
  const effectiveDuplex = override?.duplex ?? jobDefaults.duplex;
  const isDouble = canDuplex && effectiveDuplex !== "simplex";
  const layout = override?.layout ?? jobDefaults.layout;
  const copies = override?.copies ?? jobDefaults.copies;

  // Changed = this file's value actually differs from the job-level default.
  // Drives the teal dot on the row label so staff/customers can see at a
  // glance which fields were customized vs inherited.
  const printChanged = printType !== jobDefaults.printType;
  const sidesChanged = effectiveDuplex !== jobDefaults.duplex;
  const layoutChanged = layout !== jobDefaults.layout;
  const copiesChanged = copies !== jobDefaults.copies;

  // Same math as the bulk priceBreakdown below — one file at its effective
  // settings, addons excluded (those are job-level, shown in the summary).
  const filePricePaise = useMemo(() => {
    if (!pricing) return null;
    const effective = effectiveFileSettings(
      {
        printType: jobDefaults.printType as "bw" | "color",
        duplex: jobDefaults.duplex as "simplex" | "long-edge" | "short-edge",
        paperSize: jobDefaults.paperSize as "A3" | "A4" | "A5" | "A6" | "B5" | "Letter" | "Legal" | "Photo",
        layout: jobDefaults.layout as "portrait" | "landscape",
        copies: jobDefaults.copies,
        pagesPerSheet: jobDefaults.pagesPerSheet,
      },
      override ?? null
    );
    return calculatePrice({
      printType: effective.printType,
      copies: effective.copies,
      pageRange: null,
      paperSize: effective.paperSize,
      pageCount,
      pricing,
      duplex: !isDouble ? "simplex" : (effective.duplex as "long-edge" | "short-edge"),
      pagesPerSheet: effective.pagesPerSheet,
    });
  }, [pricing, pageCount, isDouble, override, jobDefaults]);

  // A single-page file can't stay set to double-sided once selected (e.g. the
  // job default was double but this file's override/page-range brings it to
  // 1 page) — snap it back to simplex so the invalid state never persists.
  useEffect(() => {
    if (!canDuplex && override?.duplex && override.duplex !== "simplex") {
      onChange({ duplex: "simplex" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canDuplex]);

  return (
    <div className="bulk-file-customize-panel" onClick={(e) => e.stopPropagation()}>
      <div className="bulk-customize-row">
        <label className={printChanged ? "changed" : ""}>Print</label>
        <div className="bulk-switch" role="group" aria-label="Print color">
          <button
            type="button"
            className={`bulk-switch-opt ${printType === "bw" ? "active" : ""}`}
            onClick={() => onChange({ printType: "bw" })}
            aria-pressed={printType === "bw"}
          >
            B&amp;W
          </button>
          <button
            type="button"
            className={`bulk-switch-opt ${printType === "color" ? "active" : ""}`}
            onClick={() => onChange({ printType: "color" })}
            aria-pressed={printType === "color"}
          >
            Color
          </button>
        </div>
      </div>
      <div className="bulk-customize-row">
        <label className={sidesChanged ? "changed" : ""}>Sides</label>
        <div className="bulk-switch" role="group" aria-label="Sides">
          <button
            type="button"
            className={`bulk-switch-opt ${effectiveDuplex === "simplex" ? "active" : ""}`}
            onClick={() => onChange({ duplex: "simplex" })}
            aria-pressed={effectiveDuplex === "simplex"}
          >
            Single
          </button>
          <button
            type="button"
            className={`bulk-switch-opt ${effectiveDuplex !== "simplex" ? "active" : ""}`}
            onClick={() => canDuplex && onChange({ duplex: "long-edge" })}
            disabled={!canDuplex}
            aria-pressed={effectiveDuplex !== "simplex"}
            title={!canDuplex ? "Needs at least 2 pages" : undefined}
          >
            Double
          </button>
        </div>
        {effectiveDuplex !== "simplex" && canDuplex && (
          <div className="duplex-edge-sub">
            <span className="duplex-edge-label">Flip on</span>
            <div className="page-mode-grid duplex-edge-grid">
              <button
                type="button"
                className={`page-mode-btn ${effectiveDuplex === "long-edge" ? "active" : ""}`}
                onClick={() => onChange({ duplex: "long-edge" })}
                aria-pressed={effectiveDuplex === "long-edge"}
              >
                <Copy size={16} className="page-mode-icon" aria-hidden="true" />
                <span className="page-mode-label">Long edge</span>
              </button>
              <button
                type="button"
                className={`page-mode-btn ${effectiveDuplex === "short-edge" ? "active" : ""}`}
                onClick={() => onChange({ duplex: "short-edge" })}
                aria-pressed={effectiveDuplex === "short-edge"}
              >
                <Copy size={16} className="page-mode-icon" aria-hidden="true" />
                <span className="page-mode-label">Short edge</span>
              </button>
            </div>
            <span className="duplex-edge-hint">
              Long edge: flip like a book. Short edge: flip like a notepad.
            </span>
          </div>
        )}
        {!canDuplex && (
          <span className="bulk-customize-note">1-page file — single-sided only</span>
        )}
      </div>
      <div className="bulk-customize-row">
        <label className={layoutChanged ? "changed" : ""}>Orientation</label>
        <div className="bulk-switch" role="group" aria-label="Orientation">
          <button
            type="button"
            className={`bulk-switch-opt ${layout === "portrait" ? "active" : ""}`}
            onClick={() => onChange({ layout: "portrait" })}
            aria-pressed={layout === "portrait"}
          >
            Portrait
          </button>
          <button
            type="button"
            className={`bulk-switch-opt ${layout === "landscape" ? "active" : ""}`}
            onClick={() => onChange({ layout: "landscape" })}
            aria-pressed={layout === "landscape"}
          >
            Landscape
          </button>
        </div>
      </div>
      <div className="bulk-customize-row">
        <label className={copiesChanged ? "changed" : ""}>Copies</label>
        <div className="bulk-stepper">
          <button
            type="button"
            className="bulk-stepper-btn"
            onClick={() => onChange({ copies: Math.max(1, copies - 1) })}
            disabled={copies <= 1}
            aria-label="Decrease copies"
          >
            −
          </button>
          <span className="bulk-stepper-value">{copies}</span>
          <button
            type="button"
            className="bulk-stepper-btn"
            onClick={() => onChange({ copies: Math.min(99, copies + 1) })}
            disabled={copies >= 99}
            aria-label="Increase copies"
          >
            +
          </button>
        </div>
      </div>
      <div className="bulk-customize-foot">
        <span className="bulk-customize-price">
          {filePricePaise != null ? (
            <>This file: <strong>{formatRupees(filePricePaise)}</strong></>
          ) : null}
        </span>
        {override ? (
          <button type="button" className="bulk-customize-reset" onClick={onReset}>
            <RefreshCw size={12} /> Reset to defaults
          </button>
        ) : (
          <span className="bulk-customize-defaults-note">Using job defaults</span>
        )}
      </div>
      <span className="duplex-edge-hint">
        Long edge: flip like a book. Short edge: flip like a notepad.
      </span>
    </div>
  );
}

type LastSettings = {
  printType: string; copies: number; paperSize: string; layout: string;
  scale: string; margins: string; pagesPerSheet: number; duplex: string;
  hasSpiralBinding: boolean; hasCoverFile: boolean; hasBondPaper: boolean;
};

export default function UploadForm() {
  const [step, setStep] = useState<Step>("upload");
  const [showNudge, setShowNudge] = useState(false);
  const [currentUser, setCurrentUser] = useState<import("@supabase/supabase-js").User | null | undefined>(undefined);
  const [guestAllowed, setGuestAllowed] = useState(true);
  // Guest profile collected from the LoginNudgePopup (name + phone).
  // Pre-loaded from localStorage so returning guests don't re-enter details.
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const pendingFileOpenRef = useRef(false);
  const pendingDropFilesRef = useRef<File[] | null>(null);

  // Auth state: undefined = still loading, null = confirmed guest, User = logged in.
  // onAuthStateChange fires immediately with INITIAL_SESSION (reads cookies/localStorage)
  // so currentUser resolves to null or a User within the first render cycle.
  useEffect(() => {
    let mounted = true;
    try {
      const supabase = createClient();
      const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
        if (mounted) setCurrentUser(session?.user ?? null);
      });
      return () => {
        mounted = false;
        subscription.unsubscribe();
      };
    } catch {
      // Supabase not configured (SQLite-only dev) — treat as no auth.
      if (mounted) setCurrentUser(null);
    }
  }, []);

  // Restore guest profile from a previous session (localStorage).
  useEffect(() => {
    try {
      const raw = localStorage.getItem("selfprint:guestProfile");
      if (raw) {
        const p = JSON.parse(raw);
        if (p?.name) {
          setGuestName(p.name);
        }
        if (p?.phone) {
          setGuestPhone(p.phone);
        }
        // Returning guest — allow uploads without re-showing the popup.
        setGuestAllowed(true);
      }
    } catch { /* private mode or corrupt data — ignore */ }
  }, []);
  const [pricing, setPricing] = useState<Pricing | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [printType, setPrintType] = useState("bw");
  const [copies, setCopies] = useState(1);
  const [pageRangeMode, setPageRangeMode] = useState<PageRangeMode>("all");
  const [customPageRange, setCustomPageRange] = useState("");
  // Debounced copy of customPageRange used only for the preview/page-list —
  // recomputing the pdf.js canvas render on every keystroke caused visible
  // jank while typing a range. Validation stays on the instant value.
  const [debouncedPageRange, setDebouncedPageRange] = useState("");
  const [paperSize, setPaperSize] = useState("A4");
  const [layout, setLayout] = useState("portrait");
  const [scale, setScale] = useState("default");
  const [margins, setMargins] = useState("default");
  const [pagesPerSheet, setPagesPerSheet] = useState(1);
  const [duplex, setDuplex] = useState("simplex");
  const [hasSpiralBinding, setHasSpiralBinding] = useState(false);
  const [hasCoverFile, setHasCoverFile] = useState(false);
  const [hasBondPaper, setHasBondPaper] = useState(false);
  const [customNote, setCustomNote] = useState("");
  const [advancedPageRules, setAdvancedPageRules] = useState<AdvancedPageRules>({
    colorPages: "",
    bwPages: "",
    skipPages: "",
    blankAfterPage: "",
    coverPageMode: false,
  });
  const [bulkCustomizeMode, setBulkCustomizeMode] = useState<"same" | "separate">("same");
  const [processingPdf, setProcessingPdf] = useState(false);
  const [optimizingLabel, setOptimizingLabel] = useState("");
  const [chunkLabel, setChunkLabel] = useState("");
  const [spiralBindingQty, setSpiralBindingQty] = useState(1);
  const [coverFileQty, setCoverFileQty] = useState(1);
  const [spiralInfoOpen, setSpiralInfoOpen] = useState(false);
  const spiralInfoRef = useRef<HTMLSpanElement>(null);
  const [coverInfoOpen, setCoverInfoOpen] = useState(false);
  const coverInfoRef = useRef<HTMLSpanElement>(null);
  const [bondInfoOpen, setBondInfoOpen] = useState(false);
  const bondInfoRef = useRef<HTMLSpanElement>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    token: string;
    pricePaise: number;
    deliveryFeePaise?: number;
    addonFeePaise?: number;
    needsConversion: boolean;
    queuePosition: number;
    pageCount?: number;
  } | null>(null);
  const [error, setError] = useState("");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [showShopHours, setShowShopHours] = useState(false);


  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (spiralInfoRef.current && !spiralInfoRef.current.contains(e.target as Node)) {
        setSpiralInfoOpen(false);
      }
      if (coverInfoRef.current && !coverInfoRef.current.contains(e.target as Node)) {
        setCoverInfoOpen(false);
      }
      if (bondInfoRef.current && !bondInfoRef.current.contains(e.target as Node)) {
        setBondInfoOpen(false);
      }
    }
    if (spiralInfoOpen || coverInfoOpen || bondInfoOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [spiralInfoOpen, coverInfoOpen, bondInfoOpen]);
  // Direction-aware step transition: forward navigation slides in from the
  // right, backward from the left. Keyed on `step` so the animation replays.
  const stepAnimRef = useRef("fade-in");
  const prevStepRef = useRef<Step>("upload");
  if (prevStepRef.current !== step) {
    const order: Record<Step, number> = { upload: 0, "docx-warning": 0, settings: 1, preview: 2, converting: 3, done: 3 };
    stepAnimRef.current = order[step] >= order[prevStepRef.current] ? "slide-fwd" : "slide-back";
    prevStepRef.current = step;
  }
  const stepAnim = stepAnimRef.current;
  // Desktop one-page mode: at >=1024px the Settings and Preview steps merge
  // into one two-column workspace (settings left, live preview + confirm
  // right) — the wizard only exists on smaller screens. SSR renders the
  // mobile wizard; the effect corrects on mount before first paint matters.
  const [isDesktop, setIsDesktop] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const apply = () => setIsDesktop(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);
  const [filePageCount, setFilePageCount] = useState<number | null>(null);
  const [bulkFiles, setBulkFiles] = useState<File[]>([]);
  const [bulkPageCounts, setBulkPageCounts] = useState<number[]>([]);
  // Stable per-file ids, kept index-aligned with bulkFiles/bulkPageCounts and
  // used to key the upload promises (see bulkUploadsRef) so storedName→file
  // alignment survives any removal, independent of positional index.
  const [bulkIds, setBulkIds] = useState<string[]>([]);
  const bulkSelectionIdsRef = useRef<string[]>([]);
  const currentSingleFileRef = useRef<File | null>(null);
  // Ids currently animating out (X clicked); actual removal happens on
  // transition-end so the collapse always plays against the correct file.
  const [leavingBulkIds, setLeavingBulkIds] = useState<Set<string>>(new Set());
  // Per-file settings overrides for bulk jobs, keyed by the same stable
  // bulkIds used everywhere else — see docs/bulk-per-file-customization-plan.md.
  // A file with no entry here just inherits the job-level settings.
  const [bulkFileOverrides, setBulkFileOverrides] = useState<Record<string, FileSettingsOverride>>({});
  // Which bulk file's customize panel is open — only one at a time.
  const [customizingBulkId, setCustomizingBulkId] = useState<string | null>(null);
  // Sticky: once a 2+ file selection enters bulk, we stay in bulk UI even if
  // the user removes files down to 1 via the • button. Cleared only on reset
  // or an explicit fresh single-file selection — never derived from length.
  const [bulkMode, setBulkMode] = useState(false);
  // One-time onboarding pulse on the per-file customize (gear) icons, shown
  // to new users the first time they have 2+ bulk files until they either
  // try it or the hint times out. Persisted so it only ever shows once per
  // device, matching the "remembers this device" pattern the guide already
  // documents for last-used settings.
  const [showCustomizeHint, setShowCustomizeHint] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.localStorage.getItem("selfprint:seenBulkCustomizeHint")) return;
    if (bulkMode && bulkFiles.length >= 2) {
      setShowCustomizeHint(true);
      const timer = window.setTimeout(() => dismissCustomizeHint(), 9000);
      return () => window.clearTimeout(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bulkMode, bulkFiles.length]);
  function dismissCustomizeHint() {
    setShowCustomizeHint(false);
    if (typeof window !== "undefined") window.localStorage.setItem("selfprint:seenBulkCustomizeHint", "1");
  }
  // Which bulk file the full print preview shows; row taps switch it. Clamped
  // whenever files are removed so it always points at a real file.
  const [bulkPreviewIndex, setBulkPreviewIndex] = useState(0);
  // True while background bulk uploads are still in flight — Confirm shows an
  // uploading state instead of failing (or waiting silently) when tapped early.
  const [bulkUploading, setBulkUploading] = useState(false);
  // Mirror of bulkUploading for the single-file flow — lets the progress bar
  // render "Preparing upload…" even before the first byte of a file moves,
  // which the old `uploadPct > 0` gate never showed.
  const [singleUploading, setSingleUploading] = useState(false);
  // Stable ids whose upload promise has settled (success or fallback) — drives
  // the per-file “ in the bulk lists so every file visibly finishes instead of
  // one bar standing in for the whole batch.
  const [bulkUploadDoneIds, setBulkUploadDoneIds] = useState<Set<string>>(new Set());
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Separate picker for "Add more" so opening it never clobbers the main
  // input's selection state.
  const addMoreInputRef = useRef<HTMLInputElement>(null);
  const uploadPromiseRef = useRef<Promise<{ isDirectUpload: boolean; storedName?: string; uploadSig?: string; error?: string }> | null>(null);
  const uploadAbortControllerRef = useRef<AbortController | null>(null);
  // Upload promises keyed by stable file id (all fed by a single shared
  // /api/uploads/sign call, see startBulkUploads). Keyed by id — not array
  // index — so removeBulkFile can drop one entry without any index desync.
  const bulkUploadsRef = useRef<Map<string, Promise<{ storedName?: string; uploadSig?: string; error?: string; fallback?: boolean }>> | null>(null);
  const bulkUploadAbortControllerRef = useRef<AbortController | null>(null);

  const isBulk = bulkMode;
  const dragIndexRef = useRef<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  // PUTs a file straight to a signed storage URL via XHR (fetch has no upload
  // progress events). The signed URL is absolute and carries its own token, so
  // this needs NO client-side Supabase config — works on any deployment where
  // the server has cloud storage.
  function xhrPutFile(
    url: string,
    file: File,
    onProgress: (loaded: number) => void,
    signal: AbortSignal
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const onAbort = () => xhr.abort();
      signal.addEventListener("abort", onAbort);
      xhr.open("PUT", url);
      xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
      const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
      if (anonKey) {
        xhr.setRequestHeader("apikey", anonKey);
        xhr.setRequestHeader("Authorization", `Bearer ${anonKey}`);
      }
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(e.loaded);
      };
      xhr.onload = () => {
        signal.removeEventListener("abort", onAbort);
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress(file.size);
          resolve();
        } else {
          reject(new Error(`Upload failed (${xhr.status})`));
        }
      };
      xhr.onerror = () => {
        signal.removeEventListener("abort", onAbort);
        reject(new Error("Upload failed — check your connection."));
      };
      xhr.onabort = () => {
        signal.removeEventListener("abort", onAbort);
        reject(Object.assign(new Error("Aborted"), { name: "AbortError" }));
      };
      xhr.send(file);
    });
  }

  // Overall upload progress across the current batch (0-100) + speed label.
  const uploadedBytesRef = useRef<Map<string, number>>(new Map());
  const uploadStartRef = useRef<number>(0);
  const [uploadPct, setUploadPct] = useState(0);
  const [uploadSpeedText, setUploadSpeedText] = useState("");

  function formatSpeed(bytesPerSec: number): string {
    if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "";
    if (bytesPerSec >= 1024 * 1024) return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
    return `${Math.max(1, Math.round(bytesPerSec / 1024))} KB/s`;
  }

  function reportProgress(id: string, loaded: number, totalBytes: number) {
    uploadedBytesRef.current.set(id, loaded);
    let sum = 0;
    for (const v of uploadedBytesRef.current.values()) sum += v;
    setUploadPct(totalBytes > 0 ? Math.min(100, Math.round((sum / totalBytes) * 100)) : 0);
    if (uploadStartRef.current > 0) {
      const elapsed = Math.max(0.25, (Date.now() - uploadStartRef.current) / 1000);
      setUploadSpeedText(formatSpeed(sum / elapsed));
    }
  }

  // Starts one shared sign request for the whole batch, then PUTs each file
  // directly to storage with progress. Falls back to sending bytes with the
  // job form ONLY when the server has no cloud storage (local SQLite mode —
  // the sign endpoint answers 400 "Direct upload not available").
  function startBulkUploads(selected: File[], ids: string[]): Map<string, Promise<{ storedName?: string; uploadSig?: string; error?: string; fallback?: boolean }>> {
    if (bulkUploadAbortControllerRef.current) {
      bulkUploadAbortControllerRef.current.abort();
    }
    const controller = new AbortController();
    bulkUploadAbortControllerRef.current = controller;

    uploadedBytesRef.current = new Map();
    uploadStartRef.current = Date.now();
    setUploadPct(0);
    setUploadSpeedText("");
    setBulkUploadDoneIds(new Set());
    const totalBytes = selected.reduce((s, f) => s + f.size, 0);

    const map = new Map<string, Promise<{ storedName?: string; uploadSig?: string; error?: string; fallback?: boolean }>>();

    const signPromise: Promise<Array<{ signedUrl: string; token: string; storedName: string; uploadSig: string }> | "fallback"> = fetch("/api/uploads/sign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ files: selected.map((f) => ({ fileName: f.name, mimeType: f.type, sizeBytes: f.size })) }),
      signal: controller.signal,
    }).then(async (res) => {
      const signBody = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (String(signBody.error ?? "").includes("not available")) return "fallback" as const;
        throw new Error(signBody.error ?? "Could not start upload.");
      }
      return signBody.uploads as Array<{ signedUrl: string; token: string; storedName: string; uploadSig: string }>;
    });

    selected.forEach((file, i) => {
      const id = ids[i];
      const upload = signPromise
        .then(async (uploads) => {
          if (uploads === "fallback") return { fallback: true };
          if (file.size > CHUNK_THRESHOLD_BYTES) {
            const chunked = await chunkedUpload(
              file,
              (p) => {
                setChunkLabel(`Uploading chunk ${p.chunkIndex} of ${p.totalChunks}…`);
                reportProgress(id, p.loadedBytes, totalBytes);
              },
              controller.signal
            );
            return { storedName: chunked.storedName, uploadSig: chunked.uploadSig };
          }
          const u = uploads[i];
          await xhrPutFile(u.signedUrl, file, (loaded) => reportProgress(id, loaded, totalBytes), controller.signal);
          return { storedName: u.storedName, uploadSig: u.uploadSig };
        })
        .catch((err) => {
          if (err?.name === "AbortError") return { error: "Aborted" };
          return { error: err instanceof Error ? `Upload failed for ${file.name}: ${err.message}` : "Upload failed" };
        });
      map.set(id, upload);
      // Flag the file as done the instant its upload settles (success or
      // fallback) so its row shows a “ without waiting on a progress event.
      void upload.then((r) => {
        if (r && !("error" in r)) {
          setBulkUploadDoneIds((prev) => { const next = new Set(prev); next.add(id); return next; });
        }
      });
    });

    return map;
  }

  async function startBackgroundUpload(selectedFile: File) {
    if (uploadAbortControllerRef.current) {
      uploadAbortControllerRef.current.abort();
    }
    const controller = new AbortController();
    uploadAbortControllerRef.current = controller;

    uploadedBytesRef.current = new Map();
    uploadStartRef.current = Date.now();
    setUploadPct(0);
    setUploadSpeedText("");
    setChunkLabel("");

    try {
      let fileToUpload = selectedFile;
      if (selectedFile.type.startsWith("image/") || /\.(jpe?g|png)$/i.test(selectedFile.name)) {
        fileToUpload = await compressImageInWorker(selectedFile);
      }

      if (fileToUpload.size > CHUNK_THRESHOLD_BYTES) {
        const chunked = await chunkedUpload(
          fileToUpload,
          (p) => {
            setChunkLabel(`Uploading chunk ${p.chunkIndex} of ${p.totalChunks}…`);
            reportProgress("single", p.loadedBytes, p.totalBytes);
          },
          controller.signal
        );
        setChunkLabel("");
        return { isDirectUpload: true, storedName: chunked.storedName, uploadSig: chunked.uploadSig };
      }

      const signRes = await fetch("/api/uploads/sign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileName: fileToUpload.name, mimeType: fileToUpload.type, sizeBytes: fileToUpload.size }),
        signal: controller.signal,
      });
      const signBody = await signRes.json().catch(() => ({}));
      if (!signRes.ok) {
        // Server has no cloud storage — send the file bytes with the job form.
        if (String(signBody.error ?? "").includes("not available")) return { isDirectUpload: false };
        throw new Error(signBody.error ?? "Could not start upload.");
      }

      await xhrPutFile(
        signBody.signedUrl,
        fileToUpload,
        (loaded) => reportProgress("single", loaded, fileToUpload.size),
        controller.signal
      );

      return { isDirectUpload: true, storedName: signBody.storedName, uploadSig: signBody.uploadSig };
    } catch (err: any) {
      setOptimizingLabel("");
      setChunkLabel("");
      if (err.name === "AbortError") throw err;
      return { isDirectUpload: true, error: err instanceof Error ? err.message : "Upload failed" };
    }
  }

  // Remembered token for the "recent order" chip on the upload step, and
  // saving the current order's token once it exists — both power /track.
  const [recentToken, setRecentToken] = useState<string | null>(null);
  useEffect(() => {
    try { setRecentToken(localStorage.getItem("selfprint:lastToken")); } catch { /* private mode */ }
  }, []);
  useEffect(() => {
    if (!result?.token) return;
    try { localStorage.setItem("selfprint:lastToken", result.token); } catch { /* private mode */ }
    setRecentToken(result.token);
  }, [result]);

  const [accountBlocked, setAccountBlocked] = useState(false);

  useEffect(() => {
    fetch("/api/pricing")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (data) setPricing(data); })
      .catch(() => { });
    fetch("/api/user/profile", { cache: "no-store", credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (data?.isBlocked) setAccountBlocked(true); })
      .catch(() => { });
  }, []);

  // Repeat-print: remembers the last successful job's settings so a
  // returning customer can apply them with one tap instead of re-picking
  // print type, copies, paper size, etc. every visit.
  const LAST_SETTINGS_KEY = "selfprint:lastSettings";
  const [lastSettings, setLastSettings] = useState<LastSettings | null>(null);
  const [appliedLastSettings, setAppliedLastSettings] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(LAST_SETTINGS_KEY);
      if (raw) setLastSettings(JSON.parse(raw));
    } catch { /* private mode or malformed value */ }
  }, []);

  function saveLastSettings() {
    const s: LastSettings = { printType, copies, paperSize, layout, scale, margins, pagesPerSheet, duplex, hasSpiralBinding, hasCoverFile, hasBondPaper };
    try {
      localStorage.setItem(LAST_SETTINGS_KEY, JSON.stringify(s));
    } catch { /* private mode */ }
  }

  function applyLastSettings() {
    if (!lastSettings) return;
    setPrintType(lastSettings.printType);
    setCopies(lastSettings.copies);
    setPaperSize(lastSettings.paperSize || "A4");
    setLayout(lastSettings.layout);
    setScale(lastSettings.scale);
    setMargins(lastSettings.margins);
    setPagesPerSheet(lastSettings.pagesPerSheet);
    setDuplex(lastSettings.duplex);
    setHasSpiralBinding(lastSettings.hasSpiralBinding ?? false);
    setHasCoverFile(lastSettings.hasCoverFile ?? false);
    setHasBondPaper(lastSettings.hasBondPaper ?? false);
    setAppliedLastSettings(true);
  }

  const lastSettingsSummary = lastSettings
    ? `${lastSettings.printType === "bw" ? "B&W" : "Color"} · A4 · ${lastSettings.copies} ${lastSettings.copies === 1 ? "copy" : "copies"}`
    : "";

  const effectivePageRange = useMemo(() => {
    if (pageRangeMode === "all") return "";
    return customPageRange;
  }, [pageRangeMode, customPageRange]);

  const selectedPages = useMemo(() => {
    const totalPages = filePageCount ?? 1;
    if (pageRangeMode === "custom" && customPageRange.trim()) return estimateRange(customPageRange);
    return totalPages;
  }, [filePageCount, pageRangeMode, customPageRange]);

  // Bulk mode has no page-range selector, so the price is simply driven by
  // the summed page count across every file in the batch.
  const bulkTotalPages = useMemo(
    () => bulkPageCounts.reduce((sum, count) => sum + (count || 1), 0),
    [bulkPageCounts]
  );

  // Duplex is only physical when the document itself has 2+ pages to print
  // back-to-back. Copies don't help — each copy is its own stack of sheets, so
  // a 1-page doc can never be double-sided regardless of copy count.
  const canDuplex = (isBulk ? bulkTotalPages : selectedPages) >= 2;
  const isDuplexInvalid = duplex !== "simplex" && !canDuplex;

  useEffect(() => {
    if (!canDuplex && duplex !== "simplex") setDuplex("simplex");
  }, [canDuplex, duplex]);

  const colorEnabled = pricing ? pricing.enableColor !== false : true;
  const a3Enabled = pricing ? pricing.enableA3 !== false : true;
  const spiralEnabled = pricing ? pricing.enableSpiralBinding !== false : true;
  const coverEnabled = pricing ? pricing.enableCoverFile === true : false;
  const bondEnabled = pricing ? pricing.enableBondPaper === true : false;

  useEffect(() => {
    if (!pricing) return;
    if (!colorEnabled && printType === "color") {
      setPrintType("bw");
    }
    if (!a3Enabled && paperSize === "A3") {
      setPaperSize("A4");
    }
    if (!spiralEnabled && hasSpiralBinding) {
      setHasSpiralBinding(false);
      setSpiralBindingQty(1);
    }
    if (!coverEnabled && hasCoverFile) {
      setHasCoverFile(false);
      setCoverFileQty(1);
    }
    if (!bondEnabled && hasBondPaper) {
      setHasBondPaper(false);
    }
  }, [pricing, colorEnabled, a3Enabled, spiralEnabled, coverEnabled, bondEnabled, printType, paperSize, hasSpiralBinding, hasCoverFile, hasBondPaper]);

  // Single source of truth for the estimate breakdown — `estimate` (the
  // grand total, in rupees) is kept as its own binding below since most call
  // sites only ever needed that number.
  const priceBreakdown = useMemo(() => {
    const zero = { totalPaise: 0, printAndAddonPaise: 0 };
    if (!pricing) return zero;
    // Bulk mode has no page-range selector — price off the summed page count
    // across the whole batch instead of the single-file selectedPages.
    const pages = isBulk ? bulkTotalPages : selectedPages;

    let printAndAddonPaise: number;
    if (isBulk) {
      // Per-file settings override for bulk jobs — sum each file's own price
      // at its effective (override ?? job-level) settings instead of one flat
      // calculation, so a customized file's cost actually reflects its own
      // paper/duplex/copies. Mirrors the server (api/jobs/route.ts) exactly
      // via the same effectiveFileSettings()/calculatePrice() helpers.
      const jobDefaults = {
        printType: printType as "bw" | "color",
        duplex: duplex as "simplex" | "long-edge" | "short-edge",
        paperSize: paperSize as "A3" | "A4" | "A5" | "A6" | "B5" | "Letter" | "Legal" | "Photo",
        layout: layout as "portrait" | "landscape",
        copies,
        pagesPerSheet,
      };
      const printCostPaise = bulkFiles.reduce((sum, _f, i) => {
        const id = bulkIds[i];
        const override = id ? bulkFileOverrides[id] : undefined;
        const effective = effectiveFileSettings(jobDefaults, override ?? null);
        const filePages = bulkPageCounts[i] ?? 1;
        return sum + calculatePrice({
          printType: effective.printType,
          copies: effective.copies,
          pageRange: null,
          paperSize: effective.paperSize,
          pageCount: filePages,
          pricing,
          duplex: effective.duplex !== "simplex" && filePages < 2 ? "simplex" : effective.duplex,
          pagesPerSheet: effective.pagesPerSheet,
        });
      }, 0);
      const addonFeePaiseVal = (hasSpiralBinding ? calculateSpiralBindingPrice(bulkTotalPages, pricing) * spiralBindingQty : 0) + (hasCoverFile ? pricing.coverFilePaise * coverFileQty : 0) + (hasBondPaper ? pricing.bondPaperPerPagePaise * bulkTotalPages : 0);
      printAndAddonPaise = printCostPaise + addonFeePaiseVal;
    } else if (paperSize === "Photo") {
      // Round to whole paise exactly like the server (calculatePrice) so the
      // estimate never drifts a paisa from the final charged amount.
      printAndAddonPaise = Math.round(pricing.photoPrintPaise * copies);
    } else {
      const effectiveType = printType === "color" && !colorEnabled ? "bw" : printType;
      const isDuplex = duplex !== "simplex";
      const baseSimplex = effectiveType === "bw" ? pricing.bwPerPagePaise : pricing.colorPerPagePaise;
      const baseDuplex = (isDuplex && pricing.duplexBwPerPagePaise && effectiveType === "bw") ? pricing.duplexBwPerPagePaise
        : effectiveType === "bw" ? pricing.bwPerPagePaise : pricing.colorPerPagePaise;

      // N-up printing (pagesPerSheet > 1) crams multiple document pages onto one
      // printed side, so only ceil(pages / pagesPerSheet) physical sides get
      // billed — mirrors calculatePrice server-side.
      const sides = Math.ceil(pages / Math.max(1, pagesPerSheet));
      let pageCostSum = 0;
      if (!isDuplex) {
        pageCostSum = baseSimplex * sides;
      } else {
        const doubleSidedPages = Math.floor(sides / 2) * 2;
        const singleSidedPages = sides % 2;
        pageCostSum = (baseDuplex * doubleSidedPages) + (baseSimplex * singleSidedPages);
      }

      const sizeExtra = (paperSize === "A3" && !a3Enabled) ? 0 : paperSizeExtraPaise(paperSize, pricing) * sides;
      // Round to whole paise exactly like the server (calculatePrice) so the
      // estimate never drifts a paisa from the final charged amount.
      const printCostPaise = Math.round((pageCostSum + sizeExtra) * copies);
      // Apply dynamic page-level Color/B&W/Skip/Blank/Cover adjustments if set
      const hasAdvRules = Boolean(
        advancedPageRules.colorPages.trim() ||
        advancedPageRules.bwPages.trim() ||
        advancedPageRules.skipPages.trim() ||
        advancedPageRules.blankAfterPage.trim() ||
        advancedPageRules.coverPageMode
      );
      let adjustedPrintPaise = printCostPaise;
      if (hasAdvRules) {
        const skipSet = parsePageSet(advancedPageRules.skipPages, pages);
        const colorSet = parsePageSet(advancedPageRules.colorPages, pages);
        const bwSet = parsePageSet(advancedPageRules.bwPages, pages);
        const blankSet = parsePageSet(advancedPageRules.blankAfterPage, pages);
        if (advancedPageRules.coverPageMode && pages >= 1) colorSet.add(1);
        let colorPagesCount = 0;
        let bwPagesCount = 0;
        for (let p = 1; p <= pages; p += 1) {
          if (skipSet.has(p)) continue;
          if (colorSet.has(p)) colorPagesCount += 1;
          else if (bwSet.has(p)) bwPagesCount += 1;
          else if (printType === "color") colorPagesCount += 1;
          else bwPagesCount += 1;
        }
        // Blank pages count as 1 B&W sheet side each
        bwPagesCount += blankSet.size;
        const advSideCost =
          (colorPagesCount * pricing.colorPerPagePaise) +
          (bwPagesCount * (isDuplex && pricing.duplexBwPerPagePaise ? pricing.duplexBwPerPagePaise : pricing.bwPerPagePaise));
        const advNupCost = Math.ceil(advSideCost / Math.max(1, pagesPerSheet));
        adjustedPrintPaise = Math.round((advNupCost + sizeExtra) * copies);
      }
      const addonFeePaiseVal =
        (hasSpiralBinding && spiralEnabled ? calculateSpiralBindingPrice(isBulk ? bulkTotalPages : selectedPages, pricing) * spiralBindingQty : 0) +
        (hasCoverFile && coverEnabled ? pricing.coverFilePaise * coverFileQty : 0) +
        (hasBondPaper && bondEnabled ? pricing.bondPaperPerPagePaise * (isBulk ? bulkTotalPages : selectedPages) : 0);
      printAndAddonPaise = adjustedPrintPaise + addonFeePaiseVal;
    }

    return { totalPaise: printAndAddonPaise, printAndAddonPaise };
  }, [copies, selectedPages, paperSize, printType, pricing, duplex, isBulk, bulkTotalPages, bulkFiles, bulkIds, bulkPageCounts, bulkFileOverrides, pagesPerSheet, hasSpiralBinding, hasCoverFile, hasBondPaper, spiralBindingQty, coverFileQty, advancedPageRules, colorEnabled, a3Enabled, spiralEnabled, coverEnabled, bondEnabled]);

  const estimate = priceBreakdown.totalPaise / 100;

  const addonFeeTotal = useMemo(() => {
    if (!pricing) return 0;
    return (
      (hasSpiralBinding && spiralEnabled ? calculateSpiralBindingPrice(isBulk ? bulkTotalPages : selectedPages, pricing) / 100 * spiralBindingQty : 0) +
      (hasCoverFile && coverEnabled ? pricing.coverFilePaise / 100 * coverFileQty : 0) +
      (hasBondPaper && bondEnabled ? pricing.bondPaperPerPagePaise / 100 * (isBulk ? bulkTotalPages : selectedPages) : 0)
    );
  }, [pricing, hasSpiralBinding, hasCoverFile, hasBondPaper, selectedPages, isBulk, bulkTotalPages, spiralBindingQty, coverFileQty, spiralEnabled, coverEnabled, bondEnabled]);

  // Physical sheets of paper per copy: pages are grouped pagesPerSheet-per-side,
  // and duplex halves the sheet count (rounded up for a trailing odd side).
  const physicalSheets = useMemo(() => {
    const pages = Math.max(1, isBulk ? bulkTotalPages : selectedPages);
    const sides = Math.ceil(pages / Math.max(1, pagesPerSheet));
    return duplex !== "simplex" ? Math.ceil(sides / 2) : sides;
  }, [isBulk, bulkTotalPages, selectedPages, pagesPerSheet, duplex]);

  const pageInfo = useMemo(() => {
    const totalPages = filePageCount ?? 1;
    if (pageRangeMode === "all") {
      return totalPages > 1 ? `All ${totalPages} pages` : "All pages";
    }
    if (pageRangeMode === "custom" && customPageRange.trim()) {
      const pages = estimateRange(customPageRange);
      return `${pages} page${pages !== 1 ? "s" : ""}`;
    }
    return totalPages > 1 ? `All ${totalPages} pages` : "All pages";
  }, [filePageCount, pageRangeMode, customPageRange]);

  // Validate custom page range against file page count
  const isValidPageRange = useMemo(() => {
    if (pageRangeMode !== "custom" || !customPageRange.trim() || !filePageCount) return true;
    const pages = new Set<number>();
    for (const part of customPageRange.split(",")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const [startRaw, endRaw] = trimmed.split("-");
      const start = parseInt(startRaw, 10);
      const end = endRaw ? parseInt(endRaw, 10) : start;
      if (isNaN(start) || start < 1) return false;
      if (isNaN(end) || end < start) return false;
      if (start > filePageCount || end > filePageCount) return false;
      for (let p = start; p <= end; p++) pages.add(p);
    }
    return pages.size > 0;
  }, [pageRangeMode, customPageRange, filePageCount]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedPageRange(customPageRange), 300);
    return () => clearTimeout(t);
  }, [customPageRange]);

  // Actual page numbers the print will include (1-based, sorted), mirroring the
  // agent's parsePageRange. null = all pages — also while a custom range is
  // empty or invalid, so the preview never goes blank mid-typing.
  const selectedPageList = useMemo<number[] | null>(() => {
    const total = filePageCount ?? 0;
    if (!total || pageRangeMode === "all") return null;
    if (!debouncedPageRange.trim()) return null;
    const pages = new Set<number>();
    for (const part of debouncedPageRange.split(",")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const [startRaw, endRaw] = trimmed.split("-");
      const start = parseInt(startRaw, 10);
      const end = endRaw ? parseInt(endRaw, 10) : start;
      if (isNaN(start) || isNaN(end)) continue;
      for (let p = Math.max(1, start); p <= Math.min(total, end); p++) pages.add(p);
    }
    return pages.size ? [...pages].sort((a, b) => a - b) : null;
  }, [filePageCount, pageRangeMode, debouncedPageRange]);

  const pageRangeValidationMessage = useMemo(() => {
    if (pageRangeMode !== "custom" || !customPageRange.trim() || !filePageCount) return null;
    if (!isValidPageRange) {
      if (!customPageRange.match(/^[\d,\-\s]+$/)) {
        return "Invalid format. Use numbers, commas, or dashes (e.g., 1-5 or 1,3,5)";
      }
      return `Page numbers must be between 1 and ${filePageCount}`;
    }
    return null;
  }, [pageRangeMode, customPageRange, filePageCount, isValidPageRange]);

  const fileTypeLabel = useMemo(() => {
    if (!file) return null;
    const name = file.name.toLowerCase();
    if (name.endsWith(".pdf")) return "PDF";
    if (/\.(jpg|jpeg|png)$/.test(name)) return "Image";
    if (/\.(doc|docx)$/.test(name)) return "Word";
    return "File";
  }, [file]);

  // Enters (or re-enters) bulk mode with the given PDF set: replaces any
  // single-file state, restarts all background uploads, recomputes page counts.
  // Used by both a fresh 2+ multi-select and the "Add more" flow.
  const isPdfFile = (f: File | null | undefined) =>
    Boolean(f && (f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf")));
  const isImageFile = (f: File | null | undefined) =>
    Boolean(f && (f.type.startsWith("image/") || /\.(jpe?g|png)$/i.test(f.name)));
  const isBulkSupportedFile = (f: File | null | undefined) => isPdfFile(f) || isImageFile(f);

  async function enterBulkMode(selected: File[]) {
    // A bulk selection replaces any single-file state entirely.
    // Abort any single-file upload still in flight from a prior selection.
    if (uploadAbortControllerRef.current) {
      uploadAbortControllerRef.current.abort();
      uploadAbortControllerRef.current = null;
    }
    uploadPromiseRef.current = null;
    setFile(null);
    setFilePageCount(null);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }

    // Preserve delivery details when a single PDF becomes a batch.

    const ids = selected.map(() => crypto.randomUUID());
    bulkSelectionIdsRef.current = ids;
    setBulkFiles(selected);
    setBulkIds(ids);
    setBulkMode(true);
    setBulkPreviewIndex(0);
    // Show the settings step IMMEDIATELY — counting pages means reading every
    // file, which takes seconds for large PDFs. Placeholder 1s now; real
    // counts patch in when ready (guarded so a newer selection isn't clobbered).
    setBulkPageCounts(selected.map(() => 1));
    const pdfIndices = selected.map((f, i) => (isPdfFile(f) ? i : -1)).filter((i) => i >= 0);
    if (pdfIndices.length > 0) {
      setProcessingPdf(true);
      Promise.all(
        pdfIndices.map((i) =>
          estimatePdfPages(selected[i]).then((count) => {
            if (bulkSelectionIdsRef.current === ids) {
              setBulkPageCounts((prev) => {
                if (prev.length !== selected.length || prev[i] === count) return prev;
                const next = [...prev];
                next[i] = count;
                return next;
              });
            }
          })
        )
      ).finally(() => {
        if (bulkSelectionIdsRef.current === ids) setProcessingPdf(false);
      });
    } else {
      setProcessingPdf(false);
    }
    const uploadsMap = startBulkUploads(selected, ids);
    bulkUploadsRef.current = uploadsMap;
    // Guard against an aborted batch settling late: startBulkUploads replaces
    // the abort controller for every new selection, so only the batch that
    // still owns the current controller gets to flip bulkUploading off —
    // otherwise a stale allSettled hides the bar while the new batch uploads.
    const uploadsController = bulkUploadAbortControllerRef.current;
    setBulkUploading(true);
    Promise.allSettled([...uploadsMap.values()]).then(() => {
      if (bulkUploadAbortControllerRef.current === uploadsController) {
        setBulkUploading(false);
      }
    });
    setStep("settings");
  }

  // "Add more" picker: appends PDFs to the current job. From single-file mode
  // (PDF selected) this converts the job into a bulk job; in bulk mode it
  // grows the batch. All uploads restart so every file shares one sign call.
  async function handleAddMoreFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const added = Array.from(e.target.files ?? []);
    if (addMoreInputRef.current) addMoreInputRef.current.value = "";
    if (added.length === 0) return;

    const unsupported = added.find((f) => !isBulkSupportedFile(f));
    if (unsupported) {
      setError(`Bulk upload supports PDF, JPG, and PNG files only. Remove "${unsupported.name}" and try again.`);
      return;
    }

    const oversized = added.find((f) => f.size > MAX_UPLOAD_BYTES);
    if (oversized) {
      setError(`"${oversized.name}" is ${formatMb(oversized.size)}MB — over the ${MAX_UPLOAD_MB}MB limit. Please select files under ${MAX_UPLOAD_MB}MB.`);
      return;
    }

    const current = isBulk ? bulkFiles : file && isBulkSupportedFile(file) ? [file] : [];
    if (!isBulk && file && !isBulkSupportedFile(file)) {
      setError("Adding more files only works with PDF, JPG, and PNG files.");
      return;
    }

    let combined = [...current, ...added];
    if (combined.length > MAX_BULK_FILES) {
      setError(`You can print up to ${MAX_BULK_FILES} files in one job — only the first ${MAX_BULK_FILES} were kept.`);
      combined = combined.slice(0, MAX_BULK_FILES);
    } else {
      setError("");
    }
    await enterBulkMode(combined);
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const selectedFiles = Array.from(e.target.files ?? []);

    if (selectedFiles.length > 1) {
      // Bulk mode: 2+ files selected (PDF, JPG, PNG).
      const unsupported = selectedFiles.find((f) => !isBulkSupportedFile(f));
      if (unsupported) {
        setError(`Multi-file upload supports PDF, JPG, and PNG files only. Remove "${unsupported.name}" and try again.`);
        if (fileInputRef.current) fileInputRef.current.value = "";
        return;
      }

      const oversized = selectedFiles.find((f) => f.size > MAX_UPLOAD_BYTES);
      if (oversized) {
        setError(`"${oversized.name}" is ${formatMb(oversized.size)}MB — over the ${MAX_UPLOAD_MB}MB limit. Please select files under ${MAX_UPLOAD_MB}MB.`);
        if (fileInputRef.current) fileInputRef.current.value = "";
        return;
      }

      let selected = selectedFiles;
      if (selected.length > MAX_BULK_FILES) {
        setError(`You can upload up to ${MAX_BULK_FILES} files at once — only the first ${MAX_BULK_FILES} were kept.`);
        selected = selected.slice(0, MAX_BULK_FILES);
      } else {
        setError("");
      }

      await enterBulkMode(selected);
      return;
    }

    // Exactly one file (or none) selected — original single-file path,
    // unchanged. Clear any leftover bulk state from a prior selection, and
    // abort any bulk sign/upload still in flight.
    if (bulkUploadAbortControllerRef.current) {
      bulkUploadAbortControllerRef.current.abort();
      bulkUploadAbortControllerRef.current = null;
    }
    setBulkFiles([]);
    setBulkPageCounts([]);
    setBulkIds([]);
    setBulkFileOverrides({});
    setCustomizingBulkId(null);
    setBulkMode(false);
    setBulkUploading(false);
    bulkUploadsRef.current = null;

    const selectedFile = selectedFiles[0] ?? null;

    if (selectedFile && selectedFile.size > MAX_UPLOAD_BYTES) {
      setError(`"${selectedFile.name}" is ${formatMb(selectedFile.size)}MB — over the ${MAX_UPLOAD_MB}MB limit. Please select a file under ${MAX_UPLOAD_MB}MB.`);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    // A fresh valid selection clears any stale error (e.g. a rejected bulk
    // attempt's "PDF only" message must not stick to the next file).
    if (selectedFile) setError("");

    if (selectedFile) {
      const name = selectedFile.name.toLowerCase();
      if (name.endsWith(".doc") || name.endsWith(".docx")) {
        setFile(null);
        setFilePageCount(null);
        if (fileInputRef.current) fileInputRef.current.value = "";
        setStep("docx-warning");
        return;
      }
    }

    currentSingleFileRef.current = selectedFile;
    setFile(selectedFile);
    setFilePageCount(null);
    if (selectedFile) {
      // A replacement file must not show the previous file's object URL for
      // even a frame — revoke it so the next preview is clean.
      setPreviewUrl((old) => {
        if (old) URL.revokeObjectURL(old);
        return null;
      });

      // Start background upload immediately. singleUploading gives the
      // progress bar something to render ("Preparing upload…") before the
      // first byte moves; controller identity stops a late-settling aborted
      // upload from clearing the flag of a newer one.
      const bgUpload = startBackgroundUpload(selectedFile);
      const bgController = uploadAbortControllerRef.current;
      setSingleUploading(true);
      uploadPromiseRef.current = bgUpload.then(
        (r) => {
          if (uploadAbortControllerRef.current === bgController) setSingleUploading(false);
          return r;
        },
        (err) => {
          if (uploadAbortControllerRef.current === bgController) setSingleUploading(false);
          if (err.name === "AbortError") return { isDirectUpload: false, error: "Aborted" };
          return { isDirectUpload: false, error: err.message };
        }
      );

      if (selectedFile.type === "application/pdf") {
        const url = URL.createObjectURL(selectedFile);
        setPreviewUrl(url);
        // Count pages in the background — reading a large PDF takes seconds
        // and must not block the step transition. UI shows "All pages" until
        // the count lands (filePageCount stays null meanwhile).
        estimatePdfPages(selectedFile).then((pages) => {
          if (currentSingleFileRef.current === selectedFile) {
            setFilePageCount(pages);
          }
        });
      } else if (selectedFile.type.startsWith("image/")) {
        const url = URL.createObjectURL(selectedFile);
        setPreviewUrl(url);
        setFilePageCount(1);
      } else {
        setPreviewUrl(null);
        setFilePageCount(1);
      }
      setStep("settings");
    }
  }

  function removeBulkFile(i: number) {
    const id = bulkIds[i];
    // Drop the id from all three index-aligned arrays with the same predicate
    // so they stay mutually aligned; drop the upload promise from the Map by
    // its stable id (individual in-flight uploads can't be cancelled, but we
    // stop tracking this one so it's excluded from submit).
    if (id !== undefined) {
      bulkUploadsRef.current?.delete(id);
      setBulkFileOverrides((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setCustomizingBulkId((prev) => (prev === id ? null : prev));
    }
    setError("");
    setBulkFiles((prev) => prev.filter((_, idx) => idx !== i));
    setBulkPageCounts((prev) => prev.filter((_, idx) => idx !== i));
    setBulkIds((prev) => prev.filter((_, idx) => idx !== i));
    // Keep the full-preview selection pointing at a real file after removal.
    setBulkPreviewIndex((prev) => Math.min(prev > i ? prev - 1 : prev, Math.max(0, bulkFiles.length - 2)));

    // Removing the last file empties the batch — there is nothing to configure
    // or submit, so return to the Upload step and drop bulk mode entirely. When
    // one file remains we deliberately STAY in bulk UI (a submittable list of 1)
    // rather than silently switching to the single-file flow mid-edit.
    if (bulkFiles.length <= 1) {
      if (bulkUploadAbortControllerRef.current) {
        bulkUploadAbortControllerRef.current.abort();
        bulkUploadAbortControllerRef.current = null;
      }
      bulkUploadsRef.current = null;
      setBulkMode(false);
      setBulkUploading(false);
      setError("");
      setStep("upload");
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function swapBulkFiles(from: number, to: number) {
    setBulkFiles((prev) => { const arr = [...prev];[arr[from], arr[to]] = [arr[to], arr[from]]; return arr; });
    setBulkPageCounts((prev) => { const arr = [...prev];[arr[from], arr[to]] = [arr[to], arr[from]]; return arr; });
    setBulkIds((prev) => { const arr = [...prev];[arr[from], arr[to]] = [arr[to], arr[from]]; return arr; });
    setBulkPreviewIndex((prev) => prev === from ? to : prev === to ? from : prev);
  }

  async function handleBulkSubmit() {
    if (bulkFiles.length === 0) return;
    setBusy(true);
    setError("");

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 60000);

    try {
      // Resolve each file's upload by its stable id so storedName stays zipped
      // to the correct file regardless of any prior removals.
      const uploadsMap = bulkUploadsRef.current;
      const missing: Promise<{ storedName?: string; uploadSig?: string; error?: string; fallback?: boolean }> = Promise.resolve({ error: "Upload was not started for this file." });
      const uploadResults = await Promise.all(
        bulkIds.map((id) => uploadsMap?.get(id) ?? missing)
      );
      const failed = uploadResults.find((r) => r.error);
      if (failed?.error) {
        throw new Error(failed.error);
      }

      const bulkForm = new FormData();
      bulkForm.set("bulk", "true");
      bulkForm.set("printType", printType);
      bulkForm.set("copies", String(copies));
      bulkForm.set("paperSize", paperSize);
      bulkForm.set("layout", layout);
      bulkForm.set("scale", scale);
      bulkForm.set("margins", margins);
      bulkForm.set("pagesPerSheet", String(pagesPerSheet));
      bulkForm.set("duplex", duplex);
      bulkForm.set("hasSpiralBinding", String(hasSpiralBinding));
      bulkForm.set("hasCoverFile", String(hasCoverFile));
      bulkForm.set("hasBondPaper", String(hasBondPaper));
      bulkForm.set("spiralBindingQty", String(spiralBindingQty));
      bulkForm.set("coverFileQty", String(coverFileQty));
      const advNote = formatAdvancedPageRulesNote();
      const combinedNote = [customNote.trim(), advNote].filter(Boolean).join(" · ").slice(0, 250);
      if (combinedNote) bulkForm.set("customNote", combinedNote);
      // Always include guest name/phone so the admin knows who ordered at the counter.
      if (guestName) bulkForm.set("guestName", guestName);
      if (guestPhone) bulkForm.set("guestPhone", guestPhone);
      bulkForm.set("deliveryMethod", "pickup");
      // Index-aligned with bulkFiles — null for a file with no customization.
      bulkForm.set("fileSettingsJson", JSON.stringify(
        bulkFiles.map((_f, i) => {
          const id = bulkIds[i];
          return (id && bulkFileOverrides[id]) || null;
        })
      ));

      if (uploadResults.some((r) => r.fallback)) {
        // Direct upload unavailable — send the PDFs themselves; the server
        // saves them and derives page counts from the real bytes.
        // Serverless platforms (Vercel) cap request bodies at ~4.5MB, so a
        // batch above that can never arrive — fail fast with a clear message
        // instead of a cryptic network error.
        const totalBytes = bulkFiles.reduce((s, f) => s + f.size, 0);
        const fallbackLimit = fallbackUploadLimit(typeof window !== "undefined" ? window.location.hostname : undefined);
        if (totalBytes > fallbackLimit) {
          throw new Error(
            `Files total ${(totalBytes / (1024 * 1024)).toFixed(1)} MB — too large to upload together right now (${Math.round(fallbackLimit / (1024 * 1024))} MB limit). Remove some files, or upload them one at a time.`
          );
        }
        for (const f of bulkFiles) bulkForm.append("files", f);
      } else {
        const uploadedStoredNames = uploadResults.map((r) => r.storedName);
        if (uploadedStoredNames.some((n) => !n)) {
          throw new Error("Some files failed to upload. Please try again.");
        }
        bulkForm.set("filesJson", JSON.stringify(
          bulkFiles.map((f, i) => ({
            storedName: uploadedStoredNames[i],
            uploadSig: uploadResults[i]?.uploadSig ?? "",
            originalName: f.name,
            mimeType: f.type || "application/pdf",
            sizeBytes: f.size,
            pageCount: bulkPageCounts[i] ?? 1,
          }))
        ));
      }

      const response = await fetch("/api/jobs", { method: "POST", body: bulkForm, signal: controller.signal });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(body.error ?? "Upload failed. Please try again.");
        return;
      }

      saveLastSettings();
      setResult(body);
      setStep("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to submit print job. Please check your connection and try again.");
    } finally {
      window.clearTimeout(timeoutId);
      setBusy(false);
    }
  }

  function handleSubmit() {
    void doSubmit();
  }

  async function doSubmit() {
    if (pricing) {
      const hours = isAcceptingOrders(pricing);
      if (!hours.ok) {
        setError(hours.reason);
        return;
      }
    }
    if (!currentUser) {
      const cleanName = guestName.trim();
      const cleanPhone = guestPhone.replace(/\D/g, "");
      if (!cleanName || cleanPhone.length < 10) {
        setError("Please enter your name and 10-digit mobile number before confirming.");
        return;
      }
      try {
        localStorage.setItem("selfprint:guestProfile", JSON.stringify({ name: cleanName, phone: cleanPhone }));
      } catch {
        /* ignore storage quota errors */
      }
    }
    if (isBulk) {
      await handleBulkSubmit();
      return;
    }
    if (!file) return;
    // Validate custom page range before submission
    if (pageRangeMode === "custom" && customPageRange.trim() && !isValidPageRange) {
      setError("Please enter valid page numbers within the PDF range.");
      return;
    }
    setBusy(true);
    setError("");
    const form = new FormData();
    form.set("printType", printType);
    form.set("copies", String(copies));
    form.set("pageRange", effectivePageRange);
    form.set("paperSize", paperSize);
    form.set("layout", layout);
    form.set("scale", scale);
    form.set("margins", margins);
    form.set("pagesPerSheet", String(pagesPerSheet));
    form.set("duplex", duplex);
    form.set("hasSpiralBinding", String(hasSpiralBinding));
    form.set("hasCoverFile", String(hasCoverFile));
    form.set("hasBondPaper", String(hasBondPaper));
    form.set("spiralBindingQty", String(spiralBindingQty));
    form.set("coverFileQty", String(coverFileQty));
    const advNote = formatAdvancedPageRulesNote();
    const combinedNote = [customNote.trim(), advNote].filter(Boolean).join(" · ").slice(0, 250);
    if (combinedNote) form.set("customNote", combinedNote);
    // Always include guest name/phone so the admin knows who ordered at the counter.
    if (guestName) form.set("guestName", guestName);
    if (guestPhone) form.set("guestPhone", guestPhone);
    form.set("deliveryMethod", "pickup");

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 60000);

    try {
      let inlineFallback = false;
      let submitFile = file;
      let extractedSubset = false;
      if (isPdfFile(file) && pageRangeMode === "custom" && customPageRange.trim()) {
        try {
          setOptimizingLabel("Optimizing PDF…");
          const extracted = await extractPagesFromPDF(file, customPageRange.trim());
          if (extracted !== file) {
            submitFile = extracted;
            extractedSubset = true;
            form.set("pageRange", "all");
          }
        } catch {
          // Fall back to uploading the original file with server pageRange
        } finally {
          setOptimizingLabel("");
        }
      }

      let uploadResult = extractedSubset
        ? await startBackgroundUpload(submitFile)
        : (uploadPromiseRef.current ? await uploadPromiseRef.current : null);
      // A dead background upload must not strand the order under the 4MB
      // inline cap: retry once here for missing/aborted/network-ish failures
      // (a 47MB PUT dying on mobile data is the classic case). Validation
      // errors would just fail again — surface those immediately.
      const retryable = (r: typeof uploadResult) =>
        !r || r.error === "Aborted" || (r.error != null && !/too large|invalid|too many requests|file name|failed \(4\d\d\)/i.test(r.error));
      if (retryable(uploadResult)) {
        // No usable background upload — try one fresh direct upload now
        // instead of falling back to inline bytes.
        setSingleUploading(true);
        try {
          uploadResult = await startBackgroundUpload(submitFile);
        } finally {
          setSingleUploading(false);
        }
        uploadPromiseRef.current = Promise.resolve(uploadResult);
      }
      if (!uploadResult) {
        throw new Error("Upload failed. Please try again.");
      }
      if (uploadResult.error && uploadResult.error !== "Aborted") {
        throw new Error(uploadResult.error);
      }

      if (uploadResult.isDirectUpload && uploadResult.storedName) {
        form.set("isDirectUpload", "true");
        form.set("storedName", uploadResult.storedName);
        form.set("uploadSig", uploadResult.uploadSig ?? "");
        form.set("originalName", file.name);
        form.set("mimeType", file.type);
        // Send known values so server skips re-downloading the file just to
        // measure size and count pages (saves 3-8 s on Vercel → Supabase roundtrip).
        form.set("sizeBytes", String(file.size));
        form.set("pageCount", String(filePageCount ?? 1));
      } else {
        form.set("isDirectUpload", "false");
        form.set("file", file);
        inlineFallback = true;
      }

      if (inlineFallback) {
        // Direct upload unavailable — the file bytes travel inside this POST,
        // so the same platform body cap as the bulk fallback applies. Fail
        // fast with a clear message instead of a cryptic network error.
        const fallbackLimit = fallbackUploadLimit(typeof window !== "undefined" ? window.location.hostname : undefined);
        if (file.size > fallbackLimit) {
          throw new Error(
            `"${file.name}" is ${formatMb(file.size)}MB — too large to upload right now (${Math.round(fallbackLimit / (1024 * 1024))}MB limit). Try a smaller file, or upload it from the shop's counter.`
          );
        }
      }

      const response = await fetch("/api/jobs", { method: "POST", body: form, signal: controller.signal });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(body.error ?? "Upload failed. Please try again.");
        return;
      }

      if (body.needsConversion) {
        setError("Document conversion is required. Please convert to PDF and try again.");
        setStep("upload");
      } else {
        saveLastSettings();
        setResult(body);
        setStep("done");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to submit print job. Please check your connection and try again.");
    } finally {
      window.clearTimeout(timeoutId);
      setBusy(false);
    }
  }

  function goToPreview() {
    if (isDuplexInvalid) {
      setError("Double-sided printing requires at least 2 pages.");
      return;
    }
    if (!currentUser) {
      const cleanName = guestName.trim();
      const cleanPhone = guestPhone.replace(/\D/g, "");
      if (!cleanName || cleanPhone.length < 10) {
        setError("Please enter your name and 10-digit mobile number before confirming.");
        return;
      }
      try {
        localStorage.setItem("selfprint:guestProfile", JSON.stringify({ name: cleanName, phone: cleanPhone }));
      } catch {
        /* ignore storage quota errors */
      }
    }
    setStep("preview");
  }

  function resetForm() {
    setStep("upload");
    setFile(null);
    setPrintType("bw");
    setCopies(1);
    setPageRangeMode("all");
    setCustomPageRange("");
    setPaperSize("A4");
    setLayout("portrait");
    setScale("default");
    setDuplex("simplex");
    setHasSpiralBinding(false);
    setHasCoverFile(false);
    setHasBondPaper(false);
    setCustomNote("");
    setSpiralBindingQty(1);
    setCoverFileQty(1);
    setFilePageCount(null);
    setBulkFiles([]);
    setBulkPageCounts([]);
    setBulkIds([]);
    setBulkFileOverrides({});
    setCustomizingBulkId(null);
    setBulkMode(false);
    setBulkUploading(false);
    setSingleUploading(false);
    setUploadPct(0);
    setBulkUploadDoneIds(new Set());
    setResult(null);
    setError("");
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    if (bulkUploadAbortControllerRef.current) {
      bulkUploadAbortControllerRef.current.abort();
      bulkUploadAbortControllerRef.current = null;
    }
    bulkUploadsRef.current = null;
    if (uploadAbortControllerRef.current) {
      uploadAbortControllerRef.current.abort();
      uploadAbortControllerRef.current = null;
    }
    uploadPromiseRef.current = null;
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  // Per-file upload status chip for the bulk lists: a “ once that file's
  // upload settles, a live % while its bytes are moving, or a spinner during
  // the preparing phase. Reads the byte-progress ref (a Map, not state) — the
  // uploadPct state updates that drive the transfers re-render these rows, so
  // values stay fresh without extra state churn per progress event.
  function formatAdvancedPageRulesNote(): string {
    const parts: string[] = [];
    if (advancedPageRules.colorPages.trim()) parts.push(`Color: ${advancedPageRules.colorPages.trim()}`);
    if (advancedPageRules.bwPages.trim()) parts.push(`B&W: ${advancedPageRules.bwPages.trim()}`);
    if (advancedPageRules.skipPages.trim()) parts.push(`Skip: ${advancedPageRules.skipPages.trim()}`);
    if (advancedPageRules.blankAfterPage.trim()) parts.push(`Blank after: ${advancedPageRules.blankAfterPage.trim()}`);
    if (advancedPageRules.coverPageMode) parts.push("Cover page mode");
    return parts.join(" | ");
  }

  function bulkUploadStatus(id: string, file: File) {
    if (!bulkUploading) return null;
    const loaded = uploadedBytesRef.current.get(id) ?? 0;
    if (bulkUploadDoneIds.has(id)) {
      return (
        <span className="bulk-upload-chip done" aria-label="Uploaded" title="Uploaded">
          <Check size={12} strokeWidth={3} aria-hidden="true" />
        </span>
      );
    }
    const pct = loaded > 0 ? Math.min(100, Math.round((loaded / Math.max(1, file.size)) * 100)) : 0;
    return (
      <span
        className="bulk-upload-chip"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={pct > 0 ? `Uploading ${pct}%` : "Preparing upload"}
        title={pct > 0 ? `Uploading ${pct}%` : "Preparing upload"}
      >
        <Loader2 size={12} className="spin" aria-hidden="true" />
        <span>{pct > 0 ? `${pct}%` : "0%"}</span>
        <span className="bulk-file-progress-track" aria-hidden="true">
          <span className="bulk-file-progress-fill" style={{ width: `${pct}%` }} />
        </span>
      </span>
    );
  }

  if (result) {
    // Everything payment/receipt/live-status related lives in ResultScreen —
    // its own state resets automatically when this unmounts (Upload Another).
    const billFiles = isBulk
      ? bulkFiles.map((f, i) => ({ name: f.name, pages: bulkPageCounts[i] ?? 1 }))
      : [{ name: file?.name ?? "Document", pages: result.pageCount || filePageCount || 1 }];
    return (
      <ResultScreen
        result={result}
        pricing={pricing}
        billFiles={billFiles}
        settings={{ printType, duplex, paperSize, copies, pagesPerSheet, hasSpiralBinding, hasCoverFile, hasBondPaper, spiralBindingPages: hasSpiralBinding ? (isBulk ? bulkTotalPages : selectedPages) : undefined, spiralBindingQty: hasSpiralBinding ? spiralBindingQty : undefined, coverFileQty: hasCoverFile ? coverFileQty : undefined }}
        customerPhone={guestPhone}
        customerName={guestName}
        onReset={resetForm}
      />
    );
  }



  // Desktop one-page workspace: both the settings and preview blocks render
  // side by side; the wizard's step value stays wherever it was (mobile
  // resize mid-flow keeps working) but no longer gates what's visible.
  const onePage = isDesktop && (step === "settings" || step === "preview");
  const showSettings = step === "settings" || (onePage && step === "preview");
  const showPreview = step === "preview" || (onePage && step === "settings");
  // Same validity rule the Preview button uses on mobile — in one-page mode
  // it gates Confirm directly since there is no intermediate Preview click.
  const settingsInvalid =
    (pageRangeMode === "custom" && !!customPageRange.trim() && !isValidPageRange) || isDuplexInvalid;

  const acceptingOrdersCheck = pricing ? isAcceptingOrders(pricing) : { ok: true as const };
  const shopClosed = !acceptingOrdersCheck.ok;

  // Mobile bulk file list — thumbnails, names, per-file customize gear.
  // Shared between the settings step and the preview step so it shows up
  // starting from step 2 (right after upload) instead of only at the final
  // review screen; desktop shows its own always-visible grid instead (see
  // fs-file-zone's onePage branch), so this only ever renders on mobile.
  const bulkFileListNode = !isBulk ? null : (
    <div className="bulk-file-list">
      {bulkFiles.map((f, i) => {
        const id = bulkIds[i];
        const isLeaving = id !== undefined && leavingBulkIds.has(id);
        return (
          <div key={id ?? i} className="bulk-file-item">
            <div
              className={`bulk-file-row ${i === bulkPreviewIndex ? "active" : ""} ${isLeaving ? "leaving" : ""} ${dragOverIndex === i ? "drag-over" : ""} ${id && customizingBulkId === id ? "panel-open" : ""}`}
              draggable={bulkFiles.length > 1}
              role="button"
              tabIndex={0}
              aria-label={`Preview ${f.name}`}
              aria-pressed={i === bulkPreviewIndex}
              onClick={() => setBulkPreviewIndex(i)}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setBulkPreviewIndex(i); } }}
              onTransitionEnd={(e) => {
                if (e.target !== e.currentTarget || e.propertyName !== "max-height") return;
                if (id === undefined || !leavingBulkIds.has(id)) return;
                removeBulkFile(bulkIds.indexOf(id));
                setLeavingBulkIds((prev) => { const next = new Set(prev); next.delete(id); return next; });
              }}
              onDragStart={(e) => { dragIndexRef.current = i; e.dataTransfer.effectAllowed = "move"; }}
              onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; setDragOverIndex(i); }}
              onDragLeave={() => { if (dragOverIndex === i) setDragOverIndex(null); }}
              onDrop={(e) => { e.preventDefault(); const from = dragIndexRef.current; if (from !== null && from !== i) swapBulkFiles(from, i); dragIndexRef.current = null; setDragOverIndex(null); }}
              onDragEnd={() => { dragIndexRef.current = null; setDragOverIndex(null); }}
            >
              <BulkThumb file={f} grayscale={printType === "bw"} />
              <span className="bulk-file-name">{f.name}</span>
              <span className="bulk-file-pages">{bulkPageCounts[i] ?? 1} pg</span>
              {id && bulkFileOverrides[id] && <span className="bulk-file-custom-badge">Custom</span>}
              {bulkUploadStatus(bulkIds[i], f)}
              <button type="button" className={`bulk-file-customize ${id && customizingBulkId === id ? "active" : ""} ${i === 0 && showCustomizeHint ? "pulse-hint" : ""}`}
                aria-label={`Customize settings for ${f.name}`}
                aria-pressed={id !== undefined && customizingBulkId === id}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!id) return;
                  dismissCustomizeHint();
                  setCustomizingBulkId((prev) => (prev === id ? null : id));
                }}>
                <Settings2 size={15} />
                {i === 0 && showCustomizeHint && (
                  <span className="customize-hint-bubble" role="status">
                    New: customize each file
                  </span>
                )}
              </button>
              <button type="button" className="bulk-file-remove" aria-label={`Remove ${f.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  if (id === undefined) { removeBulkFile(i); return; }
                  setLeavingBulkIds((prev) => new Set(prev).add(id));
                }}>
                <X size={16} />
              </button>
            </div>
            {id && customizingBulkId === id && (
              <BulkFileCustomizePanel
                override={bulkFileOverrides[id]}
                jobDefaults={{ printType, duplex, paperSize, layout, copies, pagesPerSheet }}
                pageCount={bulkPageCounts[i] ?? 1}
                pricing={pricing}
                onChange={(patch) => setBulkFileOverrides((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }))}
                onReset={() => setBulkFileOverrides((prev) => { const next = { ...prev }; delete next[id]; return next; })}
              />
            )}
          </div>
        );
      })}
    </div>
  );

  if (accountBlocked) {
    return (
      <div className="upload-form">
        <div
          role="alert"
          style={{
            padding: "20px 18px",
            borderRadius: 14,
            background: "#fef2f2",
            border: "1px solid #fecaca",
            color: "#991b1b",
            textAlign: "center",
            fontSize: 14,
            fontWeight: 600,
            lineHeight: 1.5,
          }}
        >
          Your account has been temporarily suspended by the shop owner. Please contact them for assistance.
        </div>
      </div>
    );
  }

  return (
    <div className="upload-form">
      {shopClosed && (
        <div className="shop-closed-banner" role="alert">
          <div className="closed-main">
            <span>{acceptingOrdersCheck.reason}</span>
            {pricing && (
              <button
                type="button"
                className={`closed-info-btn ${showShopHours ? "open" : ""}`}
                aria-expanded={showShopHours}
                aria-label="Shop timings"
                onClick={() => setShowShopHours((v) => !v)}
              >
                <Info size={15} />
              </button>
            )}
          </div>
          {showShopHours && pricing && (
            <div className="closed-hours">
              {weeklyScheduleLines(pricing.orderDays, [
                [pricing.orderOpenTime, pricing.orderCloseTime],
                [pricing.orderOpenTime2, pricing.orderCloseTime2],
              ]).map((line) => (
                <div key={line.iso} className={`closed-hours-row ${line.hours === "Closed" ? "off" : ""} ${line.iso === WEEKDAY_ISO[new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", weekday: "short" }).format(new Date())] ? "today" : ""}`}>
                  <span>{line.day}</span>
                  <span>{line.hours}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Intro copy — only makes sense on the upload screen itself; once the
          customer has a file in and is deep in settings/preview it's just
          dead weight pushing the actual controls further down. */}
      {step === "upload" && (
        <div className="intro intro-anim">
          <h1>Print Your Files</h1>
          <p className="muted">Upload from your phone, get a token, pay at the counter, and collect your print.</p>
        </div>
      )}

      {/* Step indicator — hidden in the desktop one-page workspace, where
          there are no steps to indicate — on desktop the flow is just
          "pick a file → everything on one screen", so the 3-step wizard
          indicator would be lying even on the upload screen. */}
      {!isDesktop && (
        <nav className="step-indicator" aria-label="Upload progress">
          <div className={`step ${step === "upload" || step === "settings" || step === "preview" ? "active" : step === "done" ? "done" : ""}`} aria-current={step === "upload" ? "step" : undefined}>
            <span className="step-num" aria-hidden="true">1</span>
            <span className="step-label">Upload</span>
          </div>
          <div className="step-line" aria-hidden="true" />
          <div className={`step ${step === "settings" || step === "preview" ? "active" : step === "done" ? "done" : ""}`} aria-current={step === "settings" ? "step" : undefined}>
            <span className="step-num" aria-hidden="true">2</span>
            <span className="step-label">Settings</span>
          </div>
          <div className="step-line" aria-hidden="true" />
          <div className={`step ${step === "preview" ? "active" : step === "done" ? "done" : ""}`} aria-current={step === "preview" ? "step" : undefined}>
            <span className="step-num" aria-hidden="true">3</span>
            <span className="step-label">Preview</span>
          </div>
        </nav>
      )}

      {/* Step 1: Upload */}
      {step === "upload" && (
        <div className={`step-content ${stepAnim}`} key={step}>
          <div
            className={`upload-zone ${file ? "has-file" : ""} ${dragOver ? "drag-over" : ""}`}
            onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; setDragOver(true); }}
            onDragLeave={(e) => {
              if (e.currentTarget.contains(e.relatedTarget as Node)) return;
              setDragOver(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const dropped = e.dataTransfer?.files;
              if (dropped?.length) {
                // Show login nudge unless confirmed logged-in or already chose guest.
                if (!currentUser && !guestAllowed) {
                  pendingDropFilesRef.current = Array.from(dropped);
                  setShowNudge(true);
                  return;
                }
                handleFileChange({ target: { files: dropped } } as unknown as React.ChangeEvent<HTMLInputElement>);
              }
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              id="file-input"
              multiple
              accept=".pdf,.jpg,.jpeg,.png,.doc,.docx,application/pdf,image/jpeg,image/png"
              onChange={handleFileChange}
              onClick={(e) => {
                // The input is position:absolute covering the full zone, so it's always
                // the real click target. Gate it here: block the file dialog and show
                // the login nudge if the user is not authenticated and not a guest.
                if (!currentUser && !guestAllowed) {
                  e.preventDefault();
                  pendingFileOpenRef.current = true;
                  setShowNudge(true);
                }
              }}
            />
            <label
              htmlFor="file-input"
              className="upload-label"
            >
              <UploadCloud size={56} className="upload-icon" aria-hidden="true" />
              <strong>Tap or drag & drop files here</strong>
              <span className="muted">PDF, JPG, PNG up to {MAX_UPLOAD_MB}MB · or select up to {MAX_BULK_FILES} files at once</span>
              <button type="button" className="btn-primary upload-browse-btn">
                Upload Files
              </button>
            </label>
          </div>
          <div className="supported-formats">
            <span className="format-badge">PDF</span>
            <span className="format-badge">JPG</span>
            <span className="format-badge">PNG</span>
          </div>

          {recentToken && (
            <div className="track-link-row">
              <Link className="recent-order-chip" href={`/track?token=${recentToken}`}>
                <Search size={14} aria-hidden="true" />
                <span>Recent order #{recentToken} - track it</span>
                <ArrowRight size={14} className="recent-order-arrow" aria-hidden="true" />
              </Link>
            </div>
          )}

          <div className="how-it-works" aria-label="How it works">
            <div className="how-it-works-grid">
              <div className="how-it-works-step">
                <div className="how-it-works-icon">
                  <UploadCloud size={22} aria-hidden="true" />
                </div>
                <h3 className="how-it-works-title">1. Upload File</h3>
                <p className="how-it-works-desc">Select your PDF or image and choose your print settings.</p>
              </div>
              <div className="how-it-works-step">
                <div className="how-it-works-icon">
                  <CreditCard size={22} aria-hidden="true" />
                </div>
                <h3 className="how-it-works-title">2. Pay &amp; Token</h3>
                <p className="how-it-works-desc">Complete payment or choose counter pay to receive your 6-digit token.</p>
              </div>
              <div className="how-it-works-step">
                <div className="how-it-works-icon">
                  <Printer size={22} aria-hidden="true" />
                </div>
                <h3 className="how-it-works-title">3. Collect Print</h3>
                <p className="how-it-works-desc">Show your token at the counter and pick up your printouts.</p>
              </div>
            </div>
          </div>

          {error && (
            <div key={error} className="error-msg" role="alert">
              <AlertCircle size={18} aria-hidden="true" style={{ flexShrink: 0 }} />
              <span>{error}</span>
            </div>
          )}

          <div className="made-by-credit">
            <div className="made-by-content">
              <span className="made-by-text">Crafted with <Heart className="made-by-heart" size={12} fill="currentColor" aria-hidden="true" /> by</span>
              <a
                href="https://github.com/jayprajapati-dev"
                target="_blank"
                rel="noopener noreferrer"
                className="made-by-link"
                style={{ color: "var(--accent)", fontWeight: "bold" }}
              >
                Jay Prajapati
              </a>
              <div className="made-by-bg-binary" aria-hidden="true">
                <span>0</span><span>1</span><span>1</span><span>0</span><span>1</span><span>0</span><span>0</span><span>1</span><span>0</span><span>1</span><span>1</span><span>0</span><span>1</span><span>0</span><span>1</span><span>1</span><span>0</span><span>0</span><span>1</span><span>0</span><span>1</span><span>1</span><span>0</span><span>1</span><span>0</span><span>1</span><span>0</span><span>1</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Step 1.5: DOCX Warning */}
      {step === "docx-warning" && (
        <div className={`step-content ${stepAnim}`} key={step}>
          <div className="warning-card" style={{ padding: "2rem", textAlign: "center", border: "2px solid var(--border-color)", borderRadius: "var(--radius-lg)", background: "var(--bg-card)" }}>
            <FileText size={48} style={{ color: "var(--primary-color)", margin: "0 auto 1rem" }} />
            <h3 style={{ marginBottom: "1rem", fontSize: "1.25rem" }}>For Perfect Printing, Please Convert to PDF</h3>
            <p className="muted" style={{ marginBottom: "2rem", lineHeight: "1.6", fontSize: "0.95rem" }}>
              Word documents (.docx) can lose their exact formatting, fonts, and margins when printed from different computers. To ensure your document prints <strong>exactly</strong> as you see it, please convert it to a PDF first.
            </p>
            <div style={{ display: "flex", gap: "1rem", justifyContent: "center", flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => { setError(""); setStep("upload"); }}
              >
                Go Back
              </button>
              <a
                href="https://www.ilovepdf.com/word_to_pdf"
                target="_blank"
                rel="noopener noreferrer"
                className="btn-primary"
                style={{ textDecoration: "none", display: "inline-flex", alignItems: "center" }}
              >
                Convert for Free via ILovePDF
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Steps 2+3 — a wizard on mobile, one two-column workspace on
          desktop (settings left, live preview + confirm right). */}
      <div className={onePage ? "flow-grid" : "flow-stack"}>

        {/* Step 2: Settings — children are grouped into three zones so the
          desktop one-page grid can place them (file top-left, settings
          bottom-left, fulfillment+price bottom-right) while mobile just
          stacks the same zones in order. */}
        {showSettings && (
          <div className={`step-content ${onePage ? "flow-contents" : stepAnim}`} key="block-settings">
            <div className="fs-file-zone">

              {/* Hidden add-more input — shared by the mobile button and the
              desktop "+ Add more" tile. */}
              {(isBulk || isBulkSupportedFile(file)) && (
                <input
                  ref={addMoreInputRef}
                  type="file"
                  id="add-more-input"
                  multiple
                  accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                  onChange={handleAddMoreFiles}
                  style={{ display: "none" }}
                />
              )}

              {onePage ? (
                /* Desktop: files as thumbnail cards (click = preview it,
                   × = remove) plus an add-more tile — no summary chip. */
                <div className="file-zone-board">
                  <h3 className="file-zone-title">
                    Your files
                    {isBulk && <span className="file-zone-count">{bulkFiles.length}/{MAX_BULK_FILES} · {bulkTotalPages} pages</span>}
                  </h3>
                  <div className="file-thumb-grid">
                    {isBulk ? (
                      bulkFiles.map((f, i) => (
                        <div
                          key={bulkIds[i] ?? i}
                          className={`file-thumb-card ${i === bulkPreviewIndex ? "active" : ""} ${dragOverIndex === i ? "drag-over" : ""}`}
                          draggable={bulkFiles.length > 1}
                          role="button"
                          tabIndex={0}
                          aria-label={`Preview ${f.name}`}
                          aria-pressed={i === bulkPreviewIndex}
                          onClick={() => setBulkPreviewIndex(i)}
                          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setBulkPreviewIndex(i); } }}
                          onDragStart={(e) => { dragIndexRef.current = i; e.dataTransfer.effectAllowed = "move"; }}
                          onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; setDragOverIndex(i); }}
                          onDragLeave={() => { if (dragOverIndex === i) setDragOverIndex(null); }}
                          onDrop={(e) => { e.preventDefault(); const from = dragIndexRef.current; if (from !== null && from !== i) swapBulkFiles(from, i); dragIndexRef.current = null; setDragOverIndex(null); }}
                          onDragEnd={() => { dragIndexRef.current = null; setDragOverIndex(null); }}
                        >
                          <BulkThumb file={f} grayscale={printType === "bw"} width={82} />
                          <span className="file-thumb-name" title={f.name}>{f.name}</span>
                          <span className="file-thumb-pages">{bulkPageCounts[i] ?? 1} pg</span>
                          {bulkIds[i] && bulkFileOverrides[bulkIds[i]] && <span className="file-thumb-custom-badge">Custom</span>}
                          {bulkUploadStatus(bulkIds[i], f)}
                          <button
                            type="button"
                            className={`file-thumb-customize ${bulkIds[i] && customizingBulkId === bulkIds[i] ? "active" : ""} ${i === 0 && showCustomizeHint ? "pulse-hint" : ""}`}
                            aria-label={`Customize settings for ${f.name}`}
                            aria-pressed={bulkIds[i] !== undefined && customizingBulkId === bulkIds[i]}
                            onClick={(e) => {
                              e.stopPropagation();
                              const fid = bulkIds[i];
                              if (!fid) return;
                              dismissCustomizeHint();
                              setCustomizingBulkId((prev) => (prev === fid ? null : fid));
                            }}
                          >
                            <Settings2 size={13} />
                            {i === 0 && showCustomizeHint && (
                              <span className="customize-hint-bubble" role="status">
                                New: customize each file
                              </span>
                            )}
                          </button>
                          <button
                            type="button"
                            className="file-thumb-remove"
                            aria-label={`Remove ${f.name}`}
                            onClick={(e) => { e.stopPropagation(); removeBulkFile(i); }}
                          >
                            <X size={13} />
                          </button>
                        </div>
                      ))
                    ) : file && (
                      <div className="file-thumb-card active">
                        {file.type === "application/pdf" ? (
                          <BulkThumb key={`${file.name}-${file.size}-${file.lastModified}`} file={file} grayscale={printType === "bw"} width={82} />
                        ) : previewUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={previewUrl} alt="" className="file-thumb-img" />
                        ) : (
                          <File size={40} aria-hidden="true" />
                        )}
                        <span className="file-thumb-name" title={file.name}>{file.name}</span>
                        {file.type === "application/pdf" && filePageCount ? (
                          <span className="file-thumb-pages">{filePageCount} pg</span>
                        ) : null}
                        <button
                          type="button"
                          className="file-thumb-remove"
                          aria-label="Remove file and choose another"
                          onClick={() => {
                            if (uploadAbortControllerRef.current) {
                              uploadAbortControllerRef.current.abort();
                              uploadAbortControllerRef.current = null;
                            }
                            uploadPromiseRef.current = null;
                            setSingleUploading(false);
                            setFile(null);
                            setFilePageCount(null);
                            if (previewUrl) {
                              URL.revokeObjectURL(previewUrl);
                              setPreviewUrl(null);
                            }
                            setError("");
                            if (fileInputRef.current) fileInputRef.current.value = "";
                            setStep("upload");
                          }}
                        >
                          <X size={13} />
                        </button>
                      </div>
                    )}
                    {(isBulk || isBulkSupportedFile(file)) && (
                      <button
                        type="button"
                        className="file-thumb-add"
                        onClick={() => addMoreInputRef.current?.click()}
                        disabled={isBulk && bulkFiles.length >= MAX_BULK_FILES}
                        title={isBulk && bulkFiles.length >= MAX_BULK_FILES ? `Maximum ${MAX_BULK_FILES} files per job` : "Add more files to this job (click or drag files here)"}
                        onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; }}
                        onDrop={(e) => {
                          e.preventDefault();
                          const dropped = e.dataTransfer?.files;
                          if (dropped?.length) {
                            handleAddMoreFiles({ target: { files: dropped } } as unknown as React.ChangeEvent<HTMLInputElement>);
                          }
                        }}
                      >
                        <UploadCloud size={22} aria-hidden="true" />
                        Add more
                      </button>
                    )}
                  </div>
                  {isBulk && customizingBulkId && bulkIds.includes(customizingBulkId) && (
                    <div className="file-zone-customize-drawer">
                      <div className="file-zone-customize-head">
                        <span>
                          Customizing <strong>{bulkFiles[bulkIds.indexOf(customizingBulkId)]?.name}</strong>
                        </span>
                        <button type="button" className="file-thumb-remove" aria-label="Close customize panel" onClick={() => setCustomizingBulkId(null)}>
                          <X size={13} />
                        </button>
                      </div>
                      <BulkFileCustomizePanel
                        override={bulkFileOverrides[customizingBulkId]}
                        jobDefaults={{ printType, duplex, paperSize, layout, copies, pagesPerSheet }}
                        pageCount={bulkPageCounts[bulkIds.indexOf(customizingBulkId)] ?? 1}
                        pricing={pricing}
                        onChange={(patch) => setBulkFileOverrides((prev) => ({ ...prev, [customizingBulkId]: { ...prev[customizingBulkId], ...patch } }))}
                        onReset={() => setBulkFileOverrides((prev) => { const next = { ...prev }; delete next[customizingBulkId]; return next; })}
                      />
                    </div>
                  )}
                </div>
              ) : (
                <>
                  {/* File summary */}
                  {isBulk ? (
                    <button
                      className="file-summary"
                      onClick={() => {
                        // Reopen the picker in place — picking new files replaces the
                        // current selection via handleFileChange without kicking the
                        // user back to step 1 and losing their place.
                        if (fileInputRef.current) {
                          fileInputRef.current.value = "";
                          fileInputRef.current.click();
                        }
                      }}
                      aria-label="Change files"
                    >
                      <span className="file-icon">
                        <FileText size={24} aria-hidden="true" />
                      </span>
                      <span className="file-name">
                        {bulkFiles.length} PDF files
                        <span className="file-pages"> ({bulkTotalPages} pages total)</span>
                      </span>
                      <span className="change-link">Change</span>
                    </button>
                  ) : (
                    <button
                      className="file-summary"
                      onClick={() => {
                        // Reopen the picker in place — picking a new file replaces
                        // the current one via handleFileChange without kicking the
                        // user back to step 1 and losing their place.
                        if (fileInputRef.current) {
                          fileInputRef.current.value = "";
                          fileInputRef.current.click();
                        }
                      }}
                      aria-label="Change file"
                    >
                      <span className="file-icon">
                        {fileTypeLabel === "PDF" ? <FileText size={24} aria-hidden="true" /> : fileTypeLabel === "Image" ? <Image size={24} aria-hidden="true" /> : <File size={24} aria-hidden="true" />}
                      </span>
                      <span className="file-name">
                        {file?.name}
                        {file?.type === "application/pdf" && filePageCount && (
                          <span className="file-pages"> ({filePageCount} pages)</span>
                        )}
                      </span>
                      <span className="change-link">Change</span>
                    </button>
                  )}

                  {/* Per-file names/thumbnails/customize — visible from this step
              (right after upload) instead of only on the final Preview step. */}
                  {isBulk && bulkFileListNode}

                  {/* Add more PDFs to this job (converts a single PDF into a batch).
              Hidden for images/docs — bulk is PDF-only. */}
                  {(isBulk || file?.type === "application/pdf") && (
                    <button
                      type="button"
                      className="add-more-btn"
                      onClick={() => addMoreInputRef.current?.click()}
                      disabled={isBulk && bulkFiles.length >= MAX_BULK_FILES}
                      title={isBulk && bulkFiles.length >= MAX_BULK_FILES ? `Maximum ${MAX_BULK_FILES} files per job` : undefined}
                    >
                      <UploadCloud size={16} aria-hidden="true" />
                      Add more PDFs
                      <span className="add-more-hint">
                        {isBulk ? `${bulkFiles.length}/${MAX_BULK_FILES} files` : "print several in one job"}
                      </span>
                    </button>
                  )}

                  {/* Repeat-print: one tap reapplies the last successful job's settings */}
                  {lastSettings && !appliedLastSettings && (
                    <button type="button" className="repeat-settings-chip" onClick={applyLastSettings}>
                      <RefreshCw size={14} aria-hidden="true" />
                      <span>Use same as last time</span>
                      <span className="repeat-settings-sub">{lastSettingsSummary}</span>
                    </button>
                  )}
                </>
              )}

              {/* Live upload progress — large files take a while on mobile data. The
              preparing phase (indeterminate sweep) covers the sign request and
              connection setup before the first byte moves, so the bar never
              sits frozen at 0% for the seconds an upload appears stuck. */}
              {(isBulk ? bulkUploading : singleUploading) && uploadPct < 100 && (
                <div
                  className={`upload-progress ${uploadPct === 0 ? "preparing" : "uploading"}`}
                  role="progressbar"
                  aria-valuenow={uploadPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuetext={uploadPct === 0 ? "Preparing upload" : `Uploading ${uploadPct} percent`}
                  aria-label="Upload progress"
                >
                  <div className="upload-progress-track">
                    <div
                      className="upload-progress-fill"
                      style={uploadPct === 0 ? undefined : { width: `${uploadPct}%` }}
                    />
                  </div>
                  <span className="upload-progress-label">
                    {chunkLabel
                      ? `${chunkLabel} (${uploadPct}%${uploadSpeedText ? ` · ${uploadSpeedText}` : ""})`
                      : uploadPct === 0
                        ? "Preparing upload…"
                        : `Uploading… ${uploadPct}%${uploadSpeedText ? ` · ${uploadSpeedText}` : ""}`}
                  </span>
                </div>
              )}

              {(processingPdf || optimizingLabel) && (
                <div className="processing-pdf-pill" role="status" aria-live="polite">
                  <Loader2 size={14} className="spin" aria-hidden="true" />
                  <span>{optimizingLabel || "Processing PDF…"}</span>
                </div>
              )}

            </div>{/* /fs-file-zone */}

            <div className="fs-settings compact-settings">
              <h3 className="settings-heading">Print Settings</h3>

              {isBulk && bulkFiles.length > 1 && (
                <div className="bulk-mode-wrap">
                  <div className="page-mode-grid bulk-mode-toggle" role="group" aria-label="Multi-file settings mode">
                    <button
                      type="button"
                      className={`page-mode-btn ${bulkCustomizeMode === "same" ? "active" : ""}`}
                      onClick={() => setBulkCustomizeMode("same")}
                      aria-pressed={bulkCustomizeMode === "same"}
                    >
                      Apply same settings to all
                    </button>
                    <button
                      type="button"
                      className={`page-mode-btn ${bulkCustomizeMode === "separate" ? "active" : ""}`}
                      onClick={() => {
                        setBulkCustomizeMode("separate");
                        if (!customizingBulkId && bulkIds[0]) setCustomizingBulkId(bulkIds[0]);
                      }}
                      aria-pressed={bulkCustomizeMode === "separate"}
                    >
                      Customize each file separately
                    </button>
                  </div>

                  {bulkCustomizeMode === "separate" && (
                    <div className="bulk-separate-panel">
                      <div className="bulk-separate-list">
                        {bulkFiles.map((bf, idx) => {
                          const fid = bulkIds[idx];
                          const isSelected = fid && customizingBulkId === fid;
                          const isCustomized = Boolean(fid && bulkFileOverrides[fid]);
                          return (
                            <button
                              key={fid ?? idx}
                              type="button"
                              className={`bulk-separate-item ${isSelected ? "active" : ""}`}
                              onClick={() => {
                                if (fid) setCustomizingBulkId(fid);
                                setBulkPreviewIndex(idx);
                              }}
                            >
                              <span className="bulk-separate-name">{bf.name}</span>
                              <span className="bulk-separate-meta">
                                {bulkPageCounts[idx] ?? 1} pg{isCustomized ? " · Custom" : ""}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      {customizingBulkId && bulkIds.includes(customizingBulkId) && (
                        <div className="bulk-separate-editor">
                          <BulkFileCustomizePanel
                            override={bulkFileOverrides[customizingBulkId]}
                            jobDefaults={{ printType, duplex, paperSize, layout, copies, pagesPerSheet }}
                            pageCount={bulkPageCounts[bulkIds.indexOf(customizingBulkId)] ?? 1}
                            pricing={pricing}
                            onChange={(patch) =>
                              setBulkFileOverrides((prev) => ({
                                ...prev,
                                [customizingBulkId]: { ...prev[customizingBulkId], ...patch },
                              }))
                            }
                            onReset={() =>
                              setBulkFileOverrides((prev) => {
                                const next = { ...prev };
                                delete next[customizingBulkId];
                                return next;
                              })
                            }
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
              {/* Print type toggle */}
              <div className="print-type-toggle">
                <button
                  type="button"
                  className={`toggle-btn ${printType === "bw" ? "active" : ""}`}
                  onClick={() => setPrintType("bw")}
                  aria-pressed={printType === "bw"}
                >
                  <span className="toggle-label">Black & White</span>
                  {pricing && <span className="toggle-price">{formatRupees(pricing.bwPerPagePaise)}/pg</span>}
                </button>
                {colorEnabled && (
                  <button
                    type="button"
                    className={`toggle-btn color-btn ${printType === "color" ? "active" : ""}`}
                    onClick={() => setPrintType("color")}
                    aria-pressed={printType === "color"}
                  >
                    <span className="toggle-label">Color</span>
                    {pricing && <span className="toggle-price">{formatRupees(pricing.colorPerPagePaise)}/pg</span>}
                  </button>
                )}
              </div>

              {/* Sides — right after print type */}
              <div className="form-group">
                <label id="sides-label">Sides</label>
                <div className="page-mode-grid" role="group" aria-labelledby="sides-label">
                  <button
                    type="button"
                    className={`page-mode-btn ${duplex === "simplex" ? "active" : ""}`}
                    onClick={() => setDuplex("simplex")}
                    aria-pressed={duplex === "simplex"}
                  >
                    <FileText size={18} className="page-mode-icon" aria-hidden="true" />
                    <span className="page-mode-label">Single-sided</span>
                  </button>
                  <button
                    type="button"
                    className={`page-mode-btn ${duplex !== "simplex" ? "active" : ""}`}
                    onClick={() => canDuplex && setDuplex("long-edge")}
                    aria-pressed={duplex !== "simplex"}
                    disabled={!canDuplex}
                    title={!canDuplex ? "Needs a document with at least 2 pages" : undefined}
                  >
                    <Copy size={18} className="page-mode-icon" aria-hidden="true" />
                    <span className="page-mode-label">Double-sided</span>
                  </button>
                </div>
                {duplex !== "simplex" && canDuplex && (
                  <div className="duplex-edge-sub">
                    <span className="duplex-edge-label">Flip on</span>
                    <div className="page-mode-grid duplex-edge-grid">
                      <button
                        type="button"
                        className={`page-mode-btn ${duplex === "long-edge" ? "active" : ""}`}
                        onClick={() => setDuplex("long-edge")}
                        aria-pressed={duplex === "long-edge"}
                      >
                        <Copy size={16} className="page-mode-icon" aria-hidden="true" />
                        <span className="page-mode-label">Long edge</span>
                      </button>
                      <button
                        type="button"
                        className={`page-mode-btn ${duplex === "short-edge" ? "active" : ""}`}
                        onClick={() => setDuplex("short-edge")}
                        aria-pressed={duplex === "short-edge"}
                      >
                        <Copy size={16} className="page-mode-icon" aria-hidden="true" />
                        <span className="page-mode-label">Short edge</span>
                      </button>
                    </div>
                  </div>
                )}
                {!canDuplex && (
                  <span className="range-hint" style={{ marginTop: "0.25rem", display: "block" }}>
                    Double-sided needs a document with at least 2 pages.
                  </span>
                )}
              </div>

              {/* Page Range — not applicable in bulk mode */}
              {!isBulk && (
                <div className="form-group">
                  <label>Select Pages</label>
                  <div className="page-range-selector">
                    <div className="page-mode-grid">
                      <button
                        type="button"
                        className={`page-mode-btn ${pageRangeMode === "all" ? "active" : ""}`}
                        onClick={() => setPageRangeMode("all")}
                        aria-pressed={pageRangeMode === "all"}
                      >
                        <File size={18} className="page-mode-icon" aria-hidden="true" />
                        <span className="page-mode-label">All Pages</span>
                      </button>
                      <button
                        type="button"
                        className={`page-mode-btn ${pageRangeMode === "custom" ? "active" : ""}`}
                        onClick={() => setPageRangeMode("custom")}
                        aria-pressed={pageRangeMode === "custom"}
                      >
                        <span className="page-mode-num">C</span>
                        <span className="page-mode-label">Custom</span>
                      </button>
                    </div>
                    {pageRangeMode === "custom" && (
                      <div className="custom-range-input">
                        <input
                          type="text"
                          placeholder="e.g., 1-5 or 1,3,5"
                          value={customPageRange}
                          onChange={(e) => setCustomPageRange(e.target.value.replace(/[^0-9,\-]/g, ''))}
                          aria-label="Enter custom page range"
                          inputMode="numeric"
                          aria-invalid={!isValidPageRange && !!customPageRange.trim()}
                        />
                        <span className="range-hint">Separate with commas or dash for range</span>
                        {pageRangeValidationMessage && (
                          <span className="range-error" role="alert">
                            {pageRangeValidationMessage}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Paper Size — A4 (Standard) and A3 (Large) by default, plus any custom sizes configured in Admin Pricing */}
              <div className="form-group">
                <label id="paper-size-label" className="select-label">Paper Size</label>
                <div className="paper-chip-grid" role="group" aria-labelledby="paper-size-label">
                  {Object.entries(pricing?.paperSizePrices ?? DEFAULT_PAPER_SIZE_PRICES)
                    .filter(([size]) => size !== "A3" || a3Enabled)
                    .map(([size, extraPaise]) => {
                    const isActive = paperSize === size;
                    const sub =
                      extraPaise > 0
                        ? `${size === "A3" ? "Large · " : ""}+${formatRupees(extraPaise)}/pg`
                        : size === "A4"
                          ? "Standard"
                          : size === "A3"
                            ? "Large"
                            : "Standard rate";
                    return (
                      <button
                        key={size}
                        type="button"
                        className={`paper-chip ${isActive ? "active" : ""}`}
                        onClick={() => setPaperSize(size)}
                        aria-pressed={isActive}
                      >
                        <span className="paper-chip-name">{size}</span>
                        <span className="paper-chip-sub">{sub}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Quantity / Copies Section */}
              <div className="form-group">
                <label htmlFor="copies-input">Copies / Quantity</label>
                <div className="number-input" style={{ height: "46px" }}>
                  <button
                    type="button"
                    className="num-btn"
                    onClick={() => setCopies(Math.max(1, copies - 1))}
                    aria-label="Decrease copies"
                  ><span>-</span></button>
                  <input
                    id="copies-input"
                    type="number"
                    min="1" max="99" step="1"
                    value={copies}
                    onChange={(e) => {
                      const val = Math.floor(Number(e.target.value));
                      setCopies(isNaN(val) ? 1 : Math.min(99, Math.max(1, val)));
                    }}
                    aria-label="Number of copies"
                    className="num-display"
                  />
                  <button
                    type="button"
                    className="num-btn"
                    onClick={() => setCopies(Math.min(99, copies + 1))}
                    aria-label="Increase copies"
                  ><span>+</span></button>
                </div>
                {/* Quick Quantity Presets */}
                <div className="qty-preset-row">
                  {[1, 2, 5, 10, 20, 50].map((num) => (
                    <button
                      key={num}
                      type="button"
                      className={`qty-chip ${copies === num ? "active" : ""} ${num === 50 ? "qty-chip-50 qty-chip-hide-mobile" : ""}`}
                      onClick={() => setCopies(num)}
                    >
                      {num} {num === 1 ? "copy" : "copies"}
                    </button>
                  ))}
                </div>
              </div>

              {/* Add-on Finishing Services (Spiral Binding, Cover File & Bond Paper) */}
              {(spiralEnabled || coverEnabled || bondEnabled) && (
              <div className="form-group">
                <div className="addon-cards-group">

                  {/* Spiral Binding Card */}
                  {spiralEnabled && (
                  <div className={`addon-card ${hasSpiralBinding ? "active" : ""}`}>
                    <div className="addon-card-main">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={hasSpiralBinding}
                        className={`addon-check ${hasSpiralBinding ? "on" : ""}`}
                        aria-label="Toggle Spiral Binding"
                        onClick={() => {
                          setHasSpiralBinding(v => !v);
                          if (hasSpiralBinding) setSpiralBindingQty(1);
                        }}
                      >
                        {hasSpiralBinding && <Check size={14} strokeWidth={3} />}
                      </button>
                      <span className="addon-card-title">
                        Spiral Binding
                      </span>
                      <div className="addon-card-right">
                        {hasSpiralBinding && (
                          <div className="addon-qty-ctrl">
                            <button
                              type="button"
                              className="addon-qty-btn"
                              onClick={() => {
                                if (spiralBindingQty <= 1) {
                                  setHasSpiralBinding(false);
                                  setSpiralBindingQty(1);
                                } else {
                                  setSpiralBindingQty(q => q - 1);
                                }
                              }}
                              aria-label="Decrease"
                            >
                              −
                            </button>
                            <span className="addon-qty-val">{spiralBindingQty}</span>
                            <button type="button" className="addon-qty-btn" onClick={() => setSpiralBindingQty(q => Math.min(99, q + 1))} aria-label="Increase">+</button>
                          </div>
                        )}
                        {pricing && (
                          <span className="addon-card-price">
                            +{formatRupees(calculateSpiralBindingPrice(isBulk ? bulkTotalPages : selectedPages, pricing) * spiralBindingQty)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  )}

                  {/* Cover File Card */}
                  {coverEnabled && (
                  <div className={`addon-card ${hasCoverFile ? "active" : ""} ${coverInfoOpen ? "addon-info-open" : ""}`}>
                    <div className="addon-card-main">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={hasCoverFile}
                        className={`addon-check ${hasCoverFile ? "on" : ""}`}
                        aria-label="Toggle Cover File"
                        onClick={() => {
                          setHasCoverFile(v => !v);
                          if (hasCoverFile) setCoverFileQty(1);
                        }}
                      >
                        {hasCoverFile && <Check size={14} strokeWidth={3} />}
                      </button>
                      <span className="addon-card-title">
                        Cover File
                        {pricing && (
                          <span className="addon-info-wrap" ref={coverInfoRef}>
                            <button
                              type="button"
                              className="addon-info-btn"
                              aria-label="Cover file pricing"
                              aria-expanded={coverInfoOpen}
                              onClick={() => setCoverInfoOpen(v => !v)}
                            >
                              <Info size={14} aria-hidden="true" />
                            </button>
                            {coverInfoOpen && (
                              <div className="addon-info-popover">
                                <div className="addon-info-title">Cover File Price</div>
                                <div className="addon-info-rows">
                                  <div className="addon-info-row">
                                    <span>Per cover</span>
                                    <span>{formatRupees(pricing.coverFilePaise)}</span>
                                  </div>
                                  {coverFileQty > 1 && (
                                    <div className="addon-info-row">
                                      <span>Your {coverFileQty} covers</span>
                                      <span>{formatRupees(pricing.coverFilePaise * coverFileQty)}</span>
                                    </div>
                                  )}
                                </div>
                                <p className="addon-info-note">A printed cover page is added to the front of your document.</p>
                              </div>
                            )}
                          </span>
                        )}
                      </span>
                      <div className="addon-card-right">
                        {hasCoverFile && (
                          <div className="addon-qty-ctrl">
                            <button
                              type="button"
                              className="addon-qty-btn"
                              onClick={() => {
                                if (coverFileQty <= 1) {
                                  setHasCoverFile(false);
                                  setCoverFileQty(1);
                                } else {
                                  setCoverFileQty(q => q - 1);
                                }
                              }}
                              aria-label="Decrease"
                            >
                              −
                            </button>
                            <span className="addon-qty-val">{coverFileQty}</span>
                            <button type="button" className="addon-qty-btn" onClick={() => setCoverFileQty(q => Math.min(99, q + 1))} aria-label="Increase">+</button>
                          </div>
                        )}
                        {pricing && (
                          <span className="addon-card-price">
                            +{formatRupees(pricing.coverFilePaise * coverFileQty)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  )}

                  {/* Bond Paper Card — checkbox toggle, no qty stepper */}
                  {bondEnabled && (
                  <div className={`addon-card ${hasBondPaper ? "active" : ""} ${bondInfoOpen ? "addon-info-open" : ""}`}>
                    <div className="addon-card-main">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={hasBondPaper}
                        className={`addon-check ${hasBondPaper ? "on" : ""}`}
                        aria-label="Toggle Bond Paper"
                        onClick={() => setHasBondPaper(v => !v)}
                      >
                        {hasBondPaper && <Check size={14} strokeWidth={3} />}
                      </button>
                      <span className="addon-card-title">
                        Bond Paper
                        {pricing && (
                          <span className="addon-info-wrap" ref={bondInfoRef}>
                            <button
                              type="button"
                              className="addon-info-btn"
                              aria-label="Bond paper pricing"
                              aria-expanded={bondInfoOpen}
                              onClick={() => setBondInfoOpen(v => !v)}
                            >
                              <Info size={14} aria-hidden="true" />
                            </button>
                            {bondInfoOpen && (
                              <div className="addon-info-popover">
                                <div className="addon-info-title">Bond Paper Price</div>
                                <div className="addon-info-rows">
                                  <div className="addon-info-row">
                                    <span>Per page</span>
                                    <span>{formatRupees(pricing.bondPaperPerPagePaise)}</span>
                                  </div>
                                  <div className="addon-info-row">
                                    <span>Your {isBulk ? bulkTotalPages : selectedPages} pages</span>
                                    <span>{formatRupees((isBulk ? bulkTotalPages : selectedPages) * pricing.bondPaperPerPagePaise)}</span>
                                  </div>
                                </div>
                                <p className="addon-info-note">Your document is printed on heavier, premium paper.</p>
                              </div>
                            )}
                          </span>
                        )}
                      </span>
                      <div className="addon-card-right">
                        {pricing && (
                          <span className="addon-card-price">
                            +{formatRupees((isBulk ? bulkTotalPages : selectedPages) * pricing.bondPaperPerPagePaise)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  )}

                </div>
              </div>
              )}

              {/* Layout, scale, margins, pages/sheet — most orders use the
              defaults, so these live behind a closed disclosure and only
              surface for the customer who actually needs to change them. */}
              <details className="advanced-settings">
                <summary className="advanced-settings-summary">Advanced options</summary>
                <div className="advanced-settings-body">
                  <div className="form-row">
                    <div className="form-group">
                      <label htmlFor="layout-select">Layout</label>
                      <select id="layout-select" value={layout} onChange={(e) => setLayout(e.target.value)} className="mobile-select">
                        <option value="portrait">Portrait</option>
                        <option value="landscape">Landscape</option>
                      </select>
                    </div>
                    <div className="form-group">
                      <label htmlFor="scale-select">Scale</label>
                      <select id="scale-select" value={scale} onChange={(e) => setScale(e.target.value)} className="mobile-select">
                        <option value="default">Auto</option>
                        <option value="fit">Fit to Page</option>
                        <option value="shrink">Shrink if Oversized</option>
                        <option value="noscale">Actual Size</option>
                      </select>
                    </div>
                  </div>

                  <div className="form-row">
                    <div className="form-group">
                      <label htmlFor="margins-select">Margins</label>
                      <select id="margins-select" value={margins} onChange={(e) => setMargins(e.target.value)} className="mobile-select">
                        <option value="default">Default</option>
                        <option value="minimum">Minimum</option>
                        <option value="none">None</option>
                      </select>
                    </div>
                    <div className="form-group">
                      <label htmlFor="pages-per-sheet-select">Pages per Sheet</label>
                      <select id="pages-per-sheet-select" value={pagesPerSheet} onChange={(e) => setPagesPerSheet(Number(e.target.value))} className="mobile-select">
                        <option value={1}>1</option>
                        <option value={2}>2</option>
                        <option value={4}>4</option>
                      </select>
                    </div>
                  </div>
                </div>
              </details>

              {/* Custom Page Ranges (Advanced) */}
              <details className="advanced-settings">
                <summary className="advanced-settings-summary">Custom Page Ranges (Advanced)</summary>
                <div className="advanced-settings-body">
                  <div className="advanced-page-rules-grid">
                    <div className="form-group">
                      <label htmlFor="adv-color-pages">Color Pages</label>
                      <input
                        id="adv-color-pages"
                        type="text"
                        placeholder="e.g., 1-3, 5"
                        value={advancedPageRules.colorPages}
                        onChange={(e) => setAdvancedPageRules((prev) => ({ ...prev, colorPages: e.target.value }))}
                      />
                    </div>
                    <div className="form-group">
                      <label htmlFor="adv-bw-pages">B&amp;W Pages</label>
                      <input
                        id="adv-bw-pages"
                        type="text"
                        placeholder="e.g., 4, 6-10"
                        value={advancedPageRules.bwPages}
                        onChange={(e) => setAdvancedPageRules((prev) => ({ ...prev, bwPages: e.target.value }))}
                      />
                    </div>
                    <div className="form-group">
                      <label htmlFor="adv-skip-pages">Skip Pages</label>
                      <input
                        id="adv-skip-pages"
                        type="text"
                        placeholder="e.g., 11"
                        value={advancedPageRules.skipPages}
                        onChange={(e) => setAdvancedPageRules((prev) => ({ ...prev, skipPages: e.target.value }))}
                      />
                    </div>
                    <div className="form-group">
                      <label htmlFor="adv-blank-pages">Add Blank Page</label>
                      <input
                        id="adv-blank-pages"
                        type="text"
                        placeholder="Insert after page 1"
                        value={advancedPageRules.blankAfterPage}
                        onChange={(e) => setAdvancedPageRules((prev) => ({ ...prev, blankAfterPage: e.target.value }))}
                      />
                    </div>
                  </div>
                  <label className="cover-page-check-row">
                    <input
                      type="checkbox"
                      checked={advancedPageRules.coverPageMode}
                      onChange={(e) => setAdvancedPageRules((prev) => ({ ...prev, coverPageMode: e.target.checked }))}
                    />
                    <span>Cover Page Mode — force page 1 as a cover page</span>
                  </label>
                </div>
              </details>

              {/* Additional instructions — plain form-group style */}
              <div className="form-group">
                <div className="note-label-row">
                  <label htmlFor="custom-note-input">Additional Instructions</label>
                  <span className="range-hint">{customNote.length}/250</span>
                </div>
                <textarea
                  id="custom-note-input"
                  className="custom-note-textarea"
                  placeholder="e.g. Staple top-left, specific paper type, colour match notes…"
                  maxLength={250}
                  rows={3}
                  value={customNote}
                  onChange={(e) => setCustomNote(e.target.value.slice(0, 250))}
                  aria-label="Additional instructions for the print shop"
                />
              </div>

              {/* Contact card — always visible */}
              <div className="contact-card">
                <div className="contact-card-body">
                  <div className="contact-card-text">
                    <span className="contact-card-label">Need help or customization?</span>
                    <span className="contact-card-number">+91 98765 43210</span>
                  </div>
                  <div className="contact-card-actions">
                    <a href="tel:+919876543210" className="contact-btn contact-btn-call">
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.5 19.5 0 0 1 4.69 12a19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 3.6 1.28h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L7.91 8.92a16 16 0 0 0 5.87 5.87l.86-.86a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 21.28 17z" /></svg>
                      Call
                    </a>
                    <a href="https://wa.me/919876543210" target="_blank" rel="noopener noreferrer" className="contact-btn contact-btn-wp">
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.501-.669-.51l-.57-.01c-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.876 1.213 3.074c.149.198 2.095 3.2 5.076 4.487.709.306 1.263.489 1.694.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.695.248-1.29.173-1.414-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.99c-.002 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c-.001 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z" /></svg>
                      WhatsApp
                    </a>
                  </div>
                </div>
              </div>

            </div>{/* /fs-settings */}

            <div className="fs-fulfil">
              {!currentUser && (
                <div className="guest-details-card">
                  <div className="guest-details-head">
                    <span className="guest-details-title">Your Details</span>
                    <span className="guest-details-sub">Saved for your next visit</span>
                  </div>
                  <div className="guest-details-grid">
                    <div className="form-group">
                      <label htmlFor="guest-name-input">Your Name</label>
                      <input
                        id="guest-name-input"
                        type="text"
                        placeholder="e.g., Rahul Sharma"
                        value={guestName}
                        onChange={(e) => {
                          const val = e.target.value;
                          setGuestName(val);
                          try {
                            localStorage.setItem("selfprint:guestProfile", JSON.stringify({ name: val.trim(), phone: guestPhone.replace(/\D/g, "") }));
                          } catch { }
                        }}
                      />
                    </div>
                    <div className="form-group">
                      <label htmlFor="guest-phone-input">Mobile Number</label>
                      <input
                        id="guest-phone-input"
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        placeholder="10-digit mobile"
                        value={guestPhone}
                        onChange={(e) => {
                          const val = e.target.value.replace(/\D/g, "").slice(0, 10);
                          setGuestPhone(val);
                          try {
                            localStorage.setItem("selfprint:guestProfile", JSON.stringify({ name: guestName.trim(), phone: val }));
                          } catch { }
                        }}
                      />
                    </div>
                  </div>
                </div>
              )}

              <div className="checkout-bar">
                {/* Price box */}
                <div className="price-box">
                  <div className="price-header">
                    <span className="price-label">Estimated Price</span>
                    <span key={estimate} className="price-value price-pop">{pricing ? `₹${estimate.toFixed(2)}` : "…"}</span>
                  </div>
                  <div className="price-breakdown">
                    <span className="breakdown-item">{isBulk ? `${bulkFiles.length} files, ${bulkTotalPages} pages` : pageInfo}</span>
                    <span className="breakdown-sep">x</span>
                    <span className="breakdown-item">{copies} {copies === 1 ? "copy" : "copies"}</span>
                    <span className="breakdown-sep">x</span>
                    <span className="breakdown-item">{paperSizeLabels[paperSize as keyof typeof paperSizeLabels] || paperSize}</span>
                  </div>
                  {!isBulk && filePageCount && filePageCount > 1 && (
                    <span className="page-count-hint">{filePageCount} pages detected</span>
                  )}
                </div>

                {/* Errors render once, in the checkout zone, in both modes. */}
                {error && (
                  <div key={error} className="error-msg" role="alert">
                    <AlertCircle size={18} aria-hidden="true" style={{ flexShrink: 0 }} />
                    <span>{error}</span>
                  </div>
                )}

                {onePage && (
                  <button
                    type="button"
                    className="btn-primary btn-submit"
                    onClick={handleSubmit}
                    disabled={busy || (isBulk && bulkUploading) || settingsInvalid || shopClosed}
                    aria-busy={busy || (isBulk && bulkUploading)}
                  >
                    {busy ? (
                      uploadPct > 0 && uploadPct < 100
                        ? <><Loader2 size={20} className="spin" aria-hidden="true" /> Uploading… {uploadPct}%</>
                        : <><Loader2 size={20} className="spin" aria-hidden="true" /> Processing...</>
                    ) : isBulk && bulkUploading ? (
                      uploadPct > 0
                        ? <><Loader2 size={20} className="spin" aria-hidden="true" /> Uploading… {uploadPct}%</>
                        : <><Loader2 size={20} className="spin" aria-hidden="true" /> Preparing upload…</>
                    ) : (
                      <>
                        <Check size={20} aria-hidden="true" /> Confirm Print &amp; Get Token
                      </>
                    )}
                  </button>
                )}
              </div>

              {/* Actions — the wizard's Back/Preview navigation; pointless in
              one-page mode where the preview is already on screen. */}
              {!onePage && (
                <div className="form-actions">
                  <div className="form-actions-price">
                    <span className="form-actions-price-label">Price</span>
                    <span className="form-actions-price-val">{pricing ? `₹${estimate.toFixed(2)}` : "…"}</span>
                  </div>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => { setError(""); setStep("upload"); }}
                    aria-label="Go back to upload step"
                  >
                    <ArrowLeft size={18} aria-hidden="true" /> Back
                  </button>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={goToPreview}
                    disabled={settingsInvalid}
                    aria-label="Preview print settings"
                  >
                    Preview <Eye size={18} aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>{/* /fs-fulfil */}
          </div>
        )}

        {/* Step 3: Preview */}
        {showPreview && (
          <div className={`step-content ${onePage ? "flow-contents" : stepAnim}`} key="block-preview">
            <div className="preview-pane">
              <h3 className="preview-title">{onePage ? "Live Preview" : "Review Your Print Job"}</h3>

              {/* Preview area — grayscale simulation when printing B&W */}
              <div className={`preview-area ${printType === "bw" ? "bw-sim" : ""}`}>
                {isBulk && (
                  <>
                    {/* File management lives in the desktop file zone; this row
                    list is the mobile wizard's version only — also shown a
                    step earlier, in Settings, so it's visible from the 2nd
                    page instead of only here at the end. */}
                    {!onePage && bulkFileListNode}
                    {/* Full print preview of the tapped file — same viewer as single mode */}
                    {bulkFiles[bulkPreviewIndex] && (
                      isImageFile(bulkFiles[bulkPreviewIndex]) ? (
                        <ImageSheetPreview
                          src={URL.createObjectURL(bulkFiles[bulkPreviewIndex])}
                          alt={bulkFiles[bulkPreviewIndex].name}
                          paperSize={paperSize}
                          layout={layout}
                          margins={margins}
                          scale={scale}
                        />
                      ) : (
                        <PdfCanvasPreview
                          key={bulkIds[bulkPreviewIndex] ?? bulkPreviewIndex}
                          file={bulkFiles[bulkPreviewIndex]}
                          fallbackPageCount={bulkPageCounts[bulkPreviewIndex] ?? 1}
                          onPageCountResolved={(count) => {
                            setBulkPageCounts((prev) => {
                              if (prev[bulkPreviewIndex] === count) return prev;
                              const next = [...prev];
                              next[bulkPreviewIndex] = count;
                              return next;
                            });
                          }}
                          sim={{ pagesPerSheet, layout, paperSize, margins, scale }}
                        />
                      )
                    )}
                  </>
                )}
                {file && file.type === "application/pdf" && (
                  <PdfCanvasPreview
                    key={`${file.name}-${file.size}-${file.lastModified}`}
                    file={file}
                    fallbackPageCount={filePageCount ?? 1}
                    onPageCountResolved={(count) => {
                      setFilePageCount((prev) => (prev === count ? prev : count));
                    }}
                    sim={{ pagesPerSheet, layout, paperSize, margins, scale, pages: selectedPageList }}
                  />
                )}
                {file && file.type.startsWith("image/") && previewUrl && (
                  <ImageSheetPreview
                    src={previewUrl}
                    alt="Image Preview"
                    paperSize={paperSize}
                    layout={layout}
                    margins={margins}
                    scale={scale}
                  />
                )}
                {file && (file.name.endsWith(".doc") || file.name.endsWith(".docx")) && (
                  <div className="doc-preview">
                    <File size={48} aria-hidden="true" />
                    <p>Word document preview not available</p>
                    <span className="muted">File will be reviewed at the shop</span>
                  </div>
                )}
              </div>

              {/* Settings summary — redundant in one-page mode where the live
              settings sit in the adjacent column; only the physical-output
              line survives there (rendered below). */}
              {!onePage && (
                <details className="settings-summary">
                  <summary>
                    <span className="summary-glance-title">Print Settings</span>
                    <span className="summary-glance">
                      {printType === "bw" ? "B&W" : "Color"} · {copies > 1 ? `${copies}× · ` : ""}
                      {isBulk ? `${bulkTotalPages}p` : pageInfo} · {paperSizeLabels[paperSize as keyof typeof paperSizeLabels] || paperSize}
                    </span>
                  </summary>
                  <div className="settings-summary-body">
                    <div className="summary-grid">
                      <div className="summary-item">
                        <span className="summary-label">File</span>
                        <span className="summary-value">{isBulk ? `${bulkFiles.length} files` : file?.name}</span>
                      </div>
                      <div className="summary-item">
                        <span className="summary-label">Type</span>
                        <span className="summary-value">{printType === "bw" ? "Black & White" : "Color"}</span>
                      </div>
                      <div className="summary-item">
                        <span className="summary-label">Copies</span>
                        <span className="summary-value">{copies}</span>
                      </div>
                      <div className="summary-item">
                        <span className="summary-label">Pages</span>
                        <span className="summary-value">{isBulk ? `${bulkTotalPages} pages total` : pageInfo}</span>
                      </div>
                      <div className="summary-item">
                        <span className="summary-label">Paper</span>
                        <span className="summary-value">{paperSizeLabels[paperSize as keyof typeof paperSizeLabels] || paperSize}</span>
                      </div>
                      <div className="summary-item">
                        <span className="summary-label">Layout</span>
                        <span className="summary-value">{layout === "portrait" ? "Portrait" : "Landscape"}</span>
                      </div>
                      <div className="summary-item">
                        <span className="summary-label">Sides</span>
                        <span className="summary-value">{duplex === "simplex" ? "Single-sided" : duplex === "long-edge" ? "Double-sided (long edge)" : "Double-sided (short edge)"}</span>
                      </div>
                      {pagesPerSheet > 1 && (
                        <div className="summary-item">
                          <span className="summary-label">Pages/Sheet</span>
                          <span className="summary-value">{pagesPerSheet}</span>
                        </div>
                      )}
                      {hasSpiralBinding && (
                        <div className="summary-item">
                          <span className="summary-label">Spiral Binding</span>
                          <span className="summary-value">Yes</span>
                        </div>
                      )}
                      {hasCoverFile && (
                        <div className="summary-item">
                          <span className="summary-label">Cover File</span>
                          <span className="summary-value">Yes</span>
                        </div>
                      )}
                      {hasBondPaper && (
                        <div className="summary-item">
                          <span className="summary-label">Bond Paper</span>
                          <span className="summary-value">Yes</span>
                        </div>
                      )}

                    </div>
                    {/* Physical output line — the one fact the settings rows can't show */}
                    <div className="summary-paper-note">
                      <Printer size={14} aria-hidden="true" />
                      Prints on {physicalSheets} sheet{physicalSheets === 1 ? "" : "s"} of paper
                      {copies > 1 ? ` per copy (${physicalSheets * copies} total)` : ""}
                    </div>
                  </div>{/* /settings-summary-body */}
                </details>
              )}

              {onePage && (
                <div className="summary-paper-note">
                  <Printer size={14} aria-hidden="true" />
                  Prints on {physicalSheets} sheet{physicalSheets === 1 ? "" : "s"} of paper
                  {copies > 1 ? ` per copy (${physicalSheets * copies} total)` : ""}
                </div>
              )}
            </div>{/* /preview-pane */}

            {/* Total price */}
            {!onePage && (
              pricing ? (
                <div className="total-price-breakdown">
                  {addonFeeTotal > 0 && (
                    <div className="total-price-row">
                      <span>Printing</span>
                      <span>₹{(priceBreakdown.printAndAddonPaise / 100 - addonFeeTotal).toFixed(2)}</span>
                    </div>
                  )}
                  {hasSpiralBinding && (
                    <div className="total-price-row">
                      <span>Spiral Binding</span>
                      <span>₹{(calculateSpiralBindingPrice((isBulk ? bulkTotalPages : selectedPages), pricing) / 100 * spiralBindingQty).toFixed(2)}</span>
                    </div>
                  )}
                  {hasCoverFile && (
                    <div className="total-price-row">
                      <span>Cover File</span>
                      <span>₹{(pricing.coverFilePaise / 100 * coverFileQty).toFixed(2)}</span>
                    </div>
                  )}
                  {hasBondPaper && (
                    <div className="total-price-row">
                      <span>Bond Paper</span>
                      <span>₹{((isBulk ? bulkTotalPages : selectedPages) * pricing.bondPaperPerPagePaise / 100).toFixed(2)}</span>
                    </div>
                  )}
                  <div className="total-price">
                    <span>Total</span>
                    <strong>₹{estimate.toFixed(2)}</strong>
                  </div>
                </div>
              ) : (
                <div className="total-price">
                  <span>Total</span>
                  <strong>{pricing ? `₹${estimate.toFixed(2)}` : "…"}</strong>
                </div>
              )
            )}

            {/* Submit errors must be visible HERE — Confirm lives on this step,
              and the settings-step error block is not rendered here. */}
            {!onePage && error && (
              <div key={error} className="error-msg" role="alert">
                <AlertCircle size={18} aria-hidden="true" style={{ flexShrink: 0 }} />
                <span>{error}</span>
              </div>
            )}

            {/* Actions */}
            {!onePage && (
              <div className="form-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => { setError(""); setStep("settings"); }}
                  aria-label="Go back to edit settings"
                >
                  <ArrowLeft size={20} aria-hidden="true" /> Edit
                </button>
                <button
                  type="button"
                  className="btn-primary btn-submit"
                  onClick={handleSubmit}
                  disabled={busy || (isBulk && bulkUploading) || shopClosed}
                  aria-busy={busy || (isBulk && bulkUploading)}
                >
                  {busy ? (
                    uploadPct > 0 && uploadPct < 100
                      ? <><Loader2 size={20} className="spin" aria-hidden="true" /> Uploading… {uploadPct}%</>
                      : <><Loader2 size={20} className="spin" aria-hidden="true" /> Processing...</>
                  ) : isBulk && bulkUploading ? (
                    uploadPct > 0
                      ? <><Loader2 size={20} className="spin" aria-hidden="true" /> Uploading… {uploadPct}%</>
                      : <><Loader2 size={20} className="spin" aria-hidden="true" /> Preparing upload…</>
                  ) : (
                    <>
                      <Check size={20} aria-hidden="true" /> Confirm Print &amp; Get Token
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        )}

      </div>{/* /flow-grid | flow-stack */}

      {/* Help text */}
      {step !== "done" && (
        <p className="help-text">
          Need help? Ask the shop staff for assistance.
        </p>
      )}

      <LoginNudgePopup
        open={showNudge}
        onGuestContinue={(name, phone) => {
          setGuestName(name);
          setGuestPhone(phone);
          setShowNudge(false);
          setGuestAllowed(true);
          if (pendingFileOpenRef.current) {
            pendingFileOpenRef.current = false;
            setTimeout(() => {
              fileInputRef.current?.click();
            }, 50);
          } else if (pendingDropFilesRef.current) {
            const files = pendingDropFilesRef.current;
            pendingDropFilesRef.current = null;
            const dt = new DataTransfer();
            for (const f of files) dt.items.add(f);
            void handleFileChange({ target: { files: dt.files } } as unknown as React.ChangeEvent<HTMLInputElement>);
          }
        }}
      />
    </div>
  );
}
