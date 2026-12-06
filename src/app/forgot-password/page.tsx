"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle2, HelpCircle, KeyRound, Lock, Phone } from "lucide-react";
import { AuthShell, AuthInput, AuthError, AuthNotice, AuthSubmit } from "@/components/ui/Auth";
import { isValidMobileNumber, normalizeMobileNumber } from "@/lib/mobile-auth";

export default function ForgotPasswordPage() {
  const [step, setStep] = useState<"lookup" | "reset" | "done">("lookup");
  const [phone, setPhone] = useState("");
  const [securityQuestion, setSecurityQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPhone = normalizeMobileNumber(phone);
    if (!isValidMobileNumber(cleanPhone)) {
      setError("Enter a valid 10-digit mobile number.");
      return;
    }

    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/user/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ step: "lookup", phone: cleanPhone }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "No account found with this mobile number.");
        setLoading(false);
        return;
      }
      setPhone(cleanPhone);
      setSecurityQuestion(data.securityQuestion);
      setStep("reset");
    } catch {
      setError("Connection error. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!answer.trim()) {
      setError("Please enter your security answer.");
      return;
    }
    if (newPassword.length < 6) {
      setError("New password must be at least 6 characters.");
      return;
    }

    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/user/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          step: "reset",
          phone,
          answer,
          newPassword,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Could not reset password.");
        setLoading(false);
        return;
      }
      setStep("done");
    } catch {
      setError("Connection error. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  if (step === "done") {
    return (
      <AuthShell title="Password updated" subtitle="You can now log in with your new password">
        <div className="login-form">
          <AuthNotice icon={CheckCircle2}>
            Your password for <strong>{phone}</strong> has been reset successfully.
          </AuthNotice>
          <Link href="/login" className="login-btn" style={{ textDecoration: "none" }}>
            <span>Go to Log in</span>
          </Link>
        </div>
      </AuthShell>
    );
  }

  if (step === "reset") {
    return (
      <AuthShell title="Verify & Reset" subtitle={`Account: ${phone}`}>
        <form className="login-form" onSubmit={handleReset} noValidate>
          <AuthNotice icon={HelpCircle}>
            <strong>{securityQuestion}</strong>
          </AuthNotice>

          <AuthInput
            id="forgot-answer"
            label="Security Answer"
            icon={KeyRound}
            value={answer}
            onChange={setAnswer}
            placeholder="Enter your answer"
            autoComplete="off"
            disabled={loading}
            autoFocus
            required
          />

          <AuthInput
            id="forgot-new-password"
            label="New Password"
            icon={Lock}
            password
            value={newPassword}
            onChange={setNewPassword}
            placeholder="Min. 6 characters"
            autoComplete="new-password"
            disabled={loading}
            required
          />

          <AuthError>{error}</AuthError>
          <AuthSubmit loading={loading} loadingLabel="Resetting..." label="Reset Password" />

          <p className="login-footer">
            <button
              type="button"
              onClick={() => {
                setStep("lookup");
                setError("");
                setAnswer("");
                setNewPassword("");
              }}
              style={{ background: "none", border: "none", color: "var(--accent)", fontWeight: 600, cursor: "pointer", padding: 0 }}
            >
              Use a different mobile number
            </button>
          </p>
        </form>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Forgot password" subtitle="Enter your mobile number to answer your security question">
      <form className="login-form" onSubmit={handleLookup} noValidate>
        <AuthInput
          id="forgot-phone"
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

        <AuthError>{error}</AuthError>
        <AuthSubmit loading={loading} loadingLabel="Checking..." label="Continue" />

        <p className="login-footer">
          Remembered it? <Link href="/login">Back to Log in</Link>
        </p>
      </form>
    </AuthShell>
  );
}
