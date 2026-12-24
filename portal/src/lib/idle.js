/**
 * Automatic log-out of the portal (Ken, 2026-12-24): after 15 minutes without
 * any movement, tap or key. The last action is kept beside the sign-in, so a
 * refresh or a computer that slept can't stretch the time.
 */
export const IDLE_LIMIT = 15 * 60 * 1000;
/** The last minute shows a warning. */
export const IDLE_WARNING = 60 * 1000;
const KEY = 'portal-last-action';

const store = () => (typeof window === 'undefined' ? null : window.sessionStorage);

export const markAction = (now = Date.now()) => store()?.setItem(KEY, String(now));
export const forgetAction = () => store()?.removeItem(KEY);

/** Milliseconds until the log-out (0 or less = time is up). */
export function idleLeft(now = Date.now()) {
  const last = Number(store()?.getItem(KEY));
  return last ? last + IDLE_LIMIT - now : IDLE_LIMIT;
}
