-- Add queue expiry toggle to pricing_config and retention toggles to retention_config
ALTER TABLE public.pricing_config
  ADD COLUMN IF NOT EXISTS enable_queue_expiry boolean NOT NULL DEFAULT true;

ALTER TABLE public.retention_config
  ADD COLUMN IF NOT EXISTS enable_cart_abandon boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS enable_file_retention boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS enable_stray_file_retention boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS enable_login_event_retention boolean NOT NULL DEFAULT true;
