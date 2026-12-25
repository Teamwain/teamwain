// The only place that creates the connection to the backend (Supabase). The app holds only the project URL and the PUBLIC key, both from the Vite env:
//   VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY  (file `.env`, see `.env.example`; never put a secret key there)
// Without them (or with a secret key by mistake) `CONFIG.ok` is false and the app shows a guide in demo mode instead of failing; the build never needs them.
import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';
import { readSupabaseConfig } from '../core/auth.ts';

export const CONFIG = readSupabaseConfig({ url: import.meta.env.VITE_SUPABASE_URL, key: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY });

let client: SupabaseClient | null = null;

/** The one client of the app (made on first use); null in demo mode. */
export function getClient(): SupabaseClient | null {
  if (!CONFIG.ok) return null;
  client ??= createClient(CONFIG.url, CONFIG.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  return client;
}
