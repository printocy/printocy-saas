"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, CheckCircle2, CreditCard, Loader2, Printer, Search, Smartphone, Star, Store, UploadCloud, X } from "lucide-react";
import BillReceipt, { type BillData } from "../BillReceipt";
import type { Pricing } from "./shared";
import { billableSides, calculateSpiralBindingPrice, duplexRateSplit } from "@/lib/pricing";
import { createClient } from "@/lib/supabase/client";

export type JobResult = {
  token: string;
  pricePaise: number;
  deliveryFeePaise?: number;
  addonFeePaise?: number;
  needsConversion: boolean;
  queuePosition: number;
  pageCount?: number;
};

// The token/payment/live-status screen shown after a job is submitted. Owns
// every bit of payment + polling state — unmounting it (Upload Another) resets
// everything for free.
export default function ResultScreen({
  result,
  pricing,
  billFiles,
  settings,
  customerPhone,
  customerName,
  onReset,
}: {
  result: JobResult;
  pricing: Pricing | null;
  billFiles: { name: string; pages: number }[];
  settings: { printType: string; duplex: string; paperSize: string; copies: number; pagesPerSheet: number; hasSpiralBinding: boolean; hasCoverFile: boolean; hasBondPaper?: boolean; spiralBindingPages?: number; spiralBindingQty?: number; coverFileQty?: number };
  customerPhone?: string;
  customerName?: string;
  onReset: () => void;
}) {
  const [isGuest, setIsGuest] = useState(false);
  const [nudgeDismissed, setNudgeDismissed] = useState(false);
  const [payState, setPayState] = useState<"idle" | "processing" | "paid">("idle");
  // Set once payment is confirmed (Razorpay success, or staff marking the job
  // paid — detected by polling). Switches the token screen to the receipt.
  const [paidInfo, setPaidInfo] = useState<{ method: "online" | "counter"; at: string } | null>(null);
  const [payError, setPayError] = useState("");
  const [payMethod, setPayMethod] = useState<"online" | "offline" | null>(null);

  // Live status for the mini-timeline at the bottom of the token screen, and
  // the paid-detection that flips this phone to the receipt. One poll serves
  // both: runs while the token screen is up, stops once the job is printed
  // (or leaves the normal flow — failed/cancelled).
  const [liveStatus, setLiveStatus] = useState<{
    status: string;
    paidAt: string | null;
    queuePosition?: number;
    jobsAhead?: number;
  } | null>(null);
  // Depend on primitives (not the liveStatus object) so a poll response that
  // changes nothing terminal doesn't tear down and recreate the interval, and
  // fetch once immediately so the timeline isn't stale for the first 5s.
  const liveStatusStatus = liveStatus?.status ?? null;
  useEffect(() => {
    if (result.needsConversion) return;
    if (liveStatusStatus) {
      const terminalFailure = !["pending_payment", "paid", "approved", "printing", "printed"].includes(liveStatusStatus);
      const orderComplete = liveStatusStatus === "printed";
      if (terminalFailure || orderComplete) return;
    }
    let cancelled = false;
    async function poll() {
      // Skip background polling while the tab is hidden — the immediate fetch
      // on the next visible tick catches up.
      if (document.visibilityState === "hidden") return;
      try {
        const res = await fetch(`/api/jobs/${result.token}/status`, { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const body = await res.json();
        setLiveStatus({
          status: body.status,
          paidAt: body.paidAt ?? null,
          queuePosition: body.queuePosition,
          jobsAhead: body.jobsAhead,
        });
        if (body.paidAt) {
          setPaidInfo((p) => p ?? {
            method: "counter",
            at: body.paidAt,
          });
        }
      } catch {
        /* transient network error — next tick retries */
      }
    }
    poll();
    let supabaseChannel: ReturnType<ReturnType<typeof createClient>["channel"]> | null = null;
    try {
      const supabase = createClient();
      supabaseChannel = supabase
        .channel(`result-order-${result.token}`)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "jobs", filter: `token=eq.${result.token}` },
          () => {
            void poll();
          }
        )
        .subscribe();
    } catch {
      // Local dev mode fallback
    }

    const interval = setInterval(poll, 15000);
    return () => {
      cancelled = true;
      if (supabaseChannel) {
        try {
          const supabase = createClient();
          void supabase.removeChannel(supabaseChannel);
        } catch {}
      }
      clearInterval(interval);
    };
  }, [result.token, result.needsConversion, liveStatusStatus]);

  useEffect(() => {
    // Safari private mode throws on localStorage access and on client init
    // when env is missing — degrade to guest view instead of crashing the
    // post-payment screen.
    try {
      createClient().auth.getUser().then(({ data }) => {
        if (!data.user) setIsGuest(true);
      });
      setNudgeDismissed(localStorage.getItem("sp_login_nudge_dismissed") === "1");
    } catch {}
  }, []);

  const dismissNudge = () => {
    try {
      localStorage.setItem("sp_login_nudge_dismissed", "1");
    } catch {}
    setNudgeDismissed(true);
  };

  const { printType, duplex, paperSize, copies, pagesPerSheet, hasSpiralBinding, hasCoverFile } = settings;
  const amountRupees = (result.pricePaise / 100).toFixed(2);
  const shopName = pricing?.shopName ?? "Print Shop";
  const reviewUrl = (pricing?.shopReviewUrl ?? "").trim();

  // Receipt data — everything is already in client state at this point.
  const billPerPage = pricing
    ? (duplex !== "simplex" && printType === "bw" && pricing.duplexBwPerPagePaise
        ? pricing.duplexBwPerPagePaise
        : printType === "bw" ? pricing.bwPerPagePaise : pricing.colorPerPagePaise)
    : 0;
  const billTotalPages = result.pageCount || billFiles.reduce((s, f) => s + f.pages, 0);
  // Odd-side B&W duplex bills the trailing side at the simplex rate — expose
  // the split so the receipt line ties to the charged total.
  const billRateDetail = pricing
    ? duplexRateSplit({
        duplex: duplex as "simplex" | "long-edge" | "short-edge",
        printType: printType as "bw" | "color",
        sides: billableSides(billTotalPages, null, Number(pagesPerSheet) || 1),
        pricing,
      })
    : null;
  const billData: BillData = {
    shopName,
    token: result.token,
    queuePosition: result.queuePosition,
    files: billFiles,
    settings: {
      printType, duplex, paperSize, copies, pagesPerSheet, hasSpiralBinding, hasCoverFile,
      spiralBindingSlabPaise: hasSpiralBinding && pricing ? calculateSpiralBindingPrice(settings.spiralBindingPages ?? 1, pricing) : undefined,
      spiralBindingQty: settings.spiralBindingQty,
      coverFilePaise: hasCoverFile && pricing ? pricing.coverFilePaise : undefined,
      coverFileQty: settings.coverFileQty,
    },
    totalPaise: result.pricePaise,
    perPagePaise: billPerPage,
    rateDetail: billRateDetail ?? null,
    totalPages: billTotalPages,
    deliveryFeePaise: result.deliveryFeePaise ?? 0,
    paidVia: paidInfo?.method ?? "counter",
    paidAt: paidInfo?.at ?? new Date().toISOString(),
  };

  const onlineAvailable = false;

  return (
    <div className="result-screen result-success" role="status" aria-live="polite">
      <div className="result-ticket-card">
        <div className="success-animation" aria-hidden="true">
          <div className="success-icon" aria-hidden="true">
            <CheckCircle2 size={44} strokeWidth={2.2} />
          </div>
          <div className="success-burst"></div>
          <span className="confetti-dot c1" />
          <span className="confetti-dot c2" />
          <span className="confetti-dot c3" />
          <span className="confetti-dot c4" />
          <span className="confetti-dot c5" />
          <span className="confetti-dot c6" />
        </div>
        <h2 className="success-title">Order Sent!</h2>

        {/* Huge Token + compact Queue badge */}
        <div className="result-token-hero">
          <span className="result-meta-label">Your Token</span>
          <span className="result-token-big bounce-in">#{result.token}</span>
          <span className="result-queue-pill queue-pulse">Queue #{result.queuePosition}</span>
        </div>
      </div>

      {paidInfo ? (
        <BillReceipt bill={billData} />
      ) : result.needsConversion ? (
        <div className="counter-card">
          <span className="upi-tag"><Store size={13} aria-hidden="true" /> Pay at Counter</span>
          <p className="counter-msg">
            Show this token at the counter to collect your prints.
          </p>
          <ol className="upi-steps">
            <li><span className="upi-step-num">1</span> Show token <strong>{result.token}</strong> to staff</li>
            <li><span className="upi-step-num">2</span> Staff prints your file</li>
            <li><span className="upi-step-num">3</span> Collect your print</li>
          </ol>
        </div>
      ) : onlineAvailable ? (
        <>
          {/* Payment method chooser */}
          <div className="pay-choice" role="group" aria-label="Choose how to pay">
            <button
              type="button"
              className={`pay-choice-btn ${payMethod === "online" ? "active" : ""}`}
              onClick={() => { setPayError(""); setPayMethod("online"); }}
              aria-pressed={payMethod === "online"}
            >
              <Smartphone size={22} aria-hidden="true" />
              <span className="pay-choice-title">Pay Online</span>
              <span className="pay-choice-sub">UPI / QR</span>
            </button>
            <button
              type="button"
              className={`pay-choice-btn ${payMethod === "offline" ? "active" : ""}`}
              onClick={() => { setPayError(""); setPayMethod("offline"); }}
              aria-pressed={payMethod === "offline"}
            >
              <Store size={22} aria-hidden="true" />
              <span className="pay-choice-title">Pay Cash</span>
              <span className="pay-choice-sub">At counter</span>
            </button>
          </div>

          {payMethod === null && (
            <p className="pay-hint">Select a payment method above</p>
          )}

          {payMethod === "online" && (
              <div className="upi-card">
                <div className="upi-card-top">
                  <span className="upi-tag"><CreditCard size={13} aria-hidden="true" /> Online Payment</span>
                  <div className="upi-amount">₹{amountRupees}</div>
                  <p className="upi-payee">to {shopName}</p>
                </div>

                {payState === "paid" ? (
                  <div className="pay-done" role="status">
                    <Check size={20} aria-hidden="true" />
                    <span>Payment received — show this token at the counter to collect your prints.</span>
                  </div>
                ) : (
                  <p className="upi-apps">Pay at the counter when you collect your prints.</p>
                )}

                <ol className="upi-steps">
                  <li><span className="upi-step-num">1</span> Tap Pay and complete payment</li>
                  <li><span className="upi-step-num">2</span> Show this screen to staff</li>
                  <li><span className="upi-step-num">3</span> Collect your print</li>
                </ol>
              </div>
          )}

          {payMethod === "offline" && (
            <div className="counter-card">
              <span className="upi-tag"><Store size={13} aria-hidden="true" /> Pay at Counter</span>
              <div className="upi-amount">₹{amountRupees}</div>
              <p className="counter-msg">Show this token at the counter to collect your prints.</p>
              <ol className="upi-steps">
                <li><span className="upi-step-num">1</span> Show token <strong>{result.token}</strong> to staff</li>
                <li><span className="upi-step-num">2</span> Pay ₹{amountRupees} in cash</li>
                <li><span className="upi-step-num">3</span> Collect your print</li>
              </ol>
            </div>
          )}
        </>
      ) : (
        <div className="counter-card">
          <span className="upi-tag"><Store size={13} aria-hidden="true" /> Pay at Counter</span>
          <div className="upi-amount">₹{amountRupees}</div>
          <p className="counter-msg">Show this token at the counter to collect your prints.</p>
          <ol className="upi-steps">
            <li><span className="upi-step-num">1</span> Show token <strong>{result.token}</strong> to staff</li>
            <li><span className="upi-step-num">2</span> Pay ₹{amountRupees} via Cash or UPI</li>
            <li><span className="upi-step-num">3</span> Collect your print</li>
          </ol>
        </div>
      )}

      {/* Live status of this token — polls every 5s, animates as staff
          move the job through the queue. */}
      {!result.needsConversion && (() => {
        const st = liveStatus?.status ?? "pending_payment";
        const paid = Boolean(liveStatus?.paidAt) || Boolean(paidInfo);
        const failed = !["pending_payment", "paid", "approved", "printing", "printed"].includes(st);
        const printStarted = st === "approved" || st === "printing" || st === "printed";
        const printComplete = st === "printed";
        const done = [true, paid, printStarted, printComplete];
        const activeIdx = done.findIndex((d) => !d);
        // jobsAhead is a live count (recomputed every poll) of active jobs
        // still ahead of this one — unlike queuePosition, a fixed ticket
        // number assigned at creation that never decreases.
        const jobsAhead = liveStatus?.jobsAhead ?? Math.max(0, result.queuePosition - 1);
        const miniSteps = [
          { label: "Submitted", icon: <UploadCloud size={15} /> },
          { label: "Paid", icon: <CreditCard size={15} /> },
          { label: "Printing", icon: <Printer size={15} /> },
          { label: "Ready", icon: <Check size={15} /> },
        ];
        return (
          <div className="mini-track" aria-live="polite">
            <div className="mini-track-head">
              <span className="mini-track-title">Live status</span>
              <div className="mini-track-head-right">
                {st !== "printed" && !failed && (
                  <span className="mini-track-eta">~{Math.max(1, jobsAhead + 1) * 3} min wait</span>
                )}
                <Link className="mini-track-view" href={`/track?token=${result.token}`}>
                  <Search size={13} aria-hidden="true" /> Track
                </Link>
              </div>
            </div>
            {failed ? (
              <p className="mini-track-failed" role="alert">
                <X size={15} aria-hidden="true" /> Order {st === "cancelled" ? "cancelled" : "needs attention"} — ask staff with token {result.token}
              </p>
            ) : (
              <div className="mini-timeline">
                {miniSteps.map((s, i) => {
                  const state = done[i] ? "done" : i === activeIdx ? "active" : "todo";
                  return (
                    <div key={s.label} className={`mini-step ${state}`}>
                      <span className="mini-step-dot" aria-hidden="true">
                        {state === "done" ? <Check size={13} strokeWidth={3.5} /> : s.icon}
                      </span>
                      <span className="mini-step-label">{s.label}</span>
                      {i < miniSteps.length - 1 && <span className={`mini-step-line ${done[i] ? "filled" : ""}`} aria-hidden="true" />}
                    </div>
                  );
                })}
              </div>
            )}
            {st === "printed" && (
              <p className="track-collect"><Store size={14} aria-hidden="true" /> Ready — show this token at the counter to collect your prints.</p>
            )}
          </div>
        );
      })()}

      {/* Shown as soon as the order is submitted — not gated on print/delivery
          status. The customer is on this screen for the whole wait anyway,
          so that's exactly when to ask, not after they've already left.
          Its own tinted panel (not just a differently-colored button in the
          same stack) so it reads as a separate, optional favor rather than
          a third peer of Track/Upload Another. */}
      {reviewUrl && (
        <div className="review-prompt">
          <p>Your feedback fuels us.</p>
          <a
            className="result-screen-review"
            href={reviewUrl}
            target="_blank"
            rel="noreferrer"
          >
            <Star size={16} aria-hidden="true" /> Rate us on Google
          </a>
        </div>
      )}

      {isGuest && !nudgeDismissed && (
        <div className="login-nudge">
          <button className="login-nudge-dismiss" onClick={dismissNudge} aria-label="Dismiss">
            <X size={14} />
          </button>
          <p className="login-nudge-title">Save your order history</p>
          <p className="login-nudge-sub">Create an account with your mobile number to track all your orders anytime.</p>
          <Link href="/register" className="login-nudge-btn" style={{ textDecoration: "none" }}>
            Sign up / Log in with Mobile
          </Link>
        </div>
      )}

      <button className="btn-primary result-screen-link" onClick={onReset}>Start New Order</button>
      <p className="result-save-hint">Save this token to track your order later.</p>
      <div className="thank-you-note">
        <p>Thank you for using Printocy</p>
        <p className="visit-again">We appreciate your business</p>
      </div>
    </div>
  );
}
