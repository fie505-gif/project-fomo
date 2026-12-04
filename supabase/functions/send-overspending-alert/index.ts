// Supabase Edge Function (Deno): send-overspending-alert
// Triggered hourly/daily via pg_cron or Supabase Scheduled Functions.
// Checks wallets where spending_limit > 0 and balance < (spending_limit * 0.2),
// fetches user push subscriptions from push_subscriptions (user_id, subscription_json),
// and dispatches Web Push alerts via npm:web-push using VAPID keys.

import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

interface WalletRow {
  id: string;
  user_id: string;
  name: string;
  balance: number | string;
  spending_limit: number | string;
  last_overspending_alert_at: string | null;
}

interface PushSubscriptionJson {
  endpoint: string;
  expirationTime?: number | null;
  keys?: {
    p256dh: string;
    auth: string;
  };
}

interface PushSubscriptionRow {
  id: string;
  user_id: string;
  subscription_json: PushSubscriptionJson | string;
}

function timingSafeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  // verify_jwt is false for this function, so CRON_SECRET is the only gate. Fail closed when it is unset.
  const cronSecret = (Deno.env.get('CRON_SECRET') ?? '').trim();
  if (!cronSecret) {
    return new Response(JSON.stringify({ error: 'CRON_SECRET is not configured. Invocation refused.' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  const providedToken = (req.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
  if (!timingSafeEqual(providedToken, cronSecret)) {
    return new Response(JSON.stringify({ error: 'Unauthorized cron invocation.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const vapidPublicKey = Deno.env.get('VAPID_PUBLIC_KEY') ?? '';
  const vapidPrivateKey = Deno.env.get('VAPID_PRIVATE_KEY') ?? '';
  const vapidSubject = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:alerts@projectfomo.my';

  if (!supabaseUrl || !serviceRoleKey || !vapidPublicKey || !vapidPrivateKey) {
    return new Response(
      JSON.stringify({
        error:
          'Missing required secrets (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY).',
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }

  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
  const supabase = createClient(supabaseUrl, serviceRoleKey);

  // Fetch wallets that have a positive spending_limit configured.
  const { data: wallets, error: walletsError } = await supabase
    .from('wallets')
    .select('id, user_id, name, balance, spending_limit, last_overspending_alert_at')
    .gt('spending_limit', 0);

  if (walletsError) {
    return new Response(JSON.stringify({ error: walletsError.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const now = new Date();
  const cooldownMs = 24 * 60 * 60 * 1000;
  let notificationsSent = 0;
  const triggeredWallets: Array<{ walletId: string; walletName: string; balance: number; threshold: number }> = [];

  for (const wallet of (wallets ?? []) as WalletRow[]) {
    const balance = Number(wallet.balance ?? 0);
    const spendingLimit = Number(wallet.spending_limit ?? 0);
    if (spendingLimit <= 0) continue;

    // Core condition: balance < (spending_limit * 0.2) -> over 80% of spending limit used.
    const twentyPercentThreshold = spendingLimit * 0.2;
    if (!(balance < twentyPercentThreshold)) {
      continue;
    }

    // Avoid sending duplicate push alerts for the same wallet within a 24-hour window unless forced.
    if (wallet.last_overspending_alert_at) {
      const elapsed = now.getTime() - Date.parse(wallet.last_overspending_alert_at);
      if (Number.isFinite(elapsed) && elapsed < cooldownMs) {
        continue;
      }
    }

    const { data: subscriptions, error: subError } = await supabase
      .from('push_subscriptions')
      .select('id, user_id, subscription_json')
      .eq('user_id', wallet.user_id);

    if (subError || !subscriptions || subscriptions.length === 0) {
      continue;
    }

    const walletDeepLink = `/?tab=wallets&walletId=${encodeURIComponent(wallet.id)}`;
    const notificationPayload = JSON.stringify({
      title: `Overspending Alert: ${wallet.name}`,
      body: `Balance is RM ${balance.toFixed(2)}, below 20% of your RM ${spendingLimit.toFixed(
        2
      )} limit (over 80% used).`,
      icon: '/icons/icon-192x192.png',
      badge: '/icons/icon-192x192.png',
      tag: `overspending-${wallet.id}`,
      walletId: wallet.id,
      url: walletDeepLink,
    });

    let deliveredForWallet = false;

    for (const row of subscriptions as PushSubscriptionRow[]) {
      let parsedSub: PushSubscriptionJson | null = null;
      try {
        parsedSub =
          typeof row.subscription_json === 'string'
            ? (JSON.parse(row.subscription_json) as PushSubscriptionJson)
            : row.subscription_json;
      } catch {
        parsedSub = null;
      }

      if (!parsedSub?.endpoint || !parsedSub.keys?.p256dh || !parsedSub.keys?.auth) {
        continue;
      }

      try {
        await webpush.sendNotification(
          {
            endpoint: parsedSub.endpoint,
            expirationTime: parsedSub.expirationTime ?? null,
            keys: {
              p256dh: parsedSub.keys.p256dh,
              auth: parsedSub.keys.auth,
            },
          },
          notificationPayload
        );
        notificationsSent += 1;
        deliveredForWallet = true;
      } catch (pushErr: unknown) {
        const statusCode = (pushErr as { statusCode?: number })?.statusCode;
        // Remove revoked or expired PushSubscriptions from the database.
        if (statusCode === 404 || statusCode === 410) {
          await supabase.from('push_subscriptions').delete().eq('id', row.id);
        }
      }
    }

    if (deliveredForWallet) {
      triggeredWallets.push({
        walletId: wallet.id,
        walletName: wallet.name,
        balance,
        threshold: twentyPercentThreshold,
      });

      await supabase
        .from('wallets')
        .update({ last_overspending_alert_at: now.toISOString() })
        .eq('id', wallet.id);
    }
  }

  return new Response(
    JSON.stringify({
      evaluatedAt: now.toISOString(),
      triggeredWallets,
      notificationsSent,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
});
