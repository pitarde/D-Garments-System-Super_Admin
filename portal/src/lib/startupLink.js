/**
 * What the browser address said when the portal opened (Ken's test S1-07).
 *
 * Supabase handles a password-reset link while it starts – and then cleans
 * the address – so the portal reads the address FIRST (this module is
 * imported before the Supabase client is created). The reset email's link
 * carries `reset=1`; Supabase adds the one-time sign-in (`type=recovery`,
 * tokens after `#`) or an error (`error_code=otp_expired`) when it failed.
 */
export function parseStartupLink(href) {
  const url = new URL(href);
  const fragment = url.hash.replace(/^#\/?/, '');
  const params = new URLSearchParams(url.search);
  if (fragment.includes('=')) {
    for (const [k, v] of new URLSearchParams(fragment)) params.set(k, v);
  }
  return {
    isPasswordReset:
      params.get('reset') === '1' || params.get('type') === 'recovery' || params.has('code'),
    linkFailed: params.has('error_code') || params.get('error') === 'access_denied',
  };
}

export const startupLink =
  typeof window === 'undefined'
    ? { isPasswordReset: false, linkFailed: false }
    : parseStartupLink(window.location.href);
