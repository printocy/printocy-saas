"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, Clock, HardDrive, Loader2, Lock, Moon, Save, Trash2 } from "lucide-react";
import AdminManagementNav from "@/components/AdminManagementNav";
import type { RetentionConfig } from "@/lib/types";

function ToggleSwitch({
  id,
  checked,
  onChange,
  label,
}: {
  id: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      style={{
        width: 46,
        height: 26,
        borderRadius: 999,
        border: 0,
        padding: 3,
        background: checked ? "var(--accent)" : "#d1d5db",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: checked ? "flex-end" : "flex-start",
        cursor: "pointer",
        transition: "background 0.18s ease",
        flexShrink: 0,
      }}
    >
      <span
        style={{
          width: 20,
          height: 20,
          borderRadius: "50%",
          background: "#fff",
          boxShadow: "0 1px 3px rgba(0,0,0,0.2)",
        }}
      />
    </button>
  );
}

export default function RetentionSettingsPage() {
  const [config, setConfig] = useState<RetentionConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [authError, setAuthError] = useState("");
  const [toast, setToast] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);

  const [autoDeleteCompleted, setAutoDeleteCompleted] = useState(true);
  const [completedTimeMinutes, setCompletedTimeMinutes] = useState(1);
  const [autoDeletePending, setAutoDeletePending] = useState(true);
  const [pendingTimeHours, setPendingTimeHours] = useState(3);
  const [enableStorageCleanup, setEnableStorageCleanup] = useState(true);
  const [storageLimitPercent, setStorageLimitPercent] = useState(90);
  const [midnightCleanupEnabled, setMidnightCleanupEnabled] = useState(true);
  const [midnightCleanupTime, setMidnightCleanupTime] = useState("00:00");

  useEffect(() => {
    fetch("/api/admin/retention", { cache: "no-store", credentials: "include" })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (res.status === 401 || res.status === 403) {
          setAuthError(body.error ?? "Super admin login required.");
          return;
        }
        if (!res.ok) throw new Error(body.error ?? "Could not load retention settings.");
        const c = body.config as RetentionConfig;
        setConfig(c);
        setAutoDeleteCompleted(c.autoDeleteCompleted ?? true);
        setCompletedTimeMinutes(c.completedTimeMinutes ?? 1);
        setAutoDeletePending(c.autoDeletePending ?? true);
        setPendingTimeHours(c.pendingTimeHours ?? 3);
        setEnableStorageCleanup(c.enableStorageCleanup ?? true);
        setStorageLimitPercent(c.storageLimitPercent ?? 90);
        setMidnightCleanupEnabled(c.midnightCleanupEnabled ?? true);
        setMidnightCleanupTime(c.midnightCleanupTime ?? "00:00");
      })
      .catch((err) => {
        setToast({ kind: "err", msg: err instanceof Error ? err.message : "Failed to load settings" });
      })
      .finally(() => setLoading(false));
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!config) return;
    setSaving(true);
    setToast(null);
    try {
      const res = await fetch("/api/admin/retention", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...config,
          autoDeleteCompleted,
          completedTimeMinutes: Math.max(1, Number(completedTimeMinutes) || 1),
          autoDeletePending,
          pendingTimeHours: Math.max(1, Number(pendingTimeHours) || 3),
          enableStorageCleanup,
          storageLimitPercent: Math.min(99, Math.max(1, Number(storageLimitPercent) || 90)),
          midnightCleanupEnabled,
          midnightCleanupTime,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Could not save settings.");
      setToast({ kind: "ok", msg: "Retention settings saved successfully." });
      window.setTimeout(() => setToast(null), 3500);
    } catch (err) {
      setToast({ kind: "err", msg: err instanceof Error ? err.message : "Save failed." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminManagementNav
      title="Data Retention & Auto-Cleanup"
      subtitle="Control automatic Filebase cleanup rules and storage safety limits."
    >
      <main className="management-page" style={{ maxWidth: 760 }}>
        {loading ? (
          <div style={{ display: "flex", alignItems: "center", gap: 10, padding: 32, color: "var(--muted)" }}>
            <Loader2 size={20} className="spin" />
            <span>Loading retention settings…</span>
          </div>
        ) : authError ? (
          <div className="management-locked">
            <Lock size={30} aria-hidden="true" />
            <h2>Access Restricted</h2>
            <p>{authError}</p>
            <Link href="/admin" className="management-primary-link">Back to Admin</Link>
          </div>
        ) : (
          <form onSubmit={handleSave} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {/* Section 1: Completed Jobs */}
            <section style={cardStyle}>
              <div style={headerRowStyle}>
                <div style={titleGroupStyle}>
                  <span style={iconBoxStyle}><Trash2 size={17} /></span>
                  <div>
                    <h2 style={h2Style}>Completed Jobs</h2>
                    <label htmlFor="toggle-completed" style={labelTextStyle}>Auto-delete completed print files</label>
                  </div>
                </div>
                <ToggleSwitch
                  id="toggle-completed"
                  checked={autoDeleteCompleted}
                  onChange={setAutoDeleteCompleted}
                  label="Auto-delete completed print files"
                />
              </div>
              {autoDeleteCompleted && (
                <div style={inputRowStyle}>
                  <span>Delete after</span>
                  <input
                    type="number"
                    min={1}
                    max={10080}
                    value={completedTimeMinutes}
                    onChange={(e) => setCompletedTimeMinutes(Math.max(1, Number(e.target.value) || 1))}
                    style={numberInputStyle}
                  />
                  <span>minutes</span>
                </div>
              )}
              <p style={helperStyle}>Removes files immediately after printing to save space.</p>
            </section>

            {/* Section 2: Pending Jobs */}
            <section style={cardStyle}>
              <div style={headerRowStyle}>
                <div style={titleGroupStyle}>
                  <span style={iconBoxStyle}><Clock size={17} /></span>
                  <div>
                    <h2 style={h2Style}>Pending Jobs</h2>
                    <label htmlFor="toggle-pending" style={labelTextStyle}>Expire unclaimed jobs</label>
                  </div>
                </div>
                <ToggleSwitch
                  id="toggle-pending"
                  checked={autoDeletePending}
                  onChange={setAutoDeletePending}
                  label="Expire unclaimed jobs"
                />
              </div>
              {autoDeletePending && (
                <div style={inputRowStyle}>
                  <span>Delete after</span>
                  <input
                    type="number"
                    min={1}
                    max={720}
                    value={pendingTimeHours}
                    onChange={(e) => setPendingTimeHours(Math.max(1, Number(e.target.value) || 1))}
                    style={numberInputStyle}
                  />
                  <span>hours</span>
                </div>
              )}
              <p style={helperStyle}>Removes files if the customer doesn&apos;t collect their print in time.</p>
            </section>

            {/* Section 3: Smart Storage Control */}
            <section style={cardStyle}>
              <div style={headerRowStyle}>
                <div style={titleGroupStyle}>
                  <span style={iconBoxStyle}><HardDrive size={17} /></span>
                  <div>
                    <h2 style={h2Style}>Smart Storage Control</h2>
                    <label htmlFor="toggle-storage" style={labelTextStyle}>Emergency storage cleanup</label>
                  </div>
                </div>
                <ToggleSwitch
                  id="toggle-storage"
                  checked={enableStorageCleanup}
                  onChange={setEnableStorageCleanup}
                  label="Emergency storage cleanup"
                />
              </div>
              <div style={{ ...inputRowStyle, opacity: enableStorageCleanup ? 1 : 0.5 }}>
                <span>Trigger cleanup when storage reaches</span>
                <input
                  type="number"
                  min={10}
                  max={99}
                  disabled={!enableStorageCleanup}
                  value={storageLimitPercent}
                  onChange={(e) => setStorageLimitPercent(Math.min(99, Math.max(1, Number(e.target.value) || 90)))}
                  style={numberInputStyle}
                />
                <span>%</span>
              </div>
              <p style={helperStyle}>Deletes the oldest pending files if storage gets full.</p>
            </section>

            {/* Section 4: Daily Sweep */}
            <section style={cardStyle}>
              <div style={headerRowStyle}>
                <div style={titleGroupStyle}>
                  <span style={iconBoxStyle}><Moon size={17} /></span>
                  <div>
                    <h2 style={h2Style}>Daily Sweep</h2>
                    <label htmlFor="toggle-midnight" style={labelTextStyle}>Scheduled daily auto-cleanup</label>
                  </div>
                </div>
                <ToggleSwitch
                  id="toggle-midnight"
                  checked={midnightCleanupEnabled}
                  onChange={setMidnightCleanupEnabled}
                  label="Scheduled daily auto-cleanup"
                />
              </div>
              {midnightCleanupEnabled && (
                <div style={inputRowStyle}>
                  <span>Run daily cleanup at</span>
                  <input
                    type="time"
                    value={midnightCleanupTime}
                    onChange={(e) => setMidnightCleanupTime(e.target.value || "00:00")}
                    style={{ ...numberInputStyle, width: 120 }}
                  />
                </div>
              )}
              <p style={helperStyle}>Clears all old, unclaimed files every day at the selected time.</p>
            </section>

            {toast && (
              <div
                role="status"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "11px 14px",
                  borderRadius: 12,
                  fontSize: 13.5,
                  fontWeight: 650,
                  background: toast.kind === "ok" ? "var(--ok-light, #ecfdf5)" : "var(--danger-light, #fef2f2)",
                  color: toast.kind === "ok" ? "var(--ok, #059669)" : "var(--danger, #b91c1c)",
                  border: `1px solid ${toast.kind === "ok" ? "rgba(5,150,105,0.25)" : "rgba(185,28,28,0.25)"}`,
                }}
              >
                {toast.kind === "ok" && <Check size={16} />}
                <span>{toast.msg}</span>
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", paddingTop: 4 }}>
              <button
                type="submit"
                className="btn-primary"
                disabled={saving}
                style={{
                  minHeight: 44,
                  padding: "0 20px",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                  fontSize: 14,
                  fontWeight: 700,
                }}
              >
                {saving ? <Loader2 size={16} className="spin" /> : <Save size={16} />}
                <span>{saving ? "Saving..." : "Save Settings"}</span>
              </button>
            </div>
          </form>
        )}
      </main>
    </AdminManagementNav>
  );
}

const cardStyle: React.CSSProperties = {
  background: "var(--panel, #ffffff)",
  border: "1px solid var(--line, #e5e7eb)",
  borderRadius: 16,
  padding: "18px 20px",
  boxShadow: "var(--shadow-sm)",
  display: "flex",
  flexDirection: "column",
  gap: 10,
};

const headerRowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
};

const titleGroupStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 12,
};

const iconBoxStyle: React.CSSProperties = {
  width: 36,
  height: 36,
  borderRadius: 10,
  background: "var(--accent-light)",
  color: "var(--accent)",
  display: "grid",
  placeItems: "center",
  flexShrink: 0,
};

const h2Style: React.CSSProperties = {
  margin: 0,
  fontSize: 15,
  fontWeight: 750,
  color: "var(--ink)",
};

const labelTextStyle: React.CSSProperties = {
  fontSize: 13,
  fontWeight: 600,
  color: "var(--muted)",
  cursor: "pointer",
};

const inputRowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: 8,
  fontSize: 13.5,
  fontWeight: 600,
  color: "var(--ink)",
  paddingLeft: 48,
};

const numberInputStyle: React.CSSProperties = {
  width: 78,
  height: 36,
  padding: "0 10px",
  borderRadius: 9,
  border: "1.5px solid var(--line)",
  background: "var(--bg, #f5f5f7)",
  color: "var(--ink)",
  fontSize: 14,
  fontWeight: 700,
  textAlign: "center",
};

const helperStyle: React.CSSProperties = {
  margin: 0,
  paddingLeft: 48,
  fontSize: 12.5,
  color: "var(--muted)",
};
