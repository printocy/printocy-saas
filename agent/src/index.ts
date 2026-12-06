import fs from "node:fs/promises";
import path from "node:path";
import { existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { createClient, RealtimeChannel } from "@supabase/supabase-js";
import sharp from "sharp";
import { PDFiumLibrary } from "@hyzyla/pdfium";
import {
  initUpdater,
  checkForUpdateCommand,
  reportPostUpdateStatus,
  writeHealthHeartbeat,
  currentVersion,
  selfUpdateEnabled
} from "./updater";

type AgentConfig = {
  appUrl: string;
  supabaseUrl: string;
  supabaseKey: string;
  tempDir: string;
  maxRetries: number;
  fallbackPrinter: string;
  updateMode: string;
};

type SupabaseJob = {
  id: string;
  token: string;
  status: string;
  print_type: string;
  copies: number;
  page_range: string | null;
  paper_size: string;
  layout: string;
  pages_per_sheet: number;
  margins: string;
  scale: string;
  duplex: string;
  page_count: number;
  has_spiral_binding: boolean;
  has_cover_file: boolean;
  price_paise: number;
  needs_conversion: number;
  queue_position: number;
  created_at: string;
  updated_at: string;
  paid_at: string | null;
  printed_at: string | null;
  target_printer?: string | null;
};

type SupabaseJobFile = {
  id: string;
  job_id: string;
  original_name: string;
  stored_name: string;
  mime_type: string;
  size_bytes: number;
  file_kind: string;
  storage_path: string;
  created_at: string;
  // Per-file print-settings override for bulk jobs — see
  // docs/bulk-per-file-customization-plan.md. JSON-encoded partial of
  // { printType, duplex, paperSize, layout, copies, pagesPerSheet }; null/absent
  // means this file just uses the job's own settings.
  settings_json?: string | null;
};

type WindowsPrinter = {
  name: string;
  driverName: string;
  portName: string;
  isDefault: boolean;
  canDuplex: boolean;
};

let config: AgentConfig;
let supabase: ReturnType<typeof createClient>;
let realtimeChannel: RealtimeChannel | null = null;
let isShuttingDown = false;
let isProcessing = false;
let cachedBwPrinterName = "";
let cachedColorPrinterName = "";
let lastPrinterReportAt = 0;
let reconnectAttempts = 0;
let intervalsStarted = false;
const MAX_RECONNECT_DELAY = 30000;
const PRINTER_REPORT_INTERVAL = 60000;
const POLL_INTERVAL = 5000;

async function main() {
  config = await loadConfig();
  if (config.updateMode !== "manual") {
    await log(`updateMode "${config.updateMode}" is not implemented — use "manual".`);
    process.exit(1);
  }
  supabase = createClient(config.supabaseUrl, config.supabaseKey);
  initUpdater({ supabase, log, isProcessing: () => isProcessing });

  cachedBwPrinterName = config.fallbackPrinter;
  cachedColorPrinterName = config.fallbackPrinter;
  await fs.mkdir(config.tempDir, { recursive: true });
  await rotateLogIfNeeded();
  await sweepStaleTempFiles();

  log("=== SelfPrint Agent (Supabase Realtime + Polling) ===");
  log(`Supabase: ${config.supabaseUrl}`);
  log(`Fallback printer: ${config.fallbackPrinter || "(none)"}`);
  if (!selfUpdateEnabled) {
    log('Self-update disabled: no "engine" working folder (dev checkout). Dashboard update commands are ignored here.');
  }

  // Crash-proofing: a transient Supabase/network error must NOT kill the agent.
  process.on("uncaughtException", (err) => {
    log(`Uncaught exception (continuing): ${err instanceof Error ? err.message : String(err)}`);
  });
  process.on("unhandledRejection", (reason) => {
    log(`Unhandled rejection (continuing): ${reason instanceof Error ? reason.message : String(reason)}`);
  });

  process.on("SIGINT", () => {
    log("Received shutdown signal, finishing current job...");
    isShuttingDown = true;
    if (realtimeChannel) {
      supabase.removeChannel(realtimeChannel);
    }
    process.exit(0);
  });

  process.on("SIGTERM", () => {
    log("Received terminate signal, shutting down...");
    isShuttingDown = true;
    if (realtimeChannel) {
      supabase.removeChannel(realtimeChannel);
    }
    process.exit(0);
  });

  // Load initial printer config
  await checkPrinterConfig();

  await startupSelfCheckAndHeartbeat();

  await connectRealtime();
}

// Prove this build actually works before writing the heartbeat updater.bat waits
// for. If any of these fail after a swap, no heartbeat is written and the bat
// rolls back to the previous version.
async function startupSelfCheckAndHeartbeat() {
  try {
    const lib = await PDFiumLibrary.init();          // 1. pdfium wasm loads
    lib.destroy?.();
    await sharp(Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
      "base64")).png().toBuffer();                    // 2. sharp native binding works
    const printers = await listWindowsPrinters();     // 3. >=1 printer
    if (!printers.length) throw new Error("no printers enumerated");
    // reportPostUpdateStatus sets status="success" and returns without deleting
    // the pending marker on the success path — we must delete it here, AFTER
    // writeHealthHeartbeat, so that a Supabase blip causing no heartbeat still
    // leaves the marker for the rollback's audit row (from/to versions).
    const pendingPath = await reportPostUpdateStatus(); // 4. supabase reachable
    await writeHealthHeartbeat();
    if (pendingPath) {
      await import("node:fs/promises").then(m => m.rm(pendingPath, { force: true })).catch(() => {});
    }
    log(`Self-check passed — agent v${currentVersion()} healthy.`);
  } catch (err) {
    log(`SELF-CHECK FAILED (no heartbeat written): ${err instanceof Error ? err.message : String(err)}`);
    // Do NOT write the heartbeat: if this start follows a swap, updater.bat will roll back.
  }
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exitCode = 1;
});

async function connectRealtime() {
  if (isShuttingDown) return;

  try {
    log("Connecting to Supabase Realtime...");

    if (realtimeChannel) {
      await supabase.removeChannel(realtimeChannel);
    }

    realtimeChannel = supabase
      .channel("print-jobs")
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "jobs"
        },
        async (payload) => {
          const newStatus = (payload.new as any)?.status;
          const jobId = (payload.new as any)?.id;
          const needsConversion = (payload.new as any)?.needs_conversion;
          log(`Realtime event: ${payload.eventType} job ${jobId} status=${newStatus}`);
          
          if (newStatus === "approved" && !needsConversion && !isShuttingDown) {
            processJob(jobId); // processJob guards isProcessing itself
          }
        }
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          log("Connected to Supabase Realtime — waiting for print jobs...");
          reconnectAttempts = 0;
          reportPrintersIfNeeded();
          // Recovery: pick up any approved job missed while disconnected/crashed.
          pollApprovedJobs();
          // Apply a queued update command promptly instead of waiting 30s.
          checkForUpdateCommand().catch(() => {});
          startIntervals();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          log(`Realtime connection issue: ${status}`);
          scheduleReconnect();
        }
      });
  } catch (error) {
    log(`Realtime connection failed: ${error instanceof Error ? error.message : String(error)}`);
    scheduleReconnect();
  }
}

// Start background timers exactly once (subscribe fires on every reconnect).
function startIntervals() {
  if (intervalsStarted) return;
  intervalsStarted = true;

  setInterval(() => {
    if (!isShuttingDown) reportPrintersIfNeeded();
  }, PRINTER_REPORT_INTERVAL);

  // Piggyback the update poll and heartbeat refresh on the printer-config cadence.
  setInterval(() => {
    if (!isShuttingDown) {
      checkPrinterConfig();
      checkForUpdateCommand().catch(() => {});
      writeHealthHeartbeat().catch(() => {});
    }
  }, 30000);

  // Polling fallback: do NOT rely on realtime delivery. Every few seconds
  // scan for approved jobs and print them. Survives realtime CHANNEL_ERROR.
  setInterval(() => {
    if (!isShuttingDown) pollApprovedJobs();
  }, POLL_INTERVAL);
}

async function pollApprovedJobs() {
  if (isProcessing || isShuttingDown) return;
  try {
    const { data, error } = await supabase
      .from("jobs")
      .select("id")
      .eq("status", "approved")
      .order("created_at", { ascending: true })
      .limit(1) as { data: { id: string }[] | null; error: { message: string } | null };

    if (error) {
      log(`Poll failed: ${error.message}`);
      return;
    }
    if (data && data.length > 0) {
      log(`Poll found approved job ${data[0].id}`);
      await processJob(data[0].id);
    }
  } catch (error) {
    log(`Poll error: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function scheduleReconnect() {
  if (isShuttingDown) return;
  reconnectAttempts++;
  const delay = Math.min(1000 * Math.pow(2, reconnectAttempts), MAX_RECONNECT_DELAY);
  log(`Reconnecting in ${delay / 1000}s (attempt ${reconnectAttempts})...`);
  setTimeout(() => connectRealtime(), delay);
}

async function processJob(jobId: string) {
  // Sole owner of isProcessing: checked and set synchronously before the first
  // await, so a Realtime event and the poll timer can never run two jobs at
  // once (callers previously each managed the flag, which raced — the poll
  // checked it, awaited its query, then called in while Realtime was printing).
  if (isProcessing || isShuttingDown) return;
  isProcessing = true;

  try {
    log(`Processing job ${jobId}...`);

    const { data: job, error: jobError } = await supabase
      .from("jobs")
      .select("*")
      .eq("id", jobId)
      .single() as { data: SupabaseJob | null; error: { message: string } | null };

    if (jobError || !job) {
      log(`Failed to fetch job ${jobId}: ${jobError?.message}`);
      return;
    }

    if (job.needs_conversion) {
      log(`Job ${job.token} needs conversion, skipping (will not fail — convert in admin dashboard).`);
      return;
    }

    const { data: files, error: fileError } = await supabase
      .from("job_files")
      .select("*")
      .eq("job_id", jobId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true }) as { data: SupabaseJobFile[] | null; error: { message: string } | null };

    if (fileError || !files || files.length === 0) {
      await updateStatus(jobId, "failed", "No file found for this job.");
      log(`No files found for job ${jobId}`);
      return;
    }

    // Only claim this job if the selected printer is installed on THIS machine.
    // Multiple agents may share one Supabase (e.g. a dev box + the shop PC). If
    // this agent doesn't have the target printer, leave the job "approved" so the
    // correct agent picks it up — never mark it "failed" for everyone.
    const targetPrinter = printerForJob(job);
    if (targetPrinter) {
      try {
        const installed = await listWindowsPrinters();
        const match =
          installed.find((p) => p.name === targetPrinter) ??
          installed.find((p) => p.name.toLowerCase() === targetPrinter.toLowerCase());
        if (installed.length && !match) {
          log(`Skipping job ${job.token}: printer "${targetPrinter}" not installed here (leaving for another agent).`);
          return;
        }
        // Duplex capability check disabled for now: detection is unreliable for
        // host-based/GDI drivers (e.g. Konica Minolta) — both Windows APIs can
        // report false for hardware that duplexes fine. Re-enable if wanted:
        // if (match && job.duplex !== "simplex" && !match.canDuplex) {
        //   log(`Job ${job.token}: printer "${targetPrinter}" reports no duplex support.`);
        // }
      } catch (e) {
        log(`Local printer check failed, proceeding anyway: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    // Atomically claim the job: flip approved -> printing only if it's still
    // approved. Postgres serializes this, so when several agents race for the
    // same job exactly one wins. Losers get 0 rows back and bail — this is what
    // stops the job being printed multiple times by parallel agents.
    if (!(await claimJob(jobId, job.token))) {
      log(`Job ${job.token} already claimed by another agent, skipping.`);
      return;
    }

    let attempt = 0;
    while (attempt < config.maxRetries) {
      attempt++;
      const tempPaths: string[] = [];
      try {
        for (let idx = 0; idx < files.length; idx++) {
          const file = files[idx];
          const extension = extensionFor(file.mime_type, file.original_name);
          const tempPath = path.resolve(
            config.tempDir,
            `${job.token}-${idx}-${safeFileName(file.original_name, extension)}`
          );
          tempPaths.push(tempPath);

          // Wrap per-file work so any failure names the offending file in the
          // job's failure message (an admin reading jobs.status can then tell
          // which of N files broke). The outer retry/catch still fires unchanged.
          try {
            log(`Downloading file ${idx + 1}/${files.length} (attempt ${attempt}/${config.maxRetries})...`);
            const fileBytes = await downloadJobFile(file);
            await fs.writeFile(tempPath, fileBytes);
            log(`File downloaded: ${fileBytes.length} bytes`);
            await logEvent(jobId, "downloaded", `Downloaded ${file.original_name} (${(fileBytes.length / 1024).toFixed(0)} KB), file ${idx + 1}/${files.length}.`);

            const fileJob = effectiveJobForFile(job, file);
            const printer = printerForJob(fileJob);
            if (!printer) throw new Error("No printer selected. Set a printer in admin dashboard.");

            const overrideSrc = file.settings_json ? "per-file override" : "job default";
            log(`Printing ${fileJob.copies} copy(s), paper: ${fileJob.paper_size}, type: ${fileJob.print_type}, duplex: ${fileJob.duplex} (${overrideSrc}), printer: ${printer}...`);
            await logEvent(jobId, "spooling", `Printing ${file.original_name} (${idx + 1}/${files.length}) on ${printer}.`);
            const PRINT_TIMEOUT_MS = 5 * 60 * 1000; // 5 min — covers PDF rasterisation + GDI spool
            await Promise.race([
              printJob(tempPath, fileJob, printer),
              new Promise<never>((_, reject) =>
                setTimeout(() => reject(new Error("Print job timed out after 5 minutes")), PRINT_TIMEOUT_MS)
              )
            ]);
            // Spooling to the printer finished for this file — this is as close
            // to "physically out" as software can confirm. Windows/GDI has no
            // generic API for "paper has left the tray"; only printer-specific
            // SNMP status (not implemented) could give that, and not all shop
            // printers support it. This event marks "sent, should be printing now".
            await logEvent(jobId, "file_printed", `Printed ${file.original_name} (${idx + 1}/${files.length}) on ${printer}.`);
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            throw new Error(`File "${file.original_name}": ${msg}`);
          }
        }

        await updateStatus(jobId, "printed", `Printed ${files.length} file(s) on attempt ${attempt}.`);
        log(`Job ${job.token} completed successfully (${files.length} file(s)).`);
        break;
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : String(error);
        log(`Attempt ${attempt} failed: ${errorMsg}`);

        if (attempt >= config.maxRetries) {
          await updateStatus(jobId, "failed", `Failed after ${config.maxRetries} attempts: ${errorMsg}`);
          log(`Job ${job.token} failed permanently.`);
        } else {
          await updateStatus(jobId, "printing", `Retry ${attempt}/${config.maxRetries} after error: ${errorMsg}`);
          await sleep(2000);
        }
      } finally {
        for (const p of tempPaths) await fs.rm(p, { force: true }).catch(() => undefined);
      }
    }
  } catch (error) {
    log(`Job processing error: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    isProcessing = false;
  }
}

// Download one job_files row's bytes via the Next.js presigned GET URL endpoint
// (Filebase private S3 bucket — 1-hour presigned GET URL).
async function downloadJobFile(file: SupabaseJobFile): Promise<Buffer> {
  const presignEndpoint = `${config.appUrl}/api/agent/files/${encodeURIComponent(file.id)}/presign`;
  const presignRes = await fetch(presignEndpoint, {
    headers: {
      Authorization: `Bearer ${config.supabaseKey}`,
    },
  });

  if (!presignRes.ok) {
    const errText = await presignRes.text().catch(() => "");
    throw new Error(`Presign GET request failed (${presignRes.status}): ${errText}`);
  }

  const { url } = (await presignRes.json()) as { url?: string };
  if (!url) {
    throw new Error("Presign endpoint did not return a download URL.");
  }

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Filebase download failed (${response.status})`);
  }

  const fileBytes = Buffer.from(await response.arrayBuffer());

  if (Number.isFinite(file.size_bytes) && file.size_bytes > 0 && fileBytes.length !== file.size_bytes) {
    log(`Warning: file size mismatch (expected ${file.size_bytes}, got ${fileBytes.length})`);
  }

  return fileBytes;
}

// Insert a progress event without touching job.status (drives the admin UI's
// live progress tracker: downloaded -> sent to printer -> printed).
async function logEvent(jobId: string, eventType: string, message: string) {
  try {
    await (supabase.from("print_events") as any).insert([{
      id: crypto.randomUUID(),
      job_id: jobId,
      event_type: eventType,
      message,
      created_at: new Date().toISOString()
    }]);
  } catch (error) {
    log(`Failed to log event ${eventType}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

// Atomic claim. Returns true only if THIS agent flipped the job approved->printing.
async function claimJob(jobId: string, token: string): Promise<boolean> {
  try {
    const now = new Date().toISOString();
    const { data, error } = await (supabase.from("jobs") as any)
      .update({ status: "printing", updated_at: now })
      .eq("id", jobId)
      .eq("status", "approved")
      .select("id") as { data: { id: string }[] | null; error: { message: string } | null };

    if (error) {
      log(`Claim failed for job ${token}: ${error.message}`);
      return false;
    }
    if (!data || data.length === 0) return false;

    await (supabase.from("print_events") as any).insert([{
      id: crypto.randomUUID(),
      job_id: jobId,
      event_type: "printing",
      message: "Agent claimed job, downloading file...",
      created_at: now
    }]);
    return true;
  } catch (error) {
    log(`Claim error for job ${token}: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
}

async function updateStatus(jobId: string, status: string, message: string) {
  // Terminal statuses MUST stick: if "printed" is lost, the cleanup cron resets
  // the stale "printing" lease back to "approved" and the job prints AGAIN.
  // supabase-js does not throw on query errors — it returns { error } — so we
  // check it explicitly and retry with backoff.
  const isTerminal = status === "printed" || status === "failed";
  const maxAttempts = isTerminal ? 5 : 1;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const now = new Date().toISOString();
      const updates: Record<string, unknown> = { status, updated_at: now };
      if (status === "printed") updates.printed_at = now;

      const { error } = await (supabase.from("jobs") as any)
        .update(updates).eq("id", jobId).in("status", ["approved", "printing"]);
      if (error) throw new Error(error.message);

      await (supabase.from("print_events") as any).insert([{
        id: crypto.randomUUID(),
        job_id: jobId,
        event_type: status,
        message,
        created_at: now
      }]);
      return;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      log(`Failed to update status to "${status}" (attempt ${attempt}/${maxAttempts}): ${msg}`);
      if (attempt < maxAttempts) await sleep(2000 * attempt);
    }
  }
  if (isTerminal) {
    log(`GIVING UP updating job ${jobId} to "${status}" — job may be re-run by the stale-lease cron. Check manually.`);
  }
}

// Merges one bulk file's settings override (job_files.settings_json) onto
// the job's own settings — see docs/bulk-per-file-customization-plan.md.
// Every downstream function (printerForJob, printJob, renderPdfToPngs,
// printImagesGDI, paperName, renderDpiFor) just reads fields off a
// job-shaped object, so passing this merged copy instead of the raw job is
// the whole integration — no signature changes needed anywhere else.
function effectiveJobForFile(job: SupabaseJob, file: SupabaseJobFile): SupabaseJob {
  if (!file.settings_json) return job;
  let override: Record<string, unknown>;
  try {
    override = JSON.parse(file.settings_json);
  } catch {
    return job;
  }
  if (!override || typeof override !== "object") return job;
  return {
    ...job,
    print_type: typeof override.printType === "string" ? override.printType : job.print_type,
    duplex: typeof override.duplex === "string" ? override.duplex : job.duplex,
    paper_size: typeof override.paperSize === "string" ? override.paperSize : job.paper_size,
    layout: typeof override.layout === "string" ? override.layout : job.layout,
    copies: typeof override.copies === "number" ? override.copies : job.copies,
    pages_per_sheet: typeof override.pagesPerSheet === "number" ? override.pagesPerSheet : job.pages_per_sheet,
  };
}

function printerForJob(job: SupabaseJob): string {
  if (job.target_printer && job.target_printer.trim()) {
    return job.target_printer.trim();
  }
  const printer = job.print_type === "color" ? cachedColorPrinterName : cachedBwPrinterName;
  return printer || config.fallbackPrinter;
}

async function checkPrinterConfig() {
  try {
    const { data, error } = await supabase
      .from("agent_config")
      .select("printer_name, bw_printer_name, color_printer_name")
      .eq("id", 1)
      .single() as { data: { printer_name: string; bw_printer_name: string | null; color_printer_name: string | null } | null; error: { message: string } | null };

    if (!error && data) {
      cachedBwPrinterName = data.bw_printer_name || data.printer_name || cachedBwPrinterName;
      cachedColorPrinterName = data.color_printer_name || data.printer_name || cachedColorPrinterName;
      log(`Printer config: B/W=${cachedBwPrinterName}, Color=${cachedColorPrinterName}`);
    }
  } catch (error) {
    log(`Printer config check failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function reportPrintersIfNeeded() {
  const now = Date.now();
  if (now - lastPrinterReportAt < PRINTER_REPORT_INTERVAL) return;
  lastPrinterReportAt = now;

  try {
    const printers = await listWindowsPrinters();
    if (!printers.length) {
      log("No Windows printers detected.");
      return;
    }

    // Upsert (not delete-all) so multiple agents sharing this DB don't wipe each
    // other's printers — the admin then sees the union of all live machines.
    const now = new Date().toISOString();
    const rows = printers.map((printer) => ({
      name: printer.name,
      driver_name: printer.driverName,
      port_name: printer.portName,
      is_default: printer.isDefault ? 1 : 0,
      can_duplex: printer.canDuplex ? 1 : 0,
      seen_at: now
    }));
    const { error: upsertError } = await (supabase.from("agent_printers") as any)
      .upsert(rows, { onConflict: "name" });
    if (upsertError) throw new Error(upsertError.message);

    // Drop printers no agent has reported for 5 min (machine offline / removed).
    const cutoff = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    await (supabase.from("agent_printers") as any).delete().lt("seen_at", cutoff);

    log(`Reported ${printers.length} printer(s) to Supabase.`);
  } catch (error) {
    log(`Printer discovery failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

// Print via the Windows GDI spooler (System.Drawing.Printing) — the path that
// actually reaches the printer on this hardware. SumatraPDF silently failed to
// spool on the shop's Epson driver, so it was removed entirely.
//   - Images print directly.
//   - PDFs are rasterised to PNG (one per page) with PDFium (WASM, no install),
//     then printed as images.
async function printJob(filePath: string, job: SupabaseJob, printer: string) {
  if (!existsSync(filePath)) {
    throw new Error(`File not found: ${filePath}`);
  }

  const ext = path.extname(filePath).toLowerCase();
  const isImage = [".jpg", ".jpeg", ".png", ".bmp", ".gif"].includes(ext);

  let images: string[];
  const cleanup: string[] = [];

  if (isImage) {
    images = [filePath];
  } else if (ext === ".pdf") {
    images = await renderPdfToPngs(filePath, job);
    cleanup.push(...images);
  } else {
    throw new Error(`Unsupported file type for printing: ${ext}`);
  }

  // Apply page range if specified (1-based, e.g. "1-3,5").
  if (job.page_range && images.length > 1) {
    const wanted = parsePageRange(job.page_range, images.length);
    if (wanted.length) images = wanted.map((n) => images[n - 1]).filter(Boolean);
  }

  try {
    await printImagesGDI(images, job, printer);
  } finally {
    for (const f of cleanup) await fs.rm(f, { force: true }).catch(() => undefined);
  }
}

async function renderPdfToPngs(pdfPath: string, job: SupabaseJob): Promise<string[]> {
  const buff = await fs.readFile(pdfPath);
  const library = await PDFiumLibrary.init();
  const out: string[] = [];
  try {
    const doc = await library.loadDocument(new Uint8Array(buff));
    try {
      // B/W jobs render at lower DPI and as grayscale: ~half the pixel data and
      // far smaller PNGs, which cuts rasterise + spool time on host-based
      // printers. Colour jobs keep full quality.
      const isBw = job.print_type !== "color";
      const scale = renderDpiFor(job) / 72;
      let i = 0;
      for (const page of doc.pages()) {
        const rendered = await page.render({
          scale,
          render: async ({ data, width, height }) => {
            // PDFium outputs BGRA; swap B<->R so colours are correct as RGBA.
            const buf = Buffer.from(data);
            for (let p = 0; p + 2 < buf.length; p += 4) {
              const b = buf[p];
              buf[p] = buf[p + 2];
              buf[p + 2] = b;
            }
            let img = sharp(buf, { raw: { width, height, channels: 4 } });
            if (isBw) img = img.grayscale();
            // Stamp the render DPI into the PNG (pHYs chunk) so the print
            // script's actual-size math reads the true resolution instead of
            // guessing from the -RenderDpi param.
            return await img.withMetadata({ density: renderDpiFor(job) }).png().toBuffer();
          }
        });
        const pngPath = path.resolve(config.tempDir, `${job.token}-p${i}.png`);
        await fs.writeFile(pngPath, Buffer.from(rendered.data));
        out.push(pngPath);
        i++;
      }
    } finally {
      doc.destroy();
    }
  } finally {
    library.destroy();
  }
  if (!out.length) throw new Error("PDF produced no printable pages.");
  log(`Rendered ${out.length} page(s) from PDF.`);
  return out;
}

function parsePageRange(range: string, total: number): number[] {
  const normalized = range.trim().toLowerCase();
  if (normalized === "even") {
    const out: number[] = [];
    for (let n = 2; n <= total; n += 2) out.push(n);
    return out;
  }
  if (normalized === "odd") {
    const out: number[] = [];
    for (let n = 1; n <= total; n += 2) out.push(n);
    return out;
  }

  const pages = new Set<number>();
  for (const part of range.split(",")) {
    const seg = part.trim();
    if (!seg) continue;
    const m = seg.match(/^(\d+)\s*-\s*(\d+)$/);
    if (m) {
      const a = Math.max(1, parseInt(m[1], 10));
      const b = Math.min(total, parseInt(m[2], 10));
      for (let n = a; n <= b; n++) pages.add(n);
    } else {
      const n = parseInt(seg, 10);
      if (n >= 1 && n <= total) pages.add(n);
    }
  }
  return [...pages].sort((a, b) => a - b);
}

// B/W jobs render at 180 DPI (plenty for text, ~30% fewer pixels), colour at
// 216 DPI. Shared by the rasteriser and the print script's actual-size math.
function renderDpiFor(job: SupabaseJob) {
  return job.print_type !== "color" ? 180 : 216;
}

function printImagesGDI(images: string[], job: SupabaseJob, printer: string) {
  const scriptPath = path.resolve("agent/print-image.ps1");
  if (!existsSync(scriptPath)) {
    throw new Error("Print helper missing: agent/print-image.ps1");
  }
  const listPath = path.resolve(config.tempDir, `${job.token}-filelist.txt`);

  return new Promise<void>((resolve, reject) => {
    fs.writeFile(listPath, images.join("\r\n"), "utf8")
      .then(() => {
        const args = [
          "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath,
          "-Printer", printer,
          "-FileList", listPath,
          "-Copies", String(job.copies || 1),
          "-Color", job.print_type === "color" ? "true" : "false",
          "-Landscape", job.layout === "landscape" ? "true" : "false",
          "-PaperName", paperName(job.paper_size),
          "-Scale", job.scale || "default",
          "-Margins", job.margins || "default",
          "-PagesPerSheet", String(job.pages_per_sheet || 1),
          "-Duplex", job.duplex || "simplex",
          "-SpiralBinding", job.has_spiral_binding ? "true" : "false",
          "-Collate", "true",
          "-RenderDpi", String(renderDpiFor(job))
        ];
        log(`Printing ${images.length} page(s) via GDI to ${printer}...`);

        // 5 min — must match PRINT_TIMEOUT_MS in processJob; the old 2 min limit
        // killed large PDFs mid-spool.
        execFile("powershell.exe", args, { windowsHide: true, timeout: 300000 },
          (error, stdout, stderr) => {
            fs.rm(listPath, { force: true }).catch(() => undefined);
            if (error) {
              reject(new Error(`GDI print failed: ${(stderr || stdout || error.message).trim()}`));
              return;
            }
            log(`GDI print result: ${stdout.trim()}`);
            resolve();
          });
      })
      .catch(reject);
  });
}

function paperName(paperSize: string) {
  const map: Record<string, string> = {
    A3: "A3", A4: "A4", A5: "A5", A6: "A6", B5: "B5",
    Letter: "Letter", Legal: "Legal", Photo: "4x6"
  };
  return map[paperSize] ?? "A4";
}

async function listWindowsPrinters(): Promise<WindowsPrinter[]> {
  const script = [
    'Add-Type -AssemblyName System.Drawing',
    'Add-Type -AssemblyName System.Printing',
    '$printers = Get-Printer | Select-Object Name,DriverName,PortName,Default',
    '$result = $printers | ForEach-Object {',
    '  $canDuplex = $false',
    // Primary check: the driver's PrintTicket capabilities via System.Printing —
    // this is what the actual print path (Set-PrintConfiguration) relies on, and
    // it's accurate for host-based/GDI drivers (e.g. Konica Minolta) where the
    // legacy System.Drawing.Printing.PrinterSettings.CanDuplex flag lies (false)
    // even though the driver and hardware do support duplex.
    '  try {',
    '    $server = New-Object System.Printing.LocalPrintServer',
    '    $queue = $server.GetPrintQueue($_.Name)',
    '    $caps = $queue.GetPrintCapabilities()',
    '    if ($caps.DuplexingCapability -and ($caps.DuplexingCapability | Where-Object { $_ -ne "OneSided" -and $_ -ne "Unknown" })) {',
    '      $canDuplex = $true',
    '    }',
    '  } catch {}',
    // Fallback: legacy GDI capability flag, in case System.Printing is
    // unavailable or a driver reports capabilities the other way around.
    '  if (-not $canDuplex) {',
    '    try {',
    '      $ps = New-Object System.Drawing.Printing.PrinterSettings',
    '      $ps.PrinterName = $_.Name',
    '      if ($ps.IsValid) { $canDuplex = $ps.CanDuplex }',
    '    } catch {}',
    '  }',
    '  [PSCustomObject]@{ Name = $_.Name; DriverName = $_.DriverName; PortName = $_.PortName; Default = $_.Default; CanDuplex = $canDuplex }',
    '}',
    '$result | ConvertTo-Json -Compress'
  ].join("; ");
  const output = await execPowerShell(script);
  if (!output.trim()) return [];
  const parsed = JSON.parse(output) as unknown;
  const printers = Array.isArray(parsed) ? parsed : [parsed];
  return printers
    .map((printer) => {
      const item = printer as Record<string, unknown>;
      return {
        name: String(item.Name ?? "").trim(),
        driverName: String(item.DriverName ?? "").trim(),
        portName: String(item.PortName ?? "").trim(),
        isDefault: Boolean(item.Default),
        canDuplex: Boolean(item.CanDuplex)
      };
    })
    .filter((printer) => printer.name);
}

function execPowerShell(script: string) {
  return new Promise<string>((resolve, reject) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
      { windowsHide: true, timeout: 15000 },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(stderr.trim() || error.message));
          return;
        }
        resolve(stdout);
      }
    );
  });
}

function extensionFor(mimeType: string, originalName: string) {
  const ext = path.extname(originalName);
  if (ext) return ext;
  if (mimeType === "application/pdf") return ".pdf";
  if (mimeType === "image/png") return ".png";
  return ".jpg";
}

function safeFileName(originalName: string, fallbackExtension: string) {
  const parsed = path.parse(originalName);
  const base = parsed.name || "print-job";
  const ext = parsed.ext || fallbackExtension;
  const safeBase = base.replace(/[<>:"/\\|?*\x00-\x1F]/g, "_").trim().slice(0, 80) || "print-job";
  return `${safeBase}${ext}`;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Remove downloads/rendered PNGs left behind by a crash mid-print. Anything in
// tempDir older than an hour can't belong to the job currently printing.
async function sweepStaleTempFiles() {
  try {
    const cutoff = Date.now() - 60 * 60 * 1000;
    const entries = await fs.readdir(config.tempDir);
    let removed = 0;
    for (const name of entries) {
      const p = path.resolve(config.tempDir, name);
      try {
        const stat = await fs.stat(p);
        if (stat.isFile() && stat.mtimeMs < cutoff) {
          await fs.rm(p, { force: true });
          removed++;
        }
      } catch {}
    }
    if (removed) log(`Startup sweep: removed ${removed} stale temp file(s).`);
  } catch (error) {
    log(`Temp sweep failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

// Keep agent.log bounded: past 5 MB, roll to agent.log.old (previous roll is
// overwritten — one generation of history is enough for a shop PC).
async function rotateLogIfNeeded() {
  try {
    const stat = await fs.stat("agent/agent.log");
    if (stat.size > 5 * 1024 * 1024) {
      await fs.rename("agent/agent.log", "agent/agent.log.old");
    }
  } catch {}
}

async function log(message: string) {
  const line = `[${new Date().toISOString()}] ${message}`;
  const logLine = line + "\n";
  await fs.appendFile("agent/agent.log", logLine).catch(() => undefined);
  console.log(line);
}

async function loadConfig() {
  const configPath = path.resolve("agent/config.json");
  if (!existsSync(configPath)) {
    throw new Error("Missing agent/config.json. Copy agent/dev-tools/config.example.json to agent/config.json and edit it.");
  }
  const parsed = JSON.parse(await fs.readFile(configPath, "utf8")) as Partial<AgentConfig> & Record<string, unknown>;

  const supabaseUrl = parsed.supabaseUrl || process.env.SUPABASE_URL;
  const supabaseKey = parsed.supabaseKey || process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !supabaseKey) {
    throw new Error("Agent config must include supabaseUrl and supabaseKey (or set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY env vars).");
  }

  const appUrl =
    (typeof parsed.appUrl === "string" && parsed.appUrl) ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.SITE_URL ||
    "http://localhost:3000";

  return {
    appUrl: String(appUrl).replace(/\/$/, ""),
    supabaseUrl: String(supabaseUrl).replace(/\/$/, ""),
    supabaseKey: String(supabaseKey),
    tempDir: String(parsed.tempDir || "./agent-temp"),
    maxRetries: Number(parsed.maxRetries) || 3,
    fallbackPrinter: String(parsed.fallbackPrinter || ""),
    updateMode: String(parsed.updateMode || "manual")
  };
}
