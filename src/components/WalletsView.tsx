'use client';

import React, { useEffect, useMemo, useState, startTransition } from 'react';
import {
  deleteWallet,
  dispatchBrowserLimitNotification,
  LOCAL_USER_ID,
  type TransactionRecord,
  type WalletRecord,
} from '@/lib/db';
import { formatRM } from '@/lib/format';
import { subscribeToWebPush } from '@/lib/sync';
import { AlertTriangleIcon, EditIcon, PlusIcon, TrashIcon } from './Icons';

interface WalletsViewProps {
  loading: boolean;
  wallets: WalletRecord[];
  transactions: TransactionRecord[];
  activeUserId: string;
  highlightedWalletId?: string | null;
  onCreateWallet: () => void;
  onEditWallet: (wallet: WalletRecord) => void;
  onLogForWallet: (walletId: string) => void;
  onFeedback: (msg: string) => void;
}

export function WalletsView({
  loading,
  wallets,
  transactions,
  activeUserId,
  highlightedWalletId,
  onCreateWallet,
  onEditWallet,
  onLogForWallet,
  onFeedback,
}: WalletsViewProps) {
  const [currentYearMonth, setCurrentYearMonth] = useState<string>('');
  const [notifPermission, setNotifPermission] = useState<string>('default');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    const ym = new Date().toISOString().slice(0, 7);
    const perm = typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported';
    startTransition(() => {
      setCurrentYearMonth(ym);
      setNotifPermission(perm);
    });
  }, []);

  // Scroll deep-linked wallet into view when opened from a push notification click.
  useEffect(() => {
    if (!highlightedWalletId) return;
    const el = document.getElementById(`wallet-card-${highlightedWalletId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [highlightedWalletId, wallets.length]);

  const monthlySpendByWallet = useMemo(() => {
    const map = new Map<string, number>();
    if (!currentYearMonth) return map;

    for (const tx of transactions) {
      if (tx.type === 'expense' && tx.date.startsWith(currentYearMonth)) {
        map.set(tx.wallet_id, (map.get(tx.wallet_id) ?? 0) + Number(tx.amount || 0));
      }
    }
    return map;
  }, [transactions, currentYearMonth]);

  const totalBalance = useMemo(
    () => wallets.reduce((sum, w) => sum + Number(w.balance || 0), 0),
    [wallets]
  );

  async function handleEnableNotifications() {
    const res = await subscribeToWebPush(undefined, activeUserId || LOCAL_USER_ID);
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setNotifPermission(Notification.permission);
    }
    onFeedback(res.message);
  }

  async function handleTestLimitAlert(wallet: WalletRecord, spent: number) {
    await dispatchBrowserLimitNotification(
      `${wallet.name}: Spending Limit Check`,
      `Balance is ${formatRM(wallet.balance)} and monthly spend is ${formatRM(spent)} against ${
        wallet.spending_limit > 0 ? formatRM(wallet.spending_limit) : 'no set limit'
      }.`,
      `manual-test-${wallet.id}`,
      wallet.id
    );
    onFeedback(`Triggered spending notification check for "${wallet.name}".`);
  }

  async function handleDeleteWallet(wallet: WalletRecord) {
    await deleteWallet(wallet.id);
    setConfirmDeleteId(null);
    onFeedback(`Deleted wallet "${wallet.name}" and its associated entries.`);
  }

  return (
    <div className="space-y-6">
      {/* Focal Point: Combined Liquidity & Alert Controls */}
      <section
        aria-labelledby="wallets-heading"
        className="rounded-[16px] border border-line bg-surface p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4"
      >
        <div className="space-y-1">
          <h1 id="wallets-heading" className="text-xl sm:text-2xl font-bold tracking-tight text-ink">
            Wallets &amp; Spending Limits
          </h1>
          <p className="text-sm text-muted">
            Combined liquidity: <span className="font-semibold tabular-figures text-ink">{formatRM(totalBalance)}</span>
            {currentYearMonth ? ` · Monthly limit window: ${currentYearMonth}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {notifPermission !== 'granted' && notifPermission !== 'unsupported' && (
            <button
              type="button"
              onClick={handleEnableNotifications}
              className="min-h-11 px-3.5 rounded-[10px] border border-control bg-subtle hover:bg-canvas text-sm font-medium text-ink"
            >
              Enable Notifications
            </button>
          )}
          <button
            type="button"
            id="btn-create-wallet"
            onClick={onCreateWallet}
            className="min-h-11 px-4 inline-flex items-center gap-2 rounded-[10px] bg-accent hover:bg-accent-hover text-accent-ink text-sm font-semibold"
          >
            <PlusIcon size={18} />
            <span>New Wallet</span>
          </button>
        </div>
      </section>

      {loading ? (
        <section aria-live="polite" className="rounded-[16px] border border-line bg-surface p-8 text-center">
          <p className="text-sm font-semibold text-ink">Loading wallet folios...</p>
        </section>
      ) : wallets.length === 0 ? (
        <section className="rounded-[16px] border border-line bg-surface p-6 sm:p-8 space-y-4">
          <div className="space-y-1.5 max-w-xl">
            <h2 className="text-lg font-semibold text-ink">No wallets configured yet</h2>
            <p className="text-sm text-muted">
              Create separate wallets for your bank account, eWallet (such as Touch n Go or GrabPay), and cash. Upload a custom cover image and set a monthly Ringgit spending cap to receive local and Web Push alerts when over 80% is used.
            </p>
          </div>
          <button
            type="button"
            onClick={onCreateWallet}
            className="min-h-11 px-4 rounded-[10px] bg-accent hover:bg-accent-hover text-accent-ink text-sm font-semibold"
          >
            Create First Wallet
          </button>
        </section>
      ) : (
        <section aria-label="Wallet cards" className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {wallets.map((wallet) => {
            const monthlySpend = monthlySpendByWallet.get(wallet.id) ?? 0;
            const hasLimit = wallet.spending_limit > 0;
            const rawPct = hasLimit ? (monthlySpend / wallet.spending_limit) * 100 : 0;
            const lowBalanceAlert = hasLimit && wallet.balance < wallet.spending_limit * 0.2;
            const barPct = Math.min(100, Math.round(rawPct));
            const displayPct = Math.round(rawPct);

            const isOver100 = hasLimit && (rawPct >= 100 || wallet.balance <= 0);
            const isOver80 = hasLimit && !isOver100 && (rawPct >= 80 || lowBalanceAlert);
            const isHighlighted = highlightedWalletId === wallet.id;

            return (
              <article
                key={wallet.id}
                id={`wallet-card-${wallet.id}`}
                className={`rounded-[16px] border bg-surface overflow-hidden flex flex-col justify-between transition-colors ${
                  isHighlighted ? 'border-accent ring-2 ring-accent' : 'border-line'
                }`}
              >
                {wallet.cover_url ? (
                  <div className="relative h-40 w-full border-b border-line">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={wallet.cover_url}
                      alt={`${wallet.name} cover`}
                      width={640}
                      height={320}
                      className="h-full w-full object-cover"
                    />
                    <div className="absolute inset-0 bg-[#0E1311]/78 p-5 flex flex-col justify-between">
                      <div className="flex items-start justify-between gap-2">
                        <h2 className="text-lg font-semibold text-[#F2F5F3] truncate">{wallet.name}</h2>
                        {wallet.sync_status === 'pending' && (
                          <span className="rounded-[6px] bg-[#202B27] border border-[#6E8278] px-2 py-0.5 text-[11px] font-medium text-[#F2F5F3]">
                            Local
                          </span>
                        )}
                      </div>
                      <div>
                        <p className="text-xs font-medium text-[#A8B8B0]">Available Balance</p>
                        <p className="text-2xl font-bold tabular-figures text-[#F2F5F3]">
                          {formatRM(wallet.balance)}
                        </p>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="p-5 border-b border-line bg-subtle/50 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="text-lg font-semibold text-ink truncate">{wallet.name}</h2>
                      {wallet.sync_status === 'pending' && (
                        <span className="rounded-[6px] border border-line bg-surface px-2 py-0.5 text-[11px] font-medium text-muted">
                          Local
                        </span>
                      )}
                    </div>
                    <div>
                      <p className="text-xs font-medium text-muted">Available Balance</p>
                      <p className="text-2xl font-bold tabular-figures text-ink">
                        {formatRM(wallet.balance)}
                      </p>
                    </div>
                  </div>
                )}

                <div className="p-5 space-y-4 flex-1 flex flex-col justify-between">
                  {hasLimit ? (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs font-medium">
                        <span className="text-muted">
                          Monthly Spend: <strong className="text-ink tabular-figures">{formatRM(monthlySpend)}</strong>
                        </span>
                        <span className="text-muted tabular-figures">
                          Cap: {formatRM(wallet.spending_limit)} ({displayPct}%)
                        </span>
                      </div>

                      <div
                        role="progressbar"
                        aria-label={`${wallet.name} monthly spending limit usage`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={barPct}
                        className="h-2.5 w-full rounded-[4px] bg-subtle border border-line overflow-hidden"
                      >
                        <div
                          className={`h-full transition-all ${
                            isOver100
                              ? 'bg-danger-border'
                              : isOver80
                              ? 'bg-warn-border'
                              : 'bg-accent'
                          }`}
                          style={{ width: `${barPct}%` }}
                        />
                      </div>

                      {isOver100 ? (
                        <div className="rounded-[8px] border border-danger-border bg-danger-bg px-3 py-2 text-xs font-semibold text-danger-text flex items-center gap-2">
                          <AlertTriangleIcon size={16} />
                          <span>
                            {rawPct >= 100
                              ? `Monthly spending limit exceeded by ${formatRM(monthlySpend - wallet.spending_limit)}.`
                              : 'Wallet balance depleted against spending limit.'}
                          </span>
                        </div>
                      ) : isOver80 ? (
                        <div className="rounded-[8px] border border-warn-border bg-warn-bg px-3 py-2 text-xs font-semibold text-warn-text flex items-center gap-2">
                          <AlertTriangleIcon size={16} />
                          <span>
                            {lowBalanceAlert && rawPct < 80
                              ? `Balance (${formatRM(wallet.balance)}) is below 20% of ${formatRM(wallet.spending_limit)} limit.`
                              : `Over 80% threshold (${formatRM(wallet.spending_limit - monthlySpend)} remaining).`}
                          </span>
                        </div>
                      ) : (
                        <p className="text-xs text-muted">
                          Within monthly limit ({formatRM(wallet.spending_limit - monthlySpend)} remaining).
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-muted">
                      Monthly spend: <strong className="tabular-figures text-ink">{formatRM(monthlySpend)}</strong> · No monthly spending cap set.
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-line">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onLogForWallet(wallet.id)}
                        className="min-h-11 px-3.5 rounded-[10px] bg-accent hover:bg-accent-hover text-accent-ink text-xs font-semibold"
                      >
                        Log Spend
                      </button>
                      {notifPermission === 'granted' && hasLimit && (
                        <button
                          type="button"
                          onClick={() => handleTestLimitAlert(wallet, monthlySpend)}
                          className="min-h-11 px-3 rounded-[10px] border border-control bg-surface hover:bg-subtle text-xs font-medium text-ink"
                        >
                          Test Alert
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onEditWallet(wallet)}
                        aria-label={`Edit wallet ${wallet.name}`}
                        className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-[10px] border border-control bg-surface hover:bg-subtle text-ink"
                      >
                        <EditIcon />
                      </button>

                      {confirmDeleteId === wallet.id ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleDeleteWallet(wallet)}
                            className="min-h-11 px-3 rounded-[10px] bg-danger-bg border border-danger-border text-xs font-semibold text-danger-text"
                          >
                            Confirm Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-11 px-2.5 rounded-[10px] border border-control text-xs font-medium text-ink"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(wallet.id)}
                          aria-label={`Delete wallet ${wallet.name}`}
                          className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-[10px] border border-control bg-surface hover:bg-danger-bg text-danger-text"
                        >
                          <TrashIcon />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
}
