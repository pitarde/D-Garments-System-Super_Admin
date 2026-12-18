import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useRepo } from '../lib/context.jsx';
import { PortalError, PortalException, Role } from '../lib/models.js';
import { mapPortalError } from '../lib/repository.js';

/**
 * Sign-in state of the portal:
 *   { status: 'loading' }
 *   { status: 'recovery' }                 – opened from a reset link: set a new password
 *   { status: 'signedOut', error? }        – sign-in page (error explains why, if any)
 *   { status: 'signedIn', me }             – the Super Admin's account
 * Only the one Super Admin may use the portal.
 */
const AuthContext = createContext(null);

export function AuthProvider({ startupLink, children }) {
  const repo = useRepo();
  const [state, setState] = useState({ status: 'loading' });
  const recovering = useRef(false);

  const loadMe = useCallback(async () => {
    try {
      const me = await repo.me();
      if (me.role !== Role.superAdmin || !me.isActive) {
        await repo.signOut();
        setState({ status: 'signedOut', error: PortalError.notSuperAdmin });
        return null;
      }
      setState({ status: 'signedIn', me });
      return null;
    } catch (e) {
      const err = mapPortalError(e).error;
      setState({ status: 'signedOut', error: err });
      return err;
    }
  }, [repo]);

  useEffect(() => {
    let alive = true;
    // Supabase's own "password recovery" signal, in case it comes late.
    const stop = repo.onPasswordRecovery?.(() => {
      recovering.current = true;
      if (alive) setState({ status: 'recovery' });
    });
    (async () => {
      const hasSession = await repo.hasSession();
      if (!alive || recovering.current) return;
      if (!hasSession) {
        // A used or expired reset link: say so plainly on the sign-in page.
        setState({
          status: 'signedOut',
          error: startupLink?.linkFailed ? PortalError.resetLinkInvalid : null,
        });
        return;
      }
      // Opened from the reset email: ask for the new password right away.
      if (startupLink?.isPasswordReset && !startupLink?.linkFailed) {
        setState({ status: 'recovery' });
        return;
      }
      await loadMe();
    })();
    return () => {
      alive = false;
      stop?.();
    };
  }, [repo, startupLink, loadMe]);

  const value = useMemo(
    () => ({
      state,

      /** Returns an error code, or null when signed in. */
      async signIn(email, password) {
        try {
          await repo.signIn(email.trim().toLowerCase(), password);
        } catch (e) {
          return mapPortalError(e).error;
        }
        return loadMe();
      },

      /** Returns an error code, or null when the (neutral) request was sent. */
      async sendPasswordReset(email) {
        try {
          await repo.sendPasswordReset(email.trim().toLowerCase());
          return null;
        } catch (e) {
          return mapPortalError(e).error;
        }
      },

      async setNewPassword(password) {
        try {
          await repo.setNewPassword(password);
        } catch (e) {
          return mapPortalError(e).error;
        }
        recovering.current = false;
        // Clean the reset link out of the address, so a refresh is normal.
        if (typeof window !== 'undefined') window.history.replaceState(null, '', '/');
        return loadMe();
      },

      async signOut() {
        try {
          await repo.signOut();
        } catch (e) {
          if (!(e instanceof PortalException)) throw e;
        }
        setState({ status: 'signedOut', error: null });
      },
    }),
    [state, repo, loadMe],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
