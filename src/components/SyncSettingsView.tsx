'use client';

import React, { useEffect, useState, startTransition } from 'react';
import {
  clearAllLocalData,
  loadSampleSandboxData,
  LOCAL_USER_ID,
  type MutationQueueItem,
} from '@/lib/db';
import {
  getSupabaseClient,
  getSupabaseConfig,
  saveRuntimeSupabaseConfig,
} from '@/lib/supabase';
import {
  getSimulatedOffline,
  runSupabaseSync,
  setSimulatedOffline,
  subscribeToWebPush,
} from '@/lib/sync';
import { CloudSyncIcon } from './Icons';

interface SyncSettingsViewProps {
  online: boolean;
  queueItems: MutationQueueItem[];
  activeUserId: string;
  userEmail: string;
  onAuthChanged: (userId: string, email: string) => void;
  onFeedback: (msg: string) => void;
}

export function SyncSettingsView({
  online,
  queueItems,
  activeUserId,
  userEmail,
  onAuthChanged,
  onFeedback,
}: SyncSettingsViewProps) {
  const [simulatedOffline, setSimOfflineState] = useState(false);
  const [supabaseUrl, setSupabaseUrl] = useState('');
  const [supabaseAnonKey, setSupabaseAnonKey] = useState('');
  const [configSource, setConfigSource] = useState<'env' | 'runtime' | 'none'>('none');

  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [authBusy, setAuthBusy] = useState(false);

  const [vapidPublicKey, setVapidPublicKey] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [lastSyncNote, setLastSyncNote] = useState<string | null>(null);
  const [confirmWipe, setConfirmWipe] = useState(false);

  useEffect(() => {
    const cfg = getSupabaseConfig();
    const sim = getSimulatedOffline();
    startTransition(() => {
      setSimOfflineState(sim);
      setSupabaseUrl(cfg.url);
      setSupabaseAnonKey(cfg.anonKey);
      setConfigSource(cfg.source);
      setVapidPublicKey(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? '');
    });
  }, []);

  function handleToggleSimulatedOffline() {
    const next = !simulatedOffline;
    setSimOfflineState(next);
    setSimulatedOffline(next);
    onFeedback(
      next
        ? 'Simulated Offline Mode enabled. New edits will queue in IndexedDB until you go back online.'
        : 'Back online. Queued mutations are ready to synchronize.'
    );
  }

  function handleSaveCredentials(e: React.FormEvent) {
    e.preventDefault();
    saveRuntimeSupabaseConfig(supabaseUrl, supabaseAnonKey);
    const updated = getSupabaseConfig();
    setConfigSource(updated.source);
    onFeedback(
      updated.source === 'none'
        ? 'Cleared runtime Supabase credentials. Running in local-first mode.'
        : 'Saved Supabase project credentials. You can now sign in and run Last-Write-Wins sync.'
    );
  }

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    const supabase = getSupabaseClient();
    if (!supabase) {
      onFeedback('Configure your Supabase Project URL and Anon Key first.');
      return;
    }
    if (!authEmail.trim() || authPassword.length < 6) {
      onFeedback('Enter a valid email address and a password of at least 6 characters.');
      return;
    }

    setAuthBusy(true);
    try {
      if (authMode === 'signup') {
        const { data, error } = await supabase.auth.signUp({
          email: authEmail.trim(),
          password: authPassword,
        });
        if (error) throw error;
        if (data.user) {
          onAuthChanged(data.user.id, data.user.email ?? authEmail.trim());
          onFeedback(
            data.session
              ? `Signed up and signed in as ${data.user.email}.`
              : `Account created for ${data.user.email}. Confirm your email link if email verification is enabled.`
          );
        }
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: authEmail.trim(),
          password: authPassword,
        });
        if (error) throw error;
        if (data.user) {
          onAuthChanged(data.user.id, data.user.email ?? authEmail.trim());
          onFeedback(`Signed in as ${data.user.email}. Starting Last-Write-Wins sync...`);
          const res = await runSupabaseSync();
          setLastSyncNote(res.message);
        }
      }
      setAuthPassword('');
    } catch (err: unknown) {
      onFeedback(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleSignOut() {
    const supabase = getSupabaseClient();
    if (supabase) {
      await supabase.auth.signOut();
    }
    onAuthChanged(LOCAL_USER_ID, '');
    onFeedback('Signed out of Supabase. Local IndexedDB ledger remains accessible offline.');
  }

  async function handleManualSync() {
    setSyncing(true);
    try {
      const res = await runSupabaseSync();
      setLastSyncNote(res.message);
      onFeedback(res.message);
    } finally {
      setSyncing(false);
    }
  }

  async function handleRegisterPush() {
    const res = await subscribeToWebPush(vapidPublicKey);
    onFeedback(res.message);
  }

  return (
    <div className="space-y-6">
      {/* Focal Point: Offline Queue & Sync Engine Status */}
      <section
        aria-labelledby="sync-heading"
        className="rounded-[16px] border border-line bg-surface p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 id="sync-heading" className="text-xl sm:text-2xl font-bold tracking-tight text-ink">
              Offline Queue &amp; Supabase Sync
            </h1>
            <p className="text-sm text-muted">
              Network status:{' '}
              <strong className={online ? 'text-accent-text' : 'text-warn-text'}>
                {online ? 'Online' : 'Offline (Local Queue Active)'}
              </strong>{' '}
              &middot; Pending mutations:{' '}
              <strong className="tabular-figures text-ink">{queueItems.length}</strong>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              role="switch"
              aria-checked={simulatedOffline}
              onClick={handleToggleSimulatedOffline}
              className={`min-h-11 px-3.5 rounded-[10px] border text-sm font-medium transition-colors ${
                simulatedOffline
                  ? 'border-warn-border bg-warn-bg text-warn-text'
                  : 'border-control bg-subtle hover:bg-canvas text-ink'
              }`}
            >
              {simulatedOffline ? 'Simulated Offline: ON' : 'Simulate Offline Mode'}
            </button>

            <button
              type="button"
              id="btn-sync-now"
              disabled={syncing}
              onClick={handleManualSync}
              className="min-h-11 px-4 inline-flex items-center gap-2 rounded-[10px] bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-ink text-sm font-semibold"
            >
              <CloudSyncIcon size={18} />
              <span>{syncing ? 'Syncing...' : 'Sync Now (LWW)'}</span>
            </button>
          </div>
        </div>

        {lastSyncNote && (
          <p className="rounded-[10px] border border-line bg-subtle px-3.5 py-2.5 text-xs font-medium text-ink">
            {lastSyncNote}
          </p>
        )}

        {/* Live Offline Mutation Queue Inspector */}
        <div className="space-y-2 pt-3 border-t border-line">
          <h2 className="text-sm font-semibold text-ink">
            IndexedDB Offline Mutation Queue ({queueItems.length})
          </h2>
          {queueItems.length === 0 ? (
            <p className="text-xs text-muted">
              Queue is empty. All local changes have been flushed or no offline edits are pending.
            </p>
          ) : (
            <ul className="max-h-48 overflow-y-auto divide-y divide-line rounded-[10px] border border-line bg-subtle/60 text-xs">
              {queueItems.map((item) => (
                <li key={item.queue_id} className="px-3.5 py-2 flex items-center justify-between gap-3">
                  <div>
                    <span className="font-mono font-semibold uppercase text-ink">
                      {item.operation}
                    </span>{' '}
                    <span className="text-muted">on</span>{' '}
                    <span className="font-semibold text-ink">{item.entity_table}</span>
                    {item.last_error && (
                      <p className="text-danger-text mt-0.5">Last error: {item.last_error}</p>
                    )}
                  </div>
                  <span className="font-mono text-[11px] text-muted shrink-0">
                    {item.updated_at.slice(11, 19)} UTC
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Supabase Connection & Auth */}
        <section
          aria-labelledby="supabase-auth-heading"
          className="rounded-[16px] border border-line bg-surface p-5 space-y-4"
        >
          <div className="space-y-1">
            <h2 id="supabase-auth-heading" className="text-base font-semibold text-ink">
              Supabase Cloud Connection &amp; Auth
            </h2>
            <p className="text-xs text-muted">
              {configSource === 'env'
                ? 'Connected using NEXT_PUBLIC_SUPABASE_URL from environment.'
                : configSource === 'runtime'
                ? 'Connected using runtime project credentials stored locally.'
                : 'Optional: enter your Supabase URL and Anon Key (or set .env.local) to enable Postgres RLS sync.'}
            </p>
          </div>

          {configSource !== 'env' && (
            <form onSubmit={handleSaveCredentials} className="space-y-3">
              <div>
                <label htmlFor="sb-url-input" className="block text-xs font-semibold text-ink mb-1">
                  Supabase Project URL
                </label>
                <input
                  id="sb-url-input"
                  type="url"
                  placeholder="https://your-project-ref.supabase.co"
                  value={supabaseUrl}
                  onChange={(e) => setSupabaseUrl(e.target.value)}
                  className="w-full min-h-11 rounded-[10px] border border-control bg-surface px-3 py-2 text-sm text-ink"
                />
              </div>

              <div>
                <label htmlFor="sb-anon-input" className="block text-xs font-semibold text-ink mb-1">
                  Supabase Publishable Anon Key
                </label>
                <input
                  id="sb-anon-input"
                  type="password"
                  placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6..."
                  value={supabaseAnonKey}
                  onChange={(e) => setSupabaseAnonKey(e.target.value)}
                  className="w-full min-h-11 rounded-[10px] border border-control bg-surface px-3 py-2 text-sm text-ink"
                />
              </div>

              <button
                type="submit"
                className="min-h-11 px-4 rounded-[10px] border border-control bg-subtle hover:bg-canvas text-xs font-semibold text-ink"
              >
                Save Connection Settings
              </button>
            </form>
          )}

          <div className="pt-3 border-t border-line space-y-3">
            {activeUserId !== LOCAL_USER_ID ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] bg-accent-soft p-3.5">
                <div className="text-xs text-accent-soft-ink">
                  <p className="font-semibold">Authenticated Session Active</p>
                  <p>{userEmail}</p>
                </div>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="min-h-10 px-3.5 rounded-[8px] border border-control bg-surface text-xs font-semibold text-ink"
                >
                  Sign Out
                </button>
              </div>
            ) : (
              <form onSubmit={handleAuthSubmit} className="space-y-3">
                <div className="inline-flex rounded-[8px] border border-control bg-subtle p-0.5">
                  <button
                    type="button"
                    onClick={() => setAuthMode('signin')}
                    aria-pressed={authMode === 'signin'}
                    className={`min-h-9 px-3 rounded-[6px] text-xs font-semibold ${
                      authMode === 'signin' ? 'bg-accent text-accent-ink' : 'text-ink'
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthMode('signup')}
                    aria-pressed={authMode === 'signup'}
                    className={`min-h-9 px-3 rounded-[6px] text-xs font-semibold ${
                      authMode === 'signup' ? 'bg-accent text-accent-ink' : 'text-ink'
                    }`}
                  >
                    Create Account
                  </button>
                </div>

                <div>
                  <label htmlFor="auth-email" className="block text-xs font-semibold text-ink mb-1">
                    Email Address
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    autoComplete="email"
                    placeholder="name@example.com"
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    className="w-full min-h-11 rounded-[10px] border border-control bg-surface px-3 py-2 text-sm text-ink"
                  />
                </div>

                <div>
                  <label htmlFor="auth-password" className="block text-xs font-semibold text-ink mb-1">
                    Password
                  </label>
                  <input
                    id="auth-password"
                    type="password"
                    autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                    placeholder="Minimum 6 characters"
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    className="w-full min-h-11 rounded-[10px] border border-control bg-surface px-3 py-2 text-sm text-ink"
                  />
                </div>

                <button
                  type="submit"
                  disabled={authBusy || configSource === 'none'}
                  className="min-h-11 px-4 rounded-[10px] bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-ink text-xs font-semibold"
                >
                  {authBusy
                    ? 'Authenticating...'
                    : authMode === 'signup'
                    ? 'Create Supabase Account'
                    : 'Sign In & Sync'}
                </button>
              </form>
            )}
          </div>
        </section>

        {/* Web Push Cron Setup & Local Sandbox Management */}
        <div className="space-y-5">
          <section
            aria-labelledby="web-push-heading"
            className="rounded-[16px] border border-line bg-surface p-5 space-y-3"
          >
            <h2 id="web-push-heading" className="text-base font-semibold text-ink">
              Web Push &amp; 80% Spending Limit Alerts
            </h2>
            <p className="text-xs text-muted">
              Subscribes this device&apos;s Service Worker to receive server-side cron Web Push alerts from the{' '}
              <code className="font-mono">spending-limit-push</code> Supabase Edge Function when a wallet exceeds 80% of its monthly cap, plus instant offline notifications.
            </p>

            <div>
              <label htmlFor="vapid-key-input" className="block text-xs font-semibold text-ink mb-1">
                VAPID Public Key (Optional for Server Cron Push)
              </label>
              <input
                id="vapid-key-input"
                type="text"
                placeholder="BEl62iUYgUivxIkv69yViEuiBIa..."
                value={vapidPublicKey}
                onChange={(e) => setVapidPublicKey(e.target.value)}
                className="w-full min-h-11 rounded-[10px] border border-control bg-surface px-3 py-2 text-xs font-mono text-ink"
              />
            </div>

            <button
              type="button"
              onClick={handleRegisterPush}
              className="min-h-11 px-4 rounded-[10px] border border-control bg-subtle hover:bg-canvas text-xs font-semibold text-ink"
            >
              Subscribe Device to Spending Alerts
            </button>
          </section>

          <section
            aria-labelledby="sandbox-data-heading"
            className="rounded-[16px] border border-line bg-surface p-5 space-y-3"
          >
            <h2 id="sandbox-data-heading" className="text-base font-semibold text-ink">
              Local IndexedDB Data Controls
            </h2>
            <p className="text-xs text-muted">
              Load labeled Malaysian sample wallets and tax-tagged expenses for testing, or wipe local IndexedDB storage on this browser.
            </p>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={async () => {
                  await loadSampleSandboxData(activeUserId || LOCAL_USER_ID);
                  onFeedback('Loaded labeled Malaysian sample wallets and transactions.');
                }}
                className="min-h-11 px-3.5 rounded-[10px] border border-control bg-subtle hover:bg-canvas text-xs font-semibold text-ink"
              >
                Load Sample Malaysian Data
              </button>

              {confirmWipe ? (
                <div className="inline-flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await clearAllLocalData();
                      setConfirmWipe(false);
                      onFeedback('Cleared all local IndexedDB wallets, transactions, and queue items.');
                    }}
                    className="min-h-11 px-3.5 rounded-[10px] border border-danger-border bg-danger-bg text-xs font-semibold text-danger-text"
                  >
                    Confirm Wipe Local DB
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmWipe(false)}
                    className="min-h-11 px-3 rounded-[10px] border border-control text-xs font-medium text-ink"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmWipe(true)}
                  className="min-h-11 px-3.5 rounded-[10px] border border-control hover:bg-danger-bg text-xs font-semibold text-danger-text"
                >
                  Reset Local Storage
                </button>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
