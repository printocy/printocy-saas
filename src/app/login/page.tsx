"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Lock, Phone } from "lucide-react";
import { AuthShell, AuthInput, AuthError, AuthSubmit } from "@/components/ui/Auth";
import { isValidMobileNumber, normalizeMobileNumber } from "@/lib/mobile-auth";

export default function UserLoginPage() {
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPhone = normalizeMobileNumber(phone);
    if (!isValidMobileNumber(cleanPhone)) {
      setError("Enter a valid 10-digit mobile number.");
      return;
    }
    if (!password) {
      setError("Please enter your password.");
      return;
    }

    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/user/login", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: cleanPhone, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Invalid mobile number or password.");
        setLoading(false);
        return;
      }

      router.push("/my-jobs");
      router.refresh();
    } catch {
      setError("Connection error. Please try again.");
      setLoading(false);
    }
  };

  return (
    <AuthShell title="Welcome back" subtitle="Log in with your mobile number to track your print orders">
      <form className="login-form" onSubmit={handleSubmit} noValidate>
        <AuthInput
          id="login-phone"
          label="Mobile Number"
          icon={Phone}
          type="tel"
          inputMode="numeric"
          value={phone}
          onChange={(v) => setPhone(normalizeMobileNumber(v))}
          placeholder="10-digit mobile number"
          autoComplete="tel-national"
          disabled={loading}
          autoFocus
          required
        />

        <AuthInput
          id="login-password"
          label="Password"
          icon={Lock}
          password
          value={password}
          onChange={setPassword}
          placeholder="Enter your password"
          autoComplete="current-password"
          disabled={loading}
          required
          labelAction={
            <Link href="/forgot-password" className="input-label-link">
              Forgot password?
            </Link>
          }
        />

        <AuthError>{error}</AuthError>
        <AuthSubmit loading={loading} loadingLabel="Logging in..." label="Log in" />

        <p className="login-footer">
          No account? <Link href="/register">Sign up</Link>
        </p>
      </form>
    </AuthShell>
  );
}
