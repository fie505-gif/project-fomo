import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearAllLocalData,
  createTransaction,
  createWallet,
  db,
  deleteTransaction,
  LOCAL_USER_ID,
  updateTransaction,
} from '@/lib/db';
import { persistPushSubscriptionRecord, runSupabaseSync } from '@/lib/sync';

const mockGetSupabaseClient = vi.fn();

vi.mock('@/lib/supabase', () => ({
  getSupabaseClient: () => mockGetSupabaseClient(),
  getSupabaseConfig: () => ({ url: 'https://mock.supabase.co', anonKey: 'anon', source: 'env' }),
  saveRuntimeSupabaseConfig: vi.fn(),
}));

describe('Offline IndexedDB CRUD, Spending Alerts & Last-Write-Wins Sync', () => {
  beforeEach(async () => {
    await clearAllLocalData();
    mockGetSupabaseClient.mockReset();
    localStorage.clear();
  });

  it('recalculates wallet balance on create/update/delete and triggers 80% & 100% spending alerts', async () => {
    const wallet = await createWallet({
      name: 'Maybank MAE',
      initial_balance: 1000,
      spending_limit: 500,
    });

    expect(wallet.balance).toBe(1000);

    // 410 / 500 = 82% -> triggers warning-80
    const first = await createTransaction({
      wallet_id: wallet.id,
      amount: 410,
      category: 'Books, Tech & Lifestyle',
      tax_relief_category: 'lifestyle',
      merchant: 'MPH Bookstore',
      date: new Date().toISOString().slice(0, 10),
      type: 'expense',
    });

    expect(first.alert?.level).toBe('warning-80');
    expect((await db.wallets.get(wallet.id))?.balance).toBe(590);

    // Update to 550 -> 110% -> triggers limit-100
    const updated = await updateTransaction(first.transaction.id, {
      wallet_id: wallet.id,
      amount: 550,
      category: 'Books, Tech & Lifestyle',
      tax_relief_category: 'lifestyle',
      merchant: 'MPH Bookstore',
      date: first.transaction.date,
      type: 'expense',
    });

    expect(updated.alert?.level).toBe('limit-100');
    expect((await db.wallets.get(wallet.id))?.balance).toBe(450);

    // Delete restores wallet balance back to 1000 and coalesces mutation queue
    await deleteTransaction(first.transaction.id);
    expect((await db.wallets.get(wallet.id))?.balance).toBe(1000);

    const queue = await db.mutationQueue.toArray();
    expect(queue.some((q) => q.entity_table === 'transactions' && q.operation === 'delete')).toBe(true);
  });

  it('resolves sync conflicts via Last Write Wins (newer remote wins over older local edit, newer local pushes)', async () => {
    const authUserId = '11111111-1111-4111-8111-111111111111';
    const wallet = await createWallet(
      {
        name: 'Local Wallet Name',
        initial_balance: 500,
        spending_limit: 400,
      },
      LOCAL_USER_ID
    );

    const remoteNewerTime = new Date(Date.now() + 60_000).toISOString();
    const remoteOlderTime = new Date(Date.now() - 60_000).toISOString();

    const localTx = await createTransaction(
      {
        wallet_id: wallet.id,
        amount: 50,
        category: 'Food & Mamak',
        merchant: 'Local Newer Merchant',
        date: '2026-12-03',
        type: 'expense',
      },
      LOCAL_USER_ID
    );

    await persistPushSubscriptionRecord(
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/test-sub-1',
        keys: { p256dh: 'key-p256dh', auth: 'key-auth' },
      },
      LOCAL_USER_ID
    );

    const upsertedTables: Array<{ table: string; payload: Record<string, unknown> }> = [];

    // Mock Supabase client where wallet has a NEWER remote timestamp (remote wins)
    // and transaction has an OLDER remote timestamp (local wins and pushes).
    const makeTableBuilder = (table: string) => {
      let filterId = '';
      return {
        select: () => ({
          eq: (_col: string, val: string) => {
            filterId = val;
            return {
              maybeSingle: async () => {
                if (table === 'wallets' && filterId === wallet.id) {
                  return {
                    data: {
                      id: wallet.id,
                      user_id: authUserId,
                      name: 'Remote Newer Wallet',
                      balance: 450,
                      cover_url: null,
                      spending_limit: 400,
                      updated_at: remoteNewerTime,
                    },
                    error: null,
                  };
                }
                if (table === 'transactions' && filterId === localTx.transaction.id) {
                  return {
                    data: {
                      id: localTx.transaction.id,
                      updated_at: remoteOlderTime,
                    },
                    error: null,
                  };
                }
                return { data: null, error: null };
              },
              then: (resolve: (arg: { data: unknown[]; error: null }) => void) => {
                if (table === 'wallets') {
                  resolve({
                    data: [
                      {
                        id: wallet.id,
                        user_id: authUserId,
                        name: 'Remote Newer Wallet',
                        balance: 450,
                        cover_url: null,
                        spending_limit: 400,
                        created_at: remoteOlderTime,
                        updated_at: remoteNewerTime,
                      },
                    ],
                    error: null,
                  });
                } else if (table === 'transactions') {
                  resolve({
                    data: [],
                    error: null,
                  });
                } else {
                  resolve({ data: [], error: null });
                }
              },
            };
          },
        }),
        upsert: async (payload: Record<string, unknown>) => {
          upsertedTables.push({ table, payload });
          return { error: null };
        },
        delete: () => ({
          eq: async () => ({ error: null }),
        }),
      };
    };

    mockGetSupabaseClient.mockReturnValue({
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: authUserId, email: 'user@fomo.my' } } },
          error: null,
        }),
      },
      from: (table: string) => makeTableBuilder(table),
    });

    const result = await runSupabaseSync();

    expect(result.status).toBe('synced');
    expect(result.conflictsResolvedLww).toBe(1);
    expect(result.pushedCount).toBe(2); // localTx + push_subscriptions
    expect((await db.wallets.get(wallet.id))?.name).toBe('Remote Newer Wallet');
    expect(upsertedTables.some((u) => u.table === 'transactions')).toBe(true);
    expect(upsertedTables.some((u) => u.table === 'push_subscriptions')).toBe(true);
    expect(await db.mutationQueue.count()).toBe(0);
  });
});
