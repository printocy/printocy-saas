import type { JobFile } from './types';

export * from './db-supabase';

export type AgentUpdateStatus =
  | 'requested'
  | 'downloading'
  | 'swapping'
  | 'success'
  | 'failed'
  | 'rolled_back';

export type AgentUpdateEvent = {
  fromVersion: string | null;
  toVersion: string | null;
  status: string;
  message: string | null;
  createdAt: string;
};

export type AgentUpdateState = {
  agentVersion: string | null;
  agentHealthyAt: string | null;
  updateTargetVersion: string | null;
  updateStatus: string | null;
  updateMessage: string | null;
  updateStartedAt: string | null;
  lastEvent: AgentUpdateEvent | null;
};

// No-op: Supabase Postgres schema is managed via supabase/migrations/ and supabase/bootstrap.sql.
export async function ensureDatabase(): Promise<void> {}

export function parseFileSettings(raw: unknown): JobFile['settings'] {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function mapJobFile(row: Record<string, unknown>): JobFile {
  return {
    id: String(row.id),
    jobId: String(row.job_id),
    originalName: String(row.original_name),
    storedName: String(row.stored_name),
    mimeType: String(row.mime_type),
    sizeBytes: Number(row.size_bytes),
    fileKind: row.file_kind as JobFile['fileKind'],
    storagePath: String(row.storage_path),
    createdAt: String(row.created_at),
    purgedAt: row.purged_at ? String(row.purged_at) : null,
    settings: parseFileSettings(row.settings_json),
  };
}
