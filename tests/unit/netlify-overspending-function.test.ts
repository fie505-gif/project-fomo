import { describe, expect, it, vi } from 'vitest';
import {
  runOverspendingAlertJob,
  type SupabaseLike,
  type WebPushLike,
} from '../../netlify/functions/send-overspending-alert.mts';

describe('Netlify Scheduled Function: send-overspending-alert', () => {
  it('returns 200 with skipped=true when Supabase or VAPID server secrets are absent', async () => {
    const res = await runOverspendingAlertJob({
      NEXT_PUBLIC_SUPABASE_URL: '',
      SUPABASE_SERVICE_ROLE_KEY: '',
      VAPID_PUBLIC_KEY: '',
      VAPID_PRIVATE_KEY: '',
    });

    expect(res.statusCode).toBe(200);
    expect(res.body.skipped).toBe(true);
  });

  it('dispatches Web Push only for wallets below 20% limit threshold, honors 24h cooldown, and prunes 410 subscriptions', async () => {
    const now = new Date('2026-12-03T16:00:00.000Z');
    const recentIso = new Date('2026-12-03T12:00:00.000Z').toISOString(); // 4 hours ago (<24h)

    const wallets = [
      {
        id: 'wallet-alert',
        user_id: 'user-1',
        name: 'CIMB Octo',
        balance: 150, // < 1000 * 0.2 (200) -> SHOULD TRIGGER
        spending_limit: 1000,
        last_overspending_alert_at: null,
      },
      {
        id: 'wallet-healthy',
        user_id: 'user-1',
        name: 'Maybank MAE',
        balance: 600, // >= 1000 * 0.2 -> SKIP
        spending_limit: 1000,
        last_overspending_alert_at: null,
      },
      {
        id: 'wallet-cooldown',
        user_id: 'user-1',
        name: 'TnG eWallet',
        balance: 50, // < 500 * 0.2, but notified 4h ago -> SKIP
        spending_limit: 500,
        last_overspending_alert_at: recentIso,
      },
    ];

    const subscriptions = [
      {
        id: 'sub-valid',
        user_id: 'user-1',
        subscription_json: {
          endpoint: 'https://push.example/valid',
          keys: { p256dh: 'p256dh-valid', auth: 'auth-valid' },
        },
      },
      {
        id: 'sub-expired',
        user_id: 'user-1',
        subscription_json: JSON.stringify({
          endpoint: 'https://push.example/expired',
          keys: { p256dh: 'p256dh-exp', auth: 'auth-exp' },
        }),
      },
    ];

    const deletedSubIds: string[] = [];
    const updatedWalletIds: string[] = [];

    const supabaseMock: SupabaseLike = {
      from: (table: string) => ({
        select: () => ({
          gt: async () => ({
            data: table === 'wallets' ? wallets : [],
            error: null,
          }),
          eq: async (_col: string, val: string) => ({
            data: table === 'push_subscriptions' ? subscriptions.filter((s) => s.user_id === val) : [],
            error: null,
          }),
        }),
        update: () => ({
          eq: async (_col: string, val: string) => {
            if (table === 'wallets') updatedWalletIds.push(val);
            return { error: null };
          },
        }),
        delete: () => ({
          eq: async (_col: string, val: string) => {
            if (table === 'push_subscriptions') deletedSubIds.push(val);
            return { error: null };
          },
        }),
      }),
    };

    const sentEndpoints: string[] = [];
    const setVapidSpy = vi.fn();
    const webPushMock: WebPushLike = {
      setVapidDetails: setVapidSpy,
      sendNotification: async (sub, payload) => {
        if (sub.endpoint.endsWith('/expired')) {
          const err = new Error('Gone') as Error & { statusCode: number };
          err.statusCode = 410;
          throw err;
        }
        const parsed = JSON.parse(payload);
        expect(parsed.url).toBe('/?tab=wallets&walletId=wallet-alert');
        sentEndpoints.push(sub.endpoint);
      },
    };

    const res = await runOverspendingAlertJob(
      {
        NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
        NEXT_PUBLIC_VAPID_PUBLIC_KEY: 'vapid-pub',
        VAPID_PRIVATE_KEY: 'vapid-priv',
        VAPID_SUBJECT: 'mailto:alerts@projectfomo.my',
      },
      {
        supabaseClient: supabaseMock,
        webPushClient: webPushMock,
        now,
      }
    );

    expect(res.statusCode).toBe(200);
    expect(setVapidSpy).toHaveBeenCalledWith('mailto:alerts@projectfomo.my', 'vapid-pub', 'vapid-priv');
    expect(sentEndpoints).toEqual(['https://push.example/valid']);
    expect(deletedSubIds).toEqual(['sub-expired']);
    expect(updatedWalletIds).toEqual(['wallet-alert']);
    expect(res.body.notificationsSent).toBe(1);
    expect(res.body.prunedSubscriptions).toEqual(['sub-expired']);
  });
});
