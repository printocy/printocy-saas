"use client";

import { useState } from "react";
import { CircleCheck, Loader2, X } from "lucide-react";

type Props = {
  token: string;
  pricePaise: number;
  paidAt: string | null;
  status: string;
};

// Kept in sync with CUSTOMER_CANCELLABLE_STATUSES in
// src/app/api/jobs/[token]/cancel/route.ts — once a job is released
// ("approved") the print agent can start consuming paper/ink within its 5s
// poll, so self-cancel is cut off before that, not at printing/printed.
const CANCELLABLE = ["pending_payment", "paid"];

export default function JobActions({ token, paidAt: initialPaidAt, status: initialStatus }: Props) {
  const [paidAt] = useState(initialPaidAt);
  const [status, setStatus] = useState(initialStatus);
  const [cancelState, setCancelState] = useState<"idle" | "confirm" | "cancelling">("idle");
  const [cancelError, setCancelError] = useState("");
  const [refundStatus, setRefundStatus] = useState<"processing" | "refunded" | "failed" | null>(null);

  async function cancelJob() {
    setCancelState("cancelling");
    setCancelError("");
    try {
      const res = await fetch(`/api/jobs/${token}/cancel`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not cancel this order.");
      setStatus("cancelled");
      setCancelState("idle");
      if (data.refundStatus) setRefundStatus(data.refundStatus);
    } catch (err) {
      setCancelState("confirm");
      setCancelError(err instanceof Error ? err.message : "Could not cancel this order.");
    }
  }

  if (status === "cancelled" && refundStatus) {
    return refundStatus === "refunded" ? (
      <span className="job-actions-refunded">
        <CircleCheck size={14} aria-hidden="true" /> Refunded
      </span>
    ) : (
      <span className="job-actions-refund-pending">Cancelled — refund pending, contact the counter</span>
    );
  }

  if (paidAt) {
    return (
      <span className="job-actions-paid">
        <CircleCheck size={14} aria-hidden="true" /> Paid
      </span>
    );
  }

  const canCancel = CANCELLABLE.includes(status);

  return (
    <div className="job-actions-group">

      {canCancel && cancelState === "idle" && (
        <button type="button" className="job-actions-cancel-btn" onClick={() => setCancelState("confirm")}>
          <X size={14} aria-hidden="true" /> Cancel
        </button>
      )}

      {canCancel && cancelState !== "idle" && (
        <div className="job-actions-cancel-confirm">
          <span>{paidAt ? "Cancel & refund this order?" : "Cancel this order?"}</span>
          <button type="button" className="job-actions-cancel-yes" onClick={cancelJob} disabled={cancelState === "cancelling"}>
            {cancelState === "cancelling" ? <Loader2 size={13} className="spin" aria-hidden="true" /> : "Yes, cancel"}
          </button>
          <button type="button" className="job-actions-cancel-no" onClick={() => setCancelState("idle")}>
            No
          </button>
        </div>
      )}

      {cancelError && <p className="pay-error job-actions-error" role="alert">{cancelError}</p>}
    </div>
  );
}
