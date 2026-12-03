'use client';

import React, { useEffect, useMemo, useState, startTransition } from 'react';
import {
  LOCAL_USER_ID,
  type ProfileRecord,
  saveProfile,
  type TransactionRecord,
  type WalletRecord,
} from '@/lib/db';
import { formatRM } from '@/lib/format';
import { autoTagTaxRelief } from '@/lib/tax-relief';
import { AlertTriangleIcon, CheckIcon, PlusIcon } from './Icons';

interface AffordCalculatorViewProps {
  profile: ProfileRecord | null;
  wallets: WalletRecord[];
  transactions: TransactionRecord[];
  activeUserId: string;
  taxYear: number;
  onLogEvaluatedPurchase: (prefill: { merchant: string; amount: string; walletId: string }) => void;
  onFeedback: (msg: string) => void;
}

export function AffordCalculatorView({
  profile,
  wallets,
  transactions,
  activeUserId,
  taxYear,
  onLogEvaluatedPurchase,
  onFeedback,
}: AffordCalculatorViewProps) {
  const [itemName, setItemName] = useState('');
  const [itemPrice, setItemPrice] = useState('');
  const [selectedWalletId, setSelectedWalletId] = useState('');

  const [monthlyIncome, setMonthlyIncome] = useState('');
  const [monthlyFixed, setMonthlyFixed] = useState('');
  const [savingBaseline, setSavingBaseline] = useState(false);
  const [currentYearMonth, setCurrentYearMonth] = useState('');

  useEffect(() => {
    const ym = new Date().toISOString().slice(0, 7);
    startTransition(() => {
      setCurrentYearMonth(ym);
    });
  }, []);

  useEffect(() => {
    startTransition(() => {
      if (profile) {
        setMonthlyIncome(profile.monthly_income > 0 ? String(profile.monthly_income) : '');
        setMonthlyFixed(profile.monthly_fixed_expenses > 0 ? String(profile.monthly_fixed_expenses) : '');
      }
      if (!selectedWalletId && wallets[0]) {
        setSelectedWalletId(wallets[0].id);
      }
    });
  }, [profile, wallets, selectedWalletId]);

  const selectedWallet = useMemo(
    () => wallets.find((w) => w.id === selectedWalletId) ?? wallets[0] ?? null,
    [wallets, selectedWalletId]
  );

  const currentWalletMonthSpend = useMemo(() => {
    if (!selectedWallet || !currentYearMonth) return 0;
    return transactions
      .filter(
        (tx) =>
          tx.wallet_id === selectedWallet.id &&
          tx.type === 'expense' &&
          tx.date.startsWith(currentYearMonth)
      )
      .reduce((s, tx) => s + Number(tx.amount || 0), 0);
  }, [transactions, selectedWallet, currentYearMonth]);

  const calculation = useMemo(() => {
    const income = Math.max(0, Number(monthlyIncome) || 0);
    const fixed = Math.max(0, Number(monthlyFixed) || 0);
    const price = Math.max(0, Number(itemPrice) || 0);

    const monthlySurplus = income - fixed;
    const dailyRecoveryRate = monthlySurplus / 30;
    const daysToRecover = dailyRecoveryRate > 0 && price > 0 ? price / dailyRecoveryRate : null;

    const currentBalance = selectedWallet ? Number(selectedWallet.balance || 0) : 0;
    const postPurchaseBalance = currentBalance - price;
    const balanceSharePct =
      currentBalance > 0 && price > 0 ? Math.round((price / currentBalance) * 100) : 0;

    const projectedMonthSpend = currentWalletMonthSpend + price;
    const limit = selectedWallet?.spending_limit ?? 0;
    const projectedLimitPct = limit > 0 ? Math.round((projectedMonthSpend / limit) * 100) : null;

    const potentialTaxMatch = itemName.trim() ? autoTagTaxRelief(itemName, taxYear) : null;

    return {
      income,
      fixed,
      price,
      monthlySurplus,
      dailyRecoveryRate,
      daysToRecover,
      currentBalance,
      postPurchaseBalance,
      balanceSharePct,
      limit,
      projectedMonthSpend,
      projectedLimitPct,
      potentialTaxMatch,
    };
  }, [monthlyIncome, monthlyFixed, itemPrice, selectedWallet, currentWalletMonthSpend, itemName, taxYear]);

  async function handleSaveBaseline(e: React.FormEvent) {
    e.preventDefault();
    setSavingBaseline(true);
    try {
      await saveProfile(
        {
          monthly_income: Number(monthlyIncome) || 0,
          monthly_fixed_expenses: Number(monthlyFixed) || 0,
        },
        activeUserId || LOCAL_USER_ID
      );
      onFeedback('Saved monthly income and fixed commitments to your profile.');
    } finally {
      setSavingBaseline(false);
    }
  }

  return (
    <div className="space-y-6">
      <section
        aria-labelledby="afford-heading"
        className="rounded-[16px] border border-line bg-surface p-5 sm:p-6 space-y-2"
      >
        <h1 id="afford-heading" className="text-xl sm:text-2xl font-bold tracking-tight text-ink">
          &ldquo;Can I Afford?&rdquo; Recovery Calculator
        </h1>
        <p className="text-sm text-muted max-w-2xl">
          Measures how many days of disposable income an item requires based on{' '}
          <span className="font-mono text-xs text-ink">(Monthly Income - Monthly Fixed Expenses) / 30</span>, alongside the immediate impact on your selected wallet balance and spending limit.
        </p>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: Inputs */}
        <div className="lg:col-span-7 space-y-5">
          <section
            aria-labelledby="purchase-inputs-heading"
            className="rounded-[16px] border border-line bg-surface p-5 space-y-4"
          >
            <h2 id="purchase-inputs-heading" className="text-base font-semibold text-ink">
              1. Item &amp; Wallet Selection
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="afford-price" className="block text-sm font-medium text-ink mb-1">
                  Item Price (RM)
                </label>
                <input
                  id="afford-price"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  placeholder="e.g. 499.00"
                  value={itemPrice}
                  onChange={(e) => setItemPrice(e.target.value)}
                  className="w-full min-h-11 rounded-[10px] border border-control bg-subtle px-3.5 py-2 text-base font-semibold tabular-figures text-ink"
                />
              </div>

              <div>
                <label htmlFor="afford-wallet" className="block text-sm font-medium text-ink mb-1">
                  Pay From Wallet
                </label>
                <select
                  id="afford-wallet"
                  value={selectedWallet?.id ?? ''}
                  onChange={(e) => setSelectedWalletId(e.target.value)}
                  className="w-full min-h-11 rounded-[10px] border border-control bg-surface px-3 py-2 text-sm text-ink"
                >
                  {wallets.length === 0 ? (
                    <option value="">No wallet created yet (RM 0.00)</option>
                  ) : (
                    wallets.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({formatRM(w.balance)})
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="afford-item-name" className="block text-sm font-medium text-ink mb-1">
                Item Name (Optional, checks LHDN eligibility)
              </label>
              <input
                id="afford-item-name"
                type="text"
                placeholder="e.g. Ergonomic Study Chair, Yonex Racket, iPad"
                value={itemName}
                onChange={(e) => setItemName(e.target.value)}
                className="w-full min-h-11 rounded-[10px] border border-control bg-surface px-3.5 py-2 text-sm text-ink"
              />
            </div>
          </section>

          <form
            onSubmit={handleSaveBaseline}
            aria-labelledby="baseline-inputs-heading"
            className="rounded-[16px] border border-line bg-surface p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 id="baseline-inputs-heading" className="text-base font-semibold text-ink">
                2. Monthly Cashflow Baseline
              </h2>
              <span className="text-xs text-muted">Synced with Profile</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="baseline-income" className="block text-sm font-medium text-ink mb-1">
                  Monthly Net Income (RM)
                </label>
                <input
                  id="baseline-income"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="10"
                  placeholder="e.g. 5500.00"
                  value={monthlyIncome}
                  onChange={(e) => setMonthlyIncome(e.target.value)}
                  className="w-full min-h-11 rounded-[10px] border border-control bg-surface px-3.5 py-2 text-sm tabular-figures text-ink"
                />
              </div>

              <div>
                <label htmlFor="baseline-fixed" className="block text-sm font-medium text-ink mb-1">
                  Monthly Fixed Expenses (RM)
                </label>
                <input
                  id="baseline-fixed"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="10"
                  placeholder="Rent, car, bills e.g. 2600.00"
                  value={monthlyFixed}
                  onChange={(e) => setMonthlyFixed(e.target.value)}
                  className="w-full min-h-11 rounded-[10px] border border-control bg-surface px-3.5 py-2 text-sm tabular-figures text-ink"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-line">
              <p className="text-xs text-muted">
                Daily disposable surplus:{' '}
                <strong className="tabular-figures text-ink">
                  {formatRM(calculation.dailyRecoveryRate)} / day
                </strong>{' '}
                ({formatRM(calculation.monthlySurplus)} / month)
              </p>
              <button
                type="submit"
                disabled={savingBaseline}
                className="min-h-11 px-4 rounded-[10px] border border-control bg-subtle hover:bg-canvas text-xs font-semibold text-ink"
              >
                {savingBaseline ? 'Saving...' : 'Save Baseline'}
              </button>
            </div>
          </form>
        </div>

        {/* Right Column: Focal Verdict & Wallet Impact */}
        <section
          aria-labelledby="verdict-heading"
          aria-live="polite"
          className="lg:col-span-5 rounded-[16px] border border-line bg-surface p-5 sm:p-6 space-y-5"
        >
          <h2 id="verdict-heading" className="text-base font-semibold text-ink">
            Recovery Time &amp; Wallet Impact
          </h2>

          {calculation.price <= 0 ? (
            <div className="rounded-[12px] border border-line bg-subtle p-4 text-sm text-muted">
              Enter an item price above RM 0.00 to calculate recovery days and projected wallet liquidity.
            </div>
          ) : calculation.dailyRecoveryRate <= 0 ? (
            <div className="rounded-[12px] border border-warn-border bg-warn-bg p-4 space-y-1.5 text-warn-text">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <AlertTriangleIcon size={18} />
                <span>Cannot compute recovery days yet</span>
              </div>
              <p className="text-xs">
                {calculation.income <= 0
                  ? 'Enter your Monthly Net Income in Section 2 so Project FOMO can calculate your daily disposable surplus.'
                  : 'Your monthly fixed expenses equal or exceed your monthly income (RM 0.00/day surplus). Reduce fixed commitments before taking on new discretionary spend.'}
              </p>
            </div>
          ) : (
            <div className="rounded-[12px] bg-accent-soft p-4 space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wider text-accent-soft-ink">
                Days to Recover
              </p>
              <p
                id="afford-days-output"
                className="text-3xl sm:text-4xl font-bold tabular-figures text-accent-soft-ink"
              >
                {calculation.daysToRecover!.toFixed(1)} days
              </p>
              <p className="text-xs text-accent-soft-ink">
                At {formatRM(calculation.dailyRecoveryRate)}/day disposable savings, recovering{' '}
                {formatRM(calculation.price)} takes {Math.ceil(calculation.daysToRecover!)} calendar{' '}
                {Math.ceil(calculation.daysToRecover!) === 1 ? 'day' : 'days'}.
              </p>
            </div>
          )}

          {/* Wallet Balance Impact */}
          <div className="space-y-3 pt-2 border-t border-line">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
              Impact on {selectedWallet ? selectedWallet.name : 'Wallet Balance'}
            </h3>

            <dl className="space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <dt className="text-muted">Current Wallet Balance</dt>
                <dd className="font-semibold tabular-figures text-ink">
                  {formatRM(calculation.currentBalance)}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-muted">Item Cost</dt>
                <dd className="font-semibold tabular-figures text-ink">
                  -{formatRM(calculation.price)}
                </dd>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-line">
                <dt className="font-semibold text-ink">Balance After Purchase</dt>
                <dd
                  id="afford-projected-balance"
                  className={`font-bold tabular-figures ${
                    calculation.postPurchaseBalance < 0 ? 'text-danger-text' : 'text-accent-text'
                  }`}
                >
                  {formatRM(calculation.postPurchaseBalance)}
                </dd>
              </div>
            </dl>

            {calculation.price > 0 && selectedWallet && (
              <div className="space-y-2 pt-1">
                {calculation.postPurchaseBalance < 0 ? (
                  <div className="rounded-[8px] border border-danger-border bg-danger-bg px-3 py-2 text-xs font-semibold text-danger-text flex items-center gap-2">
                    <AlertTriangleIcon size={16} />
                    <span>
                      Exceeds available funds in {selectedWallet.name} by{' '}
                      {formatRM(Math.abs(calculation.postPurchaseBalance))}.
                    </span>
                  </div>
                ) : (
                  <p className="text-xs text-muted">
                    Consumes <strong className="tabular-figures text-ink">{calculation.balanceSharePct}%</strong> of{' '}
                    {selectedWallet.name}&apos;s current balance.
                  </p>
                )}

                {calculation.projectedLimitPct !== null && (
                  <div
                    className={`rounded-[8px] px-3 py-2 text-xs font-medium border ${
                      calculation.projectedLimitPct >= 100
                        ? 'border-danger-border bg-danger-bg text-danger-text'
                        : calculation.projectedLimitPct >= 80
                        ? 'border-warn-border bg-warn-bg text-warn-text'
                        : 'border-line bg-subtle text-ink'
                    }`}
                  >
                    Monthly cap impact: brings spend to{' '}
                    <strong className="tabular-figures">{formatRM(calculation.projectedMonthSpend)}</strong> (
                    {calculation.projectedLimitPct}% of {formatRM(calculation.limit)} limit).
                  </div>
                )}
              </div>
            )}

            {calculation.potentialTaxMatch && (
              <div className="rounded-[8px] bg-accent-soft px-3 py-2 text-xs font-medium text-accent-soft-ink flex items-start gap-2">
                <CheckIcon size={15} className="mt-0.5 shrink-0" />
                <span>
                  LHDN Note: &ldquo;{itemName}&rdquo; matches [{calculation.potentialTaxMatch.code}]{' '}
                  {calculation.potentialTaxMatch.categoryName} (Cap{' '}
                  {formatRM(calculation.potentialTaxMatch.maxAmount)}).
                </span>
              </div>
            )}
          </div>

          {calculation.price > 0 && wallets.length > 0 && (
            <button
              type="button"
              onClick={() =>
                onLogEvaluatedPurchase({
                  merchant: itemName.trim() || 'Planned Purchase',
                  amount: calculation.price.toFixed(2),
                  walletId: selectedWallet?.id ?? wallets[0].id,
                })
              }
              className="w-full min-h-11 px-4 inline-flex items-center justify-center gap-2 rounded-[10px] bg-accent hover:bg-accent-hover text-accent-ink text-sm font-semibold"
            >
              <PlusIcon size={17} />
              <span>Proceed &amp; Record as Expense</span>
            </button>
          )}
        </section>
      </div>
    </div>
  );
}
