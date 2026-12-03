-- Project FOMO: Personal Expense & Malaysia LHDN Tax Relief Tracker
-- Postgres schema, Row Level Security (RLS), triggers, and LHDN tax_reliefs SQL seed.

create extension if not exists "pgcrypto";

-- 1. Profiles table (id matches auth.uid())
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  monthly_income numeric(12, 2) not null default 0,
  monthly_fixed_expenses numeric(12, 2) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "Users can read own profile"
  on public.profiles for select
  using (id = auth.uid());

create policy "Users can insert own profile"
  on public.profiles for insert
  with check (id = auth.uid());

create policy "Users can update own profile"
  on public.profiles for update
  using (id = auth.uid())
  with check (id = auth.uid());

create policy "Users can delete own profile"
  on public.profiles for delete
  using (id = auth.uid());

-- Automatically create a profile row when a new Supabase Auth user signs up.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, email, monthly_income, monthly_fixed_expenses)
  values (new.id, coalesce(new.email, ''), 0, 0)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- 2. Wallets table
create table if not exists public.wallets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  balance numeric(12, 2) not null default 0,
  cover_url text,
  spending_limit numeric(12, 2) not null default 0,
  last_limit_notified_month text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_wallets_user_id on public.wallets(user_id);

alter table public.wallets enable row level security;

create policy "Users can select own wallets"
  on public.wallets for select
  using (user_id = auth.uid());

create policy "Users can insert own wallets"
  on public.wallets for insert
  with check (user_id = auth.uid());

create policy "Users can update own wallets"
  on public.wallets for update
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create policy "Users can delete own wallets"
  on public.wallets for delete
  using (user_id = auth.uid());

-- 3. Transactions table
create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  wallet_id uuid not null references public.wallets(id) on delete cascade,
  amount numeric(12, 2) not null check (amount >= 0),
  category text not null,
  tax_relief_category text,
  receipt_url text,
  merchant text,
  note text,
  date date not null,
  type text not null check (type in ('income', 'expense')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_transactions_user_date on public.transactions(user_id, date desc);
create index if not exists idx_transactions_wallet_id on public.transactions(wallet_id);

alter table public.transactions enable row level security;

create policy "Users can select own transactions"
  on public.transactions for select
  using (user_id = auth.uid());

create policy "Users can insert own transactions"
  on public.transactions for insert
  with check (user_id = auth.uid());

create policy "Users can update own transactions"
  on public.transactions for update
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create policy "Users can delete own transactions"
  on public.transactions for delete
  using (user_id = auth.uid());

-- 4. Malaysia LHDN Tax Reliefs table (seeded below)
create table if not exists public.tax_reliefs (
  id text primary key,
  year integer not null,
  category_name text not null,
  max_amount numeric(12, 2) not null check (max_amount >= 0)
);

create index if not exists idx_tax_reliefs_year on public.tax_reliefs(year);

alter table public.tax_reliefs enable row level security;

create policy "Anyone can read statutory tax reliefs"
  on public.tax_reliefs for select
  using (true);

-- 5. Web Push Subscriptions table (used by spending-limit-push Edge Function cron)
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.push_subscriptions enable row level security;

create policy "Users can select own push subscriptions"
  on public.push_subscriptions for select
  using (user_id = auth.uid());

create policy "Users can insert own push subscriptions"
  on public.push_subscriptions for insert
  with check (user_id = auth.uid());

create policy "Users can update own push subscriptions"
  on public.push_subscriptions for update
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create policy "Users can delete own push subscriptions"
  on public.push_subscriptions for delete
  using (user_id = auth.uid());

-- 6. Seed Malaysia LHDN Statutory Tax Relief Categories (YA 2025 & YA 2026)
insert into public.tax_reliefs (id, year, category_name, max_amount) values
  ('2025-lifestyle', 2025, 'Lifestyle (Books, Tech, Internet & Skill Courses)', 2500.00),
  ('2025-sports', 2025, 'Sports Equipment, Facility Rental & Competitions', 1000.00),
  ('2025-medical-self', 2025, 'Medical Expenses for Self, Spouse or Child (incl. Checkup & Dental)', 10000.00),
  ('2025-medical-parents', 2025, 'Medical, Dental & Care Expenses for Parents / Grandparents', 8000.00),
  ('2025-education-self', 2025, 'Education Fees (Self: Tertiary & Upskilling)', 7000.00),
  ('2025-childcare', 2025, 'Childcare Fees (Registered TASKA / Kindergarten up to age 6)', 3000.00),
  ('2025-sspn', 2025, 'Net Deposit in Simpan SSPN', 8000.00),
  ('2025-epf-life', 2025, 'EPF / KWSP Contributions & Life Insurance / Takaful', 7000.00),
  ('2025-edu-med-ins', 2025, 'Education & Medical Insurance / Takaful', 4000.00),
  ('2025-prs', 2025, 'Private Retirement Scheme (PRS) & Deferred Annuity', 3000.00),
  ('2025-ev-compost', 2025, 'EV Charging Equipment & Domestic Food Waste Composting', 2500.00),
  ('2025-breastfeeding', 2025, 'Breastfeeding Equipment (Once every 2 assessment years)', 1000.00),
  ('2025-socso', 2025, 'SOCSO / PERKESO & EIS Contribution', 350.00),
  ('2026-lifestyle', 2026, 'Lifestyle (Books, PC/Smartphone/Tablet & Home Internet)', 2500.00),
  ('2026-sports', 2026, 'Sports Equipment, Gym, Facility Fees & Competitions (incl. Parents)', 1000.00),
  ('2026-medical-self', 2026, 'Medical Expenses for Self, Spouse or Child (Serious Illness, Checkup & Mental Health)', 10000.00),
  ('2026-medical-parents', 2026, 'Medical, Vaccination, Dental & Carer Expenses for Parents / Grandparents', 8000.00),
  ('2026-education-self', 2026, 'Education Fees (Self: Higher Education & Professional Upskilling)', 7000.00),
  ('2026-childcare', 2026, 'Childcare Fees (Registered TASKA / TADIKA up to age 6)', 3000.00),
  ('2026-sspn', 2026, 'Net Deposit in Simpan SSPN (Extended under Budget 2025/2026)', 8000.00),
  ('2026-epf-life', 2026, 'EPF / KWSP Contributions & Life Insurance / Family Takaful', 7000.00),
  ('2026-edu-med-ins', 2026, 'Education & Medical Insurance / Takaful', 4000.00),
  ('2026-prs', 2026, 'Private Retirement Scheme (PRS) & Deferred Annuity', 3000.00),
  ('2026-ev-compost', 2026, 'EV Charging Facilities & Domestic Food Waste Composting Machine', 2500.00),
  ('2026-breastfeeding', 2026, 'Breastfeeding Equipment (Child aged 2 and below)', 1000.00),
  ('2026-socso', 2026, 'SOCSO / PERKESO Contribution', 350.00)
on conflict (id) do update set
  year = excluded.year,
  category_name = excluded.category_name,
  max_amount = excluded.max_amount;

-- Optional Storage Buckets for custom wallet covers and receipt scans:
insert into storage.buckets (id, name, public)
values
  ('wallet-covers', 'wallet-covers', true),
  ('receipts', 'receipts', false)
on conflict (id) do nothing;

-- Optional pg_cron schedule for server-side 80% wallet limit Web Push checks (run every hour):
-- create extension if not exists pg_cron;
-- create extension if not exists pg_net;
-- select cron.schedule(
--   'project-fomo-wallet-limit-check',
--   '0 * * * *',
--   $$
--   select net.http_post(
--     url := current_setting('app.settings.supabase_url') || '/functions/v1/spending-limit-push',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'Authorization', 'Bearer ' || current_setting('app.settings.service_role_key')
--     ),
--     body := '{}'::jsonb
--   );
--   $$
-- );
