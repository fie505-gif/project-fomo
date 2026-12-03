import {
  db,
  enqueueMutation,
  LOCAL_USER_ID,
  makeUuid,
  recalculateWalletBalance,
} from './db';
import { getSupabaseClient, getSupabaseConfig } from './supabase';

const LS_SIMULATE_OFFLINE = 'fomo_simulate_offline';
const LS_VAPID_PUBLIC_KEY = 'fomo_vapid_public_key';

// Valid uncompressed P-256 public key fallback for local development when NEXT_PUBLIC_VAPID_PUBLIC_KEY is unset.
export const DEFAULT_DEV_VAPID_PUBLIC_KEY =
  'BLz3QREYAiR96mymq66XyqDDTHNmLPKXtsFurjdpM2v2NllXosRCIBPyVvhuEfP90ByG6zEQAx0fLlxU2Mzh7SU';

export interface SyncRunResult {
  status: 'synced' | 'offline' | 'unconfigured' | 'unauthenticated' | 'error';
  pushedCount: number;
  pulledCount: number;
  conflictsResolvedLww: number;
  message: string;
}

export function getSimulatedOffline(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(LS_SIMULATE_OFFLINE) === 'true';
  } catch {
    return false;
  }
}

export function setSimulatedOffline(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LS_SIMULATE_OFFLINE, enabled ? 'true' : 'false');
    window.dispatchEvent(new Event('fomo-connectivity-change'));
  } catch {
    // Ignore storage errors.
  }
}

export function isAppOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  if (getSimulatedOffline()) return false;
  return navigator.onLine;
}

export function getSavedVapidPublicKey(): string {
  const envKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ?? '';
  if (envKey) return envKey;
  if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem(LS_VAPID_PUBLIC_KEY)?.trim() ?? '';
      if (saved) return saved;
    } catch {
      // Ignore storage errors.
    }
  }
  return '';
}

export function saveVapidPublicKey(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = key.trim();
    if (trimmed) {
      localStorage.setItem(LS_VAPID_PUBLIC_KEY, trimmed);
    } else {
      localStorage.removeItem(LS_VAPID_PUBLIC_KEY);
    }
  } catch {
    // Ignore storage errors.
  }
}

export async function registerAppServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;

  try {
    const registration = await navigator.serviceWorker.register('/service-worker.js', {
      scope: '/',
      updateViaCache: 'none',
    });

    const sbCfg = getSupabaseConfig();
    if (sbCfg.url && registration.active) {
      try {
        registration.active.postMessage({
          type: 'SET_SUPABASE_ORIGIN',
          origin: new URL(sbCfg.url).origin,
        });
      } catch {
        // Ignore invalid custom URL formatting.
      }
    }

    return registration;
  } catch {
    return null;
  }
}

// Reassign local-user records to the authenticated Supabase user so offline entries made before sign-in sync cleanly.
export async function claimLocalRecordsForUser(userId: string, email: string): Promise<void> {
  if (!userId || userId === LOCAL_USER_ID) return;

  await db.transaction(
    'rw',
    [db.profiles, db.wallets, db.transactions, db.pushSubscriptions, db.mutationQueue],
    async () => {
      const localProfile = await db.profiles.get(LOCAL_USER_ID);
      const existingAuthProfile = await db.profiles.get(userId);

      if (localProfile && !existingAuthProfile) {
        await db.profiles.put({
          ...localProfile,
          id: userId,
          email: email || localProfile.email,
        });
        await db.profiles.delete(LOCAL_USER_ID);
      }

      const localWallets = await db.wallets.where('user_id').equals(LOCAL_USER_ID).toArray();
      for (const w of localWallets) {
        await db.wallets.update(w.id, { user_id: userId, sync_status: 'pending' });
      }

      const localTxs = await db.transactions.where('user_id').equals(LOCAL_USER_ID).toArray();
      for (const t of localTxs) {
        await db.transactions.update(t.id, { user_id: userId, sync_status: 'pending' });
      }

      const localSubs = await db.pushSubscriptions.where('user_id').equals(LOCAL_USER_ID).toArray();
      for (const s of localSubs) {
        await db.pushSubscriptions.update(s.id, { user_id: userId, sync_status: 'pending' });
      }

      const queueItems = await db.mutationQueue.toArray();
      for (const item of queueItems) {
        const nextPayload = { ...item.payload };
        if (item.entity_table === 'profiles' && item.entity_id === LOCAL_USER_ID) {
          nextPayload.id = userId;
          nextPayload.email = email || String(nextPayload.email || '');
          await db.mutationQueue.update(item.queue_id!, {
            entity_id: userId,
            payload: nextPayload,
          });
        } else if (nextPayload.user_id === LOCAL_USER_ID) {
          nextPayload.user_id = userId;
          await db.mutationQueue.update(item.queue_id!, { payload: nextPayload });
        }
      }
    }
  );
}

function isLocalNewerOrEqual(localIso: string | undefined, remoteIso: string | undefined): boolean {
  const localMs = localIso ? Date.parse(localIso) : 0;
  const remoteMs = remoteIso ? Date.parse(remoteIso) : 0;
  return localMs >= remoteMs;
}

let syncInFlight: Promise<SyncRunResult> | null = null;

export async function runSupabaseSync(): Promise<SyncRunResult> {
  if (syncInFlight) return syncInFlight;

  syncInFlight = (async (): Promise<SyncRunResult> => {
    if (!isAppOnline()) {
      return {
        status: 'offline',
        pushedCount: 0,
        pulledCount: 0,
        conflictsResolvedLww: 0,
        message: 'Device is offline. Changes remain safely queued in IndexedDB.',
      };
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      return {
        status: 'unconfigured',
        pushedCount: 0,
        pulledCount: 0,
        conflictsResolvedLww: 0,
        message: 'Running in local-first IndexedDB mode. Connect Supabase in Settings for cloud backup.',
      };
    }

    const { data: sessionData, error: authErr } = await supabase.auth.getSession();
    if (authErr || !sessionData.session?.user) {
      return {
        status: 'unauthenticated',
        pushedCount: 0,
        pulledCount: 0,
        conflictsResolvedLww: 0,
        message: 'Sign in under Settings to synchronize queued offline mutations with Supabase.',
      };
    }

    const user = sessionData.session.user;
    await claimLocalRecordsForUser(user.id, user.email ?? '');

    let pushedCount = 0;
    let pulledCount = 0;
    let conflictsResolvedLww = 0;

    try {
      const tablePriority: Record<string, number> = {
        profiles: 1,
        wallets: 2,
        transactions: 3,
        push_subscriptions: 4,
      };
      const queue = (await db.mutationQueue.toArray()).sort((a, b) => {
        if (a.operation === 'delete' && b.operation !== 'delete') return 1;
        if (b.operation === 'delete' && a.operation !== 'delete') return -1;
        return (tablePriority[a.entity_table] ?? 9) - (tablePriority[b.entity_table] ?? 9);
      });

      for (const item of queue) {
        try {
          if (item.entity_table === 'push_subscriptions') {
            if (item.operation === 'delete') {
              const endpoint = String(item.payload.endpoint || '');
              if (endpoint) {
                await supabase
                  .from('push_subscriptions')
                  .delete()
                  .eq('user_id', user.id)
                  .eq('endpoint', endpoint);
              }
            } else {
              const { error: pushSubErr } = await supabase.from('push_subscriptions').upsert(
                {
                  user_id: user.id,
                  subscription_json: item.payload.subscription_json,
                  updated_at: item.updated_at,
                },
                { onConflict: 'endpoint' }
              );
              if (pushSubErr) throw pushSubErr;
              await db.pushSubscriptions.update(item.entity_id, { sync_status: 'synced' });
            }
            await db.mutationQueue.delete(item.queue_id!);
            pushedCount += 1;
            continue;
          }

          if (item.operation === 'delete') {
            const { data: remoteExisting } = await supabase
              .from(item.entity_table)
              .select('id, updated_at')
              .eq('id', item.entity_id)
              .maybeSingle();

            if (!remoteExisting || isLocalNewerOrEqual(item.updated_at, remoteExisting.updated_at)) {
              const { error } = await supabase.from(item.entity_table).delete().eq('id', item.entity_id);
              if (error) throw error;
              pushedCount += 1;
            } else {
              conflictsResolvedLww += 1;
            }
            await db.mutationQueue.delete(item.queue_id!);
            continue;
          }

          const { data: remoteRow } = await supabase
            .from(item.entity_table)
            .select('*')
            .eq('id', item.entity_id)
            .maybeSingle();

          if (remoteRow && !isLocalNewerOrEqual(item.updated_at, remoteRow.updated_at)) {
            conflictsResolvedLww += 1;
            await db.mutationQueue.delete(item.queue_id!);
            continue;
          }

          const payload = { ...item.payload };
          if (item.entity_table === 'profiles') {
            payload.id = user.id;
          } else {
            payload.user_id = user.id;
          }

          const { error: upsertErr } = await supabase.from(item.entity_table).upsert(payload);
          if (upsertErr) throw upsertErr;

          if (item.entity_table === 'wallets') {
            await db.wallets.update(item.entity_id, { sync_status: 'synced' });
          } else if (item.entity_table === 'transactions') {
            await db.transactions.update(item.entity_id, { sync_status: 'synced' });
          }

          await db.mutationQueue.delete(item.queue_id!);
          pushedCount += 1;
        } catch (itemErr: unknown) {
          const msg = itemErr instanceof Error ? itemErr.message : 'Mutation sync failed';
          await db.mutationQueue.update(item.queue_id!, {
            retries: (item.retries || 0) + 1,
            last_error: msg,
          });
        }
      }

      const [{ data: remoteProfile }, { data: remoteWallets }, { data: remoteTxs }] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', user.id).maybeSingle(),
        supabase.from('wallets').select('*').eq('user_id', user.id),
        supabase.from('transactions').select('*').eq('user_id', user.id),
      ]);

      if (remoteProfile) {
        const localProf = await db.profiles.get(user.id);
        if (!localProf || !isLocalNewerOrEqual(localProf.updated_at, remoteProfile.updated_at)) {
          await db.profiles.put({
            id: remoteProfile.id,
            email: remoteProfile.email ?? user.email ?? '',
            monthly_income: Number(remoteProfile.monthly_income ?? 0),
            monthly_fixed_expenses: Number(remoteProfile.monthly_fixed_expenses ?? 0),
            preferred_tax_year: localProf?.preferred_tax_year ?? 2026,
            created_at: remoteProfile.created_at ?? new Date().toISOString(),
            updated_at: remoteProfile.updated_at ?? new Date().toISOString(),
          });
          pulledCount += 1;
        }
      }

      if (remoteWallets) {
        for (const rw of remoteWallets) {
          const localW = await db.wallets.get(rw.id);
          if (!localW || !isLocalNewerOrEqual(localW.updated_at, rw.updated_at)) {
            await db.wallets.put({
              id: rw.id,
              user_id: rw.user_id,
              name: rw.name,
              initial_balance: localW?.initial_balance ?? Number(rw.balance ?? 0),
              balance: Number(rw.balance ?? 0),
              cover_url: rw.cover_url ?? null,
              spending_limit: Number(rw.spending_limit ?? 0),
              created_at: rw.created_at ?? new Date().toISOString(),
              updated_at: rw.updated_at ?? new Date().toISOString(),
              sync_status: 'synced',
            });
            pulledCount += 1;
          }
        }
      }

      if (remoteTxs) {
        for (const rt of remoteTxs) {
          const localT = await db.transactions.get(rt.id);
          if (!localT || !isLocalNewerOrEqual(localT.updated_at, rt.updated_at)) {
            await db.transactions.put({
              id: rt.id,
              user_id: rt.user_id,
              wallet_id: rt.wallet_id,
              amount: Number(rt.amount ?? 0),
              category: rt.category ?? 'Other',
              tax_relief_category: rt.tax_relief_category ?? null,
              receipt_url: rt.receipt_url ?? null,
              merchant: rt.merchant ?? rt.category ?? 'Entry',
              note: rt.note ?? '',
              date: rt.date,
              type: rt.type === 'income' ? 'income' : 'expense',
              created_at: rt.created_at ?? new Date().toISOString(),
              updated_at: rt.updated_at ?? new Date().toISOString(),
              sync_status: 'synced',
            });
            pulledCount += 1;
          }
        }
      }

      const allWallets = await db.wallets.toArray();
      for (const w of allWallets) {
        await recalculateWalletBalance(w.id);
      }

      return {
        status: 'synced',
        pushedCount,
        pulledCount,
        conflictsResolvedLww,
        message: `Sync complete (${pushedCount} pushed, ${pulledCount} pulled${
          conflictsResolvedLww > 0 ? `, ${conflictsResolvedLww} LWW conflicts resolved` : ''
        }).`,
      };
    } catch (err: unknown) {
      return {
        status: 'error',
        pushedCount,
        pulledCount,
        conflictsResolvedLww,
        message: err instanceof Error ? err.message : 'Unexpected Supabase sync failure.',
      };
    }
  })().finally(() => {
    syncInFlight = null;
  });

  return syncInFlight;
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function persistPushSubscriptionRecord(
  subscriptionJson: PushSubscriptionJSON,
  activeUserId = LOCAL_USER_ID
): Promise<{ syncedToSupabase: boolean }> {
  const endpoint = subscriptionJson.endpoint ?? `local-endpoint-${makeUuid()}`;
  const now = new Date().toISOString();
  const existing = await db.pushSubscriptions.where('endpoint').equals(endpoint).first();
  const recordId = existing?.id ?? makeUuid();
  const resolvedUserId = activeUserId || LOCAL_USER_ID;

  let syncedToSupabase = false;
  const supabase = getSupabaseClient();

  if (supabase && isAppOnline()) {
    const { data: sessionData } = await supabase.auth.getSession();
    const authUid = sessionData.session?.user?.id;
    if (authUid) {
      const { error } = await supabase.from('push_subscriptions').upsert(
        {
          user_id: authUid,
          subscription_json: subscriptionJson,
          updated_at: now,
        },
        { onConflict: 'endpoint' }
      );
      if (!error) {
        syncedToSupabase = true;
      }
    }
  }

  await db.transaction('rw', db.pushSubscriptions, db.mutationQueue, async () => {
    await db.pushSubscriptions.put({
      id: recordId,
      user_id: resolvedUserId,
      endpoint,
      subscription_json: subscriptionJson,
      created_at: existing?.created_at ?? now,
      updated_at: now,
      sync_status: syncedToSupabase ? 'synced' : 'pending',
    });

    if (!syncedToSupabase) {
      await enqueueMutation(
        'push_subscriptions',
        recordId,
        'upsert',
        {
          user_id: resolvedUserId,
          subscription_json: subscriptionJson,
        },
        now
      );
    }
  });

  return { syncedToSupabase };
}

export async function subscribeToWebPush(
  vapidPublicKey?: string,
  activeUserId = LOCAL_USER_ID
): Promise<{
  ok: boolean;
  mode: 'web-push' | 'local-notifications';
  subscriptionJson: PushSubscriptionJSON | null;
  message: string;
}> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      ok: false,
      mode: 'local-notifications',
      subscriptionJson: null,
      message: 'This browser does not support the Web Notifications API.',
    };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      ok: false,
      mode: 'local-notifications',
      subscriptionJson: null,
      message: 'Notification permission was not granted. Allow notifications in browser site settings.',
    };
  }

  const customKey = (vapidPublicKey ?? '').trim();
  if (customKey) {
    saveVapidPublicKey(customKey);
  }
  const resolvedVapidKey = customKey || getSavedVapidPublicKey() || DEFAULT_DEV_VAPID_PUBLIC_KEY;

  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return {
      ok: true,
      mode: 'local-notifications',
      subscriptionJson: null,
      message: 'Notifications enabled (PushManager unavailable in this browser; local alerts active).',
    };
  }

  try {
    await registerAppServiceWorker();
    const registration = await navigator.serviceWorker.ready;
    let sub = await registration.pushManager.getSubscription();

    if (!sub) {
      sub = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(resolvedVapidKey),
      });
    }

    const subscriptionJson = sub.toJSON();
    const { syncedToSupabase } = await persistPushSubscriptionRecord(subscriptionJson, activeUserId);

    return {
      ok: true,
      mode: 'web-push',
      subscriptionJson,
      message: syncedToSupabase
        ? 'Push notifications enabled and saved to Supabase push_subscriptions.'
        : 'Push notifications enabled locally and queued for Supabase push_subscriptions sync.',
    };
  } catch (err: unknown) {
    return {
      ok: true,
      mode: 'local-notifications',
      subscriptionJson: null,
      message:
        err instanceof Error
          ? `Local notifications enabled (Push API subscription note: ${err.message})`
          : 'Local spending limit notifications enabled.',
    };
  }
}

export async function unsubscribeFromWebPush(activeUserId = LOCAL_USER_ID): Promise<string> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return 'Service Worker is not active in this browser.';
  }

  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const sub = await registration?.pushManager.getSubscription();
    const endpoint = sub?.endpoint ?? '';

    if (sub) {
      await sub.unsubscribe();
    }

    const now = new Date().toISOString();
    const stored = endpoint
      ? await db.pushSubscriptions.where('endpoint').equals(endpoint).toArray()
      : await db.pushSubscriptions.toArray();

    for (const row of stored) {
      await db.pushSubscriptions.delete(row.id);
      await enqueueMutation(
        'push_subscriptions',
        row.id,
        'delete',
        { user_id: activeUserId, endpoint: row.endpoint },
        now
      );
    }

    const supabase = getSupabaseClient();
    if (supabase && isAppOnline() && endpoint) {
      const { data: sessionData } = await supabase.auth.getSession();
      const uid = sessionData.session?.user?.id;
      if (uid) {
        await supabase.from('push_subscriptions').delete().eq('user_id', uid).eq('endpoint', endpoint);
      }
    }

    return 'Unsubscribed this device from Web Push notifications.';
  } catch (err: unknown) {
    return err instanceof Error ? err.message : 'Could not unsubscribe from Web Push.';
  }
}
