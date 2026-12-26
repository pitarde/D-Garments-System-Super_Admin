import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth/AuthProvider.jsx';
import { useLanguage, errorText } from '../i18n/index.jsx';
import { NoticeBox, Spinner, TextField } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { FieldLimits, PasswordRules, emailPattern } from '../lib/models.js';

/**
 * The slide (styles.css: .auth-enter, .auth-leave) takes 0.36 s and ends by
 * itself; this is only for when the browser never says so.
 */
const SLIDE_LIMIT_MS = 720;

/**
 * Super Admin sign-in, Forgot password and Set a new password (redesigned
 * 2026-12-24): the brand on the left, the form on the right.
 *
 * Sign in <-> Forgot password is one SOLID slide without any fade (Ken,
 * 2026-12-24): the old form is pushed out while the new one comes in right
 * behind it, forward from the right, back from the left. The old form keeps
 * what was typed until it is out of sight.
 */
export function LoginPage({ recovery = false, initialError = null }) {
  const { t, lang, setLang } = useLanguage();
  const [mode, setMode] = useState('signIn');
  const [leaving, setLeaving] = useState(null); // { mode, forward } while sliding
  const [email, setEmail] = useState(''); // the same box on both forms
  const timer = useRef(null);
  const stage = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const finish = () => {
    clearTimeout(timer.current);
    setLeaving(null);
    // After the old form is gone.
    timer.current = setTimeout(
      () => stage.current?.querySelector('.auth-view:not([inert]) h1')?.focus({ preventScroll: true }),
      0,
    );
  };

  const switchTo = (next) => {
    setLeaving({ mode, forward: next === 'forgot' });
    setMode(next);
    clearTimeout(timer.current);
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    timer.current = setTimeout(finish, still ? 0 : SLIDE_LIMIT_MS);
  };

  const view = recovery ? 'recovery' : mode;
  const views = leaving && !recovery && leaving.mode !== view ? [leaving.mode, view] : [view];
  const slide = (v) => {
    if (views.length === 1) return '';
    if (v !== view) return ` auth-leave ${leaving.forward ? 'to-left' : 'to-right'}`;
    return ` auth-enter ${leaving.forward ? 'from-right' : 'from-left'}`;
  };

  return (
    <div className="auth-page">
      <Brand />
      <main className="auth-main">
        <button
          type="button"
          className="btn btn-outline auth-lang"
          aria-label={`${t('languageLabel')}: ${lang === 'en' ? 'English' : 'Filipino'}`}
          onClick={() => setLang(lang === 'en' ? 'fil' : 'en')}
        >
          <Icon name="language" size={18} />
          {lang === 'en' ? 'English' : 'Filipino'}
        </button>
        <div className="auth-stage" ref={stage}>
          {views.map((v) => (
            <div
              key={v}
              className={`auth-view${slide(v)}`}
              aria-hidden={v !== view || undefined}
              inert={v !== view}
              onAnimationEnd={(e) => leaving && v === view && e.target === e.currentTarget && finish()}
            >
              <AuthForm
                view={v}
                email={email}
                setEmail={setEmail}
                onSwitch={switchTo}
                initialError={v === 'forgot' ? null : initialError}
              />
            </div>
          ))}
        </div>
      </main>
      <span className="visually-hidden" aria-live="polite">
        {view === 'forgot' ? t('forgotTitle') : view === 'recovery' ? t('newPasswordTitle') : ''}
      </span>
    </div>
  );
}

/** Navy side with the logo, one line about the portal and a sewn seam. */
export function Brand() {
  const { t } = useLanguage();
  return (
    <aside className="auth-brand">
      <div className="auth-brand-top">
        <span className="auth-logo">
          <img src="/logo_mark.png" alt="" />
        </span>
        <span className="stack">
          <b>{t('brandName')}</b>
          <span>{t('portalSubtitle')}</span>
        </span>
      </div>
      <p className="auth-tagline">{t('brandTitle')}</p>
      <svg className="auth-seam" viewBox="0 0 600 420" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
        <path className="fold" d="M-20 250C120 170 240 330 380 250S560 120 640 170V440H-20Z" />
        <path className="fold" d="M-20 330C130 260 260 400 400 325S560 230 640 260V440H-20Z" />
        <path className="stitch" d="M-20 268C120 188 240 348 380 268S560 138 640 188" />
        <path className="stitch stitch-gold" d="M-20 348C130 278 260 418 400 343S560 248 640 278" />
      </svg>
    </aside>
  );
}

function AuthForm({ view, email, setEmail, onSwitch, initialError }) {
  const { t } = useLanguage();
  const auth = useAuth();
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

  const title = recovery ? t('newPasswordTitle') : forgot ? t('forgotTitle') : t('loginTitle');
  const lead = recovery ? t('newPasswordBody') : forgot ? t('forgotBody') : null;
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
      <Icon name="check" size={18} /> {text}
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
          <Icon name="arrow_back" size={18} /> {t('backToLogin')}
        </button>
      )}
      <h1 className="auth-title" tabIndex={-1}>
        {title}
      </h1>
      {lead && <p className="auth-lead">{lead}</p>}

      {!recovery && (
        <TextField
          label={t('emailLabel')}
          type="email"
          value={email}
          onChange={setEmail}
          maxLength={FieldLimits.email}
          placeholder={t('emailHint')}
          autoComplete={forgot ? 'email' : 'username'}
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
          autoComplete={recovery ? 'new-password' : 'current-password'}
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
