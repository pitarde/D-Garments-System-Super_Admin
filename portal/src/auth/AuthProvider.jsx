import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useRepo } from '../lib/context.jsx';
import { useDialogs } from '../components/ui.jsx';
import { forgetAction, idleLeft, markAction } from '../lib/idle.js';
import { PortalError, Role, errorInfo } from '../lib/models.js';
import { mapPortalError } from '../lib/repository.js';

/**
 * Sign-in state of the portal:
 *   { status: 'loading' }
 *   { status: 'recovery' }                 – opened from a reset link: set a new password
 *   { status: 'code', enrolled, next }     – password accepted: type the code of the
 *                                            authenticator app (or connect the phone first)
 *   { status: 'signedOut', error? }        – sign-in page (error explains why, if any)
 *   { status: 'signedIn', me }             – the Super Admin's account
 * Only the one Super Admin may use the portal.
 */
const AuthContext = createContext(null);

export function AuthProvider({ startupLink, children }) {
  const repo = useRepo();
  const { closeAll } = useDialogs();
  const [state, setState] = useState({ status: 'loading' });
  const recovering = useRef(false);

  const loadMe = useCallback(async () => {
    try {
      // Without the code the database shows the Super Admin nothing.
      const code = await repo.codeState();
      if (code.needed) {
        setState({ status: 'code', enrolled: code.enrolled });
        return null;
      }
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
      await repo.signOut();
      setState({ status: 'signedOut', error: err });
      return err;
    }
  }, [repo]);

  /** The reset link: a connected phone must confirm before a new password. */
  const startRecovery = useCallback(async () => {
    const code = await repo.codeState().catch(() => ({ needed: false }));
    setState(code.needed && code.enrolled ? { status: 'code', enrolled: true, next: 'recovery' } : { status: 'recovery' });
  }, [repo]);

  useEffect(() => {
    let alive = true;
    // Supabase's own "password recovery" signal, in case it comes late.
    const stop = repo.onPasswordRecovery?.(() => {
      recovering.current = true;
      if (alive) startRecovery();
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
        markAction();
        await startRecovery();
        return;
      }
      // Refreshed after more than 15 minutes without an action.
      if (idleLeft() <= 0) {
        await repo.signOut();
        forgetAction();
        if (alive) setState({ status: 'signedOut', error: PortalError.idle });
        return;
      }
      await loadMe();
    })();
    return () => {
      alive = false;
      stop?.();
    };
  }, [repo, startupLink, loadMe, startRecovery]);

  const signOut = useCallback(
    async ({ idle = false } = {}) => {
      // The screen first: nothing stays visible while the server answers.
      closeAll();
      recovering.current = false;
      setState({ status: 'signedOut', error: idle ? PortalError.idle : null });
      forgetAction();
      await repo.signOut();
    },
    [repo, closeAll],
  );

  const value = useMemo(
    () => ({
      state,

      /** Returns an error code, or null when signed in. */
      async signIn(email, password) {
        try {
          await repo.signIn(email.trim().toLowerCase(), password);
        } catch (e) {
          return errorInfo(mapPortalError(e));
        }
        markAction();
        return loadMe();
      },

      /** The 6 digits. Returns an error code, or null when accepted. */
      async enterCode(code, factorId) {
        try {
          await repo.enterCode(code, factorId);
        } catch (e) {
          return mapPortalError(e).error;
        }
        if (state.next === 'recovery') {
          setState({ status: 'recovery' });
          return null;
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

      signOut,
    }),
    [state, repo, loadMe, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
