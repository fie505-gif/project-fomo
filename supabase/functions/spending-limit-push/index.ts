// Supabase Edge Function: spending-limit-push
// Invoked on a cron schedule (pg_cron or Supabase Scheduled Functions) to notify users
// via Web Push when monthly expenses in any wallet exceed 80% of spending_limit.

import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

interface WalletRow {
  id: string;
  user_id: string;
  name: string;
  spending_limit: number;
  last_limit_notified_month: string | null;
}

interface PushSubRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

Deno.serve(async (req: Request) => {
  const cronSecret = Deno.env.get('CRON_SECRET');
  if (cronSecret) {
    const authHeader = req.headers.get('Authorization');
    if (authHeader !== `Bearer ${cronSecret}`) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const vapidPublicKey = Deno.env.get('VAPID_PUBLIC_KEY') ?? '';
  const vapidPrivateKey = Deno.env.get('VAPID_PRIVATE_KEY') ?? '';
  const vapidSubject = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:alerts@projectfomo.my';

  if (!supabaseUrl || !serviceRoleKey || !vapidPublicKey || !vapidPrivateKey) {
    return new Response(
      JSON.stringify({ error: 'Missing Supabase or VAPID environment secrets.' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }

  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
  const supabase = createClient(supabaseUrl, serviceRoleKey);

  const now = new Date();
  const yearMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const monthStart = `${yearMonth}-01`;

  const { data: wallets, error: walletError } = await supabase
    .from('wallets')
    .select('id, user_id, name, spending_limit, last_limit_notified_month')
    .gt('spending_limit', 0);

  if (walletError) {
    return new Response(JSON.stringify({ error: walletError.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  let notificationsDispatched = 0;
  const alertedWallets: string[] = [];

  for (const wallet of (wallets ?? []) as WalletRow[]) {
    if (wallet.last_limit_notified_month === yearMonth) {
      continue;
    }

    const { data: txRows, error: txError } = await supabase
      .from('transactions')
      .select('amount')
      .eq('wallet_id', wallet.id)
      .eq('type', 'expense')
      .gte('date', monthStart);

    if (txError || !txRows) continue;

    const monthlySpend = (txRows as Array<{ amount: number | string | null }>).reduce(
      (sum: number, row: { amount: number | string | null }) => sum + Number(row.amount || 0),
      0
    );
    const ratio = monthlySpend / Number(wallet.spending_limit);

    if (ratio < 0.8) continue;

    const { data: subs } = await supabase
      .from('push_subscriptions')
      .select('id, endpoint, p256dh, auth')
      .eq('user_id', wallet.user_id);

    if (!subs || subs.length === 0) continue;

    const pct = Math.round(ratio * 100);
    const payload = JSON.stringify({
      title: `${wallet.name}: ${pct}% of limit used`,
      body: `You have spent RM ${monthlySpend.toFixed(2)} of your RM ${Number(wallet.spending_limit).toFixed(2)} monthly limit.`,
      icon: '/icons/icon-192x192.png',
      badge: '/icons/icon-192x192.png',
      tag: `wallet-limit-${wallet.id}-${yearMonth}`,
      url: '/?tab=wallets',
    });

    let sentForWallet = false;
    for (const sub of subs as PushSubRow[]) {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payload
        );
        notificationsDispatched += 1;
        sentForWallet = true;
      } catch (err: unknown) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        // Prune expired or unsubscribed endpoints so future cron runs stay clean.
        if (statusCode === 404 || statusCode === 410) {
          await supabase.from('push_subscriptions').delete().eq('id', sub.id);
        }
      }
    }

    if (sentForWallet) {
      alertedWallets.push(wallet.id);
      await supabase
        .from('wallets')
        .update({ last_limit_notified_month: yearMonth })
        .eq('id', wallet.id);
    }
  }

  return new Response(
    JSON.stringify({
      checkedMonth: yearMonth,
      alertedWallets,
      notificationsDispatched,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
});
