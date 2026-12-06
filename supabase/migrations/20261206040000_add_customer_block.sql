-- Add customer blocking columns to customer_profiles
ALTER TABLE public.customer_profiles
  ADD COLUMN IF NOT EXISTS is_blocked boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS blocked_reason text;
