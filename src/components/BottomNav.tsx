'use client';

import React from 'react';
import {
  AffordCalcIcon,
  CloudSyncIcon,
  LedgerIcon,
  TaxStampIcon,
  WalletIcon,
} from './Icons';

export type AppTab = 'ledger' | 'wallets' | 'tax' | 'afford' | 'sync';

interface BottomNavProps {
  activeTab: AppTab;
  pendingQueueCount: number;
  onSelectTab: (tab: AppTab) => void;
}

const NAV_ITEMS: Array<{
  id: AppTab;
  label: string;
  Icon: React.ComponentType<{ size?: number; className?: string }>;
}> = [
  { id: 'ledger', label: 'Ledger', Icon: LedgerIcon },
  { id: 'wallets', label: 'Wallets', Icon: WalletIcon },
  { id: 'tax', label: 'LHDN Tax', Icon: TaxStampIcon },
  { id: 'afford', label: 'Afford?', Icon: AffordCalcIcon },
  { id: 'sync', label: 'Settings', Icon: CloudSyncIcon },
];

export function BottomNav({ activeTab, pendingQueueCount, onSelectTab }: BottomNavProps) {
  return (
    <nav
      aria-label="Primary navigation"
      className="fixed bottom-0 inset-x-0 z-30 border-t border-line bg-surface/95 backdrop-blur-sm pb-[env(safe-area-inset-bottom)] sm:bottom-3 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-[calc(100%-2rem)] sm:max-w-xl sm:rounded-[16px] sm:border sm:shadow-[var(--shadow-elevated)]"
    >
      <ul className="grid grid-cols-5 gap-1 px-2 py-1.5">
        {NAV_ITEMS.map(({ id, label, Icon }) => {
          const isActive = activeTab === id;
          return (
            <li key={id}>
              <button
                type="button"
                id={`nav-tab-${id}`}
                onClick={() => onSelectTab(id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative w-full min-h-12 px-1 py-1.5 rounded-[10px] flex flex-col items-center justify-center gap-1 text-xs transition-colors ${
                  isActive
                    ? 'bg-accent text-accent-ink font-semibold'
                    : 'text-muted hover:text-ink hover:bg-subtle font-medium'
                }`}
              >
                <Icon size={19} />
                <span className="leading-none truncate max-w-full">{label}</span>
                {id === 'sync' && pendingQueueCount > 0 && (
                  <span
                    aria-label={`${pendingQueueCount} offline mutations queued`}
                    className={`absolute top-1 right-2 min-w-4 h-4 px-1 rounded-[4px] text-[10px] font-mono font-bold inline-flex items-center justify-center ${
                      isActive
                        ? 'bg-surface text-ink'
                        : 'bg-warn-bg text-warn-text border border-warn-border'
                    }`}
                  >
                    {pendingQueueCount > 99 ? '99+' : pendingQueueCount}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
