'use client';

import React, { useMemo, useRef, useState } from 'react';
import { deleteTransaction, type TransactionRecord, type WalletRecord } from '@/lib/db';
import { formatIsoDateReadable, formatRM } from '@/lib/format';
import { getReliefCategoryById } from '@/lib/tax-relief';
import { CloseIcon, EditIcon, PlusIcon, ScanReceiptIcon, TrashIcon } from './Icons';

interface LedgerViewProps {
  loading: boolean;
  loadError: string | null;
  transactions: TransactionRecord[];
  wallets: WalletRecord[];
  taxYear: number;
  onAddManual: () => void;
  onScanReceipt: () => void;
  onEditTransaction: (tx: TransactionRecord) => void;
  onCreateWallet: () => void;
  onLoadSampleData: () => Promise<void>;
  onFeedback: (msg: string) => void;
}

export function LedgerView({
  loading,
  loadError,
  transactions,
  wallets,
  taxYear,
  onAddManual,
  onScanReceipt,
  onEditTransaction,
  onCreateWallet,
  onLoadSampleData,
  onFeedback,
}: LedgerViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState<'all' | 'expense' | 'income' | 'tax'>('all');
  const [filterWalletId, setFilterWalletId] = useState<string>('all');
  const [previewReceipt, setPreviewReceipt] = useState<{ merchant: string; url: string } | null>(null);
  const [loadingSample, setLoadingSample] = useState(false);

  const previewDialogRef = useRef<HTMLDialogElement>(null);

  const walletMap = useMemo(() => {
    const map = new Map<string, WalletRecord>();
    for (const w of wallets) map.set(w.id, w);
    return map;
  }, [wallets]);

  const summary = useMemo(() => {
    let totalExpenses = 0;
    let totalIncome = 0;
    let taxTaggedSpend = 0;

    for (const tx of transactions) {
      const amt = Number(tx.amount || 0);
      if (tx.type === 'expense') {
        totalExpenses += amt;
        if (tx.tax_relief_category) taxTaggedSpend += amt;
      } else {
        totalIncome += amt;
      }
    }

    const totalWalletBalance = wallets.reduce((s, w) => s + Number(w.balance || 0), 0);
    return {
      totalWalletBalance,
      totalExpenses,
      totalIncome,
      taxTaggedSpend,
    };
  }, [transactions, wallets]);

  const filteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...transactions]
      .filter((tx) => {
        if (filterWalletId !== 'all' && tx.wallet_id !== filterWalletId) return false;
        if (filterType === 'expense' && tx.type !== 'expense') return false;
        if (filterType === 'income' && tx.type !== 'income') return false;
        if (filterType === 'tax' && !tx.tax_relief_category) return false;
        if (q) {
          const hay = `${tx.merchant} ${tx.category} ${tx.note} ${tx.tax_relief_category ?? ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const dateCmp = b.date.localeCompare(a.date);
        if (dateCmp !== 0) return dateCmp;
        return b.updated_at.localeCompare(a.updated_at);
      });
  }, [transactions, filterWalletId, filterType, searchQuery]);

  const groupedByDate = useMemo(() => {
    const groups: Array<{ date: string; items: TransactionRecord[] }> = [];
    for (const tx of filteredTransactions) {
      const last = groups[groups.length - 1];
      if (last && last.date === tx.date) {
        last.items.push(tx);
      } else {
        groups.push({ date: tx.date, items: [tx] });
      }
    }
    return groups;
  }, [filteredTransactions]);

  async function handleDelete(tx: TransactionRecord) {
    await deleteTransaction(tx.id);
    onFeedback(`Deleted "${tx.merchant}" (${formatRM(tx.amount)}).`);
  }

  function openReceiptPreview(merchant: string, url: string) {
    setPreviewReceipt({ merchant, url });
    requestAnimationFrame(() => {
      previewDialogRef.current?.showModal();
    });
  }

  function closeReceiptPreview() {
    previewDialogRef.current?.close();
    setPreviewReceipt(null);
  }

  return (
    <div className="space-y-6">
      {/* Focal Point: Editorial Ledger Summary Folio */}
      <section
        aria-labelledby="ledger-heading"
        className="rounded-[16px] border border-line bg-surface p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 id="ledger-heading" className="text-xl sm:text-2xl font-bold tracking-tight text-ink">
              Personal Expense Ledger
            </h1>
            <p className="text-sm text-muted">
              Combined balance across {wallets.length} {wallets.length === 1 ? 'wallet' : 'wallets'}
            </p>
            <p className="text-3xl sm:text-4xl font-semibold tabular-figures text-ink pt-1">
              {formatRM(summary.totalWalletBalance)}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              id="btn-scan-receipt-hero"
              onClick={onScanReceipt}
              className="min-h-11 px-4 inline-flex items-center gap-2 rounded-[10px] border border-control bg-subtle hover:bg-canvas text-sm font-semibold text-ink"
            >
              <ScanReceiptIcon size={18} />
              <span>Scan Receipt</span>
            </button>
            <button
              type="button"
              id="btn-record-entry-hero"
              onClick={onAddManual}
              className="min-h-11 px-4 inline-flex items-center gap-2 rounded-[10px] bg-accent hover:bg-accent-hover text-accent-ink text-sm font-semibold"
            >
              <PlusIcon size={18} />
              <span>Record Entry</span>
            </button>
          </div>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 border-t border-line">
          <div className="rounded-[10px] bg-subtle px-3.5 py-2.5">
            <dt className="text-xs font-medium text-muted">Total Logged Expenses</dt>
            <dd className="text-base sm:text-lg font-semibold tabular-figures text-ink mt-0.5">
              {formatRM(summary.totalExpenses)}
            </dd>
          </div>
          <div className="rounded-[10px] bg-subtle px-3.5 py-2.5">
            <dt className="text-xs font-medium text-muted">Total Logged Income</dt>
            <dd className="text-base sm:text-lg font-semibold tabular-figures text-accent-text mt-0.5">
              {formatRM(summary.totalIncome)}
            </dd>
          </div>
          <div className="rounded-[10px] bg-accent-soft px-3.5 py-2.5">
            <dt className="text-xs font-medium text-accent-soft-ink">LHDN Tax-Tagged Spend</dt>
            <dd className="text-base sm:text-lg font-semibold tabular-figures text-accent-soft-ink mt-0.5">
              {formatRM(summary.taxTaggedSpend)}
            </dd>
          </div>
        </dl>
      </section>

      {/* Search & Filters */}
      <section aria-label="Filter transactions" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
        <div className="lg:col-span-5">
          <label htmlFor="ledger-search" className="block text-xs font-semibold text-muted mb-1">
            Search Merchant, Category, or Note
          </label>
          <input
            id="ledger-search"
            type="search"
            placeholder="Search e.g. MPH, Fibre, Pharmacy..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full min-h-11 rounded-[10px] border border-control bg-surface px-3.5 py-2 text-sm text-ink"
          />
        </div>

        <div className="lg:col-span-4">
          <label htmlFor="ledger-wallet-filter" className="block text-xs font-semibold text-muted mb-1">
            Filter by Wallet
          </label>
          <select
            id="ledger-wallet-filter"
            value={filterWalletId}
            onChange={(e) => setFilterWalletId(e.target.value)}
            className="w-full min-h-11 rounded-[10px] border border-control bg-surface px-3 py-2 text-sm text-ink"
          >
            <option value="all">All Wallets</option>
            {wallets.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </div>

        <div className="sm:col-span-2 lg:col-span-3">
          <label htmlFor="ledger-type-filter" className="block text-xs font-semibold text-muted mb-1">
            Entry Type
          </label>
          <select
            id="ledger-type-filter"
            value={filterType}
            onChange={(e) => setFilterType(e.target.value as 'all' | 'expense' | 'income' | 'tax')}
            className="w-full min-h-11 rounded-[10px] border border-control bg-surface px-3 py-2 text-sm text-ink"
          >
            <option value="all">All Entries</option>
            <option value="expense">Expenses Only</option>
            <option value="income">Income Only</option>
            <option value="tax">LHDN Tax-Claimable Only</option>
          </select>
        </div>
      </section>

      {/* Loading, Error, Empty, and Populated Ledger States */}
      {loading ? (
        <section
          aria-live="polite"
          className="rounded-[16px] border border-line bg-surface p-8 text-center space-y-2"
        >
          <p className="text-sm font-semibold text-ink">Opening local IndexedDB ledger...</p>
          <p className="text-xs text-muted">Reading wallets and transactions stored on this device.</p>
        </section>
      ) : loadError ? (
        <section
          role="alert"
          className="rounded-[16px] border border-danger-border bg-danger-bg p-6 space-y-2"
        >
          <h2 className="text-base font-semibold text-danger-text">Local database could not open</h2>
          <p className="text-sm text-danger-text">{loadError}</p>
          <p className="text-xs text-danger-text">
            Check that IndexedDB storage is allowed in your browser privacy settings and reload the page.
          </p>
        </section>
      ) : transactions.length === 0 ? (
        <section className="rounded-[16px] border border-line bg-surface p-6 sm:p-8 space-y-4">
          <div className="space-y-1.5 max-w-xl">
            <h2 className="text-lg font-semibold text-ink">Your ledger has no transactions yet</h2>
            <p className="text-sm text-muted">
              {wallets.length === 0
                ? 'Start by creating a wallet (such as your primary bank account or eWallet), or load labeled sample Malaysian data to test LHDN tax auto-tagging and spending limits.'
                : 'Record your first expense manually or scan a Malaysian receipt using client-side Tesseract OCR.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {wallets.length === 0 ? (
              <button
                type="button"
                onClick={onCreateWallet}
                className="min-h-11 px-4 rounded-[10px] bg-accent hover:bg-accent-hover text-accent-ink text-sm font-semibold"
              >
                Create First Wallet
              </button>
            ) : (
              <button
                type="button"
                onClick={onAddManual}
                className="min-h-11 px-4 rounded-[10px] bg-accent hover:bg-accent-hover text-accent-ink text-sm font-semibold"
              >
                Record First Transaction
              </button>
            )}
            <button
              type="button"
              disabled={loadingSample}
              onClick={async () => {
                setLoadingSample(true);
                try {
                  await onLoadSampleData();
                } finally {
                  setLoadingSample(false);
                }
              }}
              className="min-h-11 px-4 rounded-[10px] border border-control bg-subtle hover:bg-canvas text-sm font-medium text-ink"
            >
              {loadingSample ? 'Loading Sample Data...' : 'Load Sample Malaysian Data'}
            </button>
          </div>
        </section>
      ) : filteredTransactions.length === 0 ? (
        <section className="rounded-[16px] border border-line bg-surface p-6 space-y-3">
          <h2 className="text-base font-semibold text-ink">No matching transactions</h2>
          <p className="text-sm text-muted">
            None of your {transactions.length} recorded entries match the current search or filter criteria.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setFilterType('all');
              setFilterWalletId('all');
            }}
            className="min-h-11 px-4 rounded-[10px] border border-control bg-subtle hover:bg-canvas text-sm font-medium text-ink"
          >
            Reset Filters
          </button>
        </section>
      ) : (
        <section aria-label="Transaction history" className="space-y-4">
          {groupedByDate.map((group) => (
            <div key={group.date} className="rounded-[16px] border border-line bg-surface overflow-hidden">
              <div className="flex items-center justify-between border-b border-line bg-subtle px-4 py-2.5">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
                  <time dateTime={group.date}>{formatIsoDateReadable(group.date)}</time>
                </h2>
                <span className="text-xs font-medium tabular-figures text-muted">
                  {group.items.length} {group.items.length === 1 ? 'entry' : 'entries'}
                </span>
              </div>

              <ul className="divide-y divide-line">
                {group.items.map((tx) => {
                  const wallet = walletMap.get(tx.wallet_id);
                  const relief = getReliefCategoryById(taxYear, tx.tax_relief_category);

                  return (
                    <li
                      key={tx.id}
                      className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-subtle/50 transition-colors"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-sm sm:text-base text-ink break-words">
                            {tx.merchant}
                          </span>
                          {tx.sync_status === 'pending' && (
                            <span className="rounded-[6px] border border-line bg-subtle px-2 py-0.5 text-[11px] font-medium text-muted">
                              Queued local
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted">
                          <span>{wallet?.name ?? 'Deleted wallet'}</span>
                          <span aria-hidden="true">&middot;</span>
                          <span>{tx.category}</span>
                          {tx.note && (
                            <>
                              <span aria-hidden="true">&middot;</span>
                              <span>{tx.note}</span>
                            </>
                          )}
                        </div>

                        {(relief || tx.receipt_url) && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {relief && (
                              <span className="inline-flex items-center rounded-[6px] bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent-soft-ink">
                                LHDN {relief.code}: {relief.categoryName}
                              </span>
                            )}
                            {tx.receipt_url && (
                              <button
                                type="button"
                                onClick={() => openReceiptPreview(tx.merchant, tx.receipt_url!)}
                                className="min-h-8 px-2.5 rounded-[6px] border border-control bg-surface hover:bg-subtle text-xs font-medium text-ink"
                              >
                                View Receipt
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-line">
                        <span
                          className={`text-base sm:text-lg font-semibold tabular-figures ${
                            tx.type === 'income' ? 'text-accent-text' : 'text-ink'
                          }`}
                        >
                          {tx.type === 'income' ? '+' : '-'}
                          {formatRM(tx.amount)}
                        </span>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onEditTransaction(tx)}
                            aria-label={`Edit ${tx.merchant}`}
                            className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-[10px] border border-control bg-surface hover:bg-subtle text-ink"
                          >
                            <EditIcon />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(tx)}
                            aria-label={`Delete ${tx.merchant}`}
                            className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-[10px] border border-control bg-surface hover:bg-danger-bg text-danger-text"
                          >
                            <TrashIcon />
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </section>
      )}

      {/* Receipt Image Lightbox Dialog */}
      <dialog
        ref={previewDialogRef}
        aria-label="Saved receipt image"
        onClose={() => setPreviewReceipt(null)}
        onClick={(e) => {
          if (e.target === previewDialogRef.current) closeReceiptPreview();
        }}
        className="m-auto w-[calc(100%-1.5rem)] max-w-md rounded-[16px] border border-line bg-surface text-ink p-0 shadow-[var(--shadow-elevated)]"
      >
        {previewReceipt && (
          <div className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-ink truncate">{previewReceipt.merchant}</h3>
              <button
                type="button"
                onClick={closeReceiptPreview}
                aria-label="Close receipt preview"
                className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-[10px] border border-control text-ink"
              >
                <CloseIcon />
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewReceipt.url}
              alt={`Receipt for ${previewReceipt.merchant}`}
              width={560}
              height={560}
              className="w-full max-h-[68dvh] object-contain rounded-[10px] border border-line bg-subtle"
            />
          </div>
        )}
      </dialog>
    </div>
  );
}
