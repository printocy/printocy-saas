"use client";

/**
 * Silently optimizes images in a Web Worker using createImageBitmap + OffscreenCanvas.
 * - If width <= 2480px (A4 at 300 DPI), returns the file untouched.
 * - If width > 2480px, resizes down to exactly 2480px width with imageSmoothingQuality = 'high',
 *   which preserves 300 DPI print sharpness while stripping EXIF metadata.
 */
export async function compressImageInWorker(
  file: File,
  maxWidth = 2480,
  quality = 0.92
): Promise<File> {
  if (typeof Worker !== "undefined" && typeof OffscreenCanvas !== "undefined" && typeof createImageBitmap !== "undefined") {
    try {
      const result = await runWorkerCompression(file, maxWidth, quality);
      if (result.skipped || !result.blob) return file;
      const mime = result.blob.type || file.type || "image/jpeg";
      const ext = mime === "image/png" ? "png" : "jpg";
      const outName = file.name.replace(/\.[^.]+$/, "") + `.${ext}`;
      return new File([result.blob], outName, {
        type: mime,
        lastModified: Date.now(),
      });
    } catch {
      // Fall through to main-thread fallback
    }
  }

  return compressOnMainThread(file, maxWidth, quality);
}

function runWorkerCompression(
  file: File,
  maxWidth: number,
  quality: number
): Promise<{ skipped: boolean; blob?: Blob }> {
  return new Promise((resolve, reject) => {
    const workerCode = `
      self.onmessage = async (e) => {
        try {
          const { file, maxWidth, quality } = e.data;
          const bitmap = await createImageBitmap(file);
          const { width, height } = bitmap;
          if (width <= maxWidth) {
            bitmap.close();
            self.postMessage({ ok: true, skipped: true });
            return;
          }
          const targetWidth = maxWidth;
          const targetHeight = Math.round((height / width) * targetWidth);
          const canvas = new OffscreenCanvas(targetWidth, targetHeight);
          const ctx = canvas.getContext("2d");
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
          bitmap.close();
          const mime = file.type === "image/png" ? "image/png" : "image/jpeg";
          const blob = await canvas.convertToBlob({ type: mime, quality });
          self.postMessage({ ok: true, skipped: false, blob });
        } catch (err) {
          self.postMessage({ ok: false, error: String(err) });
        }
      };
    `;
    const blobUrl = URL.createObjectURL(new Blob([workerCode], { type: "application/javascript" }));
    const worker = new Worker(blobUrl);

    worker.onmessage = (e) => {
      URL.revokeObjectURL(blobUrl);
      worker.terminate();
      if (e.data?.ok) resolve({ skipped: Boolean(e.data.skipped), blob: e.data.blob });
      else reject(new Error(e.data?.error || "Worker compression failed"));
    };
    worker.onerror = (err) => {
      URL.revokeObjectURL(blobUrl);
      worker.terminate();
      reject(err);
    };

    worker.postMessage({ file, maxWidth, quality });
  });
}

async function compressOnMainThread(file: File, maxWidth: number, quality: number): Promise<File> {
  if (typeof document === "undefined") return file;
  const imgUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = imgUrl;
    });
    const { naturalWidth: width, naturalHeight: height } = img;
    if (width <= maxWidth) return file;
    const targetWidth = maxWidth;
    const targetHeight = Math.round((height / width) * targetWidth);
    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
    const mime = file.type === "image/png" ? "image/png" : "image/jpeg";
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, quality));
    if (!blob) return file;
    return new File([blob], file.name, { type: mime, lastModified: Date.now() });
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(imgUrl);
  }
}
