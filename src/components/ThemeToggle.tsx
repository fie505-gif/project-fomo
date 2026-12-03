'use client';

import { useLayoutEffect, useState, startTransition } from 'react';
import { MoonIcon, SunIcon } from './Icons';

export function ThemeToggle() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  // Re-apply theme after React Strict Mode remounts in dev and sync button label before paint.
  useLayoutEffect(() => {
    try {
      const saved = localStorage.getItem('fomo_theme') as 'light' | 'dark' | null;
      const domTheme = document.documentElement.getAttribute('data-theme') as 'light' | 'dark' | null;
      const resolved = saved || domTheme || 'light';
      document.documentElement.setAttribute('data-theme', resolved);
      startTransition(() => {
        setTheme(resolved);
      });
    } catch {
      // Ignore storage errors.
    }
  }, []);

  function handleToggle() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.setAttribute('data-theme', next);
    try {
      localStorage.setItem('fomo_theme', next);
    } catch {
      // Ignore storage errors.
    }
  }

  return (
    <button
      type="button"
      id="theme-toggle-btn"
      onClick={handleToggle}
      aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      className="min-h-11 min-w-11 px-3 inline-flex items-center justify-center gap-2 rounded-[10px] border border-control bg-surface text-ink hover:bg-subtle active:scale-[0.98] transition-colors text-sm font-medium"
    >
      {theme === 'dark' ? <SunIcon size={18} /> : <MoonIcon size={18} />}
      <span className="hidden sm:inline">{theme === 'dark' ? 'Light' : 'Dark'}</span>
    </button>
  );
}
