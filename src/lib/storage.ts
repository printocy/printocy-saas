import path from "node:path";
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { ORIGINALS_DIR, CONVERTED_DIR, SESSION_SECRET } from "./config";

const filebaseAccessKeyId = process.env.FILEBASE_ACCESS_KEY_ID?.trim();
const filebaseSecretAccessKey = process.env.FILEBASE_SECRET_ACCESS_KEY?.trim();
const filebaseBucket = process.env.FILEBASE_BUCKET_NAME?.trim() || "printocy-files";
const filebaseEndpoint = process.env.FILEBASE_ENDPOINT?.trim() || "https://s3.filebase.io";
const filebaseRegion = process.env.FILEBASE_REGION?.trim() || "auto";

export const cloudStorageEnabled = Boolean(
  filebaseAccessKeyId && filebaseSecretAccessKey && filebaseBucket
);

const PRESIGN_PUT_TTL_SECONDS = 15 * 60; // 15 minutes
const PRESIGN_GET_TTL_SECONDS = 60 * 60; // 1 hour

let s3Client: S3Client | null = null;

function getS3Client(): S3Client {
  if (!s3Client) {
    if (!filebaseAccessKeyId || !filebaseSecretAccessKey) {
      throw new Error("Filebase S3 credentials are not configured.");
    }
    s3Client = new S3Client({
      region: filebaseRegion,
      endpoint: filebaseEndpoint,
      credentials: {
        accessKeyId: filebaseAccessKeyId,
        secretAccessKey: filebaseSecretAccessKey,
      },
      forcePathStyle: true,
    });
  }
  return s3Client;
}

// Server-generated stored names are always `<uuid><ext>`. Any client-supplied
// storedName (direct-upload / bulk flows) must match this exactly before it's
// used to build a storage path — otherwise `..`/`/` could escape the bucket.
const STORED_NAME_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|jpeg|png|doc|docx)$/i;

export function isValidStoredName(storedName: string): boolean {
  return STORED_NAME_RE.test(storedName);
}

// HMAC binding between the sign step and job creation: /api/uploads/sign issues
// a signature over the storedName it generated; /api/jobs only accepts a
// client-supplied storedName if it carries a matching signature.
const UPLOAD_SIG_TTL_MS = 15 * 60 * 1000; // 15 minutes

function signStoredNamePayload(storedName: string, issuedAtMs: number): string {
  return createHmac("sha256", SESSION_SECRET)
    .update(`upload:${storedName}:${issuedAtMs}`)
    .digest("hex");
}

export function signStoredName(storedName: string): string {
  const issuedAt = Date.now();
  return `${issuedAt}:${signStoredNamePayload(storedName, issuedAt)}`;
}

export function verifyStoredNameSig(storedName: string, sig: string): boolean {
  const sep = sig.indexOf(":");
  if (sep <= 0) return false;
  const issuedAtMs = Number(sig.slice(0, sep));
  const mac = sig.slice(sep + 1);
  if (!Number.isFinite(issuedAtMs) || issuedAtMs <= 0) return false;
  if (Date.now() - issuedAtMs > UPLOAD_SIG_TTL_MS) return false;
  const expected = signStoredNamePayload(storedName, issuedAtMs);
  if (mac.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(mac));
}

export interface SavedFile {
  storedName: string;
  storagePath: string;
  sizeBytes: number;
  bytes: Buffer;
}

// Object key inside the private Filebase bucket for a given file kind + stored name.
export function bucketPathFor(kind: string, storedName: string): string {
  return `${kind === "document" ? "converted" : "originals"}/${storedName}`;
}

function toObjectKey(storagePath: string): string {
  if (!/^https?:\/\//i.test(storagePath)) return storagePath.replace(/^\/+/, "");
  try {
    const url = new URL(storagePath);
    const cleaned = url.pathname.replace(/^\/+/, "");
    if (cleaned.startsWith(`${filebaseBucket}/`)) {
      return cleaned.slice(filebaseBucket.length + 1);
    }
    return cleaned;
  } catch {
    return storagePath;
  }
}

// Local filesystem storage (fallback when Filebase env vars are unset)
async function saveToLocal(file: File, ext: string, kind: string): Promise<SavedFile> {
  const crypto = await import("node:crypto");
  const storedName = `${crypto.randomUUID()}${ext}`;
  const dir = kind === "document" ? CONVERTED_DIR : ORIGINALS_DIR;
  const storagePath = path.join(dir, storedName);

  const fs = await import("node:fs/promises");
  await fs.mkdir(dir, { recursive: true });

  const bytes = Buffer.from(await file.arrayBuffer());
  await fs.writeFile(storagePath, bytes);

  return { storedName, storagePath, sizeBytes: bytes.length, bytes };
}

// Filebase S3 upload (private bucket — stores only the objectKey, never a public URL)
async function saveToFilebase(file: File, ext: string, kind: string): Promise<SavedFile> {
  const crypto = await import("node:crypto");
  const storedName = `${crypto.randomUUID()}${ext}`;
  const objectKey = bucketPathFor(kind, storedName);
  const bytes = Buffer.from(await file.arrayBuffer());

  await getS3Client().send(
    new PutObjectCommand({
      Bucket: filebaseBucket,
      Key: objectKey,
      Body: bytes,
      ContentType: file.type || "application/octet-stream",
    })
  );

  return { storedName, storagePath: objectKey, sizeBytes: bytes.length, bytes };
}

export async function saveUpload(file: File, ext: string, kind: string = "pdf"): Promise<SavedFile> {
  if (cloudStorageEnabled) return saveToFilebase(file, ext, kind);
  return saveToLocal(file, ext, kind);
}

/**
 * Generates a presigned PUT URL (expires in 15 minutes) for direct browser -> Filebase upload.
 * Keeps the bucket strictly private while the server controls the objectKey.
 */
export async function createSignedUpload(kind: string, storedName: string, contentType?: string) {
  const objectPath = bucketPathFor(kind, storedName);
  const command = new PutObjectCommand({
    Bucket: filebaseBucket,
    Key: objectPath,
    ContentType: contentType || "application/octet-stream",
  });
  const signedUrl = await getSignedUrl(getS3Client(), command, {
    expiresIn: PRESIGN_PUT_TTL_SECONDS,
  });
  return { objectPath, signedUrl, token: "" };
}

/**
 * Generates a presigned GET URL (expires in 1 hour by default) for the Print Agent
 * or authorized admin download from the private Filebase bucket.
 */
export async function createSignedDownloadUrl(
  storagePath: string,
  expiresInSeconds: number = PRESIGN_GET_TTL_SECONDS
): Promise<string | null> {
  if (!cloudStorageEnabled) return null;
  const objectKey = toObjectKey(storagePath);
  const command = new GetObjectCommand({
    Bucket: filebaseBucket,
    Key: objectKey,
  });
  return getSignedUrl(getS3Client(), command, { expiresIn: expiresInSeconds });
}

// Reads raw bytes from a stored file (Filebase S3 object or local path).
export async function readFileBytes(storagePath: string): Promise<Buffer> {
  if (cloudStorageEnabled) {
    const res = await getS3Client().send(
      new GetObjectCommand({
        Bucket: filebaseBucket,
        Key: toObjectKey(storagePath),
      })
    );
    if (!res.Body) throw new Error("Empty Filebase response body");
    const bytes = await res.Body.transformToByteArray();
    return Buffer.from(bytes);
  }
  if (/^https?:\/\//i.test(storagePath)) {
    const res = await fetch(storagePath);
    if (!res.ok) throw new Error(`Failed to fetch file: ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }
  const fs = await import("node:fs/promises");
  return fs.readFile(storagePath);
}

// Streams a stored file to avoid buffering large PDFs into serverless memory.
export async function readFileStream(storagePath: string): Promise<ReadableStream> {
  if (cloudStorageEnabled) {
    const res = await getS3Client().send(
      new GetObjectCommand({
        Bucket: filebaseBucket,
        Key: toObjectKey(storagePath),
      })
    );
    if (!res.Body) throw new Error("Empty Filebase response body");
    return res.Body.transformToWebStream() as ReadableStream;
  }
  if (/^https?:\/\//i.test(storagePath)) {
    const res = await fetch(storagePath);
    if (!res.ok || !res.body) throw new Error(`Failed to fetch file: ${res.status}`);
    return res.body;
  }
  const fs = await import("node:fs");
  const { Readable } = await import("node:stream");
  return Readable.toWeb(fs.createReadStream(storagePath)) as ReadableStream;
}

// Saves a buffer (e.g. a converted PDF) using the active storage backend.
export async function saveBuffer(
  bytes: Buffer,
  ext: string,
  kind: string,
  contentType: string
): Promise<SavedFile> {
  const crypto = await import("node:crypto");
  const storedName = `${crypto.randomUUID()}${ext}`;

  if (cloudStorageEnabled) {
    const objectKey = bucketPathFor(kind, storedName);
    await getS3Client().send(
      new PutObjectCommand({
        Bucket: filebaseBucket,
        Key: objectKey,
        Body: bytes,
        ContentType: contentType || "application/octet-stream",
      })
    );
    return { storedName, storagePath: objectKey, sizeBytes: bytes.length, bytes };
  }

  const dir = kind === "document" ? CONVERTED_DIR : ORIGINALS_DIR;
  const fs = await import("node:fs/promises");
  await fs.mkdir(dir, { recursive: true });
  const storagePath = path.join(dir, storedName);
  await fs.writeFile(storagePath, bytes);
  return { storedName, storagePath, sizeBytes: bytes.length, bytes };
}

export async function deleteFile(storagePath: string): Promise<void> {
  if (cloudStorageEnabled) {
    try {
      await getS3Client().send(
        new DeleteObjectCommand({
          Bucket: filebaseBucket,
          Key: toObjectKey(storagePath),
        })
      );
    } catch {
      // Ignore errors if file doesn't exist
    }
    return;
  }
  const fs = await import("node:fs/promises");
  try {
    await fs.unlink(storagePath);
  } catch {
    // Ignore errors if file doesn't exist
  }
}

// Lists files in storage that are older than maxAgeMs.
export async function listOldFiles(prefix: string, maxAgeMs: number): Promise<string[]> {
  const now = Date.now();
  if (cloudStorageEnabled) {
    const normalizedPrefix = prefix.endsWith("/") ? prefix : `${prefix}/`;
    const allOldPaths: string[] = [];
    let continuationToken: string | undefined;

    while (true) {
      const res = await getS3Client().send(
        new ListObjectsV2Command({
          Bucket: filebaseBucket,
          Prefix: normalizedPrefix,
          ContinuationToken: continuationToken,
        })
      );
      for (const obj of res.Contents ?? []) {
        if (!obj.Key || !obj.LastModified) continue;
        if (now - obj.LastModified.getTime() > maxAgeMs) {
          allOldPaths.push(obj.Key);
        }
      }
      if (!res.IsTruncated || !res.NextContinuationToken) break;
      continuationToken = res.NextContinuationToken;
    }
    return allOldPaths;
  }

  const fs = await import("node:fs/promises");
  const dir = prefix.includes("converted") ? CONVERTED_DIR : ORIGINALS_DIR;
  try {
    const files = await fs.readdir(dir);
    const oldPaths: string[] = [];
    for (const f of files) {
      const p = path.join(dir, f);
      const stat = await fs.stat(p);
      if (now - stat.mtimeMs > maxAgeMs) {
        oldPaths.push(p);
      }
    }
    return oldPaths;
  } catch {
    return [];
  }
}

/**
 * Calculates total bytes currently stored in the Filebase S3 bucket.
 * Used by the smart storage cleanup rule when storage usage exceeds threshold.
 */
export async function getBucketUsageBytes(): Promise<number> {
  if (!cloudStorageEnabled) return 0;
  let totalBytes = 0;
  let continuationToken: string | undefined;

  while (true) {
    const res = await getS3Client().send(
      new ListObjectsV2Command({
        Bucket: filebaseBucket,
        ContinuationToken: continuationToken,
      })
    );
    for (const obj of res.Contents ?? []) {
      totalBytes += obj.Size ?? 0;
    }
    if (!res.IsTruncated || !res.NextContinuationToken) break;
    continuationToken = res.NextContinuationToken;
  }

  return totalBytes;
}
