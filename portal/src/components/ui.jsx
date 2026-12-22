import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { useT } from '../i18n/index.jsx';

// ----------------------------------------------------------------- messages

/** Coloured message box: info (blue), ok (green), pending (amber), error (red). */
export function NoticeBox({ kind = 'info', children }) {
  return (
    <div className={`notice notice-${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

/** Small status label (Pending / Declined / Active / Deactivated / 15+ days). */
export function StatusBadge({ kind = 'pending', children }) {
  return <span className={`badge badge-${kind}`}>{children}</span>;
}

export function Spinner({ light = false, label }) {
  return <span className={`spinner${light ? ' spinner-light' : ''}`} role="progressbar" aria-label={label} />;
}

/** Name initials in a cream circle (tables and cards, as in GPT's draft). */
export function Initials({ name }) {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  const text = parts.slice(0, 2).map((p) => p[0].toUpperCase()).join('');
  return (
    <span className="initials" aria-hidden="true">
      {text}
    </span>
  );
}

// ---------------------------------------------------------------- text boxes

/**
 * Label above the box (GPT's drafts), optional hint, inline error, a
 * character limit, and a "58/60" counter only near the limit (Ken's rule).
 */
export function TextField({
  label,
  value,
  onChange,
  maxLength,
  error,
  hint,
  type = 'text',
  multiline = false,
  rows = 3,
  suffix,
  labelExtra,
  readOnly = false,
  inputMode,
  autoComplete,
  autoFocus,
  placeholder,
  onEnter,
  name,
}) {
  const id = useId();
  const length = value?.length ?? 0;
  const showCounter = maxLength && length >= Math.floor(maxLength * 0.8);
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ');
  const common = {
    id,
    name,
    value: value ?? '',
    maxLength,
    readOnly,
    placeholder,
    autoComplete,
    autoFocus,
    inputMode,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': describedBy || undefined,
    onChange: (e) => onChange?.(e.target.value),
    className: `input${error ? ' input-error' : ''}${suffix ? ' input-with-suffix' : ''}`,
  };
  return (
    <div className="field">
      <div className="field-head">
        <label htmlFor={id}>{label}</label>
        {labelExtra}
      </div>
      <div className="input-wrap">
        {multiline ? (
          <textarea rows={rows} {...common} />
        ) : (
          <input
            type={type}
            {...common}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && onEnter) {
                e.preventDefault();
                onEnter();
              }
            }}
          />
        )}
        {suffix && <div className="input-suffix">{suffix}</div>}
      </div>
      <div className="field-foot">
        <div>
          {error && (
            <p className="field-error" id={`${id}-error`}>
              {error}
            </p>
          )}
          {hint && !error && (
            <p className="field-hint" id={`${id}-hint`}>
              {hint}
            </p>
          )}
        </div>
        {showCounter && (
          <span className={`counter${length >= maxLength ? ' counter-full' : ''}`}>
            {length}/{maxLength}
          </span>
        )}
      </div>
    </div>
  );
}

export function SelectField({ label, value, onChange, options, error, placeholder, disabled }) {
  const id = useId();
  return (
    <div className="field">
      <div className="field-head">
        <label htmlFor={id}>{label}</label>
      </div>
      <select
        id={id}
        className={`input select${error ? ' input-error' : ''}`}
        value={value ?? ''}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        onChange={(e) => onChange(e.target.value || null)}
      >
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
      {error && <p className="field-error">{error}</p>}
    </div>
  );
}

// -------------------------------------------------------------------- dialogs

/**
 * A window over the page (max 560 px wide, the page behind is locked).
 * Esc closes it unless `busy`. Actions: Cancel left, main action right.
 */
export function Dialog({ title, children, actions, onClose, busy = false, wide = false }) {
  const titleId = useId();
  const box = useRef(null);
  useEffect(() => {
    const previous = document.activeElement;
    const first = box.current?.querySelector('[autofocus], input, textarea, select, button');
    first?.focus();
    return () => previous?.focus?.();
  }, []);
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !busy) onClose?.();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onClose]);
  return (
    <div className="overlay">
      <div
        className={`dialog${wide ? ' dialog-wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={box}
      >
        <h2 id={titleId} className="dialog-title">
          {title}
        </h2>
        <div className="dialog-body">{children}</div>
        {actions && <div className="dialog-actions">{actions}</div>}
      </div>
    </div>
  );
}

const DialogHostContext = createContext(null);

/**
 * Lets any screen open a confirmation, the "shown once" password window or a
 * short message (toast) with one call.
 */
export function DialogHost({ children }) {
  const [stack, setStack] = useState([]);
  const [toast, setToast] = useState(null);

  const open = useCallback(
    (render) =>
      new Promise((resolve) => {
        const key = Math.random().toString(36).slice(2);
        const close = (result) => {
          setStack((s) => s.filter((d) => d.key !== key));
          resolve(result);
        };
        setStack((s) => [...s, { key, render, close }]);
      }),
    [],
  );

  const showToast = useCallback((text) => {
    setToast({ text, id: Date.now() });
  }, []);
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(timer);
  }, [toast]);

  return (
    <DialogHostContext.Provider value={{ open, showToast }}>
      {children}
      {stack.map((d) => (
        <div key={d.key}>{d.render(d.close)}</div>
      ))}
      {toast && (
        <div className="toast" role="status" key={toast.id}>
          {toast.text}
        </div>
      )}
    </DialogHostContext.Provider>
  );
}

export const useDialogs = () => useContext(DialogHostContext);

/** Destructive actions ask first: Cancel (safe, focused) + a red confirm. */
export function useConfirm() {
  const { open } = useDialogs();
  const t = useT();
  return useCallback(
    ({ title, body, confirmLabel, danger = true }) =>
      open((close) => (
        <Dialog
          title={title}
          onClose={() => close(false)}
          actions={
            <>
              <button type="button" className="btn btn-outline" autoFocus onClick={() => close(false)}>
                {t('cancel')}
              </button>
              <button
                type="button"
                className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
                onClick={() => close(true)}
              >
                {confirmLabel}
              </button>
            </>
          }
        >
          <p>{body}</p>
        </Dialog>
      )),
    [open, t],
  );
}

/**
 * Shows a temporary password ONCE (Ken, 2026-12-17): large, selectable, with
 * a Copy button and whether the email went out. Not stored anywhere.
 */
export function usePasswordOnce() {
  const { open, showToast } = useDialogs();
  const t = useT();
  return useCallback(
    ({ title, name, email, result }) =>
      open((close) => (
        <Dialog
          title={title}
          onClose={() => close()}
          actions={
            <button type="button" className="btn btn-primary" onClick={() => close()}>
              {t('done')}
            </button>
          }
        >
          <p>{t('passwordFor', { name })}</p>
          <div className="password-once">
            <code data-testid="temporary-password">{result.password}</code>
            <button
              type="button"
              className="btn btn-text"
              aria-label={t('copy')}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(result.password);
                } catch {
                  /* clipboard not allowed: the password stays selectable */
                }
                showToast(t('passwordCopied'));
              }}
            >
              {t('copy')}
            </button>
          </div>
          <NoticeBox kind={result.emailSent ? 'ok' : 'pending'}>
            {result.emailSent ? t('passwordEmailed', { email }) : t('passwordNotEmailed')}
          </NoticeBox>
          <p className="small muted">{t('passwordShownOnce')}</p>
        </Dialog>
      )),
    [open, showToast, t],
  );
}

// ------------------------------------------------------------ long lists

/** How many rows a list shows before "See all" (Ken's M4-06 note). */
export const PAGE_SIZE = 10;

/**
 * Ken's M4-06 note (2026-12-21): every list and table shows 10 rows, then a
 * "See all (N)" button opens the full list in a scrollable box ("Show
 * fewer" closes it). The list closes again when its filters change
 * (`resetKey`). Use: `const more = useMore(rows, key)`, render `more.items`,
 * add `more.scroll` to the list-host class and put `more.button` under it.
 */
export function useMore(rows, resetKey = '') {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(resetKey);
  if (key !== resetKey) {
    setKey(resetKey);
    setOpen(false);
  }
  const extra = rows.length > PAGE_SIZE;
  const expanded = open && extra;
  return {
    items: expanded ? rows : rows.slice(0, PAGE_SIZE),
    scroll: expanded ? ' list-scroll' : '',
    button: extra ? (
      <div className="more-row">
        <span className="small muted">
          {expanded ? t('showingAll', { count: rows.length }) : t('showingSome', { shown: PAGE_SIZE, count: rows.length })}
        </span>
        <button
          type="button"
          className="btn btn-outline btn-small"
          aria-expanded={expanded}
          onClick={() => setOpen((v) => !v)}
        >
          {expanded ? t('showFewer') : t('seeAllCount', { count: rows.length })}
        </button>
      </div>
    ) : null,
  };
}
