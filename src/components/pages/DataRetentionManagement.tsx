"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CalendarX,
  CheckCircle2,
  Clock,
  Database,
  FileClock,
  History,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import type { RetentionConfig } from "@/lib/types";

type LastCleanupRun = {
  ranAt: string;
  deletedJobs: number;
  jobFilesRemoved: number;
  strayFilesRemoved: number;
} | null;

type RetentionDraft = {
  enableCartAbandon: boolean;
  cartAbandonMinutes: number | "";
  enableFileRetention: boolean;
  fileRetentionDays: number | "";
  enableStrayFileRetention: boolean;
  strayFileRetentionHours: number | "";
  enableLoginEventRetention: boolean;
  loginEventRetentionDays: number | "";
};

type NumericRetentionKey = "cartAbandonMinutes" | "fileRetentionDays" | "strayFileRetentionHours" | "loginEventRetentionDays";
type BooleanRetentionKey = "enableCartAbandon" | "enableFileRetention" | "enableStrayFileRetention" | "enableLoginEventRetention";
type CartTimeUnit = "min" | "hour" | "day";
const CART_UNIT_MINUTES: Record<CartTimeUnit, number> = { min: 1, hour: 60, day: 1440 };

function splitCartMinutes(totalMinutes: number): { value: string; unit: CartTimeUnit } {
  if (totalMinutes > 0 && totalMinutes % 1440 === 0) return { value: String(totalMinutes / 1440), unit: "day" };
  if (totalMinutes > 0 && totalMinutes % 60 === 0) return { value: String(totalMinutes / 60), unit: "hour" };
  return { value: String(totalMinutes), unit: "min" };
}

const FIELD_DEFS: Array<{
  key: NumericRetentionKey;
  toggleKey: BooleanRetentionKey;
  label: string;
  hint: string;
  offHint: string;
  unit: string;
}> = [
  {
    key: "cartAbandonMinutes",
    toggleKey: "enableCartAbandon",
    label: "Auto-delete unpaid jobs",
    hint: "Unpaid, unreleased jobs are removed from the queue after this long.",
    offHint: "Unpaid jobs will stay in the queue until manually deleted.",
    unit: "min",
  },
  {
    key: "fileRetentionDays",
    toggleKey: "enableFileRetention",
    label: "Auto-delete completed job files",
    hint: "Uploaded file bytes are deleted after this many days (job history is kept forever).",
    offHint: "Uploaded files for completed jobs are kept until manually purged.",
    unit: "days",
  },
  {
    key: "strayFileRetentionHours",
    toggleKey: "enableStrayFileRetention",
    label: "Auto-delete stray uploads",
    hint: "Orphaned uploads with no matching job row are purged after this long.",
    offHint: "Stray uploads are not automatically purged.",
    unit: "hrs",
  },
  {
    key: "loginEventRetentionDays",
    toggleKey: "enableLoginEventRetention",
    label: "Auto-delete login history",
    hint: "Staff login history older than this is deleted.",
    offHint: "Staff login history is kept indefinitely.",
    unit: "days",
  },
];

function formatDate(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function DataRetentionManagement() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<RetentionDraft | null>(null);
  const [lastRun, setLastRun] = useState<LastCleanupRun>(null);
  const [saving, setSaving] = useState(false);
  const [saveOk, setSaveOk] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [cartValue, setCartValue] = useState("");
  const [cartUnit, setCartUnit] = useState<CartTimeUnit>("min");

  const [purgeBeforeDate, setPurgeBeforeDate] = useState("");
  const [purging, setPurging] = useState(false);
  const [purgeResult, setPurgeResult] = useState<number | null>(null);
  const [purgeError, setPurgeError] = useState("");
  const [purgeConfirm, setPurgeConfirm] = useState(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/admin/retention", { credentials: "include" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Unable to load retention settings.");
      setDraft(body.config);
      const split = splitCartMinutes(Number(body.config?.cartAbandonMinutes ?? 1440));
      setCartValue(split.value);
      setCartUnit(split.unit);
      setLastRun(body.lastRun ?? null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Unable to load retention settings.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  function updateField(key: NumericRetentionKey, value: string) {
    setSaveOk(false);
    setSaveError("");
    setDraft((prev) => {
      if (!prev) return prev;
      if (value === "") return { ...prev, [key]: "" };
      const num = Math.round(Number(value));
      return { ...prev, [key]: Number.isFinite(num) ? num : "" };
    });
  }

  function toggleSetting(key: BooleanRetentionKey) {
    setSaveOk(false);
    setSaveError("");
    setDraft((prev) => (prev ? { ...prev, [key]: !prev[key] } : prev));
  }

  function updateCartTimeout(rawVal: string, unit: CartTimeUnit) {
    setSaveOk(false);
    setSaveError("");
    setCartValue(rawVal);
    setCartUnit(unit);
    setDraft((prev) => {
      if (!prev) return prev;
      if (rawVal === "") return { ...prev, cartAbandonMinutes: "" };
      const num = Number(rawVal);
      return {
        ...prev,
        cartAbandonMinutes: Number.isFinite(num) && num > 0 ? Math.max(1, Math.round(num * CART_UNIT_MINUTES[unit])) : "",
      };
    });
  }

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    if (!draft || saving) return;

    const numericValues = [
      draft.cartAbandonMinutes,
      draft.fileRetentionDays,
      draft.strayFileRetentionHours,
      draft.loginEventRetentionDays,
    ];
    if (numericValues.some((value) => value === "" || !Number.isInteger(value) || value <= 0)) {
      setSaveError("Every field must be a positive whole number.");
      return;
    }

    setSaving(true);
    setSaveError("");
    setSaveOk(false);
    try {
      const res = await fetch("/api/admin/retention", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Unable to save retention settings.");
      setSaveOk(true);
      setTimeout(() => setSaveOk(false), 3500);
      await load(true);
    } catch (saveFailure) {
      setSaveError(saveFailure instanceof Error ? saveFailure.message : "Unable to save retention settings.");
    } finally {
      setSaving(false);
    }
  }

  async function handlePurge() {
    if (!purgeBeforeDate || purging) return;
    if (!purgeConfirm) {
      setPurgeConfirm(true);
      return;
    }
    setPurging(true);
    setPurgeError("");
    setPurgeResult(null);
    try {
      const res = await fetch("/api/admin/accounts/purge", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ beforeDate: purgeBeforeDate }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Unable to clear records.");
      setPurgeResult(body.deleted ?? 0);
    } catch (purgeFailure) {
      setPurgeError(purgeFailure instanceof Error ? purgeFailure.message : "Unable to clear records.");
    } finally {
      setPurging(false);
      setPurgeConfirm(false);
    }
  }

  if (loading) {
    return (
      <div className="staff-page-loading" role="status">
        <Loader2 size={24} className="spin" aria-hidden="true" />
        <span>Loading data retention settings…</span>
      </div>
    );
  }

  if (error || !draft) {
    return (
      <div className="staff-empty-state error">
        <AlertCircle size={28} aria-hidden="true" />
        <h3>Couldn’t load retention settings</h3>
        <p>{error || "Unknown error."}</p>
        <button type="button" onClick={() => load()}><RefreshCw size={15} aria-hidden="true" /> Try again</button>
      </div>
    );
  }

  return (
    <div className="staff-page">
      <section className="staff-summary" aria-label="Last cleanup run">
        <div className="staff-summary-card">
          <span className="staff-summary-icon total"><Trash2 size={20} aria-hidden="true" /></span>
          <span><strong>{lastRun ? lastRun.deletedJobs : "—"}</strong><small>Abandoned carts removed</small></span>
        </div>
        <div className="staff-summary-card">
          <span className="staff-summary-icon admins"><FileClock size={20} aria-hidden="true" /></span>
          <span><strong>{lastRun ? lastRun.jobFilesRemoved : "—"}</strong><small>Job files purged</small></span>
        </div>
        <div className="staff-summary-card">
          <span className="staff-summary-icon owners"><ShieldAlert size={20} aria-hidden="true" /></span>
          <span><strong>{lastRun ? lastRun.strayFilesRemoved : "—"}</strong><small>Stray files removed</small></span>
        </div>
      </section>

      <section className="staff-invite-card" aria-labelledby="last-run-title">
        <div className="staff-section-heading">
          <span className="staff-section-icon"><History size={20} aria-hidden="true" /></span>
          <div>
            <h2 id="last-run-title">Last cleanup run</h2>
            <p>Automatic cleanup runs on a schedule and purges data older than the limits below.</p>
          </div>
        </div>
        {lastRun ? (
          <p className="staff-role-help">
            Ran {formatDate(lastRun.ranAt)} — removed {lastRun.deletedJobs} abandoned cart{lastRun.deletedJobs === 1 ? "" : "s"},
            purged {lastRun.jobFilesRemoved} job file{lastRun.jobFilesRemoved === 1 ? "" : "s"}, and cleared{" "}
            {lastRun.strayFilesRemoved} stray file{lastRun.strayFilesRemoved === 1 ? "" : "s"}.
          </p>
        ) : (
          <p className="staff-role-help">No cleanup run has been recorded yet.</p>
        )}
      </section>

      <section className="staff-invite-card" aria-labelledby="retention-settings-title">
        <div className="staff-section-heading">
          <span className="staff-section-icon"><Database size={20} aria-hidden="true" /></span>
          <div>
            <h2 id="retention-settings-title">Retention settings</h2>
            <p>Controls how long data is kept before the cleanup job deletes it.</p>
          </div>
        </div>

        <form className="staff-invite-form retention-form" onSubmit={handleSave}>
          {FIELD_DEFS.map(({ key, toggleKey, label, hint, offHint, unit }) => {
            const enabled = draft[toggleKey];
            return (
              <div className={`staff-field${!enabled ? " is-disabled" : ""}`} key={key}>
                <div className="pricing-field-head">
                  <label htmlFor={`retention-${key}`}>{label}</label>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    aria-label={`Toggle ${label}`}
                    className={`pricing-switch-btn ${enabled ? "on" : ""}`}
                    onClick={() => toggleSetting(toggleKey)}
                    disabled={saving}
                  >
                    <span className="pricing-switch-knob" aria-hidden="true" />
                    <span>{enabled ? "ON" : "OFF"}</span>
                  </button>
                </div>
                <div
                  className={`time-input${key === "cartAbandonMinutes" ? " has-unit-select" : ""}`}
                  style={!enabled ? { opacity: 0.5, pointerEvents: "none" } : undefined}
                >
                  <Clock size={16} className="time-icon" aria-hidden="true" />
                  <input
                    id={`retention-${key}`}
                    type="number"
                    min="1"
                    step="1"
                    value={key === "cartAbandonMinutes" ? cartValue : draft[key]}
                    onChange={(event) =>
                      key === "cartAbandonMinutes"
                        ? updateCartTimeout(event.target.value, cartUnit)
                        : updateField(key, event.target.value)
                    }
                    disabled={saving || !enabled}
                  />
                  {key === "cartAbandonMinutes" ? (
                    <select
                      aria-label="Unpaid job expiry unit"
                      className="time-unit-select"
                      value={cartUnit}
                      disabled={saving || !enabled}
                      onChange={(event) => updateCartTimeout(cartValue, event.target.value as CartTimeUnit)}
                    >
                      <option value="min">min</option>
                      <option value="hour">hour</option>
                      <option value="day">day</option>
                    </select>
                  ) : (
                    <span className="time-hint">{unit}</span>
                  )}
                </div>
                <span className="pricing-hint">{enabled ? hint : offHint}</span>
              </div>
            );
          })}

          <button type="submit" className="staff-invite-btn" disabled={saving}>
            {saving ? <Loader2 size={17} className="spin" aria-hidden="true" /> : <CheckCircle2 size={17} aria-hidden="true" />}
            {saving ? "Saving..." : "Save changes"}
          </button>
        </form>

        {saveOk && (
          <div className="staff-message success" role="status">
            <CheckCircle2 size={17} aria-hidden="true" />
            Retention settings saved.
          </div>
        )}
        {saveError && (
          <div className="staff-message error" role="alert">
            <AlertCircle size={17} aria-hidden="true" />
            {saveError}
          </div>
        )}
      </section>

      <section className="staff-invite-card" aria-labelledby="clear-records-title">
        <div className="staff-section-heading">
          <span className="staff-section-icon danger"><CalendarX size={20} aria-hidden="true" /></span>
          <div>
            <h2 id="clear-records-title">Clear old records</h2>
            <p>
              Finished orders (printed, cancelled, failed, expired) are kept forever so Accounts history
              stays intact — automatic cleanup no longer deletes them. Use this to permanently remove
              old ones yourself when you want to reclaim space. Active or unpaid-in-progress jobs are
              never affected.
            </p>
          </div>
        </div>

        <div className="retention-purge-row">
          <div className="staff-field">
            <label htmlFor="purge-before-date">Delete finished orders created before</label>
            <div className="time-input">
              <Clock size={16} className="time-icon" aria-hidden="true" />
              <input
                id="purge-before-date"
                type="date"
                value={purgeBeforeDate}
                onChange={(e) => { setPurgeBeforeDate(e.target.value); setPurgeConfirm(false); setPurgeResult(null); setPurgeError(""); }}
                disabled={purging}
              />
            </div>
          </div>
          <button
            type="button"
            className="staff-invite-btn danger"
            onClick={handlePurge}
            disabled={!purgeBeforeDate || purging}
          >
            {purging ? <Loader2 size={17} className="spin" aria-hidden="true" /> : <Trash2 size={17} aria-hidden="true" />}
            {purging ? "Clearing..." : purgeConfirm ? "Click again to confirm" : "Clear records"}
          </button>
        </div>

        {purgeResult !== null && (
          <div className="staff-message success" role="status">
            <CheckCircle2 size={17} aria-hidden="true" />
            {purgeResult === 0 ? "No matching records to clear." : `Cleared ${purgeResult} record${purgeResult === 1 ? "" : "s"}.`}
          </div>
        )}
        {purgeError && (
          <div className="staff-message error" role="alert">
            <AlertCircle size={17} aria-hidden="true" />
            {purgeError}
          </div>
        )}
      </section>
    </div>
  );
}
