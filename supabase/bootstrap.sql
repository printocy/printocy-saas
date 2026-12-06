-- Printocy / SelfPrint Master Postgres Schema & Consolidated Migrations
-- Run this single file once in the Supabase SQL Editor to set up or restore
-- the complete database in any new Supabase project. Kept in sync with supabase/migrations/.

CREATE TABLE IF NOT EXISTS public.jobs (
  id text PRIMARY KEY,
  token text NOT NULL UNIQUE,
  status text NOT NULL,
  print_type text NOT NULL,
  copies integer NOT NULL,
  page_range text,
  paper_size text NOT NULL,
  layout text NOT NULL DEFAULT 'portrait',
  pages_per_sheet integer NOT NULL DEFAULT 1,
  margins text NOT NULL DEFAULT 'default',
  scale text NOT NULL DEFAULT 'default',
  duplex text NOT NULL DEFAULT 'simplex',
  page_count integer NOT NULL DEFAULT 1,
  price_paise integer NOT NULL,
  needs_conversion integer NOT NULL DEFAULT 0,
  queue_position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  paid_via text,
  printed_at timestamptz,
  expires_at timestamptz,
  issue_reported_at timestamptz,
  issue_note text,
  issue_resolved_at timestamptz,
  delivery_method text NOT NULL DEFAULT 'pickup',
  customer_name text,
  customer_phone text,
  delivery_address text,
  delivery_fee_paise integer NOT NULL DEFAULT 0,
  delivery_status text
);

CREATE TABLE IF NOT EXISTS public.job_files (
  id text PRIMARY KEY,
  job_id text NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  original_name text NOT NULL,
  stored_name text NOT NULL,
  mime_type text NOT NULL,
  size_bytes integer NOT NULL,
  file_kind text NOT NULL,
  storage_path text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.pricing_config (
  id integer PRIMARY KEY CHECK (id = 1),
  bw_per_page_paise integer NOT NULL DEFAULT 100,
  color_per_page_paise integer NOT NULL DEFAULT 1000,
  photo_print_paise integer NOT NULL DEFAULT 3000,
  copy_multiplier double precision NOT NULL DEFAULT 1.0,
  a3_multiplier double precision NOT NULL DEFAULT 2.5,
  a4_multiplier double precision NOT NULL DEFAULT 1.0,
  a5_multiplier double precision NOT NULL DEFAULT 0.7,
  a6_multiplier double precision NOT NULL DEFAULT 0.5,
  b5_multiplier double precision NOT NULL DEFAULT 0.9,
  legal_multiplier double precision NOT NULL DEFAULT 1.25,
  photo_multiplier double precision NOT NULL DEFAULT 1.0,
  duplex_bw_per_page_paise integer NOT NULL DEFAULT 100,
  expiry_minutes integer NOT NULL DEFAULT 1440,
  delivery_fee_paise integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.pricing_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.agent_config (
  id integer PRIMARY KEY CHECK (id = 1),
  printer_name text NOT NULL DEFAULT '',
  config_version integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.agent_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.agent_printers (
  name text PRIMARY KEY,
  driver_name text NOT NULL DEFAULT '',
  port_name text NOT NULL DEFAULT '',
  is_default integer NOT NULL DEFAULT 0,
  seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.agent_tokens (
  id text PRIMARY KEY,
  name text NOT NULL,
  token_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.print_events (
  id text PRIMARY KEY,
  job_id text NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  message text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_jobs_status ON public.jobs(status);
CREATE INDEX IF NOT EXISTS idx_jobs_created ON public.jobs(created_at);
CREATE INDEX IF NOT EXISTS idx_jobs_queue ON public.jobs(queue_position);
CREATE INDEX IF NOT EXISTS idx_job_files_job_id ON public.job_files(job_id);
CREATE INDEX IF NOT EXISTS idx_print_events_job_id ON public.print_events(job_id);

-- === Migration: 20260722000001_add_user_management.sql ===
-- Task 4: user management — staff_profiles, customer_profiles, jobs.customer_user_id, RLS
-- Design decision: staff_profiles and customer_profiles rows are populated by application
-- code at signup/invite time (not by DB triggers on auth.users) — there is no
-- on-auth-user-created trigger here by design.

create table if not exists public.staff_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text,
  role text not null check (role in ('super_admin', 'admin')),
  invited_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.customer_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text,
  phone text not null,
  created_at timestamptz not null default now()
);

alter table public.jobs
  add column if not exists customer_user_id uuid references auth.users(id) on delete set null;

create index if not exists jobs_customer_user_id_idx on public.jobs(customer_user_id);

alter table public.jobs enable row level security;
alter table public.staff_profiles enable row level security;
alter table public.customer_profiles enable row level security;

create or replace function public.is_staff()
returns boolean
language sql security definer stable
set search_path = public
as $$
  select exists (select 1 from public.staff_profiles where id = auth.uid());
$$;

create or replace function public.is_super_admin()
returns boolean
language sql security definer stable
set search_path = public
as $$
  select exists (select 1 from public.staff_profiles where id = auth.uid() and role = 'super_admin');
$$;

drop policy if exists "staff can read all staff profiles" on public.staff_profiles;
create policy "staff can read all staff profiles" on public.staff_profiles
  for select using (public.is_staff());
drop policy if exists "super admins can insert staff profiles" on public.staff_profiles;
create policy "super admins can insert staff profiles" on public.staff_profiles
  for insert with check (public.is_super_admin());
drop policy if exists "super admins can delete staff profiles" on public.staff_profiles;
create policy "super admins can delete staff profiles" on public.staff_profiles
  for delete using (public.is_super_admin());

drop policy if exists "customers can read own profile" on public.customer_profiles;
create policy "customers can read own profile" on public.customer_profiles
  for select using (auth.uid() = id);
drop policy if exists "customers can update own profile" on public.customer_profiles;
-- No `with check` clause: per Postgres docs, when omitted on UPDATE the USING
-- expression is reused as the check, so this still restricts updates to the owner's row.
create policy "customers can update own profile" on public.customer_profiles
  for update using (auth.uid() = id);
drop policy if exists "customers can insert own profile" on public.customer_profiles;
create policy "customers can insert own profile" on public.customer_profiles
  for insert with check (auth.uid() = id);

drop policy if exists "customers can view own jobs" on public.jobs;
create policy "customers can view own jobs" on public.jobs
  for select using (auth.uid() = customer_user_id);
drop policy if exists "staff can view all jobs" on public.jobs;
create policy "staff can view all jobs" on public.jobs
  for select using (public.is_staff());
drop policy if exists "staff can update all jobs" on public.jobs;
-- No `with check` clause: per Postgres docs, when omitted on UPDATE the USING
-- expression is reused as the check, so staff-only access still applies to the new row.
create policy "staff can update all jobs" on public.jobs
  for update using (public.is_staff());


-- === Migration: 20260722000002_drop_admin_users.sql ===
drop table if exists public.admin_users;


-- === Migration: 20260723084332_grant_customer_profile_access.sql ===
-- Supabase's Data API requires table privileges in addition to RLS policies.
-- Registration writes profiles with the server-only service role; signed-in
-- customers can read/update their own row and may create it through the
-- existing "customers can insert own profile" policy.
grant select, insert, update, delete
  on table public.customer_profiles
  to service_role;

grant select, insert, update
  on table public.customer_profiles
  to authenticated;


-- === Migration: 20260723101853_add_delivery_location.sql ===
-- Optional, consent-based browser geolocation for delivery orders.
-- Coordinates remain protected by the existing jobs RLS policies.
alter table public.jobs
  add column if not exists delivery_latitude double precision,
  add column if not exists delivery_longitude double precision,
  add column if not exists delivery_accuracy_meters double precision,
  add column if not exists delivery_location_captured_at timestamptz;

alter table public.jobs
  drop constraint if exists jobs_delivery_latitude_check,
  add constraint jobs_delivery_latitude_check
    check (delivery_latitude is null or delivery_latitude between -90 and 90),
  drop constraint if exists jobs_delivery_longitude_check,
  add constraint jobs_delivery_longitude_check
    check (delivery_longitude is null or delivery_longitude between -180 and 180),
  drop constraint if exists jobs_delivery_accuracy_check,
  add constraint jobs_delivery_accuracy_check
    check (delivery_accuracy_meters is null or delivery_accuracy_meters between 0 and 100000);

create index if not exists jobs_delivery_dispatch_idx
  on public.jobs (delivery_status, created_at desc)
  where delivery_method = 'delivery';

comment on column public.jobs.delivery_latitude is
  'Customer-consented browser geolocation latitude for delivery navigation.';
comment on column public.jobs.delivery_longitude is
  'Customer-consented browser geolocation longitude for delivery navigation.';
comment on column public.jobs.delivery_accuracy_meters is
  'Browser-reported geolocation accuracy radius in metres.';


-- === Migration: 20260723222844_add_customer_avatar.sql ===
-- Customer profile self-editing: avatar photo + display name.
-- display_name already existed (add_user_management.sql); this adds the
-- avatar column and a public storage bucket for the photo itself.

alter table public.customer_profiles
  add column if not exists avatar_url text;

-- Public bucket: avatars are shown in the navbar unauthenticated-rendered
-- shell, so they must be readable without a signed URL. Ownership is
-- enforced by the object path (`${auth.uid()}/...`), not bucket privacy.
insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do nothing;

drop policy if exists "avatar images are publicly readable" on storage.objects;
create policy "avatar images are publicly readable" on storage.objects
  for select using (bucket_id = 'avatars');

drop policy if exists "customers can upload own avatar" on storage.objects;
create policy "customers can upload own avatar" on storage.objects
  for insert with check (
    bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "customers can replace own avatar" on storage.objects;
create policy "customers can replace own avatar" on storage.objects
  for update using (
    bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "customers can delete own avatar" on storage.objects;
create policy "customers can delete own avatar" on storage.objects
  for delete using (
    bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text
  );


-- === Migration: 20260726000001_add_job_file_purge.sql ===
-- Privacy retention: track when an uploaded file's bytes were deleted.
-- job_files rows (and the parent job row) are kept forever for order
-- history/receipts; only storage_path + purged_at change once purged.
alter table public.job_files
  add column if not exists purged_at timestamptz;


-- === Migration: 20260726120000_customer_profiles_phone_nullable.sql ===
-- Google OAuth signups have no phone at signup time (unlike email/password
-- signup, which collects it in the form). Relax the not-null constraint so
-- the callback can create a profile row immediately; the account page
-- already lets customers add a phone number later.
alter table public.customer_profiles alter column phone drop not null;


-- === Migration: 20260727000000_grant_service_role_staff_profiles.sql ===
-- Grant service_role full access to staff_profiles and customer_profiles
-- (Supabase service_role bypasses RLS but still needs table-level GRANTs)

grant all on public.staff_profiles to service_role;
grant all on public.customer_profiles to service_role;


-- === Migration: 20260727100000_admin_login_events.sql ===
create table if not exists public.admin_login_events (
  id             uuid primary key default gen_random_uuid(),
  staff_id       uuid references auth.users(id) on delete set null,
  email          text not null,
  ip             text,
  user_agent     text,
  browser        text,
  os             text,
  device         text,
  city           text,
  country        text,
  success        boolean not null,
  failure_reason text,
  logged_at      timestamptz not null default now()
);

grant all on public.admin_login_events to service_role;


-- === Migration: 20260727110000_admin_login_events_rls.sql ===
alter table public.admin_login_events enable row level security;
-- Narrow the grant: service_role needs only these operations
revoke all on public.admin_login_events from service_role;
grant select, insert, delete on public.admin_login_events to service_role;

create index if not exists idx_admin_login_events_staff_logged
  on public.admin_login_events (staff_id, logged_at desc);

create index if not exists idx_admin_login_events_logged
  on public.admin_login_events (logged_at desc);


-- === Migration: 20260728000000_add_delivery_role.sql ===
-- Add delivery role to staff_profiles and delivery_person_id to jobs,
-- plus column-level-restricted RPCs so delivery riders can only touch
-- delivery_status / delivery_person_id on jobs they own or that are unclaimed.

-- 1. Extend the role check constraint to include 'delivery'
alter table public.staff_profiles
  drop constraint if exists staff_profiles_role_check,
  add constraint staff_profiles_role_check
  check (role in ('super_admin', 'admin', 'delivery'));

-- 2. Add delivery_person_id column to jobs
alter table public.jobs
  add column if not exists delivery_person_id uuid references auth.users(id) on delete set null;

-- 3. Index for efficient pool queries
create index if not exists jobs_delivery_person_idx
  on public.jobs (delivery_status, delivery_person_id)
  where delivery_method = 'delivery';

-- 4. Column-level-restricted RPCs (security definer) so riders cannot
--    update arbitrary columns (price, status, file paths) even if RLS
--    row-check passes. The two API routes call these RPCs instead of
--    doing raw table updates.

-- claim_delivery_job: atomically set delivery_status='out_for_delivery'
-- and delivery_person_id=auth.uid() only if the job is unclaimed.
-- Returns 0 on success, 1 if already claimed, 2 if not eligible.
create or replace function public.claim_delivery_job(p_job_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  -- Check the job is a delivery order, printed, paid, and unclaimed
  select count(*) into v_count
  from public.jobs
  where id = p_job_id
    and delivery_method = 'delivery'
    and status = 'printed'
    and paid_at is not null
    and delivery_status is null;

  if v_count = 0 then
    return 2; -- not eligible
  end if;

  -- Atomically claim: only succeeds if still unclaimed (race-safe)
  update public.jobs
  set delivery_status = 'out_for_delivery',
      delivery_person_id = auth.uid(),
      updated_at = now()
  where id = p_job_id
    and delivery_status is null;

  if not found then
    return 1; -- already claimed by another rider
  end if;

  insert into public.print_events (id, job_id, event_type, message, created_at)
  values (gen_random_uuid(), p_job_id, 'out_for_delivery',
          format('Delivery claimed by %s.', auth.uid()::text), now());

  return 0;
end;
$$;

-- complete_delivery_job: set delivery_status='delivered' only if the
-- caller owns the job (or is admin/super_admin).
-- Returns 0 on success, 1 if not owned, 2 if not eligible.
create or replace function public.complete_delivery_job(p_job_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_owner uuid;
  v_current_status text;
begin
  select role into v_role
  from public.staff_profiles
  where id = auth.uid();

  -- Admin/super_admin can override
  if v_role in ('super_admin', 'admin') then
    update public.jobs
    set delivery_status = 'delivered',
        updated_at = now()
    where id = p_job_id
      and delivery_method = 'delivery'
      and delivery_status = 'out_for_delivery';

    if not found then
      return 2; -- not eligible (not out_for_delivery)
    end if;

    insert into public.print_events (id, job_id, event_type, message, created_at)
    values (gen_random_uuid(), p_job_id, 'delivered',
            format('Delivery completed by admin %s.', auth.uid()::text), now());

    return 0;
  end if;

  -- Delivery role: must own the job and it must be out_for_delivery
  select delivery_person_id, delivery_status
  into v_owner, v_current_status
  from public.jobs
  where id = p_job_id
    and delivery_method = 'delivery';

  if v_current_status is null or v_current_status != 'out_for_delivery' then
    return 2; -- not eligible
  end if;

  if v_owner != auth.uid() then
    return 1; -- not owned by this rider
  end if;

  update public.jobs
  set delivery_status = 'delivered',
      updated_at = now()
  where id = p_job_id;

  insert into public.print_events (id, job_id, event_type, message, created_at)
  values (gen_random_uuid(), p_job_id, 'delivered',
          format('Delivery completed by rider %s.', auth.uid()::text), now());

  return 0;
end;
$$;

-- 5. RLS policies for delivery role on jobs
-- Delivery-role users can SELECT delivery-method jobs (they need to see
-- the pool). UPDATE is restricted to the RPCs above, not direct table writes.
drop policy if exists "delivery staff can view delivery jobs" on public.jobs;
create policy "delivery staff can view delivery jobs" on public.jobs
  for select using (
    public.is_staff()
    and delivery_method = 'delivery'
  );

-- Staff can still update all jobs (existing policy remains); the RPCs
-- enforce column-level restrictions via security definer.


-- === Migration: 20260801000000_add_delivery_stages.sql ===
-- Richer delivery flow: printed → packed → picked_up → out_for_delivery → delivered.
--
-- * packed      — shop staff packed the order (admin action, optional)
-- * picked_up   — rider claimed & collected the package (claim_delivery_job)
-- * out_for_delivery — rider en route (advance_delivery_job)
-- * delivered   — handed over (advance_delivery_job)

-- claim_delivery_job: rider claims an unclaimed order. Eligible when the job
-- is a printed + paid delivery order with no rider assigned and not yet moving
-- (delivery_status null or 'packed'). Claiming marks it picked_up.
-- Returns 0 on success, 1 if already claimed, 2 if not eligible.
create or replace function public.claim_delivery_job(p_job_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  select count(*) into v_count
  from public.jobs
  where id = p_job_id
    and delivery_method = 'delivery'
    and status = 'printed'
    and paid_at is not null
    and delivery_person_id is null
    and (delivery_status is null or delivery_status = 'packed');

  if v_count = 0 then
    return 2; -- not eligible
  end if;

  -- Atomic: only succeeds if still unclaimed (race-safe)
  update public.jobs
  set delivery_status = 'picked_up',
      delivery_person_id = auth.uid(),
      updated_at = now()
  where id = p_job_id
    and delivery_person_id is null;

  if not found then
    return 1; -- already claimed by another rider
  end if;

  insert into public.print_events (id, job_id, event_type, message, created_at)
  values (gen_random_uuid(), p_job_id, 'picked_up',
          format('Package picked up by rider %s.', auth.uid()::text), now());

  return 0;
end;
$$;

-- advance_delivery_job: rider moves their claimed order forward.
-- Allowed transitions: picked_up → out_for_delivery → delivered.
-- Admin/super_admin may advance any order.
-- Returns 0 on success, 1 if not owned, 2 if invalid transition.
create or replace function public.advance_delivery_job(p_job_id uuid, p_next text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_owner uuid;
  v_current text;
begin
  if p_next not in ('out_for_delivery', 'delivered') then
    return 2;
  end if;

  select delivery_person_id, delivery_status
  into v_owner, v_current
  from public.jobs
  where id = p_job_id
    and delivery_method = 'delivery';

  if v_current is null
     or (p_next = 'out_for_delivery' and v_current != 'picked_up')
     or (p_next = 'delivered' and v_current != 'out_for_delivery') then
    return 2; -- invalid transition
  end if;

  select role into v_role
  from public.staff_profiles
  where id = auth.uid();

  if v_role not in ('super_admin', 'admin') and v_owner != auth.uid() then
    return 1; -- not owned by this rider
  end if;

  update public.jobs
  set delivery_status = p_next,
      updated_at = now()
  where id = p_job_id;

  insert into public.print_events (id, job_id, event_type, message, created_at)
  values (gen_random_uuid(), p_job_id, p_next,
          format('Delivery advanced to %s by %s.', p_next, auth.uid()::text), now());

  return 0;
end;
$$;

-- Superseded by advance_delivery_job.
drop function if exists public.complete_delivery_job(uuid);


-- === Migration: 20260801130754_restrict_job_updates_to_admins.sql ===
-- Delivery riders must not be able to write to jobs directly.
--
-- `is_staff()` matches every staff_profiles row, including role = 'delivery',
-- so the existing "staff can update all jobs" policy let a rider PATCH
-- /rest/v1/jobs with their own session and the public anon key -- setting
-- paid_at, price_paise or status on any job, bypassing the column-restricted
-- delivery RPCs entirely. The app layer already rejects delivery in
-- requireAdmin(); this closes the same hole at the database.

create or replace function public.is_admin()
returns boolean
language sql security definer stable
set search_path = public
as $$
  select exists (
    select 1 from public.staff_profiles
    where id = auth.uid() and role in ('super_admin', 'admin')
  );
$$;

-- Callable only by signed-in users; it reports on the caller's own role.
revoke execute on function public.is_admin() from anon;
grant execute on function public.is_admin() to authenticated;

-- No `with check` clause: per Postgres docs, when omitted on UPDATE the USING
-- expression is reused as the check, so the new row is constrained too.
drop policy if exists "staff can update all jobs" on public.jobs;
create policy "admins can update all jobs" on public.jobs
  for update using (public.is_admin());

comment on function public.is_admin() is
  'True when the caller is a super_admin or admin staff member. Delivery riders return false -- they write only through the delivery RPCs.';


-- === Migration: 20260801131500_revoke_public_execute_on_role_helpers.sql ===
-- Postgres grants EXECUTE to the PUBLIC pseudo-role by default on function
-- creation. Revoking from `anon` alone doesn't remove it, since `anon`
-- inherits through PUBLIC -- that's why the advisor kept flagging is_admin()
-- as anon-callable even after the previous migration's explicit revoke.
revoke execute on function public.is_admin() from public;
revoke execute on function public.is_staff() from public;
revoke execute on function public.is_super_admin() from public;

grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_staff() to authenticated;
grant execute on function public.is_super_admin() to authenticated;


-- === Migration: 20260801155718_service_area_gated_delivery.sql ===
alter table pricing_config add column if not exists service_area_config text not null default '';
alter table jobs add column if not exists delivery_pincode text;
alter table jobs add column if not exists delivery_area text;


-- === Migration: 20260803000000_add_bw_color_printer.sql ===
alter table agent_config
  add column if not exists bw_printer_name text,
  add column if not exists color_printer_name text;

update agent_config set bw_printer_name = printer_name where bw_printer_name is null;
update agent_config set color_printer_name = printer_name where color_printer_name is null;


-- === Migration: 20260803010000_add_printer_duplex.sql ===
alter table agent_printers
  add column if not exists can_duplex integer not null default 0;


-- === Migration: 20260804000000_cleanup_events.sql ===
create table if not exists cleanup_events (
  id uuid primary key default gen_random_uuid(),
  ran_at timestamptz not null default now(),
  deleted_jobs integer not null default 0,
  job_files_removed integer not null default 0,
  stray_files_removed integer not null default 0
);

create index if not exists idx_cleanup_events_ran_at on cleanup_events(ran_at desc);

alter table public.cleanup_events enable row level security;
revoke all on public.cleanup_events from anon, authenticated;
grant select, insert on public.cleanup_events to service_role;


-- === Migration: 20260804010000_customers_can_view_own_job_files.sql ===
-- job_files has RLS enabled with no select policy for customers, so the
-- my-jobs page's job_files query silently returns zero rows for every job —
-- filenames fall back to "Document" and there is no way to identify which
-- file a job is. Mirror the existing "customers can view own jobs" policy.
alter table public.job_files enable row level security;

drop policy if exists "customers can view own job files" on public.job_files;
create policy "customers can view own job files" on public.job_files
  for select using (
    exists (
      select 1 from public.jobs
      where jobs.id = job_files.job_id
        and jobs.customer_user_id = auth.uid()
    )
  );

drop policy if exists "staff can view all job files" on public.job_files;
create policy "staff can view all job files" on public.job_files
  for select using (
    exists (
      select 1 from public.staff_profiles
      where staff_profiles.id = auth.uid()
    )
  );



-- === Migration: 20260804020000_retention_config.sql ===
create table if not exists retention_config (
  id integer primary key default 1,
  cart_abandon_minutes integer not null default 1440,
  file_retention_days integer not null default 3,
  stray_file_retention_hours integer not null default 2,
  login_event_retention_days integer not null default 365,
  updated_at timestamptz not null default now(),
  constraint retention_config_singleton check (id = 1)
);

alter table public.retention_config enable row level security;
revoke all on public.retention_config from anon, authenticated;
grant select, insert, update on public.retention_config to service_role;


-- === Migration: 20260806000000_agent_self_update.sql ===
-- Agent self-update: upgrade state on agent_config + an audit trail of attempts.
alter table public.agent_config
  add column if not exists agent_version         text,
  add column if not exists agent_healthy_at      timestamptz,
  add column if not exists update_target_version text,
  add column if not exists update_status         text,
  add column if not exists update_message        text,
  add column if not exists update_started_at     timestamptz;

create table if not exists public.agent_update_events (
  id bigserial primary key,
  from_version text,
  to_version   text,
  status       text not null,
  message      text,
  created_at   timestamptz not null default now()
);

create index if not exists idx_agent_update_events_id on agent_update_events(id desc);

alter table public.agent_update_events enable row level security;
revoke all on public.agent_update_events from anon, authenticated;
grant select on public.agent_update_events to authenticated;
grant select, insert on public.agent_update_events to service_role;
grant usage, select on sequence public.agent_update_events_id_seq to service_role;

drop policy if exists "staff read update events" on public.agent_update_events;
create policy "staff read update events" on public.agent_update_events
  for select using (public.is_staff());
-- Writes come only from the service-role key (agent/CLI); no insert policy needed.


-- === Migration: 20260808000000_spiral_cover_addons.sql ===
alter table jobs
  add column if not exists has_spiral_binding boolean not null default false;

alter table jobs
  add column if not exists has_cover_file boolean not null default false;

alter table pricing_config
  add column if not exists spiral_binding_per_page_paise integer not null default 150,
  add column if not exists cover_file_paise integer not null default 1000;


-- === Migration: 20260808200000_addon_columns_complete.sql ===
-- Completes the print add-on schema on Postgres.
--
-- The add-on features (spiral binding, cover file, bond paper) were shipped
-- with SQLite auto-migrations only (see ensureJobColumns / ensurePricingColumns
-- in src/lib/db.ts). The earlier 20260808000000_spiral_cover_addons.sql covered
-- part of it but was never applied and predates bond paper, the per-add-on
-- quantities, and the spiral binding price slabs.
--
-- Without these columns every job insert fails with PGRST204
-- ("Could not find the 'has_bond_paper' column of 'jobs'"), which surfaces to
-- the customer as "Upload failed". Additive and idempotent.

alter table jobs
  add column if not exists has_spiral_binding boolean not null default false,
  add column if not exists has_cover_file     boolean not null default false,
  add column if not exists has_bond_paper     boolean not null default false,
  add column if not exists spiral_binding_qty integer not null default 1,
  add column if not exists cover_file_qty     integer not null default 1;

alter table pricing_config
  add column if not exists spiral_binding_per_page_paise integer not null default 150,
  add column if not exists cover_file_paise              integer not null default 1000,
  add column if not exists bond_paper_per_page_paise     integer not null default 100,
  add column if not exists spiral_binding_slab1_paise    integer not null default 2000,
  add column if not exists spiral_binding_slab2_paise    integer not null default 2500,
  add column if not exists spiral_binding_slab3_paise    integer not null default 3000,
  add column if not exists spiral_binding_slab4_paise    integer not null default 4000,
  add column if not exists spiral_binding_slab5_paise    integer not null default 5000;

-- PostgREST caches the schema; without this the new columns stay invisible to
-- the API until the next restart.
notify pgrst, 'reload schema';


-- === Migration: 20260809000000_add_custom_note.sql ===
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS custom_note TEXT;


-- === Migration: 20260810000000_add_archived_at.sql ===
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;


-- === Migration: 20260821000000_add_free_delivery_threshold.sql ===
ALTER TABLE pricing_config ADD COLUMN IF NOT EXISTS free_delivery_threshold_paise INTEGER NOT NULL DEFAULT 20000;


-- === Migration: 20260821000001_add_refund_columns.sql ===
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS razorpay_payment_id TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS refund_status TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ;


-- === Migration: 20260822000000_add_job_file_settings.sql ===
ALTER TABLE job_files ADD COLUMN IF NOT EXISTS settings_json TEXT;


-- === Migration: 20260822000001_add_order_hours.sql ===
ALTER TABLE pricing_config ADD COLUMN IF NOT EXISTS accepting_orders BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE pricing_config ADD COLUMN IF NOT EXISTS order_open_time TEXT;
ALTER TABLE pricing_config ADD COLUMN IF NOT EXISTS order_close_time TEXT;


-- === Migration: 20260823000000_add_delivery_hours.sql ===
ALTER TABLE pricing_config ADD COLUMN IF NOT EXISTS delivery_open_time TEXT DEFAULT '18:00';
ALTER TABLE pricing_config ADD COLUMN IF NOT EXISTS delivery_close_time TEXT DEFAULT '20:30';
ALTER TABLE pricing_config ADD COLUMN IF NOT EXISTS delivery_days TEXT DEFAULT '1,2,3,4,5,6';
ALTER TABLE pricing_config ADD COLUMN IF NOT EXISTS order_open_time2 TEXT;
ALTER TABLE pricing_config ADD COLUMN IF NOT EXISTS order_close_time2 TEXT;
ALTER TABLE pricing_config ADD COLUMN IF NOT EXISTS order_days TEXT DEFAULT '1,2,3,4,5,6';

-- Shop pickup hours (Mon-Sat, split 9am-1pm / 4:30-8:30pm, Sunday closed)
-- and delivery hours (Mon-Sat, 6-8:30pm) requested as the initial live
-- default; only backfilled where unset so an already-configured window is
-- left alone.
UPDATE pricing_config
SET order_open_time = COALESCE(order_open_time, '09:00'),
    order_close_time = COALESCE(order_close_time, '13:00'),
    order_open_time2 = COALESCE(order_open_time2, '16:30'),
    order_close_time2 = COALESCE(order_close_time2, '20:30')
WHERE id = 1;


-- === Migration: 20260921000000_add_pause_columns.sql ===
ALTER TABLE pricing_config ADD COLUMN IF NOT EXISTS paused_until TIMESTAMPTZ;
ALTER TABLE pricing_config ADD COLUMN IF NOT EXISTS pause_note TEXT;
ALTER TABLE pricing_config ADD COLUMN IF NOT EXISTS forced_open_until TIMESTAMPTZ;


-- === Migration: 20261205000000_add_security_questions.sql ===
ALTER TABLE public.customer_profiles
  ADD COLUMN IF NOT EXISTS security_question text,
  ADD COLUMN IF NOT EXISTS security_answer text;

CREATE UNIQUE INDEX IF NOT EXISTS customer_profiles_phone_unique_idx
  ON public.customer_profiles (phone)
  WHERE phone IS NOT NULL AND phone <> '';


-- === Migration: 20261205010000_add_paper_size_prices.sql ===
ALTER TABLE public.pricing_config
  ADD COLUMN IF NOT EXISTS paper_size_prices jsonb NOT NULL DEFAULT '{"A4": 0, "A3": 200}'::jsonb;


-- === Migration: 20261206000000_add_pricing_feature_toggles.sql ===
ALTER TABLE public.pricing_config
  ADD COLUMN IF NOT EXISTS enable_color boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS enable_a3 boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS enable_spiral_binding boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS enable_cover_file boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS enable_bond_paper boolean NOT NULL DEFAULT false;


-- === Migration: 20261206010000_add_queue_expiry_and_retention_toggles.sql ===
ALTER TABLE public.pricing_config
  ADD COLUMN IF NOT EXISTS enable_queue_expiry boolean NOT NULL DEFAULT true;

ALTER TABLE public.retention_config
  ADD COLUMN IF NOT EXISTS enable_cart_abandon boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS enable_file_retention boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS enable_stray_file_retention boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS enable_login_event_retention boolean NOT NULL DEFAULT true;


-- === Migration: 20261206020000_add_job_target_printer.sql ===
ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS target_printer text;


-- === Migration: 20261206030000_add_smart_retention_rules.sql ===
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


-- === Migration: 20261206040000_add_customer_block.sql ===
ALTER TABLE public.customer_profiles
  ADD COLUMN IF NOT EXISTS is_blocked boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS blocked_reason text;

NOTIFY pgrst, 'reload schema';

