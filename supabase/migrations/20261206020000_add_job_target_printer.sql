-- Allow per-job printer assignment for shops with multiple B/W or Color printers on one PC
ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS target_printer text;
