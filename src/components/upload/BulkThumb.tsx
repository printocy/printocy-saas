"use client";

import { useEffect, useRef, useState } from "react";
import { FileText } from "lucide-react";
import { loadPdfDocument } from "@/lib/pdf-client";

// Tiny first-page thumbnail for a bulk-selected PDF. Renders once per file at a
// fixed small width; falls back to the generic file icon if pdf.js can't render
// on this device (the file still uploads and prints fine).
export default function BulkThumb({ file, grayscale, width = 44 }: { file: File; grayscale: boolean; width?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const isImage = file.type.startsWith("image/") || /\.(jpe?g|png)$/i.test(file.name);
  const [imgUrl, setImgUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!isImage) {
      setImgUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setImgUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file, isImage]);

  useEffect(() => {
    if (isImage) return;
    let disposed = false;
    let pdf: { destroy: () => Promise<void> | void } | null = null;

    // Wipe previous page's pixels immediately so the new file never shows the
    // old thumbnail while pdf.js is still parsing it (a visible glitch for a
    // second or two whenever a new file replaces an old one).
    const canvas = canvasRef.current;
    canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    setFailed(false);

    async function renderThumb() {
      try {
        const loaded = await loadPdfDocument(file);
        if (disposed) { await loaded.destroy(); return; }
        if (!loaded.numPages || loaded.numPages < 1) { await loaded.destroy(); throw new Error("empty pdf"); }
        pdf = loaded;
        const page = await loaded.getPage(1);
        const canvas = canvasRef.current;
        if (disposed || !canvas) return;
        const base = page.getViewport({ scale: 1 });
        const maxH = Math.round(width * 1.3);
        const scale = Math.min(width / base.width, maxH / base.height);
        const viewport = page.getViewport({ scale });
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        const ratio = window.devicePixelRatio || 1;
        canvas.width = Math.floor(viewport.width * ratio);
        canvas.height = Math.floor(viewport.height * ratio);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        await page.render({ canvas, canvasContext: ctx, viewport } as Parameters<typeof page.render>[0]).promise;
      } catch {
        if (!disposed) setFailed(true);
      }
    }

    renderThumb();
    return () => {
      disposed = true;
      pdf?.destroy?.();
    };
  }, [file, width, isImage]);

  if (isImage && imgUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={imgUrl}
        alt=""
        style={{
          width: `${width}px`,
          height: `${Math.round(width * 1.25)}px`,
          objectFit: "cover",
          borderRadius: 4,
          filter: grayscale ? "grayscale(1)" : undefined,
        }}
      />
    );
  }

  if (failed) return <FileText size={18} aria-hidden="true" />;
  // Reserve the slot at its target size up front — without this the canvas
  // sits at the browser's intrinsic 300x150 default until pdf.js finishes
  // rendering and sets the real dimensions, which blows the card open and
  // overlaps neighboring cards in the grid for a moment on every load.
  return (
    <canvas
      ref={canvasRef}
      className={`bulk-thumb ${grayscale ? "bw-sim-img" : ""}`}
      style={{ width, height: Math.round(width * 1.3) }}
      aria-hidden="true"
    />
  );
}
