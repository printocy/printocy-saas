import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { clientIp, isRateLimited } from "@/lib/ratelimit";
import {
  isValidMobileNumber,
  normalizeMobileNumber,
  normalizeSecurityAnswer,
  phoneToAuthEmail,
} from "@/lib/mobile-auth";

function hashAnswer(answer: string): string {
  return createHash("sha256").update(normalizeSecurityAnswer(answer)).digest("hex");
}

export async function POST(request: NextRequest) {
  if (isRateLimited("user-register", clientIp(request.headers), 8, 60 * 60 * 1000)) {
    return NextResponse.json({ error: "Too many attempts. Please try again later." }, { status: 429 });
  }

  const body = await request.json().catch(() => null);
  const displayName = typeof body?.displayName === "string" ? body.displayName.trim().slice(0, 80) : "";
  const phone = normalizeMobileNumber(typeof body?.phone === "string" ? body.phone : "");
  const password = typeof body?.password === "string" ? body.password : "";
  const securityQuestion = typeof body?.securityQuestion === "string" ? body.securityQuestion.trim().slice(0, 160) : "";
  const securityAnswerRaw = typeof body?.securityAnswer === "string" ? body.securityAnswer : "";
  const normalizedAnswer = normalizeSecurityAnswer(securityAnswerRaw);

  if (!displayName) {
    return NextResponse.json({ error: "Full name is required." }, { status: 400 });
  }
  if (!isValidMobileNumber(phone)) {
    return NextResponse.json({ error: "Enter a valid 10-digit mobile number." }, { status: 400 });
  }
  if (password.length < 6) {
    return NextResponse.json({ error: "Password must be at least 6 characters." }, { status: 400 });
  }
  if ((securityQuestion && !normalizedAnswer) || (!securityQuestion && normalizedAnswer)) {
    return NextResponse.json(
      { error: "Enter both a security question and answer, or leave both blank." },
      { status: 400 }
    );
  }

  const email = phoneToAuthEmail(phone);
  const adminClient = createAdminClient();

  // Check if mobile number is already registered in customer_profiles
  const { data: existingProfile } = await adminClient
    .from("customer_profiles")
    .select("id")
    .eq("phone", phone)
    .maybeSingle();

  if (existingProfile) {
    return NextResponse.json({ error: "Mobile number already registered." }, { status: 409 });
  }

  // Create confirmed user directly via Admin API (no email confirmation needed for synthetic @printocy.local)
  const { data: created, error: createError } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: {
      display_name: displayName,
      phone,
    },
  });

  if (createError || !created.user) {
    const msg = createError?.message?.toLowerCase() ?? "";
    if (msg.includes("already") || msg.includes("exists") || msg.includes("registered")) {
      return NextResponse.json({ error: "Mobile number already registered." }, { status: 409 });
    }
    return NextResponse.json(
      { error: createError?.message ?? "Unable to create account." },
      { status: 400 }
    );
  }

  const { error: insertError } = await adminClient.from("customer_profiles").insert({
    id: created.user.id,
    email,
    display_name: displayName,
    phone,
    security_question: securityQuestion || null,
    security_answer: normalizedAnswer ? hashAnswer(normalizedAnswer) : null,
  });

  if (insertError) {
    // Roll back auth user if profile insert fails so the mobile number isn't stranded
    await adminClient.auth.admin.deleteUser(created.user.id).catch(() => {});
    if (insertError.code === "23505") {
      return NextResponse.json({ error: "Mobile number already registered." }, { status: 409 });
    }
    return NextResponse.json(
      { error: "Failed to save profile. Please try again." },
      { status: 500 }
    );
  }

  // Establish persistent session immediately
  const supabase = await createClient();
  const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
  if (signInError) {
    return NextResponse.json({ ok: true, signedIn: false });
  }

  return NextResponse.json({ ok: true, signedIn: true });
}
