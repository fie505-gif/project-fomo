# Go Live: Supabase + Netlify

Kunci VAPID dan `CRON_SECRET` dijana ke `.env.local` (gitignored). Jangan commit, log atau tampal nilainya dalam chat.

## Fungsi berjadual: guna Netlify sahaja

- **Satu-satunya fungsi berjadual untuk production** ialah Netlify Scheduled Function `netlify/functions/send-overspending-alert.mts` (`@hourly`).
- Netlify tidak membenarkan fungsi berjadual dipanggil melalui URL di production. Ujian dibuat dengan butang "Run now" pada halaman Functions, atau `netlify functions:invoke` secara setempat.
- **Jangan deploy** Supabase Edge Function `supabase/functions/send-overspending-alert` untuk production. Ia hanya rujukan. Ia mempunyai `verify_jwt = false`, jadi ia boleh dipanggil oleh sesiapa yang tahu URL.
- Jika Edge Function itu digunakan kemudian, `CRON_SECRET` **wajib** ditetapkan sebagai rahsia Supabase (`supabase secrets set CRON_SECRET=...` dari terminal anda sendiri). Tanpanya fungsi menolak setiap permintaan (HTTP 503). Permintaan tanpa token yang betul ditolak (HTTP 401).
- Jangan jadualkan kedua-dua fungsi serentak kerana pengguna akan menerima notifikasi berganda.

## 1. Supabase

1. Cipta projek di https://supabase.com/dashboard (pelan Free, region Singapore). Simpan kata laluan pangkalan data dengan selamat.
2. SQL Editor: jalankan dua migrasi **mengikut turutan**, setiap satu sebagai query berasingan:
   1. `supabase/migrations/20260101000000_project_fomo_schema.sql` (skema, RLS, seed). Jalankan sekali sahaja kerana `create policy` tidak idempotent.
   2. `supabase/migrations/20260101000100_data_api_grants.sql` (GRANT Data API). Ia hanya memberi akses minimum dan selamat dijalankan semula.

   Fail `20260102000000_overspending_cron_schedule.sql` hanya templat berkomen untuk Edge Function dan tidak perlu dijalankan.
   Semak hasil dengan pertanyaan `information_schema.role_table_grants`: `anon` hanya `SELECT` pada `tax_reliefs`; `service_role` hanya `SELECT, UPDATE` pada `wallets` dan `SELECT, DELETE` pada `push_subscriptions`.
3. Authentication > Providers: pastikan Email dihidupkan.
4. Salin dari Project Settings > API ke `.env.local` dan Netlify (jangan ke chat):
   - Project URL -> `NEXT_PUBLIC_SUPABASE_URL` dan `SUPABASE_URL`
   - anon key -> `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - service_role key -> `SUPABASE_SERVICE_ROLE_KEY` (server sahaja, jangan awam)

## 2. Netlify

1. Add new site > Import from GitHub > `fie505-gif/project-fomo`.
2. Build setting dibaca dari `netlify.toml` (`npm run test:unit && npm run build`, publish `out`).
3. Site configuration > Environment variables:

| Pemboleh ubah | Skop | Rahsia |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Builds, Functions | Tidak |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Builds, Functions | Tidak |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Builds | Tidak |
| `SUPABASE_URL` | Functions | Tidak |
| `SUPABASE_SERVICE_ROLE_KEY` | Functions | Ya |
| `VAPID_PUBLIC_KEY` | Functions | Tidak |
| `VAPID_PRIVATE_KEY` | Functions | Ya |
| `VAPID_SUBJECT` | Functions | Tidak |
| `CRON_SECRET` | Functions | Ya |

4. Deploy semula. Fungsi `send-overspending-alert` akan muncul dengan lencana Scheduled.
5. Supabase > Authentication > URL Configuration: letak URL Netlify sebagai Site URL.

## 3. Pengesahan

- Buka tapak, Settings, masukkan kredensial/log masuk, tekan "Enable Notifications".
- Semak baris baharu dalam jadual `push_subscriptions`.
- Netlify > Functions > `send-overspending-alert`: sahkan lencana Scheduled dan semak log. Jika tiada `skipped: true`, rahsia server dikesan.
- Untuk ujian segera, guna "Run now". Ia hanya menghantar kepada langganan yang wujud, jadi pastikan hanya langganan anda sendiri ada dalam jadual semasa ujian.
