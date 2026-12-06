import type { FileSettingsOverride, PaperSize, PricingConfig, PrintDuplex, PrintLayout, PrintType } from "./types";

// Fresh-install seed prices (paise). Single source of truth shared by the
// SQLite seeder (db.ts seedDefaults) and the Supabase fallback defaults
// (db-supabase.ts PRICING_DEFAULTS), so both backends price identically
// before an admin customizes pricing.
export const SEED_BW_PER_PAGE_PAISE = 100;
export const SEED_COLOR_PER_PAGE_PAISE = 1000;
export const SEED_PHOTO_PRINT_PAISE = 3000;

// Resolves one bulk file's effective print settings: its own override where
// present, falling back to the job-level value for every other field. The
// single place this merge happens — the server (pricing + the bulk insert)
// and the client estimate both call this instead of re-deriving it, so they
// can't drift apart.
export function effectiveFileSettings(
  jobDefaults: { printType: PrintType; duplex: PrintDuplex; paperSize: PaperSize; layout: PrintLayout; copies: number; pagesPerSheet: number },
  override: FileSettingsOverride | null | undefined
): { printType: PrintType; duplex: PrintDuplex; paperSize: PaperSize; layout: PrintLayout; copies: number; pagesPerSheet: number } {
  if (!override) return jobDefaults;
  return {
    printType: override.printType ?? jobDefaults.printType,
    duplex: override.duplex ?? jobDefaults.duplex,
    paperSize: override.paperSize ?? jobDefaults.paperSize,
    layout: override.layout ?? jobDefaults.layout,
    copies: override.copies ?? jobDefaults.copies,
    pagesPerSheet: override.pagesPerSheet ?? jobDefaults.pagesPerSheet,
  };
}

export const DEFAULT_PAPER_SIZE_PRICES: Record<string, number> = {
  A4: 0,
  A3: 200,
};

export function parsePaperSizePrices(raw: unknown): Record<string, number> {
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return { ...DEFAULT_PAPER_SIZE_PRICES };
    }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_PAPER_SIZE_PRICES };
  }
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim();
    if (key && typeof v === "number" && Number.isFinite(v) && v >= 0) {
      out[key] = Math.round(v);
    }
  }
  return Object.keys(out).length > 0 ? out : { ...DEFAULT_PAPER_SIZE_PRICES };
}

export function paperSizeExtraPaise(paperSize: string, pricing: PricingConfig): number {
  const val = pricing.paperSizePrices?.[paperSize];
  return typeof val === "number" && Number.isFinite(val) && val > 0 ? Math.round(val) : 0;
}

export function selectedPageCount(pageCount?: number | null, pageRange?: string | null) {
  const total = Math.max(pageCount || 1, 1);
  if (!pageRange?.trim()) return total;
  // "even"/"odd" select half the document — must match the client estimate,
  // otherwise the final charge differs from the price shown to the customer.
  const normalized = pageRange.trim().toLowerCase();
  if (normalized === "even") return Math.max(Math.floor(total / 2), 1);
  if (normalized === "odd") return Math.ceil(total / 2);
  const pages = new Set<number>();
  for (const part of pageRange.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const [startRaw, endRaw] = trimmed.split("-");
    const start = Number(startRaw);
    const end = Number(endRaw ?? startRaw);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) continue;
    for (let page = start; page <= Math.min(end, pageCount || end); page += 1) pages.add(page);
  }
  return Math.max(pages.size, 1);
}

export function calculateSpiralBindingPrice(_selectedPages: number, pricing: PricingConfig) {
  if (pricing.enableSpiralBinding === false) return 0;
  return pricing.spiralBindingSlab1Paise;
}

export function calculatePrice(input: {
  printType: PrintType;
  copies: number;
  pageRange?: string | null;
  paperSize: PaperSize;
  duplex?: PrintDuplex | null;
  pageCount?: number | null;
  pagesPerSheet?: number | null;
  pricing: PricingConfig;
}) {
  const selectedPages = selectedPageCount(input.pageCount, input.pageRange);
  const copies = Math.max(1, input.copies);
  if (input.paperSize === "Photo") {
    return Math.round(input.pricing.photoPrintPaise * copies);
  }

  // N-up printing (pagesPerSheet > 1) crams multiple document pages onto one
  // printed side, so the shop only consumes ceil(pages / pagesPerSheet)
  // physical sides — that's what must be billed, not the raw page count.
  const pagesPerSheetVal = typeof input.pagesPerSheet === "number" && input.pagesPerSheet > 0 ? input.pagesPerSheet : 1;
  const sides = Math.ceil(selectedPages / Math.max(1, Math.floor(pagesPerSheetVal)));

  const effectivePrintType: PrintType =
    input.printType === "color" && input.pricing.enableColor === false ? "bw" : input.printType;
  const isDuplex = input.duplex && input.duplex !== "simplex";
  const baseSimplex = effectivePrintType === "bw" ? input.pricing.bwPerPagePaise : input.pricing.colorPerPagePaise;
  const baseDuplex = effectivePrintType === "bw" ? input.pricing.duplexBwPerPagePaise : input.pricing.colorPerPagePaise;

  // Customers pay exactly the advertised per-side rate — no hidden multiplier.
  // Duplex full pairs (of sides) use the duplex rate; a trailing odd side
  // prints single-sided and costs the simplex rate.
  let pageCostSum = 0;
  if (!isDuplex) {
    pageCostSum = baseSimplex * sides;
  } else {
    const doubleSidedPages = Math.floor(sides / 2) * 2;
    const singleSidedPages = sides % 2;
    pageCostSum = (baseDuplex * doubleSidedPages) + (baseSimplex * singleSidedPages);
  }

  const sizeDisabled = input.paperSize === "A3" && input.pricing.enableA3 === false;
  const sizeExtra = sizeDisabled ? 0 : paperSizeExtraPaise(input.paperSize, input.pricing) * sides;
  return Math.round((pageCostSum + sizeExtra) * copies);
}

// Billable physical sides for a job: selected document pages grouped
// pagesPerSheet-per-side. Single place both the server receipt and the client
// receipt compute "sides" so the rate line can never drift from the charge.
export function billableSides(
  pageCount?: number | null,
  pageRange?: string | null,
  pagesPerSheet?: number | null
) {
  const selectedPages = selectedPageCount(pageCount, pageRange);
  const perSheet = typeof pagesPerSheet === "number" && pagesPerSheet > 0 ? Math.floor(pagesPerSheet) : 1;
  return Math.ceil(selectedPages / Math.max(1, perSheet));
}

export type DuplexRateSplit = {
  pairedSides: number;
  pairedPaise: number;
  trailingSides: number;
  trailingPaise: number;
};

// Split behind the "N pages × ₹X" receipt line for odd-side B&W duplex jobs.
// Returns null when no split is needed (simplex, color, even sides, or the
// admin left the duplex rate equal to the simplex rate) so callers keep the
// existing single-rate line instead of rendering a noisy "6 × ₹1 + 1 × ₹1".
export function duplexRateSplit(input: {
  duplex?: PrintDuplex | null;
  printType: PrintType;
  sides: number;
  pricing: Pick<PricingConfig, "bwPerPagePaise" | "duplexBwPerPagePaise">;
}): DuplexRateSplit | null {
  const isDuplex = input.duplex && input.duplex !== "simplex";
  if (!isDuplex || input.printType !== "bw") return null;
  if (!Number.isFinite(input.sides) || input.sides < 2 || input.sides % 2 === 0) return null;
  const pairedPaise = input.pricing.duplexBwPerPagePaise;
  const trailingPaise = input.pricing.bwPerPagePaise;
  if (!Number.isFinite(pairedPaise) || !Number.isFinite(trailingPaise)) return null;
  if (pairedPaise === trailingPaise) return null;
  return {
    pairedSides: Math.floor(input.sides / 2) * 2,
    pairedPaise,
    trailingSides: input.sides % 2,
    trailingPaise,
  };
}

// Delivery is free once the order (print + add-ons, before the delivery fee
// itself) crosses pricing.freeDeliveryThresholdPaise — admin-editable in the
// Pricing panel. A threshold of 0 disables the discount (fee always charged).
export function effectiveDeliveryFeePaise(orderSubtotalPaise: number, deliveryFeePaise: number, freeDeliveryThresholdPaise: number) {
  if (freeDeliveryThresholdPaise <= 0) return deliveryFeePaise;
  return orderSubtotalPaise >= freeDeliveryThresholdPaise ? 0 : deliveryFeePaise;
}

export function formatRupees(paise: number) {
  return `₹${(paise / 100).toFixed(2)}`;
}

function timeInWindow(nowHHMM: string, open: string, close: string) {
  // Same-day window (e.g. 09:00-21:00) vs. overnight window (e.g. 21:00-06:00).
  return open <= close ? nowHHMM >= open && nowHHMM < close : nowHHMM >= open || nowHHMM < close;
}

function nowInIST() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const weekdayShort = parts.find((p) => p.type === "weekday")?.value ?? "Mon";
  const hhmm = `${parts.find((p) => p.type === "hour")?.value}:${parts.find((p) => p.type === "minute")?.value}`;
  return { isoWeekday: WEEKDAY_ISO[weekdayShort] ?? 1, hhmm };
}

// When closed, tells the customer when they can come back instead of just
// "closed" — checks whether a later window opens later today first, then
// walks forward day by day (wrapping past Sunday) for the next allowed day.
export function nextOpenLabel(days: string | null, windows: Array<[string | null, string | null]>): string | null {
  const validWindows = windows.filter(([o, c]) => o && c) as Array<[string, string]>;
  if (!validWindows.length) return null;
  const allowedDays = days ? days.split(",").map((d) => Number(d.trim())) : [1, 2, 3, 4, 5, 6, 7];
  if (!allowedDays.length) return null;
  const { isoWeekday, hhmm } = nowInIST();
  if (allowedDays.includes(isoWeekday)) {
    const laterToday = validWindows.find(([open]) => hhmm < open);
    if (laterToday) return `today at ${to12h(laterToday[0])}`;
  }
  for (let step = 1; step <= 7; step += 1) {
    const iso = ((isoWeekday - 1 + step) % 7) + 1;
    if (allowedDays.includes(iso)) {
      const dayLabel = step === 1 ? "tomorrow" : WEEKDAY_FULL_LABEL[iso];
      return `${dayLabel} at ${to12h(validWindows[0][0])}`;
    }
  }
  return null;
}

function windowsLabel(pricing: PricingConfig) {
  const windows = [pricing.orderOpenTime && pricing.orderCloseTime ? `${to12h(pricing.orderOpenTime)}–${to12h(pricing.orderCloseTime)}` : null,
    pricing.orderOpenTime2 && pricing.orderCloseTime2 ? `${to12h(pricing.orderOpenTime2)}–${to12h(pricing.orderCloseTime2)}` : null]
    .filter(Boolean);
  return windows.join(", ");
}

export type ActivePause = { until: Date; note: string | null };

// Temporary forced open set by staff — same expiry semantics as the pause:
// a future timestamp forces the shop open, expired/malformed values count
// as no override so ending early is just clearing the field.
export function activeForcedOpen(
  pricing: Pick<PricingConfig, "forcedOpenUntil">
): { until: Date } | null {
  if (!pricing.forcedOpenUntil) return null;
  const until = new Date(pricing.forcedOpenUntil);
  if (!Number.isFinite(until.getTime()) || until.getTime() <= Date.now()) return null;
  return { until };
}
// Temporary timed pause set by staff (Service Hours panel). Returns the
// pause while pausedUntil is in the future; expired or malformed values
// count as no pause, so auto-resume needs no cleanup job or cron.
export function activePause(
  pricing: Pick<PricingConfig, "pausedUntil" | "pauseNote">
): ActivePause | null {
  if (!pricing.pausedUntil) return null;
  const until = new Date(pricing.pausedUntil);
  if (!Number.isFinite(until.getTime()) || until.getTime() <= Date.now()) return null;
  return { until, note: pricing.pauseNote?.trim() ? pricing.pauseNote.trim() : null };
}

function istCalendarDay(d: Date): string {
  // YYYY-MM-DD wall-clock day in shop-local time.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(d);
}

// Customer-facing pause message, e.g. "We're taking a short break and
// reopen today at 2:30 pm. Out for lunch." All labels are shop-local.
export function pauseReason(until: Date, note: string | null): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(until);
  const hhmm = `${parts.find((p) => p.type === "hour")?.value ?? "00"}:${parts.find((p) => p.type === "minute")?.value ?? "00"}`;
  const time = to12h(hhmm);
  const dayDiff = Math.round((Date.parse(istCalendarDay(until)) - Date.parse(istCalendarDay(new Date()))) / 86400000);
  const when = dayDiff <= 0
    ? `today at ${time}`
    : dayDiff === 1
      ? `tomorrow at ${time}`
      : `on ${new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" }).format(until)} at ${time}`;
  const base = `We're taking a short break and reopen ${when}.`;
  return note ? `${base} ${note}` : base;
}

// Shop hours check — staff toggle in the Pricing panel. acceptingOrders is a
// manual kill switch; when open/close times are set it's additionally gated
// to those daily windows (a second window covers a lunch-break split
// schedule) and to orderDays (shop-local, Asia/Kolkata — the deployment is
// India-only, see CLAUDE.md's bom1/ap-south-1 region note).
export function isAcceptingOrders(pricing: PricingConfig): { ok: true } | { ok: false; reason: string } {
  const pause = activePause(pricing);
  if (pause) {
    return { ok: false, reason: pauseReason(pause.until, pause.note) };
  }
  if (!pricing.acceptingOrders) {
    return { ok: false, reason: "We're not accepting new orders right now. Please check back later." };
  }
  // Temporary forced open overrides the schedule below (but never a timed
  // pause or the kill switch above — those are stronger closure intents).
  if (activeForcedOpen(pricing)) {
    return { ok: true };
  }
  const hasWindow = Boolean(pricing.orderOpenTime && pricing.orderCloseTime);
  if (!hasWindow) return { ok: true };

  const { isoWeekday, hhmm } = nowInIST();
  const allowedDays = pricing.orderDays
    ? pricing.orderDays.split(",").map((d) => Number(d.trim())).filter((d) => d >= 1 && d <= 7)
    : [1, 2, 3, 4, 5, 6, 7];
  const windows: Array<[string | null, string | null]> = [
    [pricing.orderOpenTime, pricing.orderCloseTime],
    [pricing.orderOpenTime2, pricing.orderCloseTime2],
  ];
  const next = nextOpenLabel(pricing.orderDays, windows);
  // When we can say exactly when we reopen, that's all the customer needs —
  // appending the full weekly hours makes the banner a wall of text.
  const closed = (headline: string) =>
    next ? `${headline} We reopen ${next}.` : `${headline} Shop hours: ${windowsLabel(pricing)}.`;

  if (!allowedDays.includes(isoWeekday)) {
    return { ok: false, reason: closed("We're closed today.") };
  }

  const inFirstWindow = timeInWindow(hhmm, pricing.orderOpenTime!, pricing.orderCloseTime!);
  const inSecondWindow = pricing.orderOpenTime2 && pricing.orderCloseTime2
    ? timeInWindow(hhmm, pricing.orderOpenTime2, pricing.orderCloseTime2)
    : false;
  if (!inFirstWindow && !inSecondWindow) {
    return { ok: false, reason: closed("We're currently closed.") };
  }
  return { ok: true };
}

export const WEEKDAY_ISO: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
const ISO_WEEKDAY_LABEL: Record<number, string> = { 1: "Mon", 2: "Tue", 3: "Wed", 4: "Thu", 5: "Fri", 6: "Sat", 7: "Sun" };

// Home delivery window check — separate from isAcceptingOrders, since
// delivery riders keep narrower hours (and fewer days) than shop pickup.
// Null open/close time disables the check entirely (delivery available
// whenever the shop is accepting orders).
export function isDeliveryAvailable(pricing: PricingConfig): { ok: true } | { ok: false; reason: string } {
  // One action pauses both: a timed shop pause also suspends delivery, so a
  // paused shop never shows delivery as bookable on its own.
  const pause = activePause(pricing);
  if (pause) {
    return { ok: false, reason: pauseReason(pause.until, pause.note) };
  }
  // Mirror of the pickup precedence: pause and kill switch win, forced open
  // beats the delivery window below.
  if (!pricing.acceptingOrders) {
    return { ok: false, reason: "We're not accepting new orders right now. Please check back later." };
  }
  if (activeForcedOpen(pricing)) {
    return { ok: true };
  }
  if (!pricing.deliveryOpenTime || !pricing.deliveryCloseTime) return { ok: true };
  const allowedDays = (pricing.deliveryDays || "1,2,3,4,5,6")
    .split(",")
    .map((d) => Number(d.trim()))
    .filter((d) => d >= 1 && d <= 7);
  const { isoWeekday, hhmm } = nowInIST();
  const { deliveryOpenTime: open, deliveryCloseTime: close } = pricing;
  const daysLabel = allowedDays.map((d) => ISO_WEEKDAY_LABEL[d]).join(", ");
  const next = nextOpenLabel(pricing.deliveryDays, [[open, close]]);
  const reopenSuffix = next ? ` Next delivery slot: ${next}.` : "";
  const windowLabel = `${to12h(open)}–${to12h(close)}`;
  if (!allowedDays.includes(isoWeekday)) {
    return { ok: false, reason: `Home delivery is available ${daysLabel}, ${windowLabel}.${reopenSuffix}` };
  }
  if (!timeInWindow(hhmm, open, close)) {
    return { ok: false, reason: `Home delivery is available ${daysLabel}, ${windowLabel}.${reopenSuffix}` };
  }
  return { ok: true };
}

export const WEEKDAY_FULL_LABEL: Record<number, string> = {
  1: "Monday", 2: "Tuesday", 3: "Wednesday", 4: "Thursday", 5: "Friday", 6: "Saturday", 7: "Sunday",
};

export function to12h(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const period = h >= 12 ? "pm" : "am";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${h12} ${period}` : `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

// Renders a Mon-Sun table for a hours config (pickup's two windows, or
// delivery's one) — shared by the admin hours panel and the customer-facing
// hours card so they can never drift out of sync with each other.
export function weeklyScheduleLines(
  days: string | null,
  windows: Array<[string | null, string | null]>
): Array<{ iso: number; day: string; hours: string }> {
  const allowedDays = days ? days.split(",").map((d) => Number(d.trim())) : [1, 2, 3, 4, 5, 6, 7];
  const windowLabels = windows.filter(([o, c]) => o && c).map(([o, c]) => `${to12h(o!)}–${to12h(c!)}`);
  const hoursLabel = windowLabels.length ? windowLabels.join(", ") : "Open all day";
  return [1, 2, 3, 4, 5, 6, 7].map((iso) => ({
    iso,
    day: WEEKDAY_FULL_LABEL[iso],
    hours: allowedDays.includes(iso) ? hoursLabel : "Closed",
  }));
}

export const paperSizeLabels: Record<string, string> = {
  A4: "A4 (Standard)",
  A3: "A3 (Large)",
  A5: "A5",
  A6: "A6",
  B5: "B5",
  Letter: "Letter",
  Legal: "Legal",
  Photo: "Photo (4 × 6 in)"
};

export const allPaperSizes: PaperSize[] = ["A4", "A3"];
