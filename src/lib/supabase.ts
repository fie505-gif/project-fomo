import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const LS_SUPABASE_URL = 'fomo_supabase_url';
const LS_SUPABASE_ANON = 'fomo_supabase_anon_key';

let cachedClient: SupabaseClient | null = null;
let cachedConfigKey = '';

export interface SupabaseRuntimeConfig {
  url: string;
  anonKey: string;
  source: 'env' | 'runtime' | 'none';
}

export function getSupabaseConfig(): SupabaseRuntimeConfig {
  const envUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? '';
  const envKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? '';

  if (envUrl && envKey) {
    return { url: envUrl, anonKey: envKey, source: 'env' };
  }

  if (typeof window !== 'undefined') {
    try {
      const savedUrl = localStorage.getItem(LS_SUPABASE_URL)?.trim() ?? '';
      const savedKey = localStorage.getItem(LS_SUPABASE_ANON)?.trim() ?? '';
      if (savedUrl && savedKey) {
        return { url: savedUrl, anonKey: savedKey, source: 'runtime' };
      }
    } catch {
      // Ignore storage access errors in restricted privacy contexts.
    }
  }

  return { url: '', anonKey: '', source: 'none' };
}

export function saveRuntimeSupabaseConfig(url: string, anonKey: string): void {
  if (typeof window === 'undefined') return;
  const cleanUrl = url.trim();
  const cleanKey = anonKey.trim();
  if (cleanUrl && cleanKey) {
    localStorage.setItem(LS_SUPABASE_URL, cleanUrl);
    localStorage.setItem(LS_SUPABASE_ANON, cleanKey);
  } else {
    localStorage.removeItem(LS_SUPABASE_URL);
    localStorage.removeItem(LS_SUPABASE_ANON);
  }
  cachedClient = null;
  cachedConfigKey = '';
}

export function getSupabaseClient(): SupabaseClient | null {
  const cfg = getSupabaseConfig();
  if (!cfg.url || !cfg.anonKey) return null;

  const nextKey = `${cfg.url}::${cfg.anonKey}`;
  if (!cachedClient || cachedConfigKey !== nextKey) {
    cachedClient = createClient(cfg.url, cfg.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    });
    cachedConfigKey = nextKey;
  }
  return cachedClient;
}
