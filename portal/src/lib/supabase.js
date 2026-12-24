import { createClient } from '@supabase/supabase-js';
// Imported first on purpose: it reads the address before Supabase changes it.
import './startupLink.js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

export const isSupabaseConfigured = Boolean(url && key);

// Sign-ins kept by the portal before 2026-12-24 (they stayed in the browser).
Object.keys(window.localStorage)
  .filter((k) => /^sb-.*-auth-token/.test(k))
  .forEach((k) => window.localStorage.removeItem(k));

/**
 * The portal's Supabase client. Only the PUBLISHABLE key is used here (the
 * secret key lives only in the server function). Reset links use the
 * "implicit" method: the link itself carries the one-time sign-in, so it
 * works in any browser on the PC (Ken's test S1-07).
 */
export const supabase = isSupabaseConfigured
  ? createClient(url, key, {
      auth: {
        flowType: 'implicit',
        detectSessionInUrl: true,
        persistSession: true,
        // The sign-in belongs to this one tab (Ken, 2026-12-24): a copied link,
        // another tab or a closed browser always starts at the sign-in page.
        storage: window.sessionStorage,
      },
    })
  : null;
