import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { MAX_BULK_FILES } from "@/lib/bulk";
import { MAX_UPLOAD_BYTES } from "@/lib/config";
import { validateUpload } from "@/lib/files";
import { cloudStorageEnabled, createSignedUpload, signStoredName } from "@/lib/storage";
import { clientIp, isRateLimited } from "@/lib/ratelimit";
import { createClient } from "@/lib/supabase/server";

// Issues a short-lived presigned PUT URL (15 min) for direct browser -> Filebase S3 upload.
// The server owns validation and the objectKey; the Filebase bucket stays strictly private.

const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute
const MAX_REQUESTS_PER_WINDOW = 25; // 25 sign requests per minute per IP

export async function POST(request: NextRequest) {
  if (!cloudStorageEnabled) {
    return NextResponse.json({ error: "Direct upload not available" }, { status: 400 });
  }

  const ip = clientIp(request.headers);
  if (isRateLimited("uploads-sign", ip, MAX_REQUESTS_PER_WINDOW, RATE_LIMIT_WINDOW_MS)) {
    return NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 });
  }

  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      const { data: profile } = await supabase
        .from("customer_profiles")
        .select("is_blocked")
        .eq("id", user.id)
        .maybeSingle();
      if ((profile as any)?.is_blocked) {
        return NextResponse.json(
          { error: "Your account has been temporarily suspended by the shop owner. Please contact them for assistance." },
          { status: 403 }
        );
      }
    }
  } catch {
    // Guest or unauthenticated upload continues normally
  }

  let body: { fileName?: string; mimeType?: string; sizeBytes?: number; files?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  // Batch mode: { files: [{ fileName, mimeType, sizeBytes }, ...] }
  if (Array.isArray((body as any).files)) {
    const entries = (body as any).files as Array<{ fileName?: string; mimeType?: string; sizeBytes?: number }>;
    if (entries.length === 0) {
      return NextResponse.json({ error: "No files provided" }, { status: 400 });
    }
    if (entries.length > MAX_BULK_FILES) {
      return NextResponse.json({ error: `You can upload at most ${MAX_BULK_FILES} files at once.` }, { status: 400 });
    }

    const uploads: Array<{ signedUrl: string; token: string; objectPath: string; storedName: string; kind: string; uploadSig: string }> = [];
    for (const entry of entries) {
      const fileName = String(entry.fileName ?? "");
      const mimeType = String(entry.mimeType ?? "");
      const sizeBytes = Number(entry.sizeBytes ?? 0);
      if (!fileName || !Number.isFinite(sizeBytes) || sizeBytes <= 0) {
        return NextResponse.json({ error: "File name and size are required" }, { status: 400 });
      }
      if (sizeBytes > MAX_UPLOAD_BYTES) {
        return NextResponse.json({ error: `"${fileName}" is too large` }, { status: 400 });
      }
      let ext: string, kind: string;
      try {
        ({ ext, kind } = validateUpload(fileName, mimeType));
      } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid file type" }, { status: 400 });
      }
      if (kind !== "pdf" && kind !== "image") {
        return NextResponse.json({ error: "Bulk upload accepts PDF, JPG, and PNG files only." }, { status: 400 });
      }
      const storedName = `${crypto.randomUUID()}${ext}`;
      try {
        const { signedUrl, token, objectPath } = await createSignedUpload(kind, storedName, mimeType);
        uploads.push({ signedUrl, token, objectPath, storedName, kind, uploadSig: signStoredName(storedName) });
      } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Could not create upload URL" }, { status: 500 });
      }
    }
    return NextResponse.json({ uploads });
  }

  // Single-file mode (unchanged)
  const fileName = String(body.fileName ?? "");
  const mimeType = String(body.mimeType ?? "");
  const sizeBytes = Number(body.sizeBytes ?? 0);

  if (!fileName || !Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return NextResponse.json({ error: "File name and size are required" }, { status: 400 });
  }
  if (sizeBytes > MAX_UPLOAD_BYTES) {
    return NextResponse.json({ error: "File is too large" }, { status: 400 });
  }

  let ext: string;
  let kind: string;
  try {
    ({ ext, kind } = validateUpload(fileName, mimeType));
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Invalid file type" },
      { status: 400 }
    );
  }

  const storedName = `${crypto.randomUUID()}${ext}`;

  try {
    const { signedUrl, token, objectPath } = await createSignedUpload(kind, storedName, mimeType);
    return NextResponse.json({ signedUrl, token, objectPath, storedName, kind, uploadSig: signStoredName(storedName) });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not create upload URL" },
      { status: 500 }
    );
  }
}
