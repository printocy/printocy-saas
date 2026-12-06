"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { HelpCircle, KeyRound, Lock, Phone, User } from "lucide-react";
import { AuthShell, AuthInput, AuthError, AuthSubmit } from "@/components/ui/Auth";
import { isValidMobileNumber, normalizeMobileNumber } from "@/lib/mobile-auth";

export default function RegisterPage() {
  const router = useRouter();
  const [displayName, setDisplayName] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [securityQuestion, setSecurityQuestion] = useState("");
  const [securityAnswer, setSecurityAnswer] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = displayName.trim();
    const cleanPhone = normalizeMobileNumber(phone);

    if (!cleanName) {
      setError("Full name is required.");
      return;
    }
    if (!isValidMobileNumber(cleanPhone)) {
      setError("Enter a valid 10-digit mobile number.");
      return;
    }
    if (password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    if ((securityQuestion.trim() && !securityAnswer.trim()) || (!securityQuestion.trim() && securityAnswer.trim())) {
      setError("Enter both a security question and answer, or leave both blank.");
      return;
    }

    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/user/register", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: cleanName,
          phone: cleanPhone,
          password,
          securityQuestion,
          securityAnswer,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Unable to create account.");
        setLoading(false);
        return;
      }

      try {
        localStorage.setItem(
          "selfprint:guestProfile",
          JSON.stringify({ name: cleanName, phone: cleanPhone })
        );
      } catch {}

      router.push(data.signedIn === false ? "/login" : "/my-jobs");
      router.refresh();
    } catch {
      setError("Connection error. Please try again.");
      setLoading(false);
    }
  };

  return (
    <AuthShell title="Create account" subtitle="Sign up with your mobile number to save and track your prints">
      <form className="login-form" onSubmit={handleSubmit} noValidate>
        <AuthInput
          id="register-name"
          label="Full Name"
          icon={User}
          value={displayName}
          onChange={setDisplayName}
          placeholder="e.g., Rahul Sharma"
          autoComplete="name"
          disabled={loading}
          autoFocus
          required
        />

        <AuthInput
          id="register-phone"
          label="Mobile Number"
          icon={Phone}
          type="tel"
          inputMode="numeric"
          value={phone}
          onChange={(v) => setPhone(normalizeMobileNumber(v))}
          placeholder="10-digit mobile number"
          autoComplete="tel-national"
          disabled={loading}
          required
        />

        <AuthInput
          id="register-password"
          label="Password"
          icon={Lock}
          password
          value={password}
          onChange={setPassword}
          placeholder="Min. 6 characters"
          autoComplete="new-password"
          disabled={loading}
          required
        />

        <AuthInput
          id="register-question"
          label="Security Question (Optional)"
          icon={HelpCircle}
          value={securityQuestion}
          onChange={setSecurityQuestion}
          placeholder="e.g., What is your favorite color?"
          autoComplete="off"
          disabled={loading}
        />

        <AuthInput
          id="register-answer"
          label="Security Answer (Optional)"
          icon={KeyRound}
          value={securityAnswer}
          onChange={setSecurityAnswer}
          placeholder="e.g., Blue (used to reset password)"
          autoComplete="off"
          disabled={loading}
        />

        <AuthError>{error}</AuthError>
        <AuthSubmit loading={loading} loadingLabel="Creating account..." label="Create Account" />

        <p className="login-footer">
          Already have an account? <Link href="/login">Log in</Link>
        </p>
      </form>
    </AuthShell>
  );
}
