import { createHash, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { clientIp, isRateLimited } from "@/lib/ratelimit";
import {
  isValidMobileNumber,
  normalizeMobileNumber,
  normalizeSecurityAnswer,
} from "@/lib/mobile-auth";

function hashAnswer(answer: string): string {
  return createHash("sha256").update(normalizeSecurityAnswer(answer)).digest("hex");
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export async function POST(request: NextRequest) {
  if (isRateLimited("forgot-password", clientIp(request.headers), 10, 60 * 60 * 1000)) {
    return NextResponse.json({ error: "Too many attempts. Try again later." }, { status: 429 });
  }

  const body = await request.json().catch(() => null);
  const step = body?.step === "reset" ? "reset" : "lookup";
  const phone = normalizeMobileNumber(typeof body?.phone === "string" ? body.phone : "");

  if (!isValidMobileNumber(phone)) {
    return NextResponse.json({ error: "Enter a valid 10-digit mobile number." }, { status: 400 });
  }

  const adminClient = createAdminClient();
  const { data: profile, error: lookupError } = await adminClient
    .from("customer_profiles")
    .select("id, security_question, security_answer")
    .eq("phone", phone)
    .maybeSingle();

  if (lookupError) {
    return NextResponse.json({ error: "Unable to verify mobile number right now." }, { status: 500 });
  }

  if (!profile || !profile.security_question || !profile.security_answer) {
    return NextResponse.json(
      { error: "No account with a security question found for this mobile number." },
      { status: 404 }
    );
  }

  if (step === "lookup") {
    return NextResponse.json({ ok: true, securityQuestion: profile.security_question });
  }

  const answerRaw = typeof body?.answer === "string" ? body.answer : "";
  const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";
  const normalized = normalizeSecurityAnswer(answerRaw);

  if (!normalized) {
    return NextResponse.json({ error: "Please enter your security answer." }, { status: 400 });
  }
  if (newPassword.length < 6) {
    return NextResponse.json({ error: "New password must be at least 6 characters." }, { status: 400 });
  }

  const stored = String(profile.security_answer);
  const hashedInput = hashAnswer(normalized);
  const matches = safeEqual(stored, hashedInput) || safeEqual(stored, normalized);

  if (!matches) {
    return NextResponse.json({ error: "Incorrect security answer." }, { status: 400 });
  }

  const { error: updateError } = await adminClient.auth.admin.updateUserById(profile.id, {
    password: newPassword,
  });

  if (updateError) {
    return NextResponse.json(
      { error: updateError.message ?? "Could not update password. Try again." },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true });
}
