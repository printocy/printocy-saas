"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, Phone, User2 } from "lucide-react";

interface Props {
  open: boolean;
  /** Called when the user completes the guest form. */
  onGuestContinue: (name: string, phone: string) => void;
}

type Step = "choice" | "guest-form";

export default function LoginNudgePopup({ open, onGuestContinue }: Props) {
  const [step, setStep] = useState<Step>("choice");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [nameError, setNameError] = useState("");
  const [phoneError, setPhoneError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleGuestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    let valid = true;

    if (!name.trim()) {
      setNameError("Name is required");
      valid = false;
    } else {
      setNameError("");
    }

    const cleanPhone = phone.replace(/\D/g, "");
    if (cleanPhone.length !== 10) {
      setPhoneError("Enter a valid 10-digit mobile number");
      valid = false;
    } else {
      setPhoneError("");
    }

    if (!valid) return;

    setSubmitting(true);
    try {
      // Persist in localStorage for the device session
      localStorage.setItem(
        "selfprint:guestProfile",
        JSON.stringify({ name: name.trim(), phone: cleanPhone })
      );
      // Best-effort server-side registration (non-blocking)
      fetch("/api/user/guest-session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), phone: cleanPhone }),
      }).catch(() => {});
    } catch {
      // localStorage may be blocked in private mode — not fatal
    }
    setSubmitting(false);
    onGuestContinue(name.trim(), cleanPhone);
  };

  if (!open) return null;

  /* ── Step 2: guest name + phone form ── */
  if (step === "guest-form") {
    return (
      <div className="nudge-overlay" role="dialog" aria-modal="true" aria-label="Guest details">
        <div className="nudge-popup">
          <button
            type="button"
            className="nudge-back"
            onClick={() => setStep("choice")}
            aria-label="Back"
          >
            <ArrowLeft size={16} />
          </button>

          <div className="nudge-icon" aria-hidden="true">
            <User2 size={24} color="var(--accent)" />
          </div>

          <h2 className="nudge-title">Continue as Guest</h2>
          <p className="nudge-sub">
            Enter your name &amp; mobile so we can contact you about your print.
          </p>

          <form className="nudge-guest-form" onSubmit={handleGuestSubmit} noValidate>
            <div className="nudge-field">
              <label htmlFor="nudge-name">Your Name *</label>
              <input
                id="nudge-name"
                type="text"
                placeholder="e.g. Rahul Sharma"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoFocus
                autoComplete="name"
                maxLength={80}
              />
              {nameError && <span className="nudge-field-error">{nameError}</span>}
            </div>

            <div className="nudge-field">
              <label htmlFor="nudge-phone">Mobile Number *</label>
              <div className="nudge-phone-row">
                <span className="nudge-phone-prefix">+91</span>
                <input
                  id="nudge-phone"
                  type="tel"
                  placeholder="10-digit number"
                  value={phone}
                  onChange={(e) =>
                    setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))
                  }
                  autoComplete="tel-national"
                  inputMode="numeric"
                  maxLength={10}
                />
              </div>
              {phoneError && <span className="nudge-field-error">{phoneError}</span>}
            </div>

            <button
              type="submit"
              className="nudge-google-btn nudge-submit-btn"
              disabled={submitting}
            >
              {submitting ? "Saving…" : "Continue →"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  /* ── Step 1: choice ── */
  return (
    <div className="nudge-overlay" role="dialog" aria-modal="true" aria-label="Sign in or continue">
      <div className="nudge-popup">
        <div className="nudge-icon" aria-hidden="true">
          <Phone size={24} color="var(--accent)" />
        </div>

        <h2 className="nudge-title">Sign in or Continue</h2>
        <p className="nudge-sub">
          Log in with your mobile number to save and track all your print orders, or continue as a guest.
        </p>

        <Link href="/login" className="nudge-google-btn" style={{ textDecoration: "none" }}>
          <Phone size={16} aria-hidden="true" />
          Log in with Mobile
        </Link>

        <div className="nudge-divider"><span>or</span></div>

        <button
          type="button"
          className="nudge-guest-btn"
          onClick={() => setStep("guest-form")}
        >
          Continue as Guest
        </button>

        <p style={{ marginTop: 12, fontSize: 13, color: "var(--muted)" }}>
          New here? <Link href="/register" style={{ color: "var(--accent)", fontWeight: 600 }}>Create an account</Link>
        </p>
      </div>
    </div>
  );
}
