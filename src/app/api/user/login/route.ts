import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { clientIp, isRateLimited } from "@/lib/ratelimit";
import { isValidMobileNumber, normalizeMobileNumber, phoneToAuthEmail } from "@/lib/mobile-auth";

export async function POST(request: NextRequest) {
  if (isRateLimited("user-login", clientIp(request.headers), 10, 60 * 1000)) {
    return NextResponse.json({ error: "Too many attempts. Please try again later." }, { status: 429 });
  }

  const body = await request.json().catch(() => null);
  if (!body) {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const phone = normalizeMobileNumber(typeof body.phone === "string" ? body.phone : "");
  const password = typeof body.password === "string" ? body.password : "";

  if (!isValidMobileNumber(phone)) {
    return NextResponse.json({ error: "Enter a valid 10-digit mobile number." }, { status: 400 });
  }
  if (!password) {
    return NextResponse.json({ error: "Password is required." }, { status: 400 });
  }

  const email = phoneToAuthEmail(phone);
  const supabase = await createClient();

  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error || !data.user) {
    return NextResponse.json({ error: "Invalid mobile number or password." }, { status: 401 });
  }

  const { data: profile } = await supabase
    .from("customer_profiles")
    .select("display_name")
    .eq("id", data.user.id)
    .maybeSingle();

  if (!profile) {
    return NextResponse.json(
      { error: "This account is not registered as a customer." },
      { status: 403 }
    );
  }

  if (profile.display_name) {
    const admin = createAdminClient();
    await admin.auth.admin.updateUserById(data.user.id, {
      user_metadata: { display_name: profile.display_name, phone },
    });
  }

  return NextResponse.json({ ok: true });
}
