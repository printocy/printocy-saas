-- Add security question & answer columns to customer_profiles for password recovery
ALTER TABLE public.customer_profiles
  ADD COLUMN IF NOT EXISTS security_question text,
  ADD COLUMN IF NOT EXISTS security_answer text;

-- Enforce unique 10-digit mobile numbers on registered customer profiles (when non-empty)
CREATE UNIQUE INDEX IF NOT EXISTS customer_profiles_phone_unique_idx
  ON public.customer_profiles (phone)
  WHERE phone IS NOT NULL AND phone <> '';
