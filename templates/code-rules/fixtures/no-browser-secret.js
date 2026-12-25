// ruleid: no-browser-secret
export const a = import.meta.env.VITE_SUPABASE_SERVICE_ROLE_KEY;
// ruleid: no-browser-secret
export const b = import.meta.env.VITE_SUPABASE_SERVICE_KEY;
// ruleid: no-browser-secret
export const c = ["https://example.test", process.env.NEXT_PUBLIC_API_SECRET];
// ok: no-browser-secret
export const d = import.meta.env.VITE_SUPABASE_ANON_KEY;
// ok: no-browser-secret
// never put VITE_SUPABASE_SERVICE_ROLE_KEY here
// ok: no-browser-secret
export const e = 1; // not VITE_SUPABASE_SERVICE_ROLE_KEY
