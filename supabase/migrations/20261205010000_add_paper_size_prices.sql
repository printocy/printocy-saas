-- Add direct flat paper size prices (paise per page) to pricing_config
ALTER TABLE public.pricing_config
  ADD COLUMN IF NOT EXISTS paper_size_prices jsonb NOT NULL DEFAULT '{"A4": 0, "A3": 200}'::jsonb;
