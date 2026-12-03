# Project FOMO: Personal Expense & Malaysia LHDN Tax Relief PWA

Project FOMO is a local-first Progressive Web App built with Next.js (Static Export), Tailwind CSS v4, Dexie.js (IndexedDB), Tesseract.js, Netlify Scheduled Functions, and Supabase (Auth, Postgres with RLS, Storage, and Edge Functions).

## Core Architecture

- **Static CDN Hosting + Service Worker (`public/service-worker.js`)**:
  - Exported statically to `out/` (`output: 'export'`) for zero-latency CDN delivery on Netlify with automatic HTTPS.
  - Uses **Stale-While-Revalidate** for static assets (CSS, JS, fonts, icons, WASM).
  - Uses **Network-First** with offline cache fallback for Supabase REST/Storage GET API calls and HTML navigations.
  - Handles `install` (`skipWaiting`), `activate` (`clients.claim`), `push`, and `notificationclick` (deep-linking directly to `/?tab=wallets&walletId=<id>` or `/`).
- **Local-First Optimistic Storage**: Every wallet, profile baseline, push subscription, and transaction writes atomically to IndexedDB via `Dexie.js` (`src/lib/db.ts`), updating UI state immediately offline or online.
- **Offline Mutation Queue & Last-Write-Wins Sync**: Local mutations enqueue into `mutationQueue` (`src/lib/sync.ts`). When online and signed in with Supabase, queued upserts and deletes reconcile against Postgres `updated_at` timestamps using Last Write Wins (LWW).
- **Web Push Notifications (Client & Server Cron)**:
  - Client: **Enable Notifications** button in **Settings** (`src/components/SyncSettingsView.tsx`) requests notification permission, subscribes to the Push API via VAPID public key, and persists `(user_id, subscription_json)` into `push_subscriptions`.
  - Server Cron (Netlify Scheduled Function): `netlify/functions/send-overspending-alert.mts` runs `@hourly` on Netlify without needing `pg_cron` or Vault setup, checks `wallets` where `balance < (spending_limit * 0.2)` (over 80% used), fetches `subscription_json` from `push_subscriptions`, and dispatches Web Push notifications via `web-push`. (If secrets are not configured yet, it safely skips with HTTP `200`.)
  - Server Cron (Supabase Edge Function alternative): `supabase/functions/send-overspending-alert/index.ts` provides the same logic for Deno + `pg_cron`.
- **Client-Side Receipt OCR**: Uses self-hosted `Tesseract.js` worker/WASM/traineddata assets (`src/lib/ocr.ts`) to extract Malaysian merchant names, `RM` totals, dates, and LHDN relief categories without paid external APIs.
- **Dynamic Malaysia LHDN Tax Relief Engine**: Statutory caps and keyword rules live in `src/config/lhdn-reliefs.json` (covering YA 2025 and YA 2026) and export to MyTax-ready CSV and PDF statements (`src/lib/tax-relief.ts`).

## Deploy to Netlify

[![Deploy to Netlify](https://www.netlify.com/img/deploy/button.svg)](https://app.netlify.com/start/deploy?repository=https://github.com/fie505-gif/project-fomo)

1. Open [Netlify](https://app.netlify.com/) and click **Add new site** > **Import an existing project** > **GitHub**, then choose `fie505-gif/project-fomo`.
2. `netlify.toml` and `.nvmrc` configure everything automatically:
   - **Node version**: `22`
   - **Build command**: `npm run test:unit && npm run build`
   - **Publish directory**: `out`
   - **Functions directory**: `netlify/functions` (`send-overspending-alert.mts` scheduled `@hourly`)
3. Click **Deploy site**. Project FOMO launches immediately in **local-first mode** with zero required environment variables.
4. *(Optional)* To activate Supabase Auth, multi-device sync, and `@hourly` Web Push alerts in **Site configuration > Environment variables**, add:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `NEXT_PUBLIC_VAPID_PUBLIC_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (for `send-overspending-alert.mts`)
   - `VAPID_PRIVATE_KEY` (for `send-overspending-alert.mts`)
   - `VAPID_SUBJECT` (e.g. `mailto:alerts@projectfomo.my`)

## Local Development & Testing

```bash
npm install
npm run dev          # Local dev server
npm run build        # Static export to out/
npm start            # Serve out/ locally via scripts/serve-out.mjs
npm run test:unit    # Run Vitest unit & LWW/Netlify function tests
npm run test:e2e     # Run Playwright E2E suite against out/
npm test             # Run full unit + E2E test suite
```

## Supabase Database Setup

1. Generate a VAPID keypair:
   ```bash
   npx web-push generate-vapid-keys
   ```
2. Apply the Postgres schema, Row Level Security (`user_id = auth.uid()` and `id = auth.uid()`), `push_subscriptions`, and `tax_reliefs` SQL seed:
   ```bash
   supabase db push
   ```
   Or execute `supabase/migrations/20260101000000_project_fomo_schema.sql` directly in the Supabase SQL Editor.
