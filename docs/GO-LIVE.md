# Go Live: Supabase + Netlify

Kunci VAPID dan `CRON_SECRET` sudah dijana ke `.env.local` (gitignored). Jangan commit fail itu.

## 1. Supabase

1. Cipta projek di https://supabase.com/dashboard.
2. SQL Editor: jalankan `supabase/migrations/20260101000000_project_fomo_schema.sql`.
   (Atau: `npx supabase link --project-ref <ref>` kemudian `npx supabase db push`.)
3. Authentication > Providers: pastikan Email dihidupkan.
4. Salin dari Project Settings > API:
   - Project URL -> `NEXT_PUBLIC_SUPABASE_URL` dan `SUPABASE_URL`
   - anon key -> `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - service_role key -> `SUPABASE_SERVICE_ROLE_KEY` (server sahaja, jangan awam)

## 2. Netlify

1. Add new site > Import from GitHub > `fie505-gif/project-fomo`.
2. Build setting dibaca dari `netlify.toml` (`npm run test:unit && npm run build`, publish `out`).
3. Site configuration > Environment variables, tambah semua nilai dalam `.env.local`:

| Pemboleh ubah | Skop |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Build |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Build |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Build |
| `SUPABASE_URL` | Functions |
| `SUPABASE_SERVICE_ROLE_KEY` | Functions |
| `VAPID_PUBLIC_KEY` | Functions |
| `VAPID_PRIVATE_KEY` | Functions |
| `VAPID_SUBJECT` | Functions |
| `CRON_SECRET` | Functions |

4. Deploy semula. Fungsi `send-overspending-alert` berjalan `@hourly`.
5. Supabase > Authentication > URL Configuration: letak URL Netlify sebagai Site URL.

## 3. Pengesahan

- Buka tapak, Settings, masukkan kredensial/log masuk, tekan "Enable Notifications".
- Semak baris baharu dalam jadual `push_subscriptions`.
- Netlify > Functions > `send-overspending-alert` > log: tiada `skipped: true` bermakna rahsia server dikesan.
