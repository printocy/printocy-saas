"use client";

export const CHUNK_THRESHOLD_BYTES = 5 * 1024 * 1024; // 5MB

export type ChunkProgress = {
  chunkIndex: number;
  totalChunks: number;
  loadedBytes: number;
  totalBytes: number;
};

export type ChunkedUploadResult = {
  storedName: string;
  uploadSig: string;
};

/**
 * Direct browser-to-Filebase S3 presigned PUT upload for large files (> 5MB).
 * 1. Requests a 15-minute presigned PUT URL + HMAC uploadSig from /api/uploads/sign.
 * 2. Streams the file directly to Filebase S3 via XMLHttpRequest PUT with progress events,
 *    bypassing Next.js / Vercel serverless payload limits.
 */
export async function chunkedUpload(
  file: File,
  onProgress?: (p: ChunkProgress) => void,
  signal?: AbortSignal
): Promise<ChunkedUploadResult> {
  const signRes = await fetch("/api/uploads/sign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fileName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
    }),
    signal,
  });
  const signBody = await signRes.json().catch(() => ({}));
  if (!signRes.ok) {
    throw new Error(signBody.error || "Could not initialize direct Filebase upload.");
  }

  const { signedUrl, storedName, uploadSig } = signBody as {
    signedUrl: string;
    storedName: string;
    uploadSig: string;
  };

  await new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error("Aborted"), { name: "AbortError" }));
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open("PUT", signedUrl, true);
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");

    const onAbort = () => {
      xhr.abort();
      reject(Object.assign(new Error("Aborted"), { name: "AbortError" }));
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    xhr.upload.onprogress = (event) => {
      const total = event.lengthComputable && event.total > 0 ? event.total : file.size;
      onProgress?.({
        chunkIndex: 1,
        totalChunks: 1,
        loadedBytes: event.loaded,
        totalBytes: total,
      });
    };

    xhr.onload = () => {
      signal?.removeEventListener("abort", onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.({ chunkIndex: 1, totalChunks: 1, loadedBytes: file.size, totalBytes: file.size });
        resolve();
      } else {
        reject(new Error(`Filebase upload failed (${xhr.status})`));
      }
    };

    xhr.onerror = () => {
      signal?.removeEventListener("abort", onAbort);
      reject(new Error("Network error during Filebase upload"));
    };

    xhr.send(file);
  });

  return { storedName, uploadSig };
}
