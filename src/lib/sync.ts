import { db, LOCAL_USER_ID, recalculateWalletBalance } from './db';
import { getSupabaseClient } from './supabase';

const LS_SIMULATE_OFFLINE = 'fomo_simulate_offline';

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

// Reassign local-user records to the authenticated Supabase user so offline entries made before sign-in sync cleanly.
export async function claimLocalRecordsForUser(userId: string, email: string): Promise<void> {
  if (!userId || userId === LOCAL_USER_ID) return;

  await db.transaction('rw', db.profiles, db.wallets, db.transactions, db.mutationQueue, async () => {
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
  });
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
        message: 'Running in local-first IndexedDB mode. Connect Supabase in Sync Settings for cloud backup.',
      };
    }

    const { data: sessionData, error: authErr } = await supabase.auth.getSession();
    if (authErr || !sessionData.session?.user) {
      return {
        status: 'unauthenticated',
        pushedCount: 0,
        pulledCount: 0,
        conflictsResolvedLww: 0,
        message: 'Sign in under Cloud Sync to synchronize queued offline mutations with Supabase.',
      };
    }

    const user = sessionData.session.user;
    await claimLocalRecordsForUser(user.id, user.email ?? '');

    let pushedCount = 0;
    let pulledCount = 0;
    let conflictsResolvedLww = 0;

    try {
      // Order queue so parent wallets flush before child transactions.
      const tablePriority: Record<string, number> = { profiles: 1, wallets: 2, transactions: 3 };
      const queue = (await db.mutationQueue.toArray()).sort((a, b) => {
        if (a.operation === 'delete' && b.operation !== 'delete') return 1;
        if (b.operation === 'delete' && a.operation !== 'delete') return -1;
        return (tablePriority[a.entity_table] ?? 9) - (tablePriority[b.entity_table] ?? 9);
      });

      for (const item of queue) {
        try {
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
              // Remote edit is newer than our offline delete: Last Write Wins keeps remote record.
              conflictsResolvedLww += 1;
            }
            await db.mutationQueue.delete(item.queue_id!);
            continue;
          }

          // Upsert with Last-Write-Wins check against remote updated_at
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

      // Pull latest remote snapshots and reconcile using Last Write Wins.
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

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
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

export async function subscribeToWebPush(vapidPublicKey?: string): Promise<{
  ok: boolean;
  mode: 'web-push' | 'local-notifications';
  message: string;
}> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      ok: false,
      mode: 'local-notifications',
      message: 'This browser does not support system notifications.',
    };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      ok: false,
      mode: 'local-notifications',
      message: 'Notification permission was declined in browser settings.',
    };
  }

  const key = (vapidPublicKey || process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || '').trim();
  if (!key || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return {
      ok: true,
      mode: 'local-notifications',
      message: 'Local wallet limit notifications enabled. Add a VAPID key to enable server-side cron Web Push.',
    };
  }

  try {
    const registration = await navigator.serviceWorker.ready;
    const sub = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(key),
    });

    const serialized = sub.toJSON();
    const supabase = getSupabaseClient();
    if (supabase && serialized.endpoint && serialized.keys?.p256dh && serialized.keys?.auth) {
      const { data: sessionData } = await supabase.auth.getSession();
      const userId = sessionData.session?.user?.id;
      if (userId) {
        await supabase.from('push_subscriptions').upsert(
          {
            user_id: userId,
            endpoint: serialized.endpoint,
            p256dh: serialized.keys.p256dh,
            auth: serialized.keys.auth,
            user_agent: navigator.userAgent,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'endpoint' }
        );
      }
    }

    return {
      ok: true,
      mode: 'web-push',
      message: 'Subscribed to Web Push and local 80% / 100% wallet spending limit alerts.',
    };
  } catch (err: unknown) {
    return {
      ok: true,
      mode: 'local-notifications',
      message:
        err instanceof Error
          ? `Local alerts active (Web Push setup note: ${err.message})`
          : 'Local spending limit alerts active.',
    };
  }
}
