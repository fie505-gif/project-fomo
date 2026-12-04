-- Project FOMO: Data API grants.
-- Run AFTER 20260101000000_project_fomo_schema.sql.
-- RLS policies in that migration restrict authenticated users to their own rows.
-- These grants only expose the minimum table privileges each role needs.
-- Safe to run more than once.

-- Allow the app roles to reach the public schema through the Data API.
grant usage on schema public to anon, authenticated, service_role;

-- Personal data: signed-in users get CRUD, RLS limits them to their own rows.
grant select, insert, update, delete
  on table public.profiles, public.wallets, public.transactions, public.push_subscriptions
  to authenticated;

-- Tax relief categories are readable before and after sign-in.
grant select on table public.tax_reliefs to anon, authenticated;

-- Minimum access for the server-side notification function.
grant select, update on table public.wallets to service_role;
grant select, delete on table public.push_subscriptions to service_role;
