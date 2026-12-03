'use client';

import React, { useCallback, useEffect, useState, startTransition } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  db,
  getOrCreateLocalProfile,
  loadSampleSandboxData,
  LOCAL_USER_ID,
  saveProfile,
  type SpendingAlert,
  type TransactionRecord,
  type WalletRecord,
} from '@/lib/db';
import { getSupabaseClient } from '@/lib/supabase';
import { isAppOnline, registerAppServiceWorker, runSupabaseSync } from '@/lib/sync';
import { getDefaultTaxYear } from '@/lib/tax-relief';
import { AffordCalculatorView } from './AffordCalculatorView';
import { type AppTab, BottomNav } from './BottomNav';
import { AlertTriangleIcon, CloseIcon, MonogramSeal, PlusIcon } from './Icons';
import { LedgerView } from './LedgerView';
import { SyncSettingsView } from './SyncSettingsView';
import { TaxReliefView } from './TaxReliefView';
import { ThemeToggle } from './ThemeToggle';
import { TransactionModal } from './TransactionModal';
import { WalletModal } from './WalletModal';
import { WalletsView } from './WalletsView';

export function FomoApp() {
  const [activeTab, setActiveTab] = useState<AppTab>('ledger');
  const [highlightedWalletId, setHighlightedWalletId] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const [activeUserId, setActiveUserId] = useState<string>(LOCAL_USER_ID);
  const [userEmail, setUserEmail] = useState<string>('');
  const [dbError, setDbError] = useState<string | null>(null);

  const [txModalOpen, setTxModalOpen] = useState(false);
  const [txModalMode, setTxModalMode] = useState<'manual' | 'ocr'>('manual');
  const [editingTx, setEditingTx] = useState<TransactionRecord | null>(null);
  const [txPrefill, setTxPrefill] = useState<{
    merchant?: string;
    amount?: string;
    walletId?: string;
  } | null>(null);

  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const [editingWallet, setEditingWallet] = useState<WalletRecord | null>(null);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [spendingAlert, setSpendingAlert] = useState<SpendingAlert | null>(null);

  const liveSnapshot = useLiveQuery(async () => {
    try {
      const [wallets, transactions, profiles, pushSubscriptions, queueItems] = await Promise.all([
        db.wallets.toArray(),
        db.transactions.toArray(),
        db.profiles.toArray(),
        db.pushSubscriptions.toArray(),
        db.mutationQueue.toArray(),
      ]);
      const currentProfile =
        profiles.find((p) => p.id === activeUserId) ??
        profiles.find((p) => p.id === LOCAL_USER_ID) ??
        null;

      return {
        ready: true,
        wallets,
        transactions,
        profile: currentProfile,
        pushSubscriptions,
        queueItems,
      };
    } catch (err: unknown) {
      setDbError(err instanceof Error ? err.message : 'IndexedDB read error');
      return {
        ready: true,
        wallets: [],
        transactions: [],
        profile: null,
        pushSubscriptions: [],
        queueItems: [],
      };
    }
  }, [activeUserId]);

  const showFeedback = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 4800);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  const applyDeepLinkParams = useCallback((search: string) => {
    const params = new URLSearchParams(search);
    const tabParam = params.get('tab') as AppTab | null;
    const wId = params.get('walletId');
    startTransition(() => {
      if (tabParam && ['ledger', 'wallets', 'tax', 'afford', 'sync'].includes(tabParam)) {
        setActiveTab(tabParam);
      } else if (wId) {
        setActiveTab('wallets');
      }
      if (wId) {
        setHighlightedWalletId(wId);
      }
    });
  }, []);

  // Register /service-worker.js, handle notificationclick deep links, and initialize auth + connectivity listeners.
  useEffect(() => {
    startTransition(() => {
      setOnline(isAppOnline());
    });
    applyDeepLinkParams(window.location.search);

    getOrCreateLocalProfile(LOCAL_USER_ID).catch(() => {});
    registerAppServiceWorker().catch(() => {});

    const onServiceWorkerMessage = (event: MessageEvent) => {
      if (event.data?.type === 'NAVIGATE_TO_URL' && typeof event.data.url === 'string') {
        const parsed = new URL(event.data.url, window.location.origin);
        applyDeepLinkParams(parsed.search);
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onServiceWorkerMessage);
    }

    const supabase = getSupabaseClient();
    let unsubscribeAuth: (() => void) | undefined;
    if (supabase) {
      supabase.auth.getSession().then(({ data }) => {
        const user = data.session?.user;
        if (user) {
          startTransition(() => {
            setActiveUserId(user.id);
            setUserEmail(user.email ?? '');
          });
          if (isAppOnline()) {
            runSupabaseSync().catch(() => {});
          }
        }
      });

      const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
        const user = session?.user;
        startTransition(() => {
          setActiveUserId(user?.id ?? LOCAL_USER_ID);
          setUserEmail(user?.email ?? '');
        });
      });
      unsubscribeAuth = () => listener.subscription.unsubscribe();
    }

    const handleConnectivity = () => {
      const nextOnline = isAppOnline();
      setOnline(nextOnline);
      if (nextOnline) {
        runSupabaseSync().then((res) => {
          if (res.status === 'synced' && (res.pushedCount > 0 || res.pulledCount > 0)) {
            showFeedback(res.message);
          }
        });
      }
    };

    window.addEventListener('online', handleConnectivity);
    window.addEventListener('offline', handleConnectivity);
    window.addEventListener('fomo-connectivity-change', handleConnectivity);

    return () => {
      window.removeEventListener('online', handleConnectivity);
      window.removeEventListener('offline', handleConnectivity);
      window.removeEventListener('fomo-connectivity-change', handleConnectivity);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onServiceWorkerMessage);
      }
      unsubscribeAuth?.();
    };
  }, [applyDeepLinkParams, showFeedback]);

  const isLoading = !liveSnapshot?.ready;
  const wallets = liveSnapshot?.wallets ?? [];
  const transactions = liveSnapshot?.transactions ?? [];
  const profile = liveSnapshot?.profile ?? null;
  const pushSubscriptions = liveSnapshot?.pushSubscriptions ?? [];
  const queueItems = liveSnapshot?.queueItems ?? [];
  const taxYear = profile?.preferred_tax_year ?? getDefaultTaxYear();

  function triggerBackgroundSyncIfOnline() {
    if (isAppOnline() && activeUserId !== LOCAL_USER_ID) {
      runSupabaseSync().catch(() => {});
    }
  }

  return (
    <>
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      {/* Compact Sticky App Header */}
      <header className="sticky top-0 z-20 border-b border-line bg-canvas/95 backdrop-blur-sm">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <MonogramSeal size={36} />
            <div className="min-w-0">
              <p className="text-sm sm:text-base font-bold tracking-tight text-ink leading-tight truncate">
                Project FOMO
              </p>
              <div className="flex items-center gap-2 text-xs text-muted">
                <span>{online ? 'Online' : 'Offline Mode'}</span>
                {queueItems.length > 0 && (
                  <>
                    <span aria-hidden="true">&middot;</span>
                    <span className="tabular-figures font-medium text-ink">
                      {queueItems.length} queued
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              id="header-quick-add-btn"
              aria-label="Add Expense"
              onClick={() => {
                setEditingTx(null);
                setTxPrefill(null);
                setTxModalMode('manual');
                setTxModalOpen(true);
              }}
              className="min-h-11 px-3.5 inline-flex items-center gap-1.5 rounded-[10px] bg-accent hover:bg-accent-hover text-accent-ink text-sm font-semibold"
            >
              <PlusIcon size={17} />
              <span className="sm:hidden">Add</span>
              <span className="hidden sm:inline">Add Expense</span>
            </button>
            <ThemeToggle />
          </div>
        </div>

        {/* Connectivity Banner when offline */}
        {!online && (
          <div
            role="status"
            className="border-t border-warn-border bg-warn-bg px-4 py-2 text-center text-xs font-semibold text-warn-text"
          >
            Offline mode active: changes save immediately to local IndexedDB and queue for Last-Write-Wins sync once reconnected.
          </div>
        )}
      </header>

      {/* Main Content Area with reserved scroll space above BottomNav */}
      <main
        id="main-content"
        tabIndex={-1}
        className="flex-1 mx-auto w-full max-w-5xl px-4 sm:px-6 pt-5 pb-36 sm:pb-40 space-y-4"
      >
        {/* Spending Limit Alert Banner */}
        {spendingAlert && (
          <div
            role="alert"
            aria-live="assertive"
            className={`rounded-[12px] border px-4 py-3 flex items-start justify-between gap-3 ${
              spendingAlert.level === 'limit-100'
                ? 'border-danger-border bg-danger-bg text-danger-text'
                : 'border-warn-border bg-warn-bg text-warn-text'
            }`}
          >
            <div className="flex items-start gap-2.5 text-sm">
              <AlertTriangleIcon size={19} className="mt-0.5 shrink-0" />
              <div>
                <p className="font-semibold">
                  {spendingAlert.level === 'limit-100'
                    ? `Spending Limit Reached (${spendingAlert.pct}%)`
                    : `80% Wallet Spending Threshold Alert (${spendingAlert.pct}%)`}
                </p>
                <p className="text-xs mt-0.5">{spendingAlert.message}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSpendingAlert(null)}
              aria-label="Dismiss spending alert"
              className="min-h-10 min-w-10 inline-flex items-center justify-center rounded-[8px] border border-current/40"
            >
              <CloseIcon size={16} />
            </button>
          </div>
        )}

        {/* Polite Status Toast */}
        <div aria-live="polite" aria-atomic="true">
          {toastMessage && (
            <div className="rounded-[12px] border border-line bg-surface px-4 py-3 text-sm font-medium text-ink flex items-center justify-between gap-3">
              <span>{toastMessage}</span>
              <button
                type="button"
                onClick={() => setToastMessage(null)}
                aria-label="Dismiss notification"
                className="min-h-9 min-w-9 inline-flex items-center justify-center rounded-[8px] border border-control text-muted hover:text-ink"
              >
                <CloseIcon size={15} />
              </button>
            </div>
          )}
        </div>

        {activeTab === 'ledger' && (
          <LedgerView
            loading={isLoading}
            loadError={dbError}
            transactions={transactions}
            wallets={wallets}
            taxYear={taxYear}
            onAddManual={() => {
              setEditingTx(null);
              setTxPrefill(null);
              setTxModalMode('manual');
              setTxModalOpen(true);
            }}
            onScanReceipt={() => {
              setEditingTx(null);
              setTxPrefill(null);
              setTxModalMode('ocr');
              setTxModalOpen(true);
            }}
            onEditTransaction={(tx) => {
              setEditingTx(tx);
              setTxPrefill(null);
              setTxModalMode('manual');
              setTxModalOpen(true);
            }}
            onCreateWallet={() => {
              setEditingWallet(null);
              setWalletModalOpen(true);
            }}
            onLoadSampleData={async () => {
              await loadSampleSandboxData(activeUserId || LOCAL_USER_ID);
              showFeedback('Loaded labeled Malaysian sample wallets and tax-tagged entries.');
              triggerBackgroundSyncIfOnline();
            }}
            onFeedback={(msg) => {
              showFeedback(msg);
              triggerBackgroundSyncIfOnline();
            }}
          />
        )}

        {activeTab === 'wallets' && (
          <WalletsView
            loading={isLoading}
            wallets={wallets}
            transactions={transactions}
            activeUserId={activeUserId}
            highlightedWalletId={highlightedWalletId}
            onCreateWallet={() => {
              setEditingWallet(null);
              setWalletModalOpen(true);
            }}
            onEditWallet={(wallet) => {
              setEditingWallet(wallet);
              setWalletModalOpen(true);
            }}
            onLogForWallet={(wId) => {
              setEditingTx(null);
              setTxPrefill({ walletId: wId });
              setTxModalMode('manual');
              setTxModalOpen(true);
            }}
            onFeedback={(msg) => {
              showFeedback(msg);
              triggerBackgroundSyncIfOnline();
            }}
          />
        )}

        {activeTab === 'tax' && (
          <TaxReliefView
            loading={isLoading}
            transactions={transactions}
            taxYear={taxYear}
            userEmail={userEmail || profile?.email || ''}
            onChangeTaxYear={async (nextYr) => {
              await saveProfile({ preferred_tax_year: nextYr }, activeUserId || LOCAL_USER_ID);
              showFeedback(`Switched statutory caps to LHDN YA ${nextYr}.`);
            }}
            onFeedback={showFeedback}
          />
        )}

        {activeTab === 'afford' && (
          <AffordCalculatorView
            profile={profile}
            wallets={wallets}
            transactions={transactions}
            activeUserId={activeUserId}
            taxYear={taxYear}
            onLogEvaluatedPurchase={(prefill) => {
              setEditingTx(null);
              setTxPrefill(prefill);
              setTxModalMode('manual');
              setTxModalOpen(true);
            }}
            onFeedback={(msg) => {
              showFeedback(msg);
              triggerBackgroundSyncIfOnline();
            }}
          />
        )}

        {activeTab === 'sync' && (
          <SyncSettingsView
            online={online}
            profile={profile}
            wallets={wallets}
            pushSubscriptions={pushSubscriptions}
            queueItems={queueItems}
            activeUserId={activeUserId}
            userEmail={userEmail}
            onAuthChanged={(uid, email) => {
              setActiveUserId(uid);
              setUserEmail(email);
            }}
            onFeedback={showFeedback}
          />
        )}
      </main>

      <footer className="mx-auto w-full max-w-5xl px-4 sm:px-6 pb-24 sm:pb-28 text-xs text-muted">
        <div className="border-t border-line pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span>Project FOMO: Local-First Expense &amp; Malaysia LHDN Tax Relief PWA</span>
          <span>IndexedDB (Dexie) + Service Worker + Supabase RLS</span>
        </div>
      </footer>

      <BottomNav
        activeTab={activeTab}
        pendingQueueCount={queueItems.length}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          if (tab !== 'wallets') setHighlightedWalletId(null);
          const nextUrl = tab === 'ledger' ? '/' : `/?tab=${tab}`;
          window.history.replaceState(null, '', nextUrl);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />

      <TransactionModal
        open={txModalOpen}
        initialMode={txModalMode}
        editingTx={editingTx}
        prefill={txPrefill}
        wallets={wallets}
        activeUserId={activeUserId}
        taxYear={taxYear}
        onClose={() => setTxModalOpen(false)}
        onSaved={(msg, alert) => {
          showFeedback(msg);
          if (alert) setSpendingAlert(alert);
          triggerBackgroundSyncIfOnline();
        }}
        onRequestNewWallet={() => {
          setEditingWallet(null);
          setWalletModalOpen(true);
        }}
      />

      <WalletModal
        open={walletModalOpen}
        editingWallet={editingWallet}
        activeUserId={activeUserId}
        onClose={() => setWalletModalOpen(false)}
        onSaved={(msg, alert) => {
          showFeedback(msg);
          if (alert) setSpendingAlert(alert);
          triggerBackgroundSyncIfOnline();
        }}
      />
    </>
  );
}
