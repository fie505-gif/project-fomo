import type { Config } from '@netlify/functions';
import { createClient } from '@supabase/supabase-js';
import webpush from 'web-push';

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

export interface WebPushLike {
  setVapidDetails: (subject: string, publicKey: string, privateKey: string) => void;
  sendNotification: (
    subscription: {
      endpoint: string;
      expirationTime?: number | null;
      keys: { p256dh: string; auth: string };
    },
    payload: string
  ) => Promise<unknown>;
}

export interface SupabaseLike {
  from: (table: string) => {
    select: (columns: string) => {
      gt: (col: string, val: number) => Promise<{ data: WalletRow[] | null; error: { message: string } | null }>;
      eq: (col: string, val: string) => Promise<{ data: PushSubscriptionRow[] | null; error: { message: string } | null }>;
    };
    update: (values: Record<string, unknown>) => {
      eq: (col: string, val: string) => Promise<{ error: { message: string } | null }>;
    };
    delete: () => {
      eq: (col: string, val: string) => Promise<{ error: { message: string } | null }>;
    };
  };
}

export interface OverspendingJobDeps {
  supabaseClient?: SupabaseLike;
  webPushClient?: WebPushLike;
  now?: Date;
}

export interface OverspendingJobOutput {
  statusCode: number;
  body: Record<string, unknown>;
}

export async function runOverspendingAlertJob(
  envSource: Record<string, string | undefined> = process.env,
  deps: OverspendingJobDeps = {}
): Promise<OverspendingJobOutput> {
  const supabaseUrl = (envSource.SUPABASE_URL || envSource.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const serviceRoleKey = (envSource.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const vapidPublicKey = (envSource.VAPID_PUBLIC_KEY || envSource.NEXT_PUBLIC_VAPID_PUBLIC_KEY || '').trim();
  const vapidPrivateKey = (envSource.VAPID_PRIVATE_KEY || '').trim();
  const vapidSubject = (envSource.VAPID_SUBJECT || 'mailto:alerts@projectfomo.my').trim();

  // Keep unconfigured local-first Netlify sites error-free until Supabase and VAPID secrets are added.
  if (!supabaseUrl || !serviceRoleKey || !vapidPublicKey || !vapidPrivateKey) {
    return {
      statusCode: 200,
      body: {
        skipped: true,
        reason: 'Supabase or VAPID server secrets not configured yet. Running in local-first mode.',
      },
    };
  }

  const pushClient = deps.webPushClient ?? (webpush as unknown as WebPushLike);
  pushClient.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

  const supabase =
    deps.supabaseClient ??
    (createClient(supabaseUrl, serviceRoleKey) as unknown as SupabaseLike);

  const { data: wallets, error: walletsError } = await supabase
    .from('wallets')
    .select('id, user_id, name, balance, spending_limit, last_overspending_alert_at')
    .gt('spending_limit', 0);

  if (walletsError) {
    return {
      statusCode: 500,
      body: { error: walletsError.message },
    };
  }

  const now = deps.now ?? new Date();
  const cooldownMs = 24 * 60 * 60 * 1000;
  let notificationsSent = 0;
  const prunedSubscriptions: string[] = [];
  const triggeredWallets: Array<{
    walletId: string;
    walletName: string;
    balance: number;
    threshold: number;
  }> = [];

  for (const wallet of wallets ?? []) {
    const balance = Number(wallet.balance ?? 0);
    const spendingLimit = Number(wallet.spending_limit ?? 0);
    if (spendingLimit <= 0) continue;

    const twentyPercentThreshold = spendingLimit * 0.2;
    if (!(balance < twentyPercentThreshold)) {
      continue;
    }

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

    for (const row of subscriptions) {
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
        await pushClient.sendNotification(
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
        if (statusCode === 404 || statusCode === 410) {
          await supabase.from('push_subscriptions').delete().eq('id', row.id);
          prunedSubscriptions.push(row.id);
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

  return {
    statusCode: 200,
    body: {
      evaluatedAt: now.toISOString(),
      triggeredWallets,
      notificationsSent,
      prunedSubscriptions,
    },
  };
}

export default async function handler(req: Request): Promise<Response> {
  // Allow Netlify's internal scheduler without requiring custom bearer headers; protect optional manual HTTP calls if CRON_SECRET is set.
  const isScheduledEvent = req.headers.get('x-nf-event') === 'schedule';
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (cronSecret && !isScheduledEvent) {
    const authHeader = req.headers.get('authorization');
    if (authHeader !== `Bearer ${cronSecret}`) {
      return new Response(JSON.stringify({ error: 'Unauthorized manual invocation.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  }

  const result = await runOverspendingAlertJob(process.env);
  return new Response(JSON.stringify(result.body), {
    status: result.statusCode,
    headers: { 'Content-Type': 'application/json' },
  });
}

export const config: Config = {
  schedule: '@hourly',
};
