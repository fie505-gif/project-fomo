import Dexie, { type EntityTable } from 'dexie';
import { formatRM } from './format';

export const LOCAL_USER_ID = 'local-user';

export interface ProfileRecord {
  id: string;
  email: string;
  monthly_income: number;
  monthly_fixed_expenses: number;
  preferred_tax_year: number;
  created_at: string;
  updated_at: string;
}

export interface WalletRecord {
  id: string;
  user_id: string;
  name: string;
  initial_balance: number;
  balance: number;
  cover_url: string | null;
  spending_limit: number;
  created_at: string;
  updated_at: string;
  sync_status: 'synced' | 'pending';
}

export interface TransactionRecord {
  id: string;
  user_id: string;
  wallet_id: string;
  amount: number;
  category: string;
  tax_relief_category: string | null;
  receipt_url: string | null;
  merchant: string;
  note: string;
  date: string;
  type: 'income' | 'expense';
  created_at: string;
  updated_at: string;
  sync_status: 'synced' | 'pending';
}

export interface PushSubscriptionRecord {
  id: string;
  user_id: string;
  endpoint: string;
  subscription_json: PushSubscriptionJSON;
  created_at: string;
  updated_at: string;
  sync_status: 'synced' | 'pending';
}

export interface MutationQueueItem {
  queue_id?: number;
  entity_table: 'profiles' | 'wallets' | 'transactions' | 'push_subscriptions';
  entity_id: string;
  operation: 'upsert' | 'delete';
  payload: Record<string, unknown>;
  updated_at: string;
  retries: number;
  last_error: string | null;
}

export interface SpendingAlert {
  walletId: string;
  walletName: string;
  level: 'warning-80' | 'limit-100';
  monthlySpend: number;
  spendingLimit: number;
  pct: number;
  message: string;
}

class ProjectFomoDatabase extends Dexie {
  profiles!: EntityTable<ProfileRecord, 'id'>;
  wallets!: EntityTable<WalletRecord, 'id'>;
  transactions!: EntityTable<TransactionRecord, 'id'>;
  pushSubscriptions!: EntityTable<PushSubscriptionRecord, 'id'>;
  mutationQueue!: EntityTable<MutationQueueItem, 'queue_id'>;

  constructor() {
    super('project_fomo_db_v1');
    this.version(1).stores({
      profiles: 'id, email, updated_at',
      wallets: 'id, user_id, name, updated_at, sync_status',
      transactions:
        'id, user_id, wallet_id, date, type, category, tax_relief_category, updated_at, sync_status',
      mutationQueue: '++queue_id, entity_table, entity_id, operation, updated_at',
    });
    this.version(2).stores({
      profiles: 'id, email, updated_at',
      wallets: 'id, user_id, name, updated_at, sync_status',
      transactions:
        'id, user_id, wallet_id, date, type, category, tax_relief_category, updated_at, sync_status',
      pushSubscriptions: 'id, user_id, endpoint, updated_at, sync_status',
      mutationQueue: '++queue_id, entity_table, entity_id, operation, updated_at',
    });
  }
}

export const db = new ProjectFomoDatabase();

export const EXPENSE_CATEGORIES = [
  'Food & Mamak',
  'Groceries',
  'Transport & Touch n Go',
  'Utilities & Broadband',
  'Healthcare & Pharmacy',
  'Books, Tech & Lifestyle',
  'Sports & Fitness',
  'Education & Courses',
  'Childcare & Family',
  'Insurance, EPF & PRS',
  'Shopping & Household',
  'Salary & Freelance',
  'Other',
] as const;

export function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export async function enqueueMutation(
  entity_table: MutationQueueItem['entity_table'],
  entity_id: string,
  operation: MutationQueueItem['operation'],
  payload: Record<string, unknown>,
  updated_at: string
): Promise<void> {
  // Coalesce older queued mutations for the same record so Last Write Wins stays compact.
  const existing = await db.mutationQueue
    .where('entity_id')
    .equals(entity_id)
    .filter((item) => item.entity_table === entity_table)
    .toArray();

  if (existing.length > 0) {
    const ids = existing.map((e) => e.queue_id).filter((id): id is number => typeof id === 'number');
    await db.mutationQueue.bulkDelete(ids);
  }

  await db.mutationQueue.add({
    entity_table,
    entity_id,
    operation,
    payload,
    updated_at,
    retries: 0,
    last_error: null,
  });
}

export async function recalculateWalletBalance(walletId: string): Promise<WalletRecord | undefined> {
  const wallet = await db.wallets.get(walletId);
  if (!wallet) return undefined;

  const txs = await db.transactions.where('wallet_id').equals(walletId).toArray();
  const netDelta = txs.reduce((acc, tx) => {
    const amt = Number(tx.amount || 0);
    return tx.type === 'income' ? acc + amt : acc - amt;
  }, 0);

  const nextBalance = Number((Number(wallet.initial_balance || 0) + netDelta).toFixed(2));
  await db.wallets.update(walletId, { balance: nextBalance });
  return { ...wallet, balance: nextBalance };
}

export async function checkWalletSpendingLimit(
  walletId: string,
  referenceDateIso?: string
): Promise<SpendingAlert | null> {
  const wallet = await db.wallets.get(walletId);
  if (!wallet || wallet.spending_limit <= 0) return null;

  const nowIso = referenceDateIso || new Date().toISOString().slice(0, 10);
  const yearMonth = nowIso.slice(0, 7);

  const txs = await db.transactions.where('wallet_id').equals(walletId).toArray();
  const monthlySpend = txs
    .filter((tx) => tx.type === 'expense' && tx.date.startsWith(yearMonth))
    .reduce((sum, tx) => sum + Number(tx.amount || 0), 0);

  const spendPct = Math.round((monthlySpend / wallet.spending_limit) * 100);
  const lowBalanceTriggered = wallet.balance < wallet.spending_limit * 0.2;

  if (spendPct < 80 && !lowBalanceTriggered) return null;

  const pct = spendPct >= 80 ? spendPct : Math.max(80, Math.round((1 - wallet.balance / wallet.spending_limit) * 100));
  const level: SpendingAlert['level'] = spendPct >= 100 || wallet.balance <= 0 ? 'limit-100' : 'warning-80';
  const title =
    level === 'limit-100'
      ? `${wallet.name}: Spending limit reached (${pct}%)`
      : `${wallet.name}: Over 80% of limit used (${pct}%)`;
  const message = lowBalanceTriggered && spendPct < 80
    ? `Balance is ${formatRM(wallet.balance)}, below 20% of your ${formatRM(wallet.spending_limit)} limit in ${wallet.name}.`
    : `${formatRM(monthlySpend)} spent this month against ${formatRM(wallet.spending_limit)} limit in ${wallet.name}.`;

  await dispatchBrowserLimitNotification(
    title,
    message,
    `limit-${wallet.id}-${level}-${yearMonth}`,
    wallet.id
  );

  return {
    walletId: wallet.id,
    walletName: wallet.name,
    level,
    monthlySpend,
    spendingLimit: wallet.spending_limit,
    pct,
    message,
  };
}

export async function dispatchBrowserLimitNotification(
  title: string,
  body: string,
  tag: string,
  walletId?: string
): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  const url = walletId ? `/?tab=wallets&walletId=${encodeURIComponent(walletId)}` : '/?tab=wallets';

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg?.active) {
        reg.active.postMessage({
          type: 'SHOW_LIMIT_ALERT',
          title,
          body,
          tag,
          walletId: walletId ?? null,
          url,
        });
        return;
      }
    }
    new Notification(title, {
      body,
      icon: '/icons/icon-192x192.png',
      tag,
    });
  } catch {
    // Ignore notification errors in unsupported browser modes.
  }
}

export async function getOrCreateLocalProfile(activeUserId = LOCAL_USER_ID, email = ''): Promise<ProfileRecord> {
  const existing = await db.profiles.get(activeUserId);
  if (existing) return existing;

  const fallbackLocal = activeUserId !== LOCAL_USER_ID ? await db.profiles.get(LOCAL_USER_ID) : undefined;
  const now = new Date().toISOString();
  const created: ProfileRecord = {
    id: activeUserId,
    email: email || fallbackLocal?.email || '',
    monthly_income: fallbackLocal?.monthly_income ?? 0,
    monthly_fixed_expenses: fallbackLocal?.monthly_fixed_expenses ?? 0,
    preferred_tax_year: fallbackLocal?.preferred_tax_year ?? 2026,
    created_at: now,
    updated_at: now,
  };
  await db.profiles.put(created);
  return created;
}

export async function saveProfile(
  input: Partial<Pick<ProfileRecord, 'email' | 'monthly_income' | 'monthly_fixed_expenses' | 'preferred_tax_year'>>,
  activeUserId = LOCAL_USER_ID
): Promise<ProfileRecord> {
  const current = await getOrCreateLocalProfile(activeUserId, input.email);
  const updated_at = new Date().toISOString();
  const next: ProfileRecord = {
    ...current,
    email: input.email !== undefined ? input.email : current.email,
    monthly_income:
      input.monthly_income !== undefined ? Math.max(0, Number(input.monthly_income) || 0) : current.monthly_income,
    monthly_fixed_expenses:
      input.monthly_fixed_expenses !== undefined
        ? Math.max(0, Number(input.monthly_fixed_expenses) || 0)
        : current.monthly_fixed_expenses,
    preferred_tax_year: input.preferred_tax_year ?? current.preferred_tax_year,
    updated_at,
  };

  await db.transaction('rw', db.profiles, db.mutationQueue, async () => {
    await db.profiles.put(next);
    await enqueueMutation(
      'profiles',
      next.id,
      'upsert',
      {
        id: next.id,
        email: next.email,
        monthly_income: next.monthly_income,
        monthly_fixed_expenses: next.monthly_fixed_expenses,
        created_at: next.created_at,
        updated_at: next.updated_at,
      },
      updated_at
    );
  });

  return next;
}

export async function createWallet(
  input: {
    name: string;
    initial_balance: number;
    spending_limit: number;
    cover_url?: string | null;
  },
  activeUserId = LOCAL_USER_ID
): Promise<WalletRecord> {
  const now = new Date().toISOString();
  const initial = Number((Number(input.initial_balance) || 0).toFixed(2));
  const limit = Math.max(0, Number((Number(input.spending_limit) || 0).toFixed(2)));
  const wallet: WalletRecord = {
    id: makeUuid(),
    user_id: activeUserId,
    name: input.name.trim(),
    initial_balance: initial,
    balance: initial,
    cover_url: input.cover_url ?? null,
    spending_limit: limit,
    created_at: now,
    updated_at: now,
    sync_status: 'pending',
  };

  await db.transaction('rw', db.wallets, db.mutationQueue, async () => {
    await db.wallets.put(wallet);
    await enqueueMutation(
      'wallets',
      wallet.id,
      'upsert',
      {
        id: wallet.id,
        user_id: wallet.user_id,
        name: wallet.name,
        balance: wallet.balance,
        cover_url: wallet.cover_url,
        spending_limit: wallet.spending_limit,
        created_at: wallet.created_at,
        updated_at: wallet.updated_at,
      },
      now
    );
  });

  return wallet;
}

export async function updateWallet(
  walletId: string,
  input: {
    name: string;
    initial_balance: number;
    spending_limit: number;
    cover_url?: string | null;
  }
): Promise<{ wallet: WalletRecord; alert: SpendingAlert | null }> {
  const existing = await db.wallets.get(walletId);
  if (!existing) throw new Error('Wallet not found in local ledger.');

  const now = new Date().toISOString();
  const initial = Number((Number(input.initial_balance) || 0).toFixed(2));
  const limit = Math.max(0, Number((Number(input.spending_limit) || 0).toFixed(2)));

  let updatedWallet: WalletRecord = {
    ...existing,
    name: input.name.trim(),
    initial_balance: initial,
    spending_limit: limit,
    cover_url: input.cover_url !== undefined ? input.cover_url : existing.cover_url,
    updated_at: now,
    sync_status: 'pending',
  };

  await db.transaction('rw', db.wallets, db.transactions, db.mutationQueue, async () => {
    await db.wallets.put(updatedWallet);
    const recalc = await recalculateWalletBalance(walletId);
    if (recalc) updatedWallet = { ...updatedWallet, balance: recalc.balance };

    await enqueueMutation(
      'wallets',
      updatedWallet.id,
      'upsert',
      {
        id: updatedWallet.id,
        user_id: updatedWallet.user_id,
        name: updatedWallet.name,
        balance: updatedWallet.balance,
        cover_url: updatedWallet.cover_url,
        spending_limit: updatedWallet.spending_limit,
        created_at: updatedWallet.created_at,
        updated_at: updatedWallet.updated_at,
      },
      now
    );
  });

  const alert = await checkWalletSpendingLimit(walletId);
  return { wallet: updatedWallet, alert };
}

export async function deleteWallet(walletId: string): Promise<void> {
  const now = new Date().toISOString();
  await db.transaction('rw', db.wallets, db.transactions, db.mutationQueue, async () => {
    const childTxs = await db.transactions.where('wallet_id').equals(walletId).toArray();
    for (const tx of childTxs) {
      await db.transactions.delete(tx.id);
      await enqueueMutation('transactions', tx.id, 'delete', { id: tx.id }, now);
    }
    await db.wallets.delete(walletId);
    await enqueueMutation('wallets', walletId, 'delete', { id: walletId }, now);
  });
}

export async function createTransaction(
  input: {
    wallet_id: string;
    amount: number;
    category: string;
    tax_relief_category?: string | null;
    receipt_url?: string | null;
    merchant: string;
    note?: string;
    date: string;
    type: 'income' | 'expense';
  },
  activeUserId = LOCAL_USER_ID
): Promise<{ transaction: TransactionRecord; alert: SpendingAlert | null }> {
  const now = new Date().toISOString();
  const cleanAmount = Math.max(0, Number((Number(input.amount) || 0).toFixed(2)));

  const txRecord: TransactionRecord = {
    id: makeUuid(),
    user_id: activeUserId,
    wallet_id: input.wallet_id,
    amount: cleanAmount,
    category: input.category,
    tax_relief_category: input.type === 'expense' ? input.tax_relief_category || null : null,
    receipt_url: input.receipt_url || null,
    merchant: input.merchant.trim(),
    note: (input.note ?? '').trim(),
    date: input.date,
    type: input.type,
    created_at: now,
    updated_at: now,
    sync_status: 'pending',
  };

  await db.transaction('rw', db.wallets, db.transactions, db.mutationQueue, async () => {
    await db.transactions.put(txRecord);
    const updatedWallet = await recalculateWalletBalance(txRecord.wallet_id);

    await enqueueMutation(
      'transactions',
      txRecord.id,
      'upsert',
      {
        id: txRecord.id,
        user_id: txRecord.user_id,
        wallet_id: txRecord.wallet_id,
        amount: txRecord.amount,
        category: txRecord.category,
        tax_relief_category: txRecord.tax_relief_category,
        receipt_url: txRecord.receipt_url,
        merchant: txRecord.merchant,
        note: txRecord.note,
        date: txRecord.date,
        type: txRecord.type,
        created_at: txRecord.created_at,
        updated_at: txRecord.updated_at,
      },
      now
    );

    if (updatedWallet) {
      await enqueueMutation(
        'wallets',
        updatedWallet.id,
        'upsert',
        {
          id: updatedWallet.id,
          user_id: updatedWallet.user_id,
          name: updatedWallet.name,
          balance: updatedWallet.balance,
          cover_url: updatedWallet.cover_url,
          spending_limit: updatedWallet.spending_limit,
          created_at: updatedWallet.created_at,
          updated_at: now,
        },
        now
      );
    }
  });

  const alert =
    txRecord.type === 'expense'
      ? await checkWalletSpendingLimit(txRecord.wallet_id, txRecord.date)
      : null;

  return { transaction: txRecord, alert };
}

export async function updateTransaction(
  txId: string,
  input: {
    wallet_id: string;
    amount: number;
    category: string;
    tax_relief_category?: string | null;
    receipt_url?: string | null;
    merchant: string;
    note?: string;
    date: string;
    type: 'income' | 'expense';
  }
): Promise<{ transaction: TransactionRecord; alert: SpendingAlert | null }> {
  const existing = await db.transactions.get(txId);
  if (!existing) throw new Error('Transaction not found.');

  const now = new Date().toISOString();
  const previousWalletId = existing.wallet_id;
  const cleanAmount = Math.max(0, Number((Number(input.amount) || 0).toFixed(2)));

  const nextTx: TransactionRecord = {
    ...existing,
    wallet_id: input.wallet_id,
    amount: cleanAmount,
    category: input.category,
    tax_relief_category: input.type === 'expense' ? input.tax_relief_category || null : null,
    receipt_url: input.receipt_url !== undefined ? input.receipt_url : existing.receipt_url,
    merchant: input.merchant.trim(),
    note: (input.note ?? '').trim(),
    date: input.date,
    type: input.type,
    updated_at: now,
    sync_status: 'pending',
  };

  await db.transaction('rw', db.wallets, db.transactions, db.mutationQueue, async () => {
    await db.transactions.put(nextTx);

    const affectedWalletIds = new Set([previousWalletId, nextTx.wallet_id]);
    for (const wId of affectedWalletIds) {
      const recalc = await recalculateWalletBalance(wId);
      if (recalc) {
        await enqueueMutation(
          'wallets',
          recalc.id,
          'upsert',
          {
            id: recalc.id,
            user_id: recalc.user_id,
            name: recalc.name,
            balance: recalc.balance,
            cover_url: recalc.cover_url,
            spending_limit: recalc.spending_limit,
            created_at: recalc.created_at,
            updated_at: now,
          },
          now
        );
      }
    }

    await enqueueMutation(
      'transactions',
      nextTx.id,
      'upsert',
      {
        id: nextTx.id,
        user_id: nextTx.user_id,
        wallet_id: nextTx.wallet_id,
        amount: nextTx.amount,
        category: nextTx.category,
        tax_relief_category: nextTx.tax_relief_category,
        receipt_url: nextTx.receipt_url,
        merchant: nextTx.merchant,
        note: nextTx.note,
        date: nextTx.date,
        type: nextTx.type,
        created_at: nextTx.created_at,
        updated_at: nextTx.updated_at,
      },
      now
    );
  });

  const alert =
    nextTx.type === 'expense' ? await checkWalletSpendingLimit(nextTx.wallet_id, nextTx.date) : null;

  return { transaction: nextTx, alert };
}

export async function deleteTransaction(txId: string): Promise<void> {
  const existing = await db.transactions.get(txId);
  if (!existing) return;
  const now = new Date().toISOString();

  await db.transaction('rw', db.wallets, db.transactions, db.mutationQueue, async () => {
    await db.transactions.delete(txId);
    await enqueueMutation('transactions', txId, 'delete', { id: txId }, now);

    const recalc = await recalculateWalletBalance(existing.wallet_id);
    if (recalc) {
      await enqueueMutation(
        'wallets',
        recalc.id,
        'upsert',
        {
          id: recalc.id,
          user_id: recalc.user_id,
          name: recalc.name,
          balance: recalc.balance,
          cover_url: recalc.cover_url,
          spending_limit: recalc.spending_limit,
          created_at: recalc.created_at,
          updated_at: now,
        },
        now
      );
    }
  });
}

// Explicitly user-triggered sample sandbox dataset for testing LHDN relief caps, wallet limits, and calculator.
export async function loadSampleSandboxData(activeUserId = LOCAL_USER_ID): Promise<void> {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, '0');

  await saveProfile(
    {
      monthly_income: 6800,
      monthly_fixed_expenses: 3200,
      preferred_tax_year: year >= 2025 && year <= 2026 ? year : 2026,
    },
    activeUserId
  );

  const maybank = await createWallet(
    {
      name: 'Maybank MAE Account (Sample)',
      initial_balance: 4850,
      spending_limit: 2500,
    },
    activeUserId
  );

  const tng = await createWallet(
    {
      name: 'Touch n Go eWallet (Sample)',
      initial_balance: 600,
      spending_limit: 500,
    },
    activeUserId
  );

  await createTransaction(
    {
      wallet_id: maybank.id,
      amount: 1899,
      category: 'Books, Tech & Lifestyle',
      tax_relief_category: 'lifestyle',
      merchant: 'Machines Mid Valley - iPad (Sample)',
      note: 'Sample entry for LHDN Lifestyle cap check',
      date: `${year}-${month}-02`,
      type: 'expense',
    },
    activeUserId
  );

  await createTransaction(
    {
      wallet_id: maybank.id,
      amount: 139,
      category: 'Utilities & Broadband',
      tax_relief_category: 'lifestyle',
      merchant: 'TIME Fibre Home 600Mbps (Sample)',
      note: 'Sample monthly home broadband bill',
      date: `${year}-${month}-03`,
      type: 'expense',
    },
    activeUserId
  );

  await createTransaction(
    {
      wallet_id: tng.id,
      amount: 345,
      category: 'Sports & Fitness',
      tax_relief_category: 'sports',
      merchant: 'Decathlon Petaling Jaya (Sample)',
      note: 'Sample badminton racket & shuttlecocks',
      date: `${year}-${month}-03`,
      type: 'expense',
    },
    activeUserId
  );

  await createTransaction(
    {
      wallet_id: tng.id,
      amount: 82.5,
      category: 'Healthcare & Pharmacy',
      tax_relief_category: 'medical-self',
      merchant: 'Caring Pharmacy (Sample)',
      note: 'Sample flu vaccination',
      date: `${year}-${month}-03`,
      type: 'expense',
    },
    activeUserId
  );
}

export async function clearAllLocalData(): Promise<void> {
  await db.transaction(
    'rw',
    [db.profiles, db.wallets, db.transactions, db.pushSubscriptions, db.mutationQueue],
    async () => {
      await db.transactions.clear();
      await db.wallets.clear();
      await db.profiles.clear();
      await db.pushSubscriptions.clear();
      await db.mutationQueue.clear();
    }
  );
}
