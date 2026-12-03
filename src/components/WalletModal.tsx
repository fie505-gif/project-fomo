'use client';

import React, { useEffect, useRef, useState, startTransition } from 'react';
import {
  createWallet,
  LOCAL_USER_ID,
  type SpendingAlert,
  updateWallet,
  type WalletRecord,
} from '@/lib/db';
import { compressImageToDataUrl } from '@/lib/format';
import { getSupabaseClient } from '@/lib/supabase';
import { CloseIcon } from './Icons';

interface WalletModalProps {
  open: boolean;
  editingWallet: WalletRecord | null;
  activeUserId: string;
  onClose: () => void;
  onSaved: (message: string, alert?: SpendingAlert | null) => void;
}

export function WalletModal({
  open,
  editingWallet,
  activeUserId,
  onClose,
  onSaved,
}: WalletModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [name, setName] = useState('');
  const [initialBalance, setInitialBalance] = useState('');
  const [spendingLimit, setSpendingLimit] = useState('');
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) dialog.showModal();
      startTransition(() => {
        setError(null);
        if (editingWallet) {
          setName(editingWallet.name);
          setInitialBalance(String(editingWallet.initial_balance));
          setSpendingLimit(editingWallet.spending_limit > 0 ? String(editingWallet.spending_limit) : '');
          setCoverUrl(editingWallet.cover_url);
        } else {
          setName('');
          setInitialBalance('');
          setSpendingLimit('');
          setCoverUrl(null);
        }
      });
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, editingWallet]);

  async function handleCoverUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploadingCover(true);

    try {
      const base64DataUrl = await compressImageToDataUrl(file, 900, 480, 0.8);

      // Attempt Supabase Storage upload if authenticated; fallback seamlessly to local base64 for offline resilience.
      let finalUrl = base64DataUrl;
      const supabase = getSupabaseClient();
      if (supabase && navigator.onLine) {
        const { data: sessionData } = await supabase.auth.getSession();
        const userId = sessionData.session?.user?.id;
        if (userId) {
          const ext = file.name.split('.').pop() || 'jpg';
          const path = `${userId}/cover-${Date.now()}.${ext}`;
          const { error: upErr } = await supabase.storage
            .from('wallet-covers')
            .upload(path, file, { upsert: true });
          if (!upErr) {
            const { data: pubData } = supabase.storage.from('wallet-covers').getPublicUrl(path);
            if (pubData?.publicUrl) finalUrl = pubData.publicUrl;
          }
        }
      }

      setCoverUrl(finalUrl);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not process cover image.');
    } finally {
      setUploadingCover(false);
      e.target.value = '';
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!name.trim()) {
      setError('Enter a wallet name (for example: Maybank MAE or Touch n Go eWallet).');
      return;
    }

    const parsedOpening = initialBalance === '' ? 0 : Number(initialBalance);
    if (!Number.isFinite(parsedOpening)) {
      setError('Enter a valid opening balance in RM.');
      return;
    }

    const parsedLimit = spendingLimit === '' ? 0 : Number(spendingLimit);
    if (!Number.isFinite(parsedLimit) || parsedLimit < 0) {
      setError('Monthly spending limit cannot be negative.');
      return;
    }

    setSaving(true);
    try {
      if (editingWallet) {
        const res = await updateWallet(editingWallet.id, {
          name: name.trim(),
          initial_balance: parsedOpening,
          spending_limit: parsedLimit,
          cover_url: coverUrl,
        });
        onSaved(`Updated wallet "${res.wallet.name}".`, res.alert);
      } else {
        const created = await createWallet(
          {
            name: name.trim(),
            initial_balance: parsedOpening,
            spending_limit: parsedLimit,
            cover_url: coverUrl,
          },
          activeUserId || LOCAL_USER_ID
        );
        onSaved(`Created wallet "${created.name}".`, null);
      }
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save wallet.');
    } finally {
      setSaving(false);
    }
  }

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="wallet-modal-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
      className="m-auto w-[calc(100%-1.5rem)] max-w-lg rounded-[16px] border border-line bg-surface text-ink p-0 shadow-[var(--shadow-elevated)] max-h-[90dvh] overflow-y-auto"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-surface px-5 py-4">
        <h2 id="wallet-modal-title" className="text-lg font-semibold tracking-tight">
          {editingWallet ? 'Edit Wallet Folio' : 'Create Wallet'}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close wallet dialog"
          className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-[10px] border border-control text-ink hover:bg-subtle"
        >
          <CloseIcon />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="p-5 space-y-4" noValidate>
        {error && (
          <div
            role="alert"
            className="rounded-[10px] border border-danger-border bg-danger-bg px-3.5 py-2.5 text-sm font-medium text-danger-text"
          >
            {error}
          </div>
        )}

        <div>
          <label htmlFor="wallet-name" className="block text-sm font-medium text-ink mb-1">
            Wallet Name
          </label>
          <input
            id="wallet-name"
            type="text"
            required
            placeholder="e.g. Maybank MAE, CIMB Octo, Touch n Go eWallet"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full min-h-11 rounded-[10px] border border-control bg-surface px-3.5 py-2 text-sm text-ink"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="wallet-opening-balance" className="block text-sm font-medium text-ink mb-1">
              Opening Balance (RM)
            </label>
            <input
              id="wallet-opening-balance"
              type="number"
              inputMode="decimal"
              step="0.01"
              placeholder="0.00"
              value={initialBalance}
              onChange={(e) => setInitialBalance(e.target.value)}
              className="w-full min-h-11 rounded-[10px] border border-control bg-surface px-3.5 py-2 text-sm tabular-figures text-ink"
            />
            <p className="mt-1 text-xs text-muted">
              Current balance updates automatically as you log income and expenses.
            </p>
          </div>

          <div>
            <label htmlFor="wallet-spending-limit" className="block text-sm font-medium text-ink mb-1">
              Monthly Spending Limit (RM)
            </label>
            <input
              id="wallet-spending-limit"
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              placeholder="Optional, e.g. 1500.00"
              value={spendingLimit}
              onChange={(e) => setSpendingLimit(e.target.value)}
              className="w-full min-h-11 rounded-[10px] border border-control bg-surface px-3.5 py-2 text-sm tabular-figures text-ink"
            />
            <p className="mt-1 text-xs text-muted">
              Alerts trigger at 80% warning and 100% limit reached.
            </p>
          </div>
        </div>

        <div className="rounded-[12px] border border-line bg-subtle p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-ink">Custom Wallet Cover</p>
              <p className="text-xs text-muted">
                Stored offline as compressed base64 (or Supabase Storage when signed in).
              </p>
            </div>
            <label
              htmlFor="wallet-cover-input"
              className="min-h-11 px-3.5 inline-flex items-center justify-center rounded-[10px] border border-control bg-surface hover:bg-canvas text-sm font-medium text-ink shrink-0"
            >
              {uploadingCover ? 'Processing...' : coverUrl ? 'Change Cover' : 'Upload Cover'}
              <input
                id="wallet-cover-input"
                type="file"
                accept="image/*"
                onChange={handleCoverUpload}
                className="sr-only"
              />
            </label>
          </div>

          {coverUrl && (
            <div className="relative overflow-hidden rounded-[12px] border border-line h-32">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={coverUrl}
                alt="Custom wallet cover preview"
                width={600}
                height={320}
                className="h-full w-full object-cover"
              />
              <div className="absolute inset-0 bg-[#0E1311]/75 flex items-end justify-between p-3">
                <span className="text-xs font-semibold text-[#F2F5F3]">
                  High-contrast scrim applied for legibility
                </span>
                <button
                  type="button"
                  onClick={() => setCoverUrl(null)}
                  className="min-h-9 px-3 rounded-[8px] bg-[#2C1215] border border-[#EF4444] text-xs font-semibold text-[#FCA5A5]"
                >
                  Remove Cover
                </button>
              </div>
            </div>
          )}
        </div>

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
            disabled={saving || uploadingCover}
            className="min-h-11 px-5 rounded-[10px] bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-ink text-sm font-semibold"
          >
            {saving ? 'Saving...' : editingWallet ? 'Save Wallet' : 'Create Wallet'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
