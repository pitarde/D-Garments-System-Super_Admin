import { useState } from 'react';
import { errorText, useLanguage } from '../i18n/index.jsx';
import { useLoad, useRepo } from '../lib/context.jsx';
import { FieldLimits, PortalError, catalogCounts, parsePrice, peso, tidyName } from '../lib/models.js';
import { mapPortalError } from '../lib/repository.js';
import {
  Dialog,
  NoticeBox,
  SelectField,
  Spinner,
  StatusBadge,
  TextField,
  useConfirm,
  useDialogs,
  useMore,
} from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { Metrics, PageHead } from './Shell.jsx';

/**
 * Module 3 – Catalog and prices (Ken, 2026-12-21). Styles and operations
 * are always listed A–Z (Ken's M3-17 note: no up/down arrows). Overview first: the
 * styles with their counts; open a style for its operations, prices and
 * job roles. Only the Super Admin changes them; the apps read them.
 *
 * Ken's rules: a new price starts today or later (earlier work keeps the
 * old price); the first price also covers work already recorded; All
 * Around gets every operation; styles and operations are switched off,
 * never deleted.
 */
export function CatalogPage({ version, onChanged }) {
  const { t } = useLanguage();
  const repo = useRepo();
  const { open } = useDialogs();
  const data = useLoad(() => repo.catalog(), version);
  const [styleId, setStyleId] = useState(null);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');

  const changed = () => {
    data.reload();
    onChanged?.();
  };
  const catalog = data.data;
  const opened = catalog?.styles.find((s) => s.id === styleId);

  const styles = catalog?.styles ?? [];
  const inUse = styles.filter((s) => s.active);
  const all = catalogCounts(inUse.flatMap((s) => s.operations));
  const q = query.trim().toLowerCase();
  const shown = styles.filter((s) => {
    if (status === 'active' && !s.active) return false;
    if (status === 'off' && s.active) return false;
    if (!q) return true;
    return s.name.toLowerCase().includes(q) || s.operations.some((o) => o.name.toLowerCase().includes(q));
  });
  const more = useMore(shown, `${q}|${status}`);

  if (opened) {
    return (
      <StyleView
        style={opened}
        catalog={catalog}
        onBack={() => setStyleId(null)}
        onChanged={changed}
      />
    );
  }

  const n = (v) => (data.loading && !catalog ? '…' : String(v));

  const addStyle = () =>
    open((close) => (
      <StyleForm
        onClose={(saved) => {
          close();
          if (saved) changed();
        }}
      />
    ));

  return (
    <div className="page">
      <PageHead
        title={t('catalogTitle')}
        subtitle={t('catalogSubtitle')}
        action={
          <button type="button" className="btn btn-primary" onClick={addStyle}>
            <Icon name="add" /> {t('addStyle')}
          </button>
        }
      />
      <Metrics
        items={[
          { label: t('metricStyles'), value: n(inUse.length) },
          { label: t('metricOperations'), value: n(all.operations) },
          { label: t('metricRatePending'), value: n(all.pending), tone: 'warning' },
          { label: t('metricPlanned'), value: n(all.planned) },
        ]}
      />
      <div className="filter-bar">
        <div className="filter-search">
          <TextField
            label={t('search')}
            value={query}
            onChange={setQuery}
            maxLength={FieldLimits.search}
            placeholder={t('searchCatalogHint')}
          />
        </div>
        <div className="filter-selects filter-selects-1">
          <SelectField
            label={t('filterStatus')}
            value={status}
            onChange={(v) => setStatus(v ?? 'all')}
            options={[
              ['all', t('all')],
              ['active', t('statusInUse')],
              ['off', t('statusSwitchedOff')],
            ]}
          />
        </div>
      </div>

      {data.loading && !catalog ? (
        <div className="loading-box">
          <Spinner label={t('catalogTitle')} />
        </div>
      ) : data.error ? (
        <div>
          <NoticeBox kind="error">{errorText(t, mapPortalError(data.error).error)}</NoticeBox>
          <button type="button" className="btn btn-text" onClick={data.reload}>
            {t('retry')}
          </button>
        </div>
      ) : shown.length === 0 ? (
        <div className="empty-card">{styles.length === 0 ? t('noStylesYet') : t('noStylesMatch')}</div>
      ) : (
        <>
        <div className={`list-host${more.scroll}`}>
          <table className="table list-table">
            <thead>
              <tr>
                <th>{t('colStyle')}</th>
                <th>{t('colOperations')}</th>
                <th>{t('colRatePending')}</th>
                <th>{t('colPlanned')}</th>
                <th>{t('colStatus')}</th>
                <th>
                  <span className="visually-hidden">{t('openStyle')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {more.items.map((s) => {
                const c = catalogCounts(s.operations);
                return (
                  <tr key={s.id}>
                    <td>
                      <b>{s.name}</b>
                    </td>
                    <td>{c.operations}</td>
                    <td>
                      {c.pending > 0 ? (
                        <StatusBadge kind="pending">{t('ratePendingCount', { count: c.pending })}</StatusBadge>
                      ) : (
                        <span className="muted">{c.operations > 0 ? t('allPriced') : '—'}</span>
                      )}
                    </td>
                    <td>{c.planned > 0 ? c.planned : <span className="muted">—</span>}</td>
                    <td>
                      <StyleBadge active={s.active} />
                    </td>
                    <td className="cell-end">
                      <button
                        type="button"
                        className="btn btn-outline btn-small"
                        aria-label={`${t('openStyle')}: ${s.name}`}
                        onClick={() => setStyleId(s.id)}
                      >
                        {t('openStyle')} <Icon name="chevron_right" size={18} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="list-cards">
            {more.items.map((s) => {
              const c = catalogCounts(s.operations);
              return (
                <button type="button" className="card list-card" key={s.id} onClick={() => setStyleId(s.id)}>
                  <span className="card-top">
                    <b>{s.name}</b>
                    <StyleBadge active={s.active} />
                  </span>
                  <span className="small muted">{t('operationsCount', { count: c.operations })}</span>
                  {c.pending > 0 && (
                    <StatusBadge kind="pending">{t('ratePendingCount', { count: c.pending })}</StatusBadge>
                  )}
                  {c.planned > 0 && <span className="small muted">{t('plannedCount', { count: c.planned })}</span>}
                </button>
              );
            })}
          </div>
        </div>
        {more.button}
        </>
      )}
      <p className="small muted">{t('ratePendingNote')}</p>
    </div>
  );
}

function StyleBadge({ active }) {
  const { t } = useLanguage();
  return active ? (
    <StatusBadge kind="ok">{t('statusInUse')}</StatusBadge>
  ) : (
    <StatusBadge kind="error">{t('statusSwitchedOff')}</StatusBadge>
  );
}

/** Formats a "2026-12-21" date for the chosen language. */
function useDate() {
  const { lang } = useLanguage();
  const f = new Intl.DateTimeFormat(lang === 'fil' ? 'fil-PH' : 'en-PH', { dateStyle: 'medium' });
  return (iso) => f.format(new Date(`${iso}T00:00:00`));
}

/** Runs a change: busy flag, mapped error, toast. */
function useRunner() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async (action) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      setBusy(false);
      return true;
    } catch (e) {
      setError(mapPortalError(e).error);
      setBusy(false);
      return false;
    }
  };
  return { busy, error, setError, run };
}

// ---------------------------------------------------------------- one style

function StyleView({ style, catalog, onBack, onChanged }) {
  const { t } = useLanguage();
  const repo = useRepo();
  const confirm = useConfirm();
  const { open, showToast } = useDialogs();
  const date = useDate();
  const c = catalogCounts(style.operations);
  const roleName = Object.fromEntries(catalog.jobRoles.map((r) => [r.id, r.name]));
  // Listed A–Z (Ken, M3-17 note); the server sends them A–Z too.
  const ops = style.operations;
  const opsMore = useMore(ops, style.id);

  const dialog = (render) =>
    open((close) =>
      render((saved) => {
        close();
        if (saved) onChanged();
      }),
    );

  const rename = () => dialog((done) => <StyleForm existing={style} onClose={done} />);
  const addOperation = () =>
    dialog((done) => <OperationForm style={style} jobRoles={catalog.jobRoles} today={catalog.today} onClose={done} />);
  const editOperation = (op) =>
    dialog((done) => <OperationForm style={style} existing={op} jobRoles={catalog.jobRoles} onClose={done} />);
  const setPrice = (op) => dialog((done) => <PriceDialog operation={op} today={catalog.today} onClose={done} />);

  const switchStyle = async () => {
    if (style.active) {
      const ok = await confirm({
        title: t('switchOffStyleTitle'),
        body: t('switchOffStyleBody', { name: style.name }),
        confirmLabel: t('switchOff'),
      });
      if (!ok) return;
    }
    try {
      await repo.setStyleActive(style.id, !style.active);
      showToast(style.active ? t('styleSwitchedOff') : t('styleSwitchedOn'));
      onChanged();
    } catch (e) {
      showToast(errorText(t, mapPortalError(e).error));
    }
  };

  const roles = (op) =>
    op.jobRoleIds
      .map((id) => roleName[id])
      .filter(Boolean)
      .sort()
      .join(', ');
  const priceNow = (op) =>
    op.rate == null ? <StatusBadge kind="pending">{t('ratePending')}</StatusBadge> : <b>{peso(op.rate)}</b>;
  const next = (op) =>
    op.next ? (
      <span>
        {peso(op.next.rate)} <span className="small muted block">{t('fromDate', { date: date(op.next.from) })}</span>
      </span>
    ) : (
      <span className="muted">—</span>
    );
  const actions = (op) => (
    <span className="row-actions">
      <button type="button" className="btn btn-outline btn-small" onClick={() => setPrice(op)}>
        {t('setPrice')}
      </button>
      <button type="button" className="btn btn-outline btn-small" onClick={() => editOperation(op)}>
        {t('edit')}
      </button>
    </span>
  );

  return (
    <div className="page">
      <button type="button" className="btn btn-text back-link" onClick={onBack}>
        <Icon name="arrow_back" size={18} /> {t('allStyles')}
      </button>
      <PageHead
        title={style.name}
        subtitle={t('styleSubtitle')}
        action={
          <button type="button" className="btn btn-primary" onClick={addOperation}>
            <Icon name="add" /> {t('addOperation')}
          </button>
        }
      />
      <div className="style-tools">
        <StyleBadge active={style.active} />
        <button type="button" className="btn btn-outline btn-small" onClick={rename}>
          {t('renameStyle')}
        </button>
        <button
          type="button"
          className={`btn btn-small ${style.active ? 'btn-outline-danger' : 'btn-outline'}`}
          onClick={switchStyle}
        >
          {style.active ? t('switchOff') : t('switchOn')}
        </button>
      </div>
      {!style.active && <NoticeBox kind="pending">{t('styleOffNotice')}</NoticeBox>}
      <Metrics
        items={[
          { label: t('metricOperations'), value: String(c.operations) },
          { label: t('metricRatePending'), value: String(c.pending), tone: 'warning' },
          { label: t('metricPlanned'), value: String(c.planned) },
        ]}
      />
      <h2 className="section-title">{t('operationsHeading')}</h2>
      {ops.length === 0 ? (
        <div className="empty-card">{t('noOperationsYet')}</div>
      ) : (
        <>
        <div className={`list-host${opsMore.scroll}`}>
          <table className="table list-table">
            <thead>
              <tr>
                <th>{t('colOperation')}</th>
                <th>{t('colPriceNow')}</th>
                <th>{t('colNextPrice')}</th>
                <th>{t('colJobRoles')}</th>
                <th>{t('colStatus')}</th>
                <th>
                  <span className="visually-hidden">{t('colActions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {opsMore.items.map((op) => (
                <tr key={op.id} className={op.active ? undefined : 'row-off'}>
                  <td>
                    <b>{op.name}</b>
                  </td>
                  <td>{priceNow(op)}</td>
                  <td>{next(op)}</td>
                  <td className="small">{roles(op)}</td>
                  <td>
                    <StyleBadge active={op.active} />
                  </td>
                  <td className="cell-end">{actions(op)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="list-cards">
            {opsMore.items.map((op) => (
              <div className={`card list-card op-card${op.active ? '' : ' row-off'}`} key={op.id}>
                <span className="card-top">
                  <b>{op.name}</b>
                  <StyleBadge active={op.active} />
                </span>
                <dl className="mini-list">
                  <div>
                    <dt>{t('colPriceNow')}</dt>
                    <dd>{priceNow(op)}</dd>
                  </div>
                  <div>
                    <dt>{t('colNextPrice')}</dt>
                    <dd>{next(op)}</dd>
                  </div>
                  <div>
                    <dt>{t('colJobRoles')}</dt>
                    <dd>{roles(op)}</dd>
                  </div>
                </dl>
                <span className="card-foot">{actions(op)}</span>
              </div>
            ))}
          </div>
        </div>
        {opsMore.button}
        </>
      )}
      <p className="small muted">{t('allAroundNote')}</p>
    </div>
  );
}

// ------------------------------------------------------------------- dialogs

/** Add a style (existing = null) or rename one. */
function StyleForm({ existing, onClose }) {
  const { t } = useLanguage();
  const repo = useRepo();
  const { showToast } = useDialogs();
  const { busy, error, run } = useRunner();
  const [name, setName] = useState(existing?.name ?? '');
  const [fieldError, setFieldError] = useState(null);

  const save = async () => {
    const clean = tidyName(name);
    if (clean.length < 2) {
      setFieldError(t('catalogNameRule'));
      return;
    }
    const ok = await run(() => repo.saveStyle(existing?.id ?? null, clean));
    if (ok) {
      onClose(true);
      showToast(existing ? t('styleRenamed') : t('styleAdded', { name: clean }));
    }
  };
  const nameError =
    fieldError ??
    (error === PortalError.catalogNameTaken
      ? t('styleNameTaken')
      : error === PortalError.catalogNameInvalid
        ? t('catalogNameRule')
        : null);
  const otherError = error && !nameError ? errorText(t, error) : null;

  return (
    <Dialog
      title={existing ? t('renameStyle') : t('addStyle')}
      busy={busy}
      onClose={() => onClose(false)}
      actions={
        <>
          <button type="button" className="btn btn-outline" disabled={busy} onClick={() => onClose(false)}>
            {t('cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
            {busy ? <Spinner light label={t('saving')} /> : t('save')}
          </button>
        </>
      }
    >
      <TextField
        label={t('styleName')}
        value={name}
        onChange={(v) => {
          setName(v);
          setFieldError(null);
        }}
        maxLength={FieldLimits.catalogName}
        hint={existing ? t('renameHint') : t('styleNameHint')}
        error={nameError}
        autoFocus
        onEnter={save}
      />
      {otherError && <NoticeBox kind="error">{otherError}</NoticeBox>}
    </Dialog>
  );
}

/**
 * Add an operation to a style, or edit one: name and the job roles that
 * may record it (All Around is always on). Adding may also set its first
 * price; editing can switch it off or on.
 */
function OperationForm({ style, existing, jobRoles, today, onClose }) {
  const { t } = useLanguage();
  const repo = useRepo();
  const confirm = useConfirm();
  const { showToast } = useDialogs();
  const { busy, error, run } = useRunner();
  const [name, setName] = useState(existing?.name ?? '');
  const [roles, setRoles] = useState(() => new Set(existing?.jobRoleIds ?? []));
  const [price, setPrice] = useState('');
  const [errors, setErrors] = useState({});
  const editing = existing != null;

  const toggle = (id) =>
    setRoles((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const save = async () => {
    const e = {};
    const clean = tidyName(name);
    if (clean.length < 2) e.name = t('catalogNameRule');
    const rate = price.trim() ? parsePrice(price) : null;
    if (price.trim() && rate == null) e.price = t('priceRule');
    setErrors(e);
    if (Object.keys(e).length) return;
    const chosen = jobRoles.filter((r) => !r.getsAll && roles.has(r.id)).map((r) => r.id);
    const ok = await run(async () => {
      const id = await repo.saveOperation(existing?.id ?? null, style.id, clean, chosen);
      if (!editing && rate != null && id) await repo.setPrice(id, rate, today);
    });
    if (ok) {
      onClose(true);
      showToast(editing ? t('operationSaved') : t('operationAdded', { name: clean }));
    }
  };

  const switchOperation = async () => {
    if (existing.active) {
      const yes = await confirm({
        title: t('switchOffOperationTitle'),
        body: t('switchOffOperationBody', { name: existing.name }),
        confirmLabel: t('switchOff'),
      });
      if (!yes) return;
    }
    const ok = await run(() => repo.setOperationActive(existing.id, !existing.active));
    if (ok) {
      onClose(true);
      showToast(existing.active ? t('operationSwitchedOff') : t('operationSwitchedOn'));
    }
  };

  const nameError =
    errors.name ??
    (error === PortalError.catalogNameTaken
      ? t('operationNameTaken')
      : error === PortalError.catalogNameInvalid
        ? t('catalogNameRule')
        : null);
  const otherError = error && !nameError ? errorText(t, error) : null;

  return (
    <Dialog
      title={editing ? t('editOperation') : t('addOperationTo', { style: style.name })}
      busy={busy}
      onClose={() => onClose(false)}
      actions={
        <>
          <button type="button" className="btn btn-outline" disabled={busy} onClick={() => onClose(false)}>
            {t('cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
            {busy ? <Spinner light label={t('saving')} /> : t('save')}
          </button>
        </>
      }
    >
      <TextField
        label={t('operationName')}
        value={name}
        onChange={(v) => {
          setName(v);
          setErrors((x) => ({ ...x, name: undefined }));
        }}
        maxLength={FieldLimits.catalogName}
        hint={editing ? t('renameHint') : t('operationNameHint')}
        error={nameError}
        autoFocus
      />
      <fieldset className="check-group">
        <legend>{t('whoMayRecord')}</legend>
        {jobRoles.map((r) => (
          <label key={r.id} className="check-row">
            <input
              type="checkbox"
              checked={r.getsAll || roles.has(r.id)}
              disabled={r.getsAll || busy}
              onChange={() => toggle(r.id)}
            />
            <span>
              {r.name}
              {r.getsAll && <span className="small muted block">{t('getsAllOperations')}</span>}
            </span>
          </label>
        ))}
      </fieldset>
      {!editing && (
        <TextField
          label={t('firstPriceOptional')}
          value={price}
          onChange={(v) => {
            setPrice(v);
            setErrors((x) => ({ ...x, price: undefined }));
          }}
          maxLength={FieldLimits.price}
          inputMode="decimal"
          placeholder="0.00"
          hint={t('firstPriceHint')}
          error={errors.price}
        />
      )}
      {otherError && <NoticeBox kind="error">{otherError}</NoticeBox>}
      {editing && (
        <section className="access">
          <h3 className="access-title">{t('operationStatus')}</h3>
          <p className="small muted">{existing.active ? t('operationOnHelp') : t('operationOffHelp')}</p>
          <button
            type="button"
            className={`btn btn-small ${existing.active ? 'btn-outline-danger' : 'btn-outline'}`}
            disabled={busy}
            onClick={switchOperation}
          >
            {existing.active ? t('switchOff') : t('switchOn')}
          </button>
        </section>
      )}
    </Dialog>
  );
}

/**
 * Price of one operation: the price now, planned changes (can be
 * cancelled), the history, and a new price with its start date.
 */
function PriceDialog({ operation, today, onClose }) {
  const { t } = useLanguage();
  const repo = useRepo();
  const confirm = useConfirm();
  const { showToast } = useDialogs();
  const date = useDate();
  const { busy, error, run } = useRunner();
  const [price, setPrice] = useState('');
  const [from, setFrom] = useState(today);
  const [errors, setErrors] = useState({});
  const first = operation.rates.length === 0;
  const past = operation.rates.filter((r) => r.from <= today);

  const save = async () => {
    const e = {};
    const rate = parsePrice(price);
    if (rate == null) e.price = t('priceRule');
    if (!from) e.from = t('fieldRequired');
    else if (from < today) e.from = t('priceDateRule');
    setErrors(e);
    if (Object.keys(e).length) return;
    let start = from;
    const ok = await run(async () => {
      start = await repo.setPrice(operation.id, rate, from);
    });
    if (ok) {
      onClose(true);
      showToast(t('priceSaved', { price: peso(rate), date: date(start || from) }));
    }
  };

  const cancelPlanned = async (r) => {
    const yes = await confirm({
      title: t('cancelPriceTitle'),
      body: t('cancelPriceBody', { price: peso(r.rate), date: date(r.from) }),
      confirmLabel: t('cancelPrice'),
    });
    if (!yes) return;
    const ok = await run(() => repo.cancelPrice(r.id));
    if (ok) {
      onClose(true);
      showToast(t('priceCancelled'));
    }
  };

  const fieldErr =
    error === PortalError.priceInvalid
      ? { price: t('priceRule') }
      : error === PortalError.priceDatePast
        ? { from: t('priceDateRule') }
        : {};
  const otherError = error && !Object.keys(fieldErr).length ? errorText(t, error) : null;

  return (
    <Dialog
      title={t('priceTitle', { name: operation.name })}
      busy={busy}
      onClose={() => onClose(false)}
      actions={
        <>
          <button type="button" className="btn btn-outline" disabled={busy} onClick={() => onClose(false)}>
            {t('cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
            {busy ? <Spinner light label={t('saving')} /> : t('savePrice')}
          </button>
        </>
      }
    >
      <dl className="detail-list">
        <div className="detail-row">
          <dt>{t('colPriceNow')}</dt>
          <dd>
            {operation.rate == null ? (
              <StatusBadge kind="pending">{t('ratePending')}</StatusBadge>
            ) : (
              <b>{t('perPiece', { price: peso(operation.rate) })}</b>
            )}
          </dd>
        </div>
      </dl>

      <div className="form-grid">
        <TextField
          label={t('newPrice')}
          value={price}
          onChange={(v) => {
            setPrice(v);
            setErrors((x) => ({ ...x, price: undefined }));
          }}
          maxLength={FieldLimits.price}
          inputMode="decimal"
          placeholder="0.00"
          hint={t('priceHint')}
          error={errors.price ?? fieldErr.price}
          autoFocus
          onEnter={save}
        />
        <TextField
          label={t('startsOn')}
          type="date"
          value={from}
          onChange={(v) => {
            setFrom(v);
            setErrors((x) => ({ ...x, from: undefined }));
          }}
          hint={t('startsOnHint')}
          error={errors.from ?? fieldErr.from}
        />
      </div>
      {first ? (
        <NoticeBox kind="info">
          {operation.lines > 0 ? t('firstPriceCovers', { count: operation.lines }) : t('firstPriceNoLines')}
        </NoticeBox>
      ) : (
        <NoticeBox kind="info">{t('newPriceRule')}</NoticeBox>
      )}
      {otherError && <NoticeBox kind="error">{otherError}</NoticeBox>}

      {operation.planned.length > 0 && (
        <section>
          <h3 className="sub-title">{t('plannedPrices')}</h3>
          <ul className="price-list">
            {operation.planned.map((r) => (
              <li key={r.id}>
                <span>
                  <b>{peso(r.rate)}</b> <span className="muted">{t('fromDate', { date: date(r.from) })}</span>
                </span>
                <button
                  type="button"
                  className="btn btn-outline-danger btn-small"
                  disabled={busy}
                  onClick={() => cancelPlanned(r)}
                >
                  {t('cancelPrice')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <h3 className="sub-title">
          <Icon name="history" size={18} /> {t('priceHistory')}
        </h3>
        {past.length === 0 ? (
          <p className="small muted">{t('noPriceHistory')}</p>
        ) : (
          <ul className="price-list">
            {past.map((r, i) => (
              <li key={r.id}>
                <span>
                  <b>{peso(r.rate)}</b> <span className="muted">{t('fromDate', { date: date(r.from) })}</span>
                </span>
                <span className="small muted">{i === 0 ? t('inEffect') : t('replaced')}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Dialog>
  );
}
