import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth/AuthProvider.jsx';
import { errorText, useT } from '../i18n/index.jsx';
import { NoticeBox, Skeleton, Spinner, TextField } from '../components/ui.jsx';
import { useRepo } from '../lib/context.jsx';
import { mapPortalError } from '../lib/repository.js';
import { Brand } from './LoginPage.jsx';

/**
 * The second step (Ken, 2026-12-24): the 6-digit code of an authenticator app.
 * The first time it shows the QR code that connects the phone.
 */
export function CodePage({ enrolled }) {
  const t = useT();
  const repo = useRepo();
  const auth = useAuth();
  const [setup, setSetup] = useState(null); // { factorId, qr, secret }
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [problem, setProblem] = useState(null);
  const started = useRef(false);

  useEffect(() => {
    if (enrolled || started.current) return;
    started.current = true;
    repo.startCode().then(setSetup, (e) => setError(mapPortalError(e).error));
  }, [enrolled, repo]);

  const submit = async (ev) => {
    ev.preventDefault();
    setError(null);
    if (!/^\d{6}$/.test(code)) return setProblem(t('codeRequired'));
    setProblem(null);
    setBusy(true);
    const err = await auth.enterCode(code, setup?.factorId);
    setBusy(false);
    if (err) {
      setCode('');
      setError(err);
    }
    return undefined;
  };

  return (
    <div className="auth-page">
      <Brand />
      <main className="auth-main">
        <div className="auth-stage">
          <div className="auth-view">
            <form className="auth-form" onSubmit={submit} noValidate>
              <h1 className="auth-title">{t(enrolled ? 'codeTitle' : 'codeSetupTitle')}</h1>
              {enrolled ? (
                <p className="auth-lead">{t('codeBody')}</p>
              ) : (
                <>
                  <ol className="code-steps">
                    <li>{t('codeSetup1')}</li>
                    <li>{t('codeSetup2')}</li>
                    <li>{t('codeSetup3')}</li>
                  </ol>
                  <div className="code-qr">
                    {setup ? <img src={setup.qr} alt={t('codeQrLabel')} /> : <Skeleton height={176} width="176px" />}
                  </div>
                  {setup && (
                    <p className="code-secret">
                      {t('codeSecret')} <code>{setup.secret}</code>
                    </p>
                  )}
                </>
              )}
              <TextField
                label={t('codeLabel')}
                value={code}
                onChange={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                error={problem}
              />
              <button
                type="submit"
                className="btn btn-primary btn-block auth-submit"
                disabled={busy || (!enrolled && !setup)}
                aria-busy={busy}
              >
                {busy && <Spinner light />} {t('codeButton')}
              </button>
              <button type="button" className="btn btn-text btn-block" disabled={busy} onClick={() => auth.signOut()}>
                {t('backToLogin')}
              </button>
              {error && <NoticeBox kind="error">{errorText(t, error)}</NoticeBox>}
            </form>
          </div>
        </div>
      </main>
    </div>
  );
}
