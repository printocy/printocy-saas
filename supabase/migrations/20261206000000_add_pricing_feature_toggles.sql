-- Add feature toggle flags to pricing_config (A4 and B&W are always enabled)
ALTER TABLE public.pricing_config
  ADD COLUMN IF NOT EXISTS enable_color boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS enable_a3 boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS enable_spiral_binding boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS enable_cover_file boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS enable_bond_paper boolean NOT NULL DEFAULT false;
