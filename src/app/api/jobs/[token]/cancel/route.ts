import { NextRequest, NextResponse } from "next/server";
import { getJobByToken, updateJobStatus } from "@/lib/db";
import { createClient } from "@/lib/supabase/server";

// Customer self-cancel. Only the job's own owner may cancel, and only while
// it's still queued (pending_payment/paid) — once staff releases it
// ("approved"), the print agent can pick it up within its 5s poll and start
// consuming paper/ink, so self-cancel is cut off right there rather than at
// printing/printed. Staff can still cancel a released job manually from the
// admin dashboard if genuinely needed. If the job was paid online via
// Razorpay, a full refund is issued automatically through Razorpay's refund
// API. Counter-paid jobs still need a manual refund at the counter — there's
// no way to reverse cash from here.
const CUSTOMER_CANCELLABLE_STATUSES = ["pending_payment", "paid"];
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^\d{6}$/.test(token)) {
    return NextResponse.json({ error: "Invalid token" }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  }

  let job;
  try {
    job = await getJobByToken(token);
  } catch {
    return NextResponse.json({ error: "Job not found." }, { status: 404 });
  }

  if (job.customerUserId !== user.id) {
    return NextResponse.json({ error: "This job does not belong to you." }, { status: 403 });
  }

  if (!CUSTOMER_CANCELLABLE_STATUSES.includes(job.status)) {
    const message =
      job.status === "cancelled"
        ? "This job is already cancelled."
        : "This job has already been released for printing and can no longer be cancelled online. Please speak to the counter staff.";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  await updateJobStatus(job.id, "cancelled");
  return NextResponse.json({ ok: true, wasPaid: Boolean(job.paidAt), refundStatus: null });
}
