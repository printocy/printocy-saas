-- Smart Retention & Auto-Cleanup rules on retention_config + job file deletion tracking
ALTER TABLE public.retention_config
  ADD COLUMN IF NOT EXISTS auto_delete_completed boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS completed_time_minutes integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS auto_delete_pending boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS pending_time_hours integer NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS enable_storage_cleanup boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS storage_limit_percent integer NOT NULL DEFAULT 90,
  ADD COLUMN IF NOT EXISTS midnight_cleanup_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS midnight_cleanup_time text NOT NULL DEFAULT '00:00';

ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS file_deleted boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS deleted_reason text;
