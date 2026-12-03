# Project FOMO: Personal Expense & Malaysia LHDN Tax Relief PWA

Project FOMO is a local-first Progressive Web App built with Next.js, Tailwind CSS v4, Dexie.js (IndexedDB), Tesseract.js, and Supabase (Auth, Postgres with RLS, Storage, and Edge Functions).

## Core Architecture

- **Service Worker (`public/service-worker.js`)**:
  - Uses **Stale-While-Revalidate** for static assets (CSS, JS, fonts, icons, WASM).
  - Uses **Network-First** with offline cache fallback for Supabase REST/Storage GET API calls and HTML navigations.
  - Handles `install` (`skipWaiting`), `activate` (`clients.claim`), `push`, and `notificationclick` (deep-linking directly to `/?tab=wallets&walletId=<id>` or `/`).
- **Local-First Optimistic Storage**: Every wallet, profile baseline, push subscription, and transaction writes atomically to IndexedDB via `Dexie.js` (`src/lib/db.ts`), updating UI state immediately offline or online.
- **Offline Mutation Queue & Last-Write-Wins Sync**: Local mutations enqueue into `mutationQueue` (`src/lib/sync.ts`). When online and signed in with Supabase, queued upserts and deletes reconcile against Postgres `updated_at` timestamps using Last Write Wins (LWW).
- **Web Push Notifications (Client & Server)**:
  - Client: **Enable Notifications** button in **Settings** (`src/components/SyncSettingsView.tsx`) requests notification permission, subscribes to the Push API via VAPID public key, and persists `(user_id, subscription_json)` into `push_subscriptions`.
  - Server: Deno Edge Function `supabase/functions/send-overspending-alert/index.ts` runs via `pg_cron` or Supabase Scheduled Functions, checks `wallets` where `balance < (spending_limit * 0.2)` (over 80% used), fetches `subscription_json` from `push_subscriptions`, and dispatches Web Push notifications via `npm:web-push`.
- **Client-Side Receipt OCR**: Uses self-hosted `Tesseract.js` worker/WASM/traineddata assets (`src/lib/ocr.ts`) to extract Malaysian merchant names, `RM` totals, dates, and LHDN relief categories without paid external APIs.
- **Dynamic Malaysia LHDN Tax Relief Engine**: Statutory caps and keyword rules live in `src/config/lhdn-reliefs.json` (covering YA 2025 and YA 2026) and export to MyTax-ready CSV and PDF statements (`src/lib/tax-relief.ts`).

## Local Development

```bash
npm install
npm run dev
```

## Supabase Setup (Auth, RLS, Seed & Web Push Cron)

1. Generate a VAPID keypair:
   ```bash
   npx web-push generate-vapid-keys
   ```
2. Copy `.env.example` to `.env.local` and set:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `NEXT_PUBLIC_VAPID_PUBLIC_KEY`
3. Apply the Postgres schema, Row Level Security (`user_id = auth.uid()` and `id = auth.uid()`), `push_subscriptions`, and `tax_reliefs` SQL seed:
   ```bash
   supabase db push
   ```
4. Deploy the `send-overspending-alert` Edge Function and configure cron secrets:
   ```bash
   supabase secrets set VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:alerts@projectfomo.my
   supabase functions deploy send-overspending-alert
   ```
   Configure hourly or daily invocation using the `pg_cron` SQL snippet in `supabase/migrations/20260102000000_overspending_cron_schedule.sql` or Supabase Scheduled Functions.
