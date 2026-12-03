# Project FOMO: Personal Expense & Malaysia LHDN Tax Relief PWA

Project FOMO is a local-first Progressive Web App built with Next.js, Tailwind CSS v4, Dexie.js (IndexedDB), Tesseract.js, and Supabase (Auth, Postgres with RLS, Storage, and Edge Functions).

## Core Architecture

- **Local-First Optimistic Storage**: Every wallet, profile baseline, and transaction writes atomically to IndexedDB via `Dexie.js` (`src/lib/db.ts`), updating UI state immediately offline or online.
- **Offline Mutation Queue & Last-Write-Wins Sync**: Local mutations enqueue into `mutationQueue` (`src/lib/sync.ts`). When online and signed in with Supabase, queued upserts and deletes reconcile against Postgres `updated_at` timestamps using Last Write Wins (LWW).
- **Client-Side Receipt OCR**: Uses `Tesseract.js` in the browser (`src/lib/ocr.ts`) to extract Malaysian merchant names, `RM` totals, dates, and LHDN relief categories without paid external APIs, with full manual editing fallback.
- **Dynamic Malaysia LHDN Tax Relief Engine**: Statutory caps and keyword rules live in `src/config/lhdn-reliefs.json` (covering YA 2025 and YA 2026) and export to MyTax-ready CSV and PDF statements (`src/lib/tax-relief.ts`).
- **Wallets & Spending Limit Alerts**: Supports multiple wallets, custom cover uploads (compressed base64 offline + Supabase Storage when signed in), balance tracking, local notifications at 80% / 100% of spending cap, and server-side Web Push alerts via a scheduled Supabase Edge Function (`supabase/functions/spending-limit-push/index.ts`).
- **"Can I Afford?" Calculator**: Computes `Days to Recover` from `Item Price / ((Monthly Income - Monthly Fixed Expenses) / 30)` and previews wallet balance and monthly cap impact.

## Local Development

```bash
npm install
npm run dev
```

The app runs local-first out of the box using IndexedDB.

## Supabase Setup (Auth, RLS, Seed & Web Push Cron)

1. Copy `.env.example` to `.env.local` and set:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `NEXT_PUBLIC_VAPID_PUBLIC_KEY` (generate via `npx web-push generate-vapid-keys`)
   *(You can also enter your Supabase URL and Anon Key directly in the app under the **Sync** tab.)*

2. Apply the Postgres schema, Row Level Security (`user_id = auth.uid()` and `id = auth.uid()`), and `tax_reliefs` SQL seed:
   ```bash
   supabase db push
   ```
   Or execute `supabase/migrations/20260101000000_project_fomo_schema.sql` in the Supabase SQL Editor.

3. Deploy the 80% wallet limit Web Push Edge Function and configure cron secrets:
   ```bash
   supabase secrets set VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:alerts@projectfomo.my
   supabase functions deploy spending-limit-push
   ```
   Uncomment the `pg_cron` schedule block at the bottom of `supabase/migrations/20260101000000_project_fomo_schema.sql` to run hourly checks.
