"use client";

/**
 * Parses a page range expression (e.g. "1-3, 5") into 0-based page indices
 * suitable for pdf-lib's copyPages(), clamped to [0, totalPages - 1].
 */
export function parsePageIndices(expr: string, totalPages: number): number[] {
  const seen = new Set<number>();
  const indices: number[] = [];
  for (const part of expr.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const [startRaw, endRaw] = trimmed.split("-");
    const start = Number(startRaw);
    const end = Number(endRaw ?? startRaw);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) continue;
    for (let p = start; p <= Math.min(end, totalPages); p += 1) {
      const idx = p - 1;
      if (!seen.has(idx)) {
        seen.add(idx);
        indices.push(idx);
      }
    }
  }
  return indices;
}

/**
 * Client-side PDF page extractor using dynamic import of `pdf-lib`
 * so the heavy library is only loaded when the user actually splits pages.
 */
export async function extractPagesFromPDF(file: File, pages: string): Promise<File> {
  const { PDFDocument } = await import("pdf-lib");
  const sourceBytes = await file.arrayBuffer();
  const srcDoc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const totalPages = srcDoc.getPageCount();
  const indices = parsePageIndices(pages, totalPages);

  if (indices.length === 0 || indices.length === totalPages) {
    return file;
  }

  const outDoc = await PDFDocument.create();
  const copied = await outDoc.copyPages(srcDoc, indices);
  for (const page of copied) {
    outDoc.addPage(page);
  }

  const outBytes = await outDoc.save();
  const safeArray = new Uint8Array(outBytes);
  return new File([safeArray], file.name, {
    type: "application/pdf",
    lastModified: Date.now(),
  });
}
