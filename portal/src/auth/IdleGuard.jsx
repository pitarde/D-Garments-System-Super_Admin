import { useEffect, useState } from 'react';
import { useAuth } from './AuthProvider.jsx';
import { Dialog } from '../components/ui.jsx';
import { useT } from '../i18n/index.jsx';
import { IDLE_WARNING, idleLeft, markAction } from '../lib/idle.js';

const ACTIONS = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'];

/** Logs out after 15 minutes without an action; warns in the last minute. */
export function IdleGuard() {
  const t = useT();
  const { signOut } = useAuth();
  const [seconds, setSeconds] = useState(null); // left, only in the last minute

  useEffect(() => {
    let over = false;
    let written = 0;
    const check = () => {
      if (over) return false;
      const left = idleLeft();
      if (left <= 0) {
        over = true;
        signOut({ idle: true });
        return false;
      }
      setSeconds(left <= IDLE_WARNING ? Math.ceil(left / 1000) : null);
      return true;
    };
    const onAction = () => {
      // Time already up (the computer slept): the first movement logs out.
      if (!check()) return;
      const now = Date.now();
      if (now - written < 1000) return;
      written = now;
      markAction(now);
      setSeconds(null);
    };
    if (idleLeft() > 0) markAction();
    const timer = setInterval(check, 1000);
    ACTIONS.forEach((a) => window.addEventListener(a, onAction, { capture: true, passive: true }));
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      ACTIONS.forEach((a) => window.removeEventListener(a, onAction, { capture: true }));
      document.removeEventListener('visibilitychange', check);
    };
  }, [signOut]);

  if (seconds == null) return null;
  const stay = () => {
    markAction();
    setSeconds(null);
  };
  return (
    <Dialog
      title={t('idleTitle')}
      onClose={stay}
      actions={
        <button type="button" className="btn btn-primary" onClick={stay}>
          {t('idleStay')}
        </button>
      }
    >
      <p>{t('idleBody', { count: seconds })}</p>
    </Dialog>
  );
}
