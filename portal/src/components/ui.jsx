import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { useT } from '../i18n/index.jsx';
import { initials } from '../lib/models.js';
import { useScrollLock } from '../lib/scrollLock.js';
import { Icon } from './icons.jsx';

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

/** Grey blocks in the shape of what is coming (they show only after 0.2 s). */
export function Skeleton({ height, width }) {
  return <span className="skeleton" style={{ height, width }} aria-hidden="true" />;
}

/** A search box with an icon; the label is for screen readers only. */
export function SearchBox({ label, value, onChange, maxLength, placeholder }) {
  const near = maxLength && value.length >= Math.floor(maxLength * 0.8);
  return (
    <div className="search-box">
      <Icon name="search" size={20} />
      <input
        className="input"
        type="search"
        aria-label={label}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
      {near && (
        <span className={`counter${value.length >= maxLength ? ' counter-full' : ''}`}>
          {value.length}/{maxLength}
        </span>
      )}
    </div>
  );
}

/**
 * Headline numbers with an icon: [{ icon, label, value, note }]; the first
 * one is the most important (navy). Until `ready` they are grey shapes.
 */
export function KpiCards({ label, items, ready }) {
  return (
    <section className="kpis" aria-label={label} aria-busy={!ready}>
      {items.map((x) => (
        <div className="kpi" key={x.label}>
          <span className="kpi-label">
            <span className="chip">
              <Icon name={x.icon} size={20} />
            </span>
            {x.label}
          </span>
          {ready ? (
            <>
              <b className="kpi-value">{x.value}</b>
              {x.note && <span className="kpi-note">{x.note}</span>}
            </>
          ) : (
            <Skeleton height={32} width="70%" />
          )}
        </div>
      ))}
    </section>
  );
}

/**
 * "↑ 20%": a change in percent. Down is amber only when it is a `warn`ing
 * (default: every drop); otherwise it is plain.
 */
export function DeltaPill({ pct, warn = pct < 0 }) {
  const t = useT();
  const tone = warn ? 'delta-down' : pct > 0 ? 'delta-up' : 'delta-flat';
  return (
    <span className={`delta ${tone}`}>
      {pct !== 0 && <Icon name={pct > 0 ? 'arrow_upward' : 'arrow_downward'} size={14} />}
      <span>{Math.abs(pct)}%</span>
      {pct !== 0 && <span className="visually-hidden">{t(pct > 0 ? 'ovMore' : 'ovLess')}</span>}
    </span>
  );
}

/** Round initials, name and a line under it: the Gmail or the job role. */
export function Person({ name, email }) {
  return (
    <span className="person">
      <span className="avatar" aria-hidden="true">
        {initials(name)}
      </span>
      <span className="person-text">
        <b className="ellipsis">{name}</b>
        <span className="ellipsis">{email}</span>
      </span>
    </span>
  );
}

/** One of two or three choices side by side, in Ken's filter style. */
export function ChoiceField({ label, value, onChange, options, error, disabled }) {
  const id = useId();
  return (
    <fieldset className="field choice" disabled={disabled} aria-describedby={error ? `${id}-error` : undefined}>
      <legend>{label}</legend>
      <div className={`segmented${error ? ' segmented-error' : ''}`}>
        {options.map(([v, text]) => (
          <label className={`seg${v === value ? ' seg-on' : ''}`} key={v}>
            <input
              type="radio"
              className="visually-hidden"
              name={id}
              value={v}
              checked={v === value}
              onChange={() => onChange(v)}
            />
            {text}
          </label>
        ))}
      </div>
      {error && (
        <p className="field-error" id={`${id}-error`}>
          {error}
        </p>
      )}
    </fieldset>
  );
}

/** An action as a row in a window (Access); red when it takes something away. */
export function ActionRow({ icon, label, danger, disabled, onClick }) {
  return (
    <button type="button" className={`ov-row${danger ? ' row-danger' : ''}`} disabled={disabled} onClick={onClick}>
      <span className="chip">
        <Icon name={icon} size={20} />
      </span>
      <span className="ov-row-label">{label}</span>
      <Icon name="chevron_right" size={20} className="ov-go" />
    </button>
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
 * `closeX` = an X at the top right instead of a Close button.
 * `fixed` = always the same size, for lists of any length: only the list
 * scrolls (Ken, 2026-12-24); `top` stays above it (the total).
 * `fixed="small"` for lists that are usually short.
 */
export function Dialog({ title, children, actions, onClose, busy = false, wide = false, closeX = false, fixed = false, top }) {
  const t = useT();
  const titleId = useId();
  const box = useRef(null);
  // Where the focus was before the window opened (read before autoFocus).
  const [previous] = useState(() => document.activeElement);
  useEffect(() => {
    if (!box.current?.contains(document.activeElement)) {
      box.current?.querySelector('input, textarea, select, button')?.focus();
    }
    return () => previous?.focus?.();
  }, [previous]);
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
        className={`dialog${wide ? ' dialog-wide' : ''}${fixed ? ' dialog-fixed' : ''}${fixed === 'small' ? ' dialog-fixed-small' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={box}
      >
        <div className="dialog-head">
          <h2 id={titleId} className="dialog-title">
            {title}
          </h2>
          {closeX && (
            <button type="button" className="icon-btn" aria-label={t('close')} disabled={busy} onClick={onClose}>
              <Icon name="close" size={20} />
            </button>
          )}
        </div>
        {top}
        <div className="dialog-body">{children}</div>
        {actions && <div className="dialog-actions">{actions}</div>}
      </div>
    </div>
  );
}

const DialogHostContext = createContext(null);

/**
 * Lets any screen open a confirmation, another window or a
 * short message (toast) with one call. While a window is open the page (and
 * any window under it) stands still and can't be clicked or reached by Tab.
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
        setStack((s) => [...s, { key, render, close, resolve }]);
      }),
    [],
  );

  // Logged out: nothing that was open may stay on the screen.
  const closeAll = useCallback(() => {
    setStack((s) => {
      s.forEach((d) => d.resolve(undefined));
      return [];
    });
  }, []);

  const covered = stack.length > 0;
  useScrollLock(covered);

  const showToast = useCallback((text) => {
    setToast({ text, id: Date.now() });
  }, []);
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(timer);
  }, [toast]);

  return (
    <DialogHostContext.Provider value={{ open, showToast, closeAll }}>
      <div inert={covered}>{children}</div>
      {stack.map((d, i) => (
        <div key={d.key} inert={i < stack.length - 1}>
          {d.render(d.close)}
        </div>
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
 * After an account is made: how the person signs in the first time, and
 * whether the email went out (Ken, 2026-12-24: no generated password).
 */
export function useAccountCreated() {
  const { open } = useDialogs();
  const t = useT();
  return useCallback(
    ({ name, email, emailSent }) =>
      open((close) => (
        <Dialog
          title={t('accountCreatedTitle')}
          onClose={() => close()}
          actions={
            <button type="button" className="btn btn-primary" onClick={() => close()}>
              {t('done')}
            </button>
          }
        >
          <p>{t('firstSignIn', { name, email })}</p>
          <NoticeBox kind={emailSent ? 'ok' : 'pending'}>
            {t(emailSent ? 'readyEmailSent' : 'readyEmailFailed')}
          </NoticeBox>
        </Dialog>
      )),
    [open, t],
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
