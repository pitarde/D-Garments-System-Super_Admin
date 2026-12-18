import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth/AuthProvider.jsx';
import { useLanguage, errorText } from '../i18n/index.jsx';
import { NoticeBox, Spinner, TextField } from '../components/ui.jsx';
import { FieldLimits, PasswordRules, emailPattern } from '../lib/models.js';

/**
 * Super Admin sign-in, Forgot password and Set a new password, laid out like
 * GPT's "Portal Auth Redesign" draft (ChatGPT notes, 2026-12-17) without the
 * parts Ken removed (Today card, sign-in notes, footer, privacy note).
 * Sign in <-> Forgot password slide (forward from the right, back from the left).
 */
export function LoginPage({ recovery = false, initialError = null }) {
  const { t } = useLanguage();
  const [mode, setMode] = useState('signIn');
  const [leaving, setLeaving] = useState(null); // { mode, forward } while sliding
  const [forward, setForward] = useState(true);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const switchTo = (next) => {
    const goingForward = next === 'forgot';
    setForward(goingForward);
    setLeaving({ mode, forward: goingForward });
    setMode(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setLeaving(null), 300);
  };

  const view = recovery ? 'recovery' : mode;

  return (
    <div className="auth-page">
      <TopBar />
      <main className="auth-main">
        <div className="auth-card">
          <BrandPane />
          <section className="auth-form-pane">
            <div className="auth-form-stage">
              {leaving && !recovery && (
                <div
                  className={`auth-view auth-leave ${leaving.forward ? 'to-left' : 'to-right'}`}
                  aria-hidden="true"
                  inert
                >
                  <AuthForm view={leaving.mode} onSwitch={() => {}} initialError={null} />
                </div>
              )}
              <div
                key={view}
                className={`auth-view${leaving ? ` auth-enter ${forward ? 'from-right' : 'from-left'}` : ''}`}
              >
                <AuthForm
                  view={view}
                  onSwitch={switchTo}
                  initialError={view === 'signIn' || view === 'recovery' ? initialError : null}
                />
              </div>
            </div>
          </section>
        </div>
      </main>
      <span className="visually-hidden" aria-live="polite">
        {view === 'forgot' ? t('forgotTitle') : view === 'recovery' ? t('newPasswordTitle') : ''}
      </span>
    </div>
  );
}

function TopBar() {
  const { t, lang, setLang } = useLanguage();
  return (
    <header className="auth-top">
      <div className="auth-brand">
        <img src="/logo_mark.png" alt="" className="auth-brand-logo" />
        <div>
          <div className="auth-brand-name">{t('brandName')}</div>
          <div className="auth-brand-sub">{t('portalSubtitle')}</div>
        </div>
      </div>
      <button
        type="button"
        className="btn btn-outline btn-small"
        aria-label={t('languageLabel')}
        title={t('languageLabel')}
        onClick={() => setLang(lang === 'en' ? 'fil' : 'en')}
      >
        {lang === 'en' ? 'EN · FIL' : 'FIL · EN'}
      </button>
    </header>
  );
}

function BrandPane() {
  const { t } = useLanguage();
  return (
    <section className="auth-brand-pane">
      <div className="auth-logo-tile">
        <img src="/logo_mark.png" alt={t('brandName')} />
      </div>
      <div className="eyebrow eyebrow-light">{t('brandEyebrow')}</div>
      <h1 className="auth-brand-title">{t('brandTitle')}</h1>
      <p className="auth-brand-copy">{t('brandCopy')}</p>
    </section>
  );
}

function AuthForm({ view, onSwitch, initialError }) {
  const { t } = useLanguage();
  const auth = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError);
  const [linkSent, setLinkSent] = useState(false);
  const [errors, setErrors] = useState({});

  const recovery = view === 'recovery';
  const forgot = view === 'forgot';

  const validate = () => {
    const e = {};
    if (!recovery) {
      if (!email.trim()) e.email = t('emailRequired');
      else if (!emailPattern.test(email.trim())) e.email = t('emailInvalid');
    }
    if (!forgot) {
      if (!password) e.password = t('passwordRequired');
      else if (recovery && !PasswordRules.ok(password)) e.password = t('passwordRuleFailed');
    }
    if (recovery && password2 !== password) e.password2 = t('passwordsDontMatch');
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = async (ev) => {
    ev?.preventDefault();
    setError(null);
    if (!validate()) return;
    setBusy(true);
    let err;
    if (recovery) err = await auth.setNewPassword(password);
    else if (forgot) {
      err = await auth.sendPasswordReset(email);
      if (!err) setLinkSent(true);
    } else err = await auth.signIn(email, password);
    setBusy(false);
    setError(err);
  };

  const eyebrow = recovery || forgot ? t('accountRecovery') : t('secureAccess');
  const title = recovery ? t('newPasswordTitle') : forgot ? t('forgotTitle') : t('loginTitle');
  const lead = recovery ? t('newPasswordBody') : forgot ? t('forgotBody') : t('loginBody');
  const buttonLabel = recovery
    ? t('savePassword')
    : forgot
      ? linkSent
        ? t('linkRequestSent')
        : t('sendResetLink')
      : t('signIn');

  const showToggle = (
    <button type="button" className="btn btn-text btn-show" onClick={() => setShow((s) => !s)}>
      {show ? t('hideText') : t('showText')}
    </button>
  );

  const rule = (ok, text) => (
    <li className={ok ? 'rule rule-ok' : 'rule'}>
      <span aria-hidden="true">{ok ? '✓' : '○'}</span> {text}
    </li>
  );

  return (
    <form className="auth-form" onSubmit={submit} noValidate>
      {forgot && (
        <button
          type="button"
          className="btn btn-text btn-back"
          disabled={busy}
          onClick={() => onSwitch('signIn')}
        >
          ← {t('backToLogin')}
        </button>
      )}
      <div className="eyebrow">{eyebrow}</div>
      <h2 className="auth-title">{title}</h2>
      <p className="auth-lead">{lead}</p>

      {!recovery && (
        <TextField
          label={t('emailLabel')}
          type="email"
          value={email}
          onChange={setEmail}
          maxLength={FieldLimits.email}
          placeholder={t('emailHint')}
          autoComplete={forgot ? 'email' : 'username'}
          hint={forgot ? t('resetEmailHint') : undefined}
          error={errors.email}
        />
      )}

      {!forgot && (
        <TextField
          label={recovery ? t('newPasswordLabel') : t('passwordLabel')}
          labelExtra={
            !recovery && (
              <button
                type="button"
                className="btn btn-text btn-forgot"
                disabled={busy}
                onClick={() => onSwitch('forgot')}
              >
                {t('forgotPassword')}
              </button>
            )
          }
          type={show ? 'text' : 'password'}
          value={password}
          onChange={setPassword}
          maxLength={FieldLimits.password}
          placeholder={t('passwordLabel')}
          autoComplete={recovery ? 'new-password' : 'current-password'}
          hint={t('passwordHint12')}
          suffix={showToggle}
          error={errors.password}
        />
      )}

      {recovery && (
        <>
          <TextField
            label={t('confirmPasswordLabel')}
            type={show ? 'text' : 'password'}
            value={password2}
            onChange={setPassword2}
            maxLength={FieldLimits.password}
            autoComplete="new-password"
            error={errors.password2}
          />
          <ul className="rules">
            {rule(PasswordRules.longEnough(password), t('ruleLength'))}
            {rule(PasswordRules.hasUpper(password), t('ruleUpper'))}
            {rule(PasswordRules.hasSpecial(password), t('ruleSpecial'))}
          </ul>
        </>
      )}

      <button
        type="submit"
        className="btn btn-primary btn-block auth-submit"
        disabled={busy || (forgot && linkSent)}
        aria-busy={busy}
      >
        {busy ? (
          <>
            <Spinner light /> {recovery || forgot ? buttonLabel : t('signingIn')}
          </>
        ) : (
          buttonLabel
        )}
      </button>

      <div aria-live="polite">
        {error && <NoticeBox kind="error">{errorText(t, error)}</NoticeBox>}
        {forgot && linkSent && <NoticeBox kind="ok">{t('resetLinkSent')}</NoticeBox>}
      </div>
    </form>
  );
}
