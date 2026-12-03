'use client';

import React, { useEffect, useRef, useState, startTransition } from 'react';
import {
  createTransaction,
  EXPENSE_CATEGORIES,
  LOCAL_USER_ID,
  type SpendingAlert,
  type TransactionRecord,
  type WalletRecord,
  updateTransaction,
} from '@/lib/db';
import { compressImageToDataUrl, formatRM } from '@/lib/format';
import {
  generateSampleMalaysianReceiptDataUrl,
  guessExpenseCategory,
  runClientReceiptOcr,
} from '@/lib/ocr';
import { autoTagTaxRelief, getTaxReliefCategories } from '@/lib/tax-relief';
import { CloseIcon, ScanReceiptIcon } from './Icons';

interface TransactionModalProps {
  open: boolean;
  initialMode?: 'manual' | 'ocr';
  editingTx: TransactionRecord | null;
  prefill?: {
    merchant?: string;
    amount?: string;
    walletId?: string;
  } | null;
  wallets: WalletRecord[];
  activeUserId: string;
  taxYear: number;
  onClose: () => void;
  onSaved: (message: string, alert: SpendingAlert | null) => void;
  onRequestNewWallet: () => void;
}

export function TransactionModal({
  open,
  initialMode = 'manual',
  editingTx,
  prefill,
  wallets,
  activeUserId,
  taxYear,
  onClose,
  onSaved,
  onRequestNewWallet,
}: TransactionModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [type, setType] = useState<'expense' | 'income'>('expense');
  const [merchant, setMerchant] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('');
  const [walletId, setWalletId] = useState('');
  const [category, setCategory] = useState<string>(EXPENSE_CATEGORIES[0]);
  const [categoryManualOverride, setCategoryManualOverride] = useState(false);
  const [taxReliefCategory, setTaxReliefCategory] = useState<string>('');
  const [taxManualOverride, setTaxManualOverride] = useState(false);
  const [autoMatchedKeyword, setAutoMatchedKeyword] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [receiptUrl, setReceiptUrl] = useState<string | null>(null);

  const [showOcrPanel, setShowOcrPanel] = useState(false);
  const [ocrStatus, setOcrStatus] = useState<string | null>(null);
  const [ocrPct, setOcrPct] = useState<number>(0);
  const [ocrRawText, setOcrRawText] = useState<string>('');
  const [ocrError, setOcrError] = useState<string | null>(null);

  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const reliefOptions = getTaxReliefCategories(taxYear);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) dialog.showModal();
      const todayIso = new Date().toISOString().slice(0, 10);

      startTransition(() => {
        setFormError(null);
        setOcrError(null);
        setOcrStatus(null);
        setOcrPct(0);
        setOcrRawText('');
        setShowOcrPanel(initialMode === 'ocr');

        if (editingTx) {
          setType(editingTx.type);
          setMerchant(editingTx.merchant);
          setAmount(String(editingTx.amount));
          setDate(editingTx.date);
          setWalletId(editingTx.wallet_id);
          setCategory(editingTx.category);
          setCategoryManualOverride(true);
          setTaxReliefCategory(editingTx.tax_relief_category ?? '');
          setTaxManualOverride(Boolean(editingTx.tax_relief_category));
          setAutoMatchedKeyword(null);
          setNote(editingTx.note ?? '');
          setReceiptUrl(editingTx.receipt_url);
        } else {
          setType('expense');
          const initMerchant = prefill?.merchant ?? '';
          setMerchant(initMerchant);
          setAmount(prefill?.amount ?? '');
          setDate(todayIso);
          setWalletId(prefill?.walletId || wallets[0]?.id || '');
          const match = initMerchant ? autoTagTaxRelief(initMerchant, taxYear) : null;
          setCategory(initMerchant ? guessExpenseCategory(initMerchant, match) : EXPENSE_CATEGORIES[0]);
          setCategoryManualOverride(false);
          setTaxReliefCategory(match?.categoryId ?? '');
          setTaxManualOverride(false);
          setAutoMatchedKeyword(match?.matchedKeyword ?? null);
          setNote('');
          setReceiptUrl(null);
        }
      });
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, editingTx, initialMode, prefill, wallets, taxYear]);

  function recomputeAutoTag(nextMerchant: string, nextNote: string, nextCategory: string, nextType: 'expense' | 'income') {
    if (nextType !== 'expense') {
      setTaxReliefCategory('');
      setAutoMatchedKeyword(null);
      return;
    }

    const combined = `${nextMerchant} ${nextNote} ${nextCategory}`;
    const match = autoTagTaxRelief(combined, taxYear);

    if (!categoryManualOverride && `${nextMerchant} ${nextNote}`.trim().length >= 3) {
      setCategory(guessExpenseCategory(`${nextMerchant} ${nextNote}`, match));
    }

    if (taxManualOverride) return;

    if (match) {
      setTaxReliefCategory(match.categoryId);
      setAutoMatchedKeyword(match.matchedKeyword);
    } else {
      setTaxReliefCategory('');
      setAutoMatchedKeyword(null);
    }
  }

  async function processReceiptImage(sourceFileOrDataUrl: File | string) {
    setOcrError(null);
    setOcrPct(5);
    setOcrStatus('Preparing receipt image...');

    try {
      const previewUrl =
        typeof sourceFileOrDataUrl === 'string'
          ? sourceFileOrDataUrl
          : await compressImageToDataUrl(sourceFileOrDataUrl, 1100, 1100, 0.82);

      setReceiptUrl(previewUrl);

      const parsed = await runClientReceiptOcr(
        previewUrl,
        (status, pct) => {
          setOcrStatus(status);
          setOcrPct(pct);
        },
        taxYear
      );

      setOcrRawText(parsed.rawText);
      setOcrStatus('Receipt scanned. Verify extracted fields below before saving.');

      if (parsed.merchant) setMerchant(parsed.merchant);
      if (parsed.amount !== null) setAmount(parsed.amount.toFixed(2));
      if (parsed.date) setDate(parsed.date);
      if (parsed.suggestedCategory) setCategory(parsed.suggestedCategory);

      if (parsed.autoTaxMatch) {
        setType('expense');
        setTaxReliefCategory(parsed.autoTaxMatch.categoryId);
        setAutoMatchedKeyword(parsed.autoTaxMatch.matchedKeyword);
        setTaxManualOverride(false);
      }
    } catch (err: unknown) {
      setOcrStatus(null);
      setOcrError(
        err instanceof Error
          ? `${err.message} You can complete the fields manually below.`
          : 'Receipt scan could not read text cleanly. Enter the fields manually below.'
      );
    }
  }

  async function handleReceiptFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    await processReceiptImage(file);
    e.target.value = '';
  }

  async function handleSampleReceiptScan(preset: 'mph' | 'decathlon' | 'pharmacy') {
    const todayIso = date || new Date().toISOString().slice(0, 10);
    const sampleUrl = generateSampleMalaysianReceiptDataUrl(preset, todayIso);
    if (!sampleUrl) return;
    await processReceiptImage(sampleUrl);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (!walletId) {
      setFormError('Select or create a wallet before recording a transaction.');
      return;
    }

    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setFormError('Enter a valid Ringgit amount greater than RM 0.00.');
      return;
    }

    if (!merchant.trim()) {
      setFormError('Enter a merchant or short description (for example: MPH Bookstores or Salary).');
      return;
    }

    if (!date) {
      setFormError('Select the transaction date.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        wallet_id: walletId,
        amount: parsedAmount,
        category,
        tax_relief_category: type === 'expense' && taxReliefCategory ? taxReliefCategory : null,
        receipt_url: receiptUrl,
        merchant: merchant.trim(),
        note: note.trim(),
        date,
        type,
      };

      const uid = activeUserId || LOCAL_USER_ID;
      const result = editingTx
        ? await updateTransaction(editingTx.id, payload)
        : await createTransaction(payload, uid);

      onSaved(
        editingTx
          ? `Updated ${result.transaction.merchant} (${formatRM(result.transaction.amount)}).`
          : `Recorded ${result.transaction.merchant} (${formatRM(result.transaction.amount)}).`,
        result.alert
      );
      onClose();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Could not save transaction.');
    } finally {
      setSaving(false);
    }
  }

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="tx-modal-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
      className="m-auto w-[calc(100%-1.5rem)] max-w-xl rounded-[16px] border border-line bg-surface text-ink p-0 shadow-[var(--shadow-elevated)] max-h-[90dvh] overflow-y-auto"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-surface px-5 py-4">
        <h2 id="tx-modal-title" className="text-lg font-semibold tracking-tight">
          {editingTx ? 'Edit Ledger Entry' : 'Record Transaction'}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close transaction dialog"
          className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-[10px] border border-control text-ink hover:bg-subtle"
        >
          <CloseIcon />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="p-5 space-y-4" noValidate>
        {wallets.length === 0 && (
          <div
            role="alert"
            className="rounded-[10px] border border-warn-border bg-warn-bg p-3.5 text-sm text-warn-text flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <span>You need at least one wallet to record transactions.</span>
            <button
              type="button"
              onClick={() => {
                onClose();
                onRequestNewWallet();
              }}
              className="min-h-11 px-3.5 rounded-[10px] bg-accent text-accent-ink font-semibold text-sm shrink-0"
            >
              Create Wallet First
            </button>
          </div>
        )}

        {formError && (
          <div
            role="alert"
            className="rounded-[10px] border border-danger-border bg-danger-bg px-3.5 py-2.5 text-sm font-medium text-danger-text"
          >
            {formError}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-[10px] border border-control bg-subtle p-1" role="group" aria-label="Transaction type">
            <button
              type="button"
              onClick={() => {
                setType('expense');
                recomputeAutoTag(merchant, note, category, 'expense');
              }}
              aria-pressed={type === 'expense'}
              className={`min-h-10 px-4 rounded-[8px] text-sm font-semibold transition-colors ${
                type === 'expense' ? 'bg-accent text-accent-ink' : 'text-ink hover:bg-surface'
              }`}
            >
              Expense
            </button>
            <button
              type="button"
              onClick={() => {
                setType('income');
                recomputeAutoTag(merchant, note, category, 'income');
              }}
              aria-pressed={type === 'income'}
              className={`min-h-10 px-4 rounded-[8px] text-sm font-semibold transition-colors ${
                type === 'income' ? 'bg-accent text-accent-ink' : 'text-ink hover:bg-surface'
              }`}
            >
              Income
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowOcrPanel((prev) => !prev)}
            aria-expanded={showOcrPanel}
            className="min-h-11 px-3.5 inline-flex items-center gap-2 rounded-[10px] border border-control bg-surface hover:bg-subtle text-sm font-medium text-ink"
          >
            <ScanReceiptIcon size={17} />
            <span>{showOcrPanel ? 'Hide Receipt OCR' : 'Scan Receipt (Tesseract OCR)'}</span>
          </button>
        </div>

        {showOcrPanel && (
          <section
            aria-label="Client-side receipt OCR scanner"
            className="rounded-[12px] border border-line bg-subtle p-4 space-y-3"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-ink">Client-Side Receipt OCR</h3>
                <p className="text-xs text-muted">
                  Extracts merchant, RM total, date, and LHDN category locally via Tesseract.js. Manual fields remain editable below.
                </p>
              </div>
              <label
                htmlFor="receipt-ocr-file"
                className="min-h-11 px-3.5 inline-flex items-center justify-center rounded-[10px] bg-accent text-accent-ink hover:bg-accent-hover text-sm font-semibold shrink-0"
              >
                Upload or Snap Receipt
                <input
                  id="receipt-ocr-file"
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleReceiptFileChange}
                  className="sr-only"
                />
              </label>
            </div>

            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted">
                No receipt photo handy? Run live Tesseract OCR on a generated Malaysian slip:
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleSampleReceiptScan('mph')}
                  className="min-h-10 px-3 rounded-[8px] border border-control bg-surface hover:bg-canvas text-xs font-medium text-ink"
                >
                  Test MPH Bookstore (Lifestyle)
                </button>
                <button
                  type="button"
                  onClick={() => handleSampleReceiptScan('decathlon')}
                  className="min-h-10 px-3 rounded-[8px] border border-control bg-surface hover:bg-canvas text-xs font-medium text-ink"
                >
                  Test Decathlon (Sports)
                </button>
                <button
                  type="button"
                  onClick={() => handleSampleReceiptScan('pharmacy')}
                  className="min-h-10 px-3 rounded-[8px] border border-control bg-surface hover:bg-canvas text-xs font-medium text-ink"
                >
                  Test Caring Pharmacy (Medical)
                </button>
              </div>
            </div>

            {ocrStatus && (
              <div className="space-y-1.5" aria-live="polite">
                <div className="flex items-center justify-between text-xs font-medium text-ink">
                  <span>{ocrStatus}</span>
                  <span className="tabular-figures">{ocrPct}%</span>
                </div>
                <div className="h-2 w-full rounded-[4px] bg-surface overflow-hidden border border-line">
                  <div
                    className="h-full bg-accent transition-all"
                    style={{ width: `${ocrPct}%` }}
                  />
                </div>
              </div>
            )}

            {ocrError && (
              <div className="rounded-[8px] border border-warn-border bg-warn-bg p-2.5 text-xs text-warn-text flex items-center justify-between gap-2">
                <span>{ocrError}</span>
                <button
                  type="button"
                  onClick={() => setShowOcrPanel(false)}
                  className="min-h-9 px-2.5 rounded-[6px] border border-warn-border font-semibold shrink-0"
                >
                  Manual Entry
                </button>
              </div>
            )}

            {ocrRawText && (
              <details className="text-xs">
                <summary className="font-medium text-ink py-1">View extracted OCR text</summary>
                <pre className="mt-1.5 max-h-28 overflow-y-auto rounded-[8px] border border-line bg-surface p-2.5 font-mono text-[11px] whitespace-pre-wrap text-muted">
                  {ocrRawText}
                </pre>
              </details>
            )}
          </section>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="tx-amount" className="block text-sm font-medium text-ink mb-1">
              Amount (RM)
            </label>
            <input
              id="tx-amount"
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0.01"
              required
              placeholder="0.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full min-h-11 rounded-[10px] border border-control bg-surface px-3.5 py-2 text-base tabular-figures text-ink"
            />
          </div>

          <div>
            <label htmlFor="tx-date" className="block text-sm font-medium text-ink mb-1">
              Transaction Date
            </label>
            <input
              id="tx-date"
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full min-h-11 rounded-[10px] border border-control bg-surface px-3.5 py-2 text-sm tabular-figures text-ink"
            />
          </div>
        </div>

        <div>
          <label htmlFor="tx-merchant" className="block text-sm font-medium text-ink mb-1">
            {type === 'expense' ? 'Merchant or Payee' : 'Income Source'}
          </label>
          <input
            id="tx-merchant"
            type="text"
            required
            placeholder={
              type === 'expense'
                ? 'e.g. Popular Bookstore, TIME Fibre, Nasi Kandar Pelita'
                : 'e.g. Monthly Payroll, Consulting Invoice'
            }
            value={merchant}
            onChange={(e) => {
              const val = e.target.value;
              setMerchant(val);
              recomputeAutoTag(val, note, category, type);
            }}
            className="w-full min-h-11 rounded-[10px] border border-control bg-surface px-3.5 py-2 text-sm text-ink"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="tx-wallet" className="block text-sm font-medium text-ink mb-1">
              Wallet
            </label>
            <select
              id="tx-wallet"
              required
              value={walletId}
              onChange={(e) => setWalletId(e.target.value)}
              className="w-full min-h-11 rounded-[10px] border border-control bg-surface px-3 py-2 text-sm text-ink"
            >
              {wallets.length === 0 ? (
                <option value="">No wallets available</option>
              ) : (
                wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({formatRM(w.balance)})
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label htmlFor="tx-category" className="block text-sm font-medium text-ink mb-1">
              Ledger Category
            </label>
            <select
              id="tx-category"
              value={category}
              onChange={(e) => {
                const nextCat = e.target.value;
                setCategory(nextCat);
                setCategoryManualOverride(true);
                recomputeAutoTag(merchant, note, nextCat, type);
              }}
              className="w-full min-h-11 rounded-[10px] border border-control bg-surface px-3 py-2 text-sm text-ink"
            >
              {EXPENSE_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
        </div>

        {type === 'expense' && (
          <div className="rounded-[12px] border border-line bg-subtle p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="tx-tax-relief" className="text-sm font-semibold text-ink">
                Malaysia LHDN Tax Relief Category (YA {taxYear})
              </label>
              {autoMatchedKeyword && !taxManualOverride && taxReliefCategory && (
                <span className="inline-flex items-center rounded-[6px] bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent-soft-ink">
                  Auto-tagged via keyword &ldquo;{autoMatchedKeyword}&rdquo;
                </span>
              )}
            </div>
            <select
              id="tx-tax-relief"
              value={taxReliefCategory}
              onChange={(e) => {
                setTaxReliefCategory(e.target.value);
                setTaxManualOverride(true);
              }}
              className="w-full min-h-11 rounded-[10px] border border-control bg-surface px-3 py-2 text-sm text-ink"
            >
              <option value="">Not tax-claimable (Personal spend)</option>
              {reliefOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  [{opt.code}] {opt.categoryName} (Cap {formatRM(opt.maxAmount)})
                </option>
              ))}
            </select>
            {taxManualOverride && (
              <button
                type="button"
                onClick={() => {
                  setTaxManualOverride(false);
                  const m = autoTagTaxRelief(`${merchant} ${note} ${category}`, taxYear);
                  setTaxReliefCategory(m?.categoryId ?? '');
                  setAutoMatchedKeyword(m?.matchedKeyword ?? null);
                }}
                className="text-xs font-medium text-accent-text underline"
              >
                Re-enable automatic keyword matching
              </button>
            )}
          </div>
        )}

        <div>
          <label htmlFor="tx-note" className="block text-sm font-medium text-ink mb-1">
            Notes (Optional)
          </label>
          <input
            id="tx-note"
            type="text"
            placeholder="Reference number, warranty note, or family member"
            value={note}
            onChange={(e) => {
              const val = e.target.value;
              setNote(val);
              recomputeAutoTag(merchant, val, category, type);
            }}
            className="w-full min-h-11 rounded-[10px] border border-control bg-surface px-3.5 py-2 text-sm text-ink"
          />
        </div>

        {receiptUrl && (
          <div className="flex items-center justify-between gap-3 rounded-[10px] border border-line bg-subtle p-3">
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={receiptUrl}
                alt="Attached receipt preview"
                width={56}
                height={56}
                className="h-14 w-14 rounded-[6px] object-cover border border-line bg-surface"
              />
              <div className="text-xs">
                <p className="font-semibold text-ink">Receipt attached for LHDN 7-year audit retention</p>
                <p className="text-muted">Stored offline in IndexedDB and synced with transaction</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setReceiptUrl(null)}
              className="min-h-10 px-3 rounded-[8px] border border-control text-xs font-semibold text-danger-text hover:bg-danger-bg"
            >
              Remove
            </button>
          </div>
        )}

        <div className="flex items-center justify-end gap-3 pt-2 border-t border-line">
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 px-4 rounded-[10px] border border-control bg-surface hover:bg-subtle text-sm font-medium text-ink"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || wallets.length === 0}
            className="min-h-11 px-5 rounded-[10px] bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-ink text-sm font-semibold"
          >
            {saving ? 'Saving...' : editingTx ? 'Save Changes' : 'Record Transaction'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
