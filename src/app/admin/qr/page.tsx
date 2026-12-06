"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Download, Menu, Printer, QrCode } from "lucide-react";
import { QRCodeCanvas } from "qrcode.react";
import AdminSidebar from "@/components/admin/AdminSidebar";
import { useSidebarCollapse } from "@/hooks/useSidebarCollapse";

export default function AdminQrPage() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { collapsed: sidebarCollapsed, toggle: toggleSidebarCollapse } = useSidebarCollapse();
  const configuredSiteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, "");
  const [uploadUrl, setUploadUrl] = useState(
    configuredSiteUrl ? `${configuredSiteUrl}/` : "https://printocy.in/"
  );
  const qrWrapRef = useRef<HTMLDivElement>(null);
  const downloadQrRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (configuredSiteUrl) {
      setUploadUrl(`${configuredSiteUrl}/`);
      return;
    }
    if (typeof window !== "undefined" && window.location?.origin) {
      setUploadUrl(`${window.location.origin}/`);
    }
  }, [configuredSiteUrl]);

  const handleDownload = () => {
    const canvas = downloadQrRef.current?.querySelector("canvas") ?? qrWrapRef.current?.querySelector("canvas");
    if (!canvas) return;
    const dataUrl = canvas.toDataURL("image/png");
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = "printocy-scan-to-print-qr.png";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className={`admin-layout ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
      <AdminSidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        collapsed={sidebarCollapsed}
        onToggleCollapse={toggleSidebarCollapse}
      />

      <div className="admin-content">
        <header className="admin-topbar no-print">
          <div className="admin-topbar-inner">
            <button
              type="button"
              className="sidebar-toggle-btn"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-label="Toggle navigation menu"
            >
              <Menu size={20} />
            </button>
            <Link href="/admin" className="back-link" style={{ margin: 0 }}>
              <ArrowLeft size={16} aria-hidden="true" />
              <span>Back to Dashboard</span>
            </Link>
          </div>
        </header>

        <main
          style={{
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            padding: "40px 20px",
            minHeight: "calc(100vh - 80px)",
          }}
        >
          <div
            className="qr-poster-card"
            style={{
              width: "100%",
              maxWidth: "420px",
              background: "var(--panel)",
              border: "1px solid var(--line)",
              borderRadius: "var(--radius-lg)",
              boxShadow: "var(--shadow-md)",
              padding: "36px 28px",
              textAlign: "center",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: "16px",
            }}
          >
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                padding: "6px 14px",
                borderRadius: "var(--radius-full)",
                background: "var(--accent-light)",
                color: "var(--accent)",
                fontSize: "12.5px",
                fontWeight: 700,
              }}
            >
              <QrCode size={15} aria-hidden="true" />
              <span>Printocy Self-Service</span>
            </div>

            <h1
              style={{
                margin: 0,
                fontSize: "30px",
                fontWeight: 800,
                letterSpacing: "-0.03em",
                color: "var(--ink)",
              }}
            >
              Scan to Print
            </h1>

            <div
              ref={qrWrapRef}
              style={{
                padding: "16px",
                background: "#FFFFFF",
                border: "1px solid var(--line)",
                borderRadius: "var(--radius-md)",
                boxShadow: "var(--shadow-sm)",
              }}
            >
              <QRCodeCanvas
                value={uploadUrl}
                size={220}
                bgColor="#FFFFFF"
                fgColor="#1D1D1F"
                level="H"
                includeMargin={false}
              />
            </div>

            {/* Hidden high-resolution (1000x1000px) canvas for crisp counter printing */}
            <div ref={downloadQrRef} style={{ display: "none" }} aria-hidden="true">
              <QRCodeCanvas
                value={uploadUrl}
                size={1000}
                bgColor="#FFFFFF"
                fgColor="#1D1D1F"
                level="H"
                includeMargin={true}
              />
            </div>

            <p
              style={{
                margin: 0,
                fontSize: "14px",
                lineHeight: 1.5,
                color: "var(--muted)",
                maxWidth: "300px",
              }}
            >
              Point your phone camera here to upload files directly to our shop.
            </p>

            <code
              style={{
                fontSize: "12px",
                padding: "4px 10px",
                borderRadius: "var(--radius-full)",
                background: "var(--bg)",
                color: "var(--muted)",
                border: "1px solid var(--line)",
                wordBreak: "break-all",
              }}
            >
              {uploadUrl}
            </code>

            <div
              className="no-print"
              style={{
                display: "flex",
                gap: "10px",
                width: "100%",
                marginTop: "6px",
              }}
            >
              <button
                type="button"
                className="btn-primary"
                onClick={handleDownload}
                style={{ minHeight: "46px", padding: "10px 16px", fontSize: "14px" }}
              >
                <Download size={16} aria-hidden="true" />
                <span>Download QR Code</span>
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={handlePrint}
                style={{ minHeight: "46px", padding: "10px 16px", fontSize: "14px" }}
              >
                <Printer size={16} aria-hidden="true" />
                <span>Print QR Code</span>
              </button>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
