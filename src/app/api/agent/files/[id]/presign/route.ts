import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getJobFileById } from "@/lib/db";
import { requireAdminResponse } from "@/lib/security";
import { createSignedDownloadUrl } from "@/lib/storage";

const PRESIGN_GET_EXPIRY_SECONDS = 3600; // 1 hour

function hasValidAgentKey(request: NextRequest): boolean {
  const expected = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!expected) return false;

  const authHeader = request.headers.get("authorization") ?? "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const headerKey = request.headers.get("x-agent-key")?.trim() || bearer;
  if (!headerKey || headerKey.length !== expected.length) return false;

  return timingSafeEqual(Buffer.from(headerKey), Buffer.from(expected));
}

/**
 * Generates a 1-hour presigned GET URL from Filebase S3 for a private job file.
 * Accessible by the local Windows Print Agent (Bearer service key) or an admin session.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!hasValidAgentKey(request)) {
    const unauthorized = await requireAdminResponse();
    if (unauthorized) return unauthorized;
  }

  const { id } = await params;

  let file;
  try {
    file = await getJobFileById(id);
  } catch {
    return NextResponse.json({ error: "File not found" }, { status: 404 });
  }

  if (!file.storagePath) {
    return NextResponse.json(
      { error: "File was removed after the retention period." },
      { status: 404 }
    );
  }

  const url = await createSignedDownloadUrl(file.storagePath, PRESIGN_GET_EXPIRY_SECONDS);
  if (!url) {
    return NextResponse.json(
      { error: "Filebase storage is not configured." },
      { status: 500 }
    );
  }

  return NextResponse.json({
    url,
    objectKey: file.storagePath,
    fileName: file.originalName,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    expiresIn: PRESIGN_GET_EXPIRY_SECONDS,
  });
}
