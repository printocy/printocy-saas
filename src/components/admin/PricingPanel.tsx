"use client";

import { useEffect, useState } from "react";
import { Check, Clock, Loader2, Plus, Trash2, X, Zap } from "lucide-react";
import type { PricingConfig as Pricing } from "@/lib/types";
import { DEFAULT_PAPER_SIZE_PRICES } from "@/lib/pricing";

type NumericPricing = Omit<
  Pricing,
  | "paperSizePrices"
  | "enableColor"
  | "enableA3"
  | "enableSpiralBinding"
  | "enableCoverFile"
  | "enableBondPaper"
  | "enableQueueExpiry"
  | "serviceArea"
  | "acceptingOrders"
  | "orderOpenTime"
  | "orderCloseTime"
  | "orderOpenTime2"
  | "orderCloseTime2"
  | "orderDays"
  | "deliveryOpenTime"
  | "deliveryCloseTime"
  | "deliveryDays"
  | "pausedUntil"
  | "pauseNote"
  | "forcedOpenUntil"
>;

type SavePricingPayload = NumericPricing & {
  paperSizePrices: Record<string, number>;
  enableColor: boolean;
  enableA3: boolean;
  enableSpiralBinding: boolean;
  enableCoverFile: boolean;
  enableBondPaper: boolean;
  enableQueueExpiry: boolean;
};

type PricingDraft = {
  [Key in keyof NumericPricing]: NumericPricing[Key] | "";
};

const defaultPricing: NumericPricing = {
  bwPerPagePaise: 200,
  colorPerPagePaise: 800,
  photoPrintPaise: 1000,
  duplexBwPerPagePaise: 100,
  spiralBindingPerPagePaise: 150,
  coverFilePaise: 1000,
  bondPaperPerPagePaise: 100,
  spiralBindingSlab1Paise: 2000,
  spiralBindingSlab2Paise: 2500,
  spiralBindingSlab3Paise: 3000,
  spiralBindingSlab4Paise: 4000,
  spiralBindingSlab5Paise: 5000,
  expiryMinutes: 1440,
  deliveryFeePaise: 0,
  freeDeliveryThresholdPaise: 20000,
};

// Strip non-numeric extras (e.g. serviceArea) off the incoming pricing
// object — the draft must contain exactly the numeric fields, or the
// fill-every-value check below trips on an object-valued key.
function toDraft(pricing: NumericPricing & Record<string, unknown>): PricingDraft {
  const draft = {} as Record<string, number | "">;
  for (const key of Object.keys(defaultPricing) as Array<keyof NumericPricing>) {
    const value = pricing[key];
    const fallback = defaultPricing[key];
    draft[key] = typeof value === "number" && Number.isFinite(value) ? value : typeof fallback === "number" ? fallback : "";
  }
  return draft as PricingDraft;
}

function normalizePricingDraft(draft: PricingDraft): NumericPricing | null {
  const entries = Object.entries(draft) as Array<[keyof NumericPricing, number | ""]>;
  if (entries.some(([, value]) => value === "" || !Number.isFinite(value))) {
    return null;
  }

  return Object.fromEntries(entries) as NumericPricing;
}

function formatPaiseInput(value: number | "") {
  return value === "" ? "" : String(value / 100);
}

function rupees(paise: number) {
  return `₹${(paise / 100).toFixed(2)}`;
}

// Every money field is the same shape — label, ₹-prefixed number input, and an
// optional hint. Inlining it a dozen times was how the delivery fee ended up
// as the one input missing its currency prefix.
function OnOffSwitch({
  enabled,
  onToggle,
  label,
}: {
  enabled: boolean;
  onToggle: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label={`Toggle ${label}`}
      className={`pricing-switch-btn ${enabled ? "on" : ""}`}
      onClick={onToggle}
    >
      <span className="pricing-switch-knob" aria-hidden="true" />
      <span>{enabled ? "ON" : "OFF"}</span>
    </button>
  );
}

function PriceField({
  label,
  value,
  onChange,
  hint,
  toggle,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  toggle?: { enabled: boolean; onToggle: () => void; ariaLabel?: string };
}) {
  const id = `price-${label.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`;
  const isDisabled = Boolean(toggle && !toggle.enabled);
  return (
    <div className={`pricing-field${isDisabled ? " is-disabled" : ""}`}>
      <div className="pricing-field-head">
        <label htmlFor={id}>{label}</label>
        {toggle && <OnOffSwitch enabled={toggle.enabled} onToggle={toggle.onToggle} label={toggle.ariaLabel ?? label} />}
      </div>
      <div className="price-input">
        <span className="currency">₹</span>
        <input
          id={id}
          type="number"
          step="0.01"
          min="0"
          value={value}
          disabled={isDisabled}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
      {isDisabled ? (
        <span className="pricing-hint">Disabled — hidden from customers</span>
      ) : (
        hint && <span className="pricing-hint">{hint}</span>
      )}
    </div>
  );
}

type TimeUnit = "min" | "hour" | "day";
const UNIT_MINUTES: Record<TimeUnit, number> = { min: 1, hour: 60, day: 1440 };

function splitMinutes(totalMinutes: number): { value: string; unit: TimeUnit } {
  if (totalMinutes > 0 && totalMinutes % 1440 === 0) {
    return { value: String(totalMinutes / 1440), unit: "day" };
  }
  if (totalMinutes > 0 && totalMinutes % 60 === 0) {
    return { value: String(totalMinutes / 60), unit: "hour" };
  }
  return { value: String(totalMinutes), unit: "min" };
}

function toPaperSizeInputs(prices?: Record<string, number>): Record<string, string> {
  const source = prices && Object.keys(prices).length > 0 ? prices : DEFAULT_PAPER_SIZE_PRICES;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(source)) {
    out[k] = formatPaiseInput(v);
  }
  return out;
}

export default function PricingPanel({
  pricing,
  onSave,
  onClose
}: {
  pricing: Pricing | null;
  onSave: (data: SavePricingPayload) => Promise<void>;
  onClose: () => void;
}) {
  const [formData, setFormData] = useState<PricingDraft>(toDraft(pricing || defaultPricing));
  const [paperSizeInputs, setPaperSizeInputs] = useState<Record<string, string>>(() =>
    toPaperSizeInputs(pricing?.paperSizePrices)
  );
  const [newSizeName, setNewSizeName] = useState("");
  const [newSizePrice, setNewSizePrice] = useState("");
  const [priceInputs, setPriceInputs] = useState({
    bwPerPagePaise: formatPaiseInput((pricing || defaultPricing).bwPerPagePaise),
    colorPerPagePaise: formatPaiseInput((pricing || defaultPricing).colorPerPagePaise),
    photoPrintPaise: formatPaiseInput((pricing || defaultPricing).photoPrintPaise),
    duplexBwPerPagePaise: formatPaiseInput((pricing || defaultPricing).duplexBwPerPagePaise),
    spiralBindingPerPagePaise: formatPaiseInput((pricing || defaultPricing).spiralBindingPerPagePaise),
    coverFilePaise: formatPaiseInput((pricing || defaultPricing).coverFilePaise),
    deliveryFeePaise: formatPaiseInput((pricing || defaultPricing).deliveryFeePaise),
    freeDeliveryThresholdPaise: formatPaiseInput((pricing || defaultPricing).freeDeliveryThresholdPaise),
    bondPaperPerPagePaise: formatPaiseInput((pricing || defaultPricing).bondPaperPerPagePaise),
    spiralBindingSlab1Paise: formatPaiseInput((pricing || defaultPricing).spiralBindingSlab1Paise),
    spiralBindingSlab2Paise: formatPaiseInput((pricing || defaultPricing).spiralBindingSlab2Paise),
    spiralBindingSlab3Paise: formatPaiseInput((pricing || defaultPricing).spiralBindingSlab3Paise),
    spiralBindingSlab4Paise: formatPaiseInput((pricing || defaultPricing).spiralBindingSlab4Paise),
    spiralBindingSlab5Paise: formatPaiseInput((pricing || defaultPricing).spiralBindingSlab5Paise),
  });
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const [enableColor, setEnableColor] = useState(pricing?.enableColor ?? true);
  const [enableA3, setEnableA3] = useState(pricing?.enableA3 ?? true);
  const [enableSpiralBinding, setEnableSpiralBinding] = useState(pricing?.enableSpiralBinding ?? true);
  const [enableCoverFile, setEnableCoverFile] = useState(pricing?.enableCoverFile ?? false);
  const [enableBondPaper, setEnableBondPaper] = useState(pricing?.enableBondPaper ?? false);
  const [enableQueueExpiry, setEnableQueueExpiry] = useState(pricing?.enableQueueExpiry ?? true);
  const initialExpiry = splitMinutes((pricing || defaultPricing).expiryMinutes);
  const [expiryValue, setExpiryValue] = useState(initialExpiry.value);
  const [expiryUnit, setExpiryUnit] = useState<TimeUnit>(initialExpiry.unit);

  useEffect(() => {
    const nextPricing = pricing || defaultPricing;
    setFormData(toDraft(nextPricing));
    setPaperSizeInputs(toPaperSizeInputs(pricing?.paperSizePrices));
    setEnableColor(pricing?.enableColor ?? true);
    setEnableA3(pricing?.enableA3 ?? true);
    setEnableSpiralBinding(pricing?.enableSpiralBinding ?? true);
    setEnableCoverFile(pricing?.enableCoverFile ?? false);
    setEnableBondPaper(pricing?.enableBondPaper ?? false);
    setEnableQueueExpiry(pricing?.enableQueueExpiry ?? true);
    const nextExpiry = splitMinutes(nextPricing.expiryMinutes);
    setExpiryValue(nextExpiry.value);
    setExpiryUnit(nextExpiry.unit);
    setPriceInputs({
      bwPerPagePaise: formatPaiseInput(nextPricing.bwPerPagePaise),
      colorPerPagePaise: formatPaiseInput(nextPricing.colorPerPagePaise),
      photoPrintPaise: formatPaiseInput(nextPricing.photoPrintPaise),
      duplexBwPerPagePaise: formatPaiseInput(nextPricing.duplexBwPerPagePaise),
      spiralBindingPerPagePaise: formatPaiseInput(nextPricing.spiralBindingPerPagePaise),
      coverFilePaise: formatPaiseInput(nextPricing.coverFilePaise),
      deliveryFeePaise: formatPaiseInput(nextPricing.deliveryFeePaise),
      freeDeliveryThresholdPaise: formatPaiseInput(nextPricing.freeDeliveryThresholdPaise),
      bondPaperPerPagePaise: formatPaiseInput(nextPricing.bondPaperPerPagePaise),
      spiralBindingSlab1Paise: formatPaiseInput(nextPricing.spiralBindingSlab1Paise),
      spiralBindingSlab2Paise: formatPaiseInput(nextPricing.spiralBindingSlab2Paise),
      spiralBindingSlab3Paise: formatPaiseInput(nextPricing.spiralBindingSlab3Paise),
      spiralBindingSlab4Paise: formatPaiseInput(nextPricing.spiralBindingSlab4Paise),
      spiralBindingSlab5Paise: formatPaiseInput(nextPricing.spiralBindingSlab5Paise),
    });
  }, [pricing]);

  const updateField = (field: keyof NumericPricing, value: string, transform: (value: string) => number = Number) => {
    if (value === "") {
      setFormData(prev => ({ ...prev, [field]: "" }));
    } else {
      const num = transform(value);
      setFormData(prev => ({ ...prev, [field]: num }));
    }
    setSaved(false);
    setError("");
  };

  const updatePriceField = (field: "bwPerPagePaise" | "colorPerPagePaise" | "photoPrintPaise" | "duplexBwPerPagePaise" | "spiralBindingPerPagePaise" | "coverFilePaise" | "deliveryFeePaise" | "freeDeliveryThresholdPaise" | "bondPaperPerPagePaise" | "spiralBindingSlab1Paise" | "spiralBindingSlab2Paise" | "spiralBindingSlab3Paise" | "spiralBindingSlab4Paise" | "spiralBindingSlab5Paise", rawValue: string) => {
    setPriceInputs(prev => ({ ...prev, [field]: rawValue }));
    if (rawValue === "") {
      setFormData(prev => ({ ...prev, [field]: "" }));
    } else {
      const num = Number(rawValue);
      setFormData(prev => ({ ...prev, [field]: Number.isFinite(num) ? Math.round(num * 100) : "" }));
    }
    setSaved(false);
    setError("");
  };

  const toggleFlag = (setter: React.Dispatch<React.SetStateAction<boolean>>) => {
    setter((v) => !v);
    setSaved(false);
    setError("");
  };

  const updateExpiry = (rawVal: string, unit: TimeUnit) => {
    setExpiryValue(rawVal);
    setExpiryUnit(unit);
    if (rawVal === "") {
      setFormData((prev) => ({ ...prev, expiryMinutes: "" }));
    } else {
      const num = Number(rawVal);
      setFormData((prev) => ({
        ...prev,
        expiryMinutes: Number.isFinite(num) && num > 0 ? Math.max(1, Math.round(num * UNIT_MINUTES[unit])) : "",
      }));
    }
    setSaved(false);
    setError("");
  };

  const updateSpiralFlatPrice = (rawValue: string) => {
    setPriceInputs((prev) => ({ ...prev, spiralBindingSlab1Paise: rawValue }));
    if (rawValue === "") {
      setFormData((prev) => ({
        ...prev,
        spiralBindingSlab1Paise: "",
        spiralBindingSlab2Paise: "",
        spiralBindingSlab3Paise: "",
        spiralBindingSlab4Paise: "",
        spiralBindingSlab5Paise: "",
      }));
    } else {
      const num = Number(rawValue);
      const paise = Number.isFinite(num) ? Math.round(num * 100) : "";
      setFormData((prev) => ({
        ...prev,
        spiralBindingSlab1Paise: paise,
        spiralBindingSlab2Paise: paise,
        spiralBindingSlab3Paise: paise,
        spiralBindingSlab4Paise: paise,
        spiralBindingSlab5Paise: paise,
      }));
    }
    setSaved(false);
    setError("");
  };

  const updatePaperSizePrice = (size: string, rawValue: string) => {
    setPaperSizeInputs((prev) => ({ ...prev, [size]: rawValue }));
    setSaved(false);
    setError("");
  };

  const addCustomPaperSize = () => {
    const name = newSizeName.trim();
    if (!name) {
      setError("Enter a paper size name (e.g., Legal).");
      return;
    }
    if (Object.keys(paperSizeInputs).some((k) => k.toLowerCase() === name.toLowerCase())) {
      setError(`"${name}" is already in the paper size list.`);
      return;
    }
    const num = Number(newSizePrice === "" ? "0" : newSizePrice);
    if (!Number.isFinite(num) || num < 0) {
      setError("Enter a valid paper size price.");
      return;
    }
    setPaperSizeInputs((prev) => ({ ...prev, [name]: String(num) }));
    setNewSizeName("");
    setNewSizePrice("");
    setSaved(false);
    setError("");
  };

  const removeCustomPaperSize = (size: string) => {
    setPaperSizeInputs((prev) => {
      const next = { ...prev };
      delete next[size];
      return next;
    });
    setSaved(false);
    setError("");
  };

  const handleSave = async () => {
    const nextPricing = normalizePricingDraft(formData);
    if (!nextPricing) {
      setError("Fill every pricing value before saving.");
      return;
    }
    const paperSizePrices: Record<string, number> = {};
    for (const [size, raw] of Object.entries(paperSizeInputs)) {
      const num = Number(raw);
      if (raw === "" || !Number.isFinite(num) || num < 0) {
        setError(`Enter a valid price for ${size}.`);
        return;
      }
      paperSizePrices[size] = Math.round(num * 100);
    }
    setSaving(true);
    try {
      await onSave({
        ...nextPricing,
        paperSizePrices,
        enableColor,
        enableA3,
        enableSpiralBinding,
        enableCoverFile,
        enableBondPaper,
        enableQueueExpiry,
      });
      setSaved(true);
      setTimeout(() => {
        setSaved(false);
        onClose();
      }, 900);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save pricing.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="panel-overlay" onClick={onClose}>
      <div className="pricing-panel" onClick={(e) => e.stopPropagation()}>
        <div className="panel-header">
          <div className="panel-title">
            <Zap size={20} className="panel-icon" />
            <h2>Pricing Settings</h2>
          </div>
          <button type="button" className="panel-close" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </div>

        <div className="pricing-sections">
          {/* Anchors every edit below to a concrete outcome. */}


          <section className="pricing-section">
            <h3>Base print prices</h3>
            <div className="pricing-grid">
              <PriceField
                label="B&W per page"
                value={priceInputs.bwPerPagePaise}
                onChange={(v) => updatePriceField("bwPerPagePaise", v)}
              />
              <PriceField
                label="Color per page"
                value={priceInputs.colorPerPagePaise}
                onChange={(v) => updatePriceField("colorPerPagePaise", v)}
                toggle={{
                  enabled: enableColor,
                  onToggle: () => toggleFlag(setEnableColor),
                  ariaLabel: "Accept Color Prints",
                }}
              />
              <PriceField
                label="Double-sided B&W per page"
                value={priceInputs.duplexBwPerPagePaise}
                onChange={(v) => updatePriceField("duplexBwPerPagePaise", v)}
                hint="Per side, when the customer picks double-sided."
              />
              <PriceField
                label="Photo print"
                value={priceInputs.photoPrintPaise}
                onChange={(v) => updatePriceField("photoPrintPaise", v)}
                hint="Flat per photo — replaces per-page pricing."
              />
            </div>
          </section>

          <section className="pricing-section">
            <h3>Add-ons</h3>
            <div className="pricing-grid">
              <PriceField
                label="Bond paper per page"
                value={priceInputs.bondPaperPerPagePaise}
                onChange={(v) => updatePriceField("bondPaperPerPagePaise", v)}
                hint="Charged on every page of the job."
                toggle={{
                  enabled: enableBondPaper,
                  onToggle: () => toggleFlag(setEnableBondPaper),
                  ariaLabel: "Enable Bond Paper",
                }}
              />
              <PriceField
                label="Cover file"
                value={priceInputs.coverFilePaise}
                onChange={(v) => updatePriceField("coverFilePaise", v)}
                hint="Flat, multiplied by the chosen quantity."
                toggle={{
                  enabled: enableCoverFile,
                  onToggle: () => toggleFlag(setEnableCoverFile),
                  ariaLabel: "Enable Cover File",
                }}
              />
            </div>
          </section>

          <section className="pricing-section">
            <div className="pricing-section-head">
              <h3>Spiral binding</h3>
              <OnOffSwitch
                enabled={enableSpiralBinding}
                onToggle={() => toggleFlag(setEnableSpiralBinding)}
                label="Enable Spiral Binding"
              />
            </div>
            <div className="pricing-grid">
              <div className={`pricing-field${!enableSpiralBinding ? " is-disabled" : ""}`}>
                <label htmlFor="price-spiral-binding-flat">Spiral Binding Add-on Price (₹)</label>
                <div className="price-input">
                  <span className="currency">₹</span>
                  <input
                    id="price-spiral-binding-flat"
                    type="number"
                    step="0.01"
                    min="0"
                    value={priceInputs.spiralBindingSlab1Paise}
                    disabled={!enableSpiralBinding}
                    onChange={(e) => updateSpiralFlatPrice(e.target.value)}
                  />
                </div>
                <span className="pricing-hint">
                  {!enableSpiralBinding
                    ? "Disabled — hidden from customers"
                    : "Flat fee per binding, regardless of page count."}
                </span>
              </div>
            </div>
          </section>

          <section className="pricing-section">
            <h3>Paper size prices</h3>
            <p className="pricing-section-note">
              Extra flat charge per page on top of B&amp;W / Color rate (₹0 = standard rate).
            </p>
            <div className="pricing-grid">
              {Object.entries(paperSizeInputs).map(([size, rawVal]) => {
                const isCore = size === "A4" || size === "A3";
                const isA3Disabled = size === "A3" && !enableA3;
                const inputId = `paper-price-${size.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
                return (
                  <div className={`pricing-field${isA3Disabled ? " is-disabled" : ""}`} key={size}>
                    <div className="pricing-field-head">
                      <label htmlFor={inputId}>
                        {size === "A4" ? "A4 (Standard)" : size === "A3" ? "A3 (Large)" : size}
                      </label>
                      {size === "A3" && (
                        <OnOffSwitch
                          enabled={enableA3}
                          onToggle={() => toggleFlag(setEnableA3)}
                          label="Offer A3 Paper"
                        />
                      )}
                      {!isCore && (
                        <button
                          type="button"
                          onClick={() => removeCustomPaperSize(size)}
                          aria-label={`Remove ${size}`}
                          title={`Remove ${size}`}
                          style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer", padding: 2, display: "inline-flex" }}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                    <div className="price-input">
                      <span className="currency">₹</span>
                      <input
                        id={inputId}
                        type="number"
                        step="0.01"
                        min="0"
                        value={rawVal}
                        disabled={isA3Disabled}
                        onChange={(e) => updatePaperSizePrice(size, e.target.value)}
                      />
                    </div>
                    {isA3Disabled && (
                      <span className="pricing-hint">Disabled — hidden from customers</span>
                    )}
                  </div>
                );
              })}
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 12 }}>
              <input
                type="text"
                placeholder="Add size (e.g., Legal)"
                value={newSizeName}
                onChange={(e) => setNewSizeName(e.target.value)}
                maxLength={20}
                style={{
                  flex: "1 1 140px",
                  height: 38,
                  padding: "0 12px",
                  borderRadius: 10,
                  border: "1px solid var(--line)",
                  fontSize: 13.5,
                }}
              />
              <div className="price-input" style={{ width: 110 }}>
                <span className="currency">₹</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  value={newSizePrice}
                  onChange={(e) => setNewSizePrice(e.target.value)}
                />
              </div>
              <button
                type="button"
                className="btn-secondary"
                onClick={addCustomPaperSize}
                style={{ height: 38, padding: "0 12px", fontSize: 13 }}
              >
                <Plus size={14} aria-hidden="true" /> Add size
              </button>
            </div>
          </section>

          <section className="pricing-section">
            <div className="pricing-section-head">
              <h3>Queue expiry</h3>
              <OnOffSwitch
                enabled={enableQueueExpiry}
                onToggle={() => toggleFlag(setEnableQueueExpiry)}
                label="Auto-Delete Unpaid Jobs"
              />
            </div>
            <div className="pricing-grid">
              <div className={`pricing-field${!enableQueueExpiry ? " is-disabled" : ""}`}>
                <div className="pricing-field-head">
                  <label htmlFor="expiryMinutes">Auto-Delete Unpaid Jobs after</label>
                </div>
                <div className="time-input has-unit-select">
                  <Clock size={16} className="time-icon" />
                  <input
                    id="expiryMinutes"
                    type="number"
                    step="1"
                    min="1"
                    value={expiryValue}
                    disabled={!enableQueueExpiry}
                    onChange={(e) => updateExpiry(e.target.value, expiryUnit)}
                  />
                  <select
                    aria-label="Expiry time unit"
                    className="time-unit-select"
                    value={expiryUnit}
                    disabled={!enableQueueExpiry}
                    onChange={(e) => updateExpiry(expiryValue, e.target.value as TimeUnit)}
                  >
                    <option value="min">min</option>
                    <option value="hour">hour</option>
                    <option value="day">day</option>
                  </select>
                </div>
                <span className="pricing-hint">
                  {!enableQueueExpiry
                    ? "Jobs will stay in the queue until manually deleted."
                    : typeof formData.expiryMinutes === "number" && formData.expiryMinutes > 0
                      ? `${formData.expiryMinutes} min (${(formData.expiryMinutes / 60).toFixed(1)} hrs) in the queue before removal`
                      : ""}
                </span>
              </div>
            </div>
          </section>

        </div>

        {error && <p className="panel-error" role="alert">{error}</p>}

        <div className="panel-footer">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn-primary" onClick={handleSave} disabled={saved || saving}>
            {saving ? (
              <>
                <Loader2 size={18} className="spin" />
                Saving...
              </>
            ) : saved ? (
              <>
                <Check size={18} />
                Saved!
              </>
            ) : (
              <>
                Save Changes
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="20 6 9 17 4 12"></polyline>
                </svg>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
