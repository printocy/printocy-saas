"use client";

import { useState } from "react";
import { Check, Download, Edit3, Printer, X } from "lucide-react";
import type { PrinterOption } from "@/lib/types";

export default function PrinterPanel({
  mode,
  printers,
  selectedPrinter,
  agentHealthy = false,
  onSelect,
  onClose,
}: {
  mode: "bw" | "color";
  printers: PrinterOption[];
  selectedPrinter: string;
  agentHealthy?: boolean;
  onSelect: (name: string) => void;
  onClose: () => void;
}) {
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [downloadModalOpen, setDownloadModalOpen] = useState(false);
  const [manualPrinter, setManualPrinter] = useState(selectedPrinter);
  const modeLabel = mode === "color" ? "Color" : "B/W";
  const downloadUrl = process.env.NEXT_PUBLIC_AGENT_DOWNLOAD_URL?.trim() || "";

  const trimmedInput = manualPrinter.trim();
  const hasControlChars = /[\u0000-\u001F\u007F]/.test(trimmedInput);
  const inputTooLong = trimmedInput.length > 120;
  const exactMatch = printers.find((p) => p.name === trimmedInput);
  const caseInsensitiveMatch = !exactMatch
    ? printers.find((p) => p.name.toLowerCase() === trimmedInput.toLowerCase())
    : undefined;
  const partialMatches =
    trimmedInput.length >= 2 && !exactMatch
      ? printers.filter((p) => p.name.toLowerCase().includes(trimmedInput.toLowerCase())).slice(0, 4)
      : [];
  const unmatchedWithOnlinePrinters = printers.length > 0 && Boolean(trimmedInput) && !exactMatch;
  const tooShortGeneric = Boolean(trimmedInput) && trimmedInput.length < 3;
  const savedUnmatched = printers.length > 0 && Boolean(selectedPrinter) && !printers.some((p) => p.name.toLowerCase() === selectedPrinter.toLowerCase());
  const savedTooShort = Boolean(selectedPrinter) && selectedPrinter.trim().length < 3;

  const saveManualPrinter = (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmedInput || hasControlChars || inputTooLong) return;
    onSelect(caseInsensitiveMatch ? caseInsensitiveMatch.name : trimmedInput);
    setManualModalOpen(false);
    onClose();
  };

  return (
    <div className="panel-overlay" onClick={onClose}>
      <div className="printer-panel" onClick={(e) => e.stopPropagation()}>
        <div className="panel-header">
          <div className="panel-title">
            <Printer size={20} className="panel-icon" />
            <h2>Select {modeLabel} Printer</h2>
          </div>
          <button type="button" className="panel-close" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </div>

        <div className="printer-list">
          {/* Clean Agent Status Badge */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              padding: "10px 14px",
              borderRadius: 12,
              background: "var(--surface-2, #f4f6f8)",
              border: "1px solid var(--line)",
              marginBottom: 12,
              fontSize: 13,
              fontWeight: 600,
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8, color: "var(--ink)" }}>
              <span
                aria-hidden="true"
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: "50%",
                  background: agentHealthy ? "var(--ok, #10b981)" : "#ef4444",
                  flexShrink: 0,
                }}
              />
              {agentHealthy ? "Print Agent Online" : "Print Agent Offline"}
            </span>
            {selectedPrinter && (
              <span style={{ color: "var(--muted)", fontSize: 12 }}>
                Current: <strong style={{ color: "var(--ink)" }}>{selectedPrinter}</strong>
              </span>
            )}
          </div>

          {(savedUnmatched || savedTooShort) && (
            <div
              role="status"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                padding: "9px 12px",
                borderRadius: 10,
                background: "#fffbeb",
                border: "1px solid #fcd34d",
                color: "#92400e",
                fontSize: 12.5,
                marginBottom: 12,
              }}
            >
              <span>
                Saved printer <strong>&ldquo;{selectedPrinter}&rdquo;</strong>{" "}
                {savedUnmatched
                  ? "was not found in detected printers — auto-print may skip jobs."
                  : "looks incomplete. Set the full Windows printer name."}
              </span>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setManualPrinter(selectedPrinter);
                  setManualModalOpen(true);
                }}
                style={{ padding: "5px 10px", fontSize: 12, flexShrink: 0 }}
              >
                Fix
              </button>
            </div>
          )}

          {printers.length === 0 ? (
            <div className="printer-empty" style={{ padding: "20px 12px" }}>
              <Printer size={36} strokeWidth={1.3} style={{ color: "var(--muted)", marginBottom: 8 }} />
              <p style={{ margin: "0 0 6px", fontWeight: 700, color: "var(--ink)" }}>
                {agentHealthy ? "No printers found on the shop PC" : "Auto-print is currently offline"}
              </p>
              <span style={{ display: "block", marginBottom: 16, fontSize: 13, color: "var(--muted)" }}>
                You can still process orders using &ldquo;Print via Browser&rdquo; on any job card, or set your printer name below.
              </span>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, justifyContent: "center" }}>
                {downloadUrl ? (
                  <a
                    href={downloadUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn-secondary"
                    style={{ textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 6, padding: "9px 14px", fontSize: 13 }}
                  >
                    <Download size={15} aria-hidden="true" />
                    Download Print Agent
                  </a>
                ) : (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setDownloadModalOpen(true)}
                    style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "9px 14px", fontSize: 13 }}
                  >
                    <Download size={15} aria-hidden="true" />
                    Download Print Agent
                  </button>
                )}
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => {
                    setManualPrinter(selectedPrinter);
                    setManualModalOpen(true);
                  }}
                  style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "9px 14px", fontSize: 13 }}
                >
                  <Edit3 size={15} aria-hidden="true" />
                  Set Printer Manually
                </button>
              </div>
            </div>
          ) : (
            <>
              {printers.map((printer) => (
                <button
                  type="button"
                  key={printer.name}
                  className={`printer-item ${selectedPrinter === printer.name ? "selected" : ""}`}
                  onClick={() => {
                    onSelect(printer.name);
                    onClose();
                  }}
                >
                  <div className="printer-icon">
                    <Printer size={20} />
                  </div>
                  <div className="printer-info">
                    <span className="printer-name">{printer.name}</span>
                    <span className="printer-driver">{printer.driverName}</span>
                  </div>
                  {printer.isDefault && <span className="default-tag">Default</span>}
                  {selectedPrinter === printer.name && (
                    <div className="printer-check">
                      <Check size={16} />
                    </div>
                  )}
                </button>
              ))}
              <div style={{ marginTop: 12, display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    setManualPrinter(selectedPrinter);
                    setManualModalOpen(true);
                  }}
                  style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "7px 12px", fontSize: 12.5 }}
                >
                  <Edit3 size={14} aria-hidden="true" />
                  Set Printer Manually
                </button>
              </div>
            </>
          )}
        </div>

        {/* Modal: Set Printer Manually */}
        {manualModalOpen && (
          <div className="panel-overlay" style={{ zIndex: 1100 }} onClick={() => setManualModalOpen(false)}>
            <div
              className="printer-panel"
              style={{ maxWidth: 400 }}
              role="dialog"
              aria-modal="true"
              aria-labelledby="manual-printer-modal-title"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="panel-header">
                <div className="panel-title">
                  <Edit3 size={18} className="panel-icon" />
                  <h2 id="manual-printer-modal-title">Set {modeLabel} Printer</h2>
                </div>
                <button type="button" className="panel-close" onClick={() => setManualModalOpen(false)} aria-label="Close">
                  <X size={18} />
                </button>
              </div>
              <form onSubmit={saveManualPrinter} style={{ padding: "18px 20px", display: "flex", flexDirection: "column", gap: 12 }}>
                <label htmlFor="manual-printer-input" style={{ fontSize: 13.5, fontWeight: 600, color: "var(--ink)" }}>
                  Printer Name
                </label>
                <input
                  id="manual-printer-input"
                  type="text"
                  value={manualPrinter}
                  onChange={(e) => setManualPrinter(e.target.value)}
                  placeholder="e.g., HP LaserJet Pro"
                  autoFocus
                  style={{
                    height: 44,
                    padding: "0 12px",
                    borderRadius: 10,
                    border: "1.5px solid var(--line)",
                    fontSize: 14,
                  }}
                />
                <span style={{ fontSize: 12, color: "var(--muted)" }}>
                  Must match the exact printer name installed in Windows Settings.
                </span>

                {(hasControlChars || inputTooLong) && (
                  <div style={{ fontSize: 12.5, color: "#b91c1c", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: 8, padding: "8px 10px" }}>
                    {inputTooLong
                      ? "Printer name must be 120 characters or fewer."
                      : "Printer name contains invalid characters."}
                  </div>
                )}

                {!hasControlChars && !inputTooLong && caseInsensitiveMatch && (
                  <div style={{ fontSize: 12.5, color: "#065f46", background: "#ecfdf5", border: "1px solid #a7f3d0", borderRadius: 8, padding: "8px 10px" }}>
                    Matched detected printer: <strong>{caseInsensitiveMatch.name}</strong> (exact casing will be saved).
                  </div>
                )}

                {!hasControlChars && !inputTooLong && !caseInsensitiveMatch && (unmatchedWithOnlinePrinters || tooShortGeneric) && (
                  <div style={{ fontSize: 12.5, color: "#92400e", background: "#fffbeb", border: "1px solid #fcd34d", borderRadius: 8, padding: "8px 10px", display: "flex", flexDirection: "column", gap: 6 }}>
                    <span>
                      {unmatchedWithOnlinePrinters
                        ? `"${trimmedInput}" was not found in detected printers on this PC. Auto-print will skip jobs unless this exact name exists in Windows.`
                        : `"${trimmedInput}" looks too short. Enter the full Windows printer name (e.g., "HP LaserJet Pro").`}
                    </span>
                    {partialMatches.length > 0 && (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                        <span style={{ fontSize: 11.5, fontWeight: 600 }}>Did you mean:</span>
                        {partialMatches.map((p) => (
                          <button
                            key={p.name}
                            type="button"
                            onClick={() => setManualPrinter(p.name)}
                            style={{
                              padding: "3px 8px",
                              fontSize: 11.5,
                              borderRadius: 6,
                              border: "1px solid #f59e0b",
                              background: "#fff",
                              color: "#92400e",
                              cursor: "pointer",
                              fontWeight: 600,
                            }}
                          >
                            {p.name}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 6 }}>
                  <button type="button" className="btn-secondary" onClick={() => setManualModalOpen(false)}>
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn-primary"
                    disabled={!trimmedInput || hasControlChars || inputTooLong}
                  >
                    {!caseInsensitiveMatch && (unmatchedWithOnlinePrinters || tooShortGeneric) ? "Save Anyway" : "Save"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Modal: Download / Setup Print Agent */}
        {downloadModalOpen && (
          <div className="panel-overlay" style={{ zIndex: 1100 }} onClick={() => setDownloadModalOpen(false)}>
            <div
              className="printer-panel"
              style={{ maxWidth: 420 }}
              role="dialog"
              aria-modal="true"
              aria-labelledby="download-agent-modal-title"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="panel-header">
                <div className="panel-title">
                  <Download size={18} className="panel-icon" />
                  <h2 id="download-agent-modal-title">Print Agent Setup</h2>
                </div>
                <button type="button" className="panel-close" onClick={() => setDownloadModalOpen(false)} aria-label="Close">
                  <X size={18} />
                </button>
              </div>
              <div style={{ padding: "18px 20px", display: "flex", flexDirection: "column", gap: 10, fontSize: 13.5, color: "var(--ink)" }}>
                <p style={{ margin: 0, color: "var(--muted)" }}>
                  Run the Print Agent on the Windows PC connected to your printer to enable one-click Auto Release:
                </p>
                <ol style={{ margin: "4px 0", paddingLeft: 18, display: "flex", flexDirection: "column", gap: 6 }}>
                  <li>Build the shop package with <code>npm run package:shop</code> (creates <code>dist-shop-package/selfprint-agent.zip</code>).</li>
                  <li>Extract it on the shop PC and start the agent.</li>
                  <li>Wait a few seconds for the status dot to turn green.</li>
                </ol>
                <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 8 }}>
                  <button type="button" className="btn-primary" onClick={() => setDownloadModalOpen(false)}>
                    Got it
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
