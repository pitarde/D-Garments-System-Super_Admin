import { useState } from 'react';
import { errorText, useLanguage } from '../i18n/index.jsx';
import { useLoad, useRepo } from '../lib/context.jsx';
import { FieldLimits, PortalError, catalogCounts, parsePrice, peso, tidyName } from '../lib/models.js';
import { mapPortalError } from '../lib/repository.js';
import {
  ActionRow,
  Dialog,
  NoticeBox,
  SearchBox,
  Skeleton,
  Spinner,
  StatusBadge,
  TextField,
  useConfirm,
  useDialogs,
  useMore,
} from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { ImageButton, ImageDialog } from './ImageDialog.jsx';
import { PageHead } from './Shell.jsx';

/**
 * Module 3 – Catalog and prices (Ken, 2026-12-21). Styles and operations
 * are always listed A–Z (Ken's M3-17 note: no up/down arrows). The styles
 * first; open one for its operations, prices and job roles. Both lists have
 * the same tabs: All, Without a price (what Ken still has to do) and
 * Switched off (redesign, 2026-12-24). Only the Super Admin changes them;
 * the apps read them.
 *
 * Ken's rules: a new price starts today or later (earlier work keeps the
 * old price); the first price also covers work already recorded; All
 * Around gets every operation. Whatever can be added can be deleted (Ken,
 * 2026-12-26): at once when nobody used it, else after switching it off;
 * recorded output always keeps it. Each one can have an image (optional),
 * which employees open in the app.
 */
export function CatalogPage({ version, onChanged }) {
  const { t } = useLanguage();
  const repo = useRepo();
  const { open } = useDialogs();
  const remove = useDelete();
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
  const inTab = {
    all: () => true,
    noPrice: (s) => s.active && catalogCounts(s.operations).pending > 0,
    off: (s) => !s.active,
  };
  const q = query.trim().toLowerCase();
  /** The operations a search found, when the style's own name doesn't match. */
  const found = (s) =>
    q && !s.name.toLowerCase().includes(q) ? s.operations.filter((o) => o.name.toLowerCase().includes(q)) : [];
  const shown = styles.filter(
    (s) => inTab[status](s) && (!q || s.name.toLowerCase().includes(q) || found(s).length > 0),
  );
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

  const addStyle = () =>
    open((close) => (
      <StyleForm
        onClose={(saved) => {
          close();
          if (saved) changed();
        }}
      />
    ));

  const editImage = (s) =>
    open((close) => (
      <ImageDialog
        kind="style"
        item={s}
        onClose={(saved) => {
          close();
          if (saved) changed();
        }}
      />
    ));

  const about = (s) => {
    const hits = found(s);
    return hits.length > 0
      ? hits.map((o) => o.name).join(', ')
      : t('operationsCount', { count: catalogCounts(s.operations).operations });
  };

  return (
    <div className="page">
      <PageHead
        title={t('catalogTitle')}
        action={
          <button type="button" className="btn btn-primary" onClick={addStyle}>
            <Icon name="add" /> {t('addStyle')}
          </button>
        }
      />
      <section className="ov-card list-section" aria-label={t('catalogTitle')}>
        <ListBar
          tab={status}
          onTab={setStatus}
          counts={catalog && Object.fromEntries(Object.entries(inTab).map(([k, f]) => [k, styles.filter(f).length]))}
          query={query}
          onQuery={setQuery}
          hint={t('searchCatalogHint')}
        />
        {status === 'noPrice' && <p className="list-note">{t('ratePendingNote')}</p>}
        {data.error ? (
          <div>
            <NoticeBox kind="error">{errorText(t, mapPortalError(data.error).error)}</NoticeBox>
            <button type="button" className="btn btn-text" onClick={data.reload}>
              {t('retry')}
            </button>
          </div>
        ) : !catalog ? (
          <div className="skeleton-rows" role="progressbar" aria-label={t('catalogTitle')}>
            {[1, 2, 3].map((x) => (
              <Skeleton key={x} height={48} />
            ))}
          </div>
        ) : shown.length === 0 ? (
          <Empty
            tab={status}
            query={q}
            none={styles.length === 0 ? t('noStylesYet') : t('nothingHere')}
            onClear={() => setQuery('')}
          />
        ) : (
          <>
            <div className={`list-host${more.scroll}`}>
              <table className="table list-table people-table">
                <thead>
                  <tr>
                    <th>{t('colStyle')}</th>
                    <th>{t('colPrices')}</th>
                    <th>
                      <span className="visually-hidden">{t('openStyle')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {more.items.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <Item name={s.name} about={about(s)} off={!s.active} icon="checkroom_outlined" />
                      </td>
                      <td>
                        <Prices operations={s.operations} />
                      </td>
                      <td className="cell-end">
                        <span className="row-actions">
                          <ImageButton item={s} onClick={() => editImage(s)} />
                          <button
                            type="button"
                            className="btn btn-soft"
                            aria-label={`${t('openStyle')}: ${s.name}`}
                            onClick={() => setStyleId(s.id)}
                          >
                            {t('openStyle')}
                          </button>
                          <DeleteButton name={s.name} onClick={async () => (await remove('style', s)) && changed()} />
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="list-cards">
                {more.items.map((s) => (
                  <div className="card-with-bin" key={s.id}>
                    <button type="button" className="person-card" onClick={() => setStyleId(s.id)}>
                      <Item name={s.name} about={about(s)} off={!s.active} icon="checkroom_outlined" />
                      <Prices operations={s.operations} />
                      <Icon name="chevron_right" size={20} className="ov-go" />
                    </button>
                    <span className="card-tools">
                      <ImageButton item={s} onClick={() => editImage(s)} />
                      <DeleteButton name={s.name} onClick={async () => (await remove('style', s)) && changed()} />
                    </span>
                  </div>
                ))}
              </div>
            </div>
            {more.button}
          </>
        )}
      </section>
    </div>
  );
}

/** Tabs (All, Without a price, Switched off) and the search. */
function ListBar({ tab, onTab, counts, query, onQuery, hint }) {
  const { t } = useLanguage();
  return (
    <div className="list-bar">
      <div className="segmented segmented-3" role="tablist" aria-label={t('filterStatus')}>
        {[
          ['all', t('all')],
          ['noPrice', t('tabNoPrice')],
          ['off', t('statusSwitchedOff')],
        ].map(([id, label]) => (
          <button
            type="button"
            role="tab"
            key={id}
            aria-selected={tab === id}
            className={`seg${tab === id ? ' seg-on' : ''}`}
            onClick={() => onTab(id)}
          >
            {label} {counts && <span className="seg-count">{counts[id]}</span>}
          </button>
        ))}
      </div>
      <SearchBox
        label={t('search')}
        value={query}
        onChange={onQuery}
        maxLength={FieldLimits.search}
        placeholder={hint}
      />
    </div>
  );
}

/** Nothing to show: no match, nothing left to price (good), or no items. */
function Empty({ tab, query, none, onClear }) {
  const { t } = useLanguage();
  const done = !query && tab === 'noPrice';
  return (
    <div className="empty">
      <span className={`chip${done ? ' chip-ok' : ''}`}>
        <Icon name={query ? 'search' : done ? 'check' : 'checkroom_outlined'} size={24} />
      </span>
      <p>{query ? t('noMatches') : done ? t('allPricedLong') : none}</p>
      {query && (
        <button type="button" className="btn btn-outline" onClick={onClear}>
          {t('clearSearch')}
        </button>
      )}
    </div>
  );
}

/** A name with a line under it; "Switched off" only when it is. */
function Item({ name, about, off, icon }) {
  const { t } = useLanguage();
  return (
    <span className={`person${off ? ' item-off' : ''}`}>
      {icon && (
        <span className="chip">
          <Icon name={icon} size={20} />
        </span>
      )}
      <span className="person-text">
        <span className="item-name">
          <b>{name}</b>
          {off && <StatusBadge kind="error">{t('statusSwitchedOff')}</StatusBadge>}
        </span>
        {about && <span>{about}</span>}
      </span>
    </span>
  );
}

function Prices({ operations }) {
  const { t } = useLanguage();
  const c = catalogCounts(operations);
  return (
    <span className="last-used">
      {c.pending > 0 ? (
        <StatusBadge kind="pending">{t('ratePendingCount', { count: c.pending })}</StatusBadge>
      ) : c.operations > 0 ? (
        <span className="all-priced">
          <Icon name="check" size={18} /> {t('allPriced')}
        </span>
      ) : (
        <span className="muted">—</span>
      )}
      {c.planned > 0 && <span className="small muted">{t('plannedCount', { count: c.planned })}</span>}
    </span>
  );
}

/**
 * Deletes a style or an operation after a question. When employees already
 * recorded with it and it is still on, it offers to switch it off instead.
 * Returns true when something changed.
 */
function useDelete() {
  const { t } = useLanguage();
  const repo = useRepo();
  const confirm = useConfirm();
  const { showToast } = useDialogs();
  return async (kind, item) => {
    const isStyle = kind === 'style';
    const used = isStyle ? item.operations.some((o) => o.lines > 0) : item.lines > 0;
    const off = used && item.active;
    const ok = await confirm({
      title: t(off ? 'deleteUsedTitle' : 'deleteTitle', { name: item.name }),
      body: off
        ? t('deleteUsedBody')
        : isStyle
          ? t('deleteStyleBody', { count: item.operations.length })
          : t('deleteOperationBody'),
      confirmLabel: off ? t('switchOff') : t('deleteWord'),
    });
    if (!ok) return false;
    try {
      if (off) await (isStyle ? repo.setStyleActive : repo.setOperationActive)(item.id, false);
      else {
        await (isStyle ? repo.deleteStyle : repo.deleteOperation)(item.id);
        repo.removeImages([item, ...(isStyle ? item.operations : [])].map((x) => x.image).filter(Boolean));
      }
      showToast(off ? t('switchedOffNowDelete', { name: item.name }) : t('itemDeleted', { name: item.name }));
      return off ? 'off' : 'deleted';
    } catch (e) {
      showToast(errorText(t, mapPortalError(e).error));
      return false;
    }
  };
}

/** The bin at the end of a row. */
function DeleteButton({ name, onClick }) {
  const { t } = useLanguage();
  return (
    <button
      type="button"
      className="btn btn-outline-danger btn-bin"
      aria-label={`${t('deleteWord')}: ${name}`}
      title={t('deleteWord')}
      onClick={onClick}
    >
      <Icon name="delete_outlined" size={20} />
    </button>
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
  const remove = useDelete();
  const [tab, setTab] = useState('all');
  const [query, setQuery] = useState('');
  const roleName = Object.fromEntries(catalog.jobRoles.map((r) => [r.id, r.name]));
  // Listed A–Z (Ken, M3-17 note); the server sends them A–Z too.
  const inTab = {
    all: () => true,
    noPrice: (o) => o.active && o.rate == null,
    off: (o) => !o.active,
  };
  const q = query.trim().toLowerCase();
  const ops = style.operations.filter((o) => inTab[tab](o) && o.name.toLowerCase().includes(q));
  const opsMore = useMore(ops, `${style.id}|${tab}|${q}`);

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
  const editImage = (op) => dialog((done) => <ImageDialog kind="operation" item={op} onClose={done} />);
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

  const removeStyle = async () => {
    const done = await remove('style', style);
    if (done === 'deleted') onBack();
    if (done) onChanged();
  };

  const roles = (op) =>
    op.jobRoleIds
      .map((id) => roleName[id])
      .filter(Boolean)
      .sort()
      .join(', ');
  /** The price now, and the next one with its date when it is planned. */
  const price = (op) => (
    <span className="price-cell">
      {op.rate == null ? (
        <StatusBadge kind="pending">{t('ratePending')}</StatusBadge>
      ) : (
        <b className="price-now">{peso(op.rate)}</b>
      )}
      {op.next && (
        <span className="price-next">
          <Icon name="schedule" size={16} label={t('colNextPrice')} />
          <b>{peso(op.next.rate)}</b>
          <span>{t('fromDate', { date: date(op.next.from) })}</span>
        </span>
      )}
    </span>
  );
  const actions = (op) => (
    <span className="row-actions">
      <ImageButton item={op} onClick={() => editImage(op)} />
      <button type="button" className="btn btn-outline" onClick={() => editOperation(op)}>
        {t('edit')}
      </button>
      <button type="button" className="btn btn-soft" onClick={() => setPrice(op)}>
        {t('setPrice')}
      </button>
      <DeleteButton name={op.name} onClick={async () => (await remove('operation', op)) && onChanged()} />
    </span>
  );

  return (
    <div className="page">
      <button type="button" className="btn btn-text back-link" onClick={onBack}>
        <Icon name="arrow_back" size={18} /> {t('allStyles')}
      </button>
      <PageHead
        title={style.name}
        action={
          <div className="head-actions">
            <button
              type="button"
              className={`btn ${style.active ? 'btn-outline-danger' : 'btn-outline'}`}
              onClick={switchStyle}
            >
              {style.active ? t('switchOff') : t('switchOn')}
            </button>
            <button type="button" className="btn btn-outline-danger" onClick={removeStyle}>
              <Icon name="delete_outlined" size={18} /> {t('deleteWord')}
            </button>
            <button type="button" className="btn btn-outline" onClick={rename}>
              {t('renameStyle')}
            </button>
            <button type="button" className="btn btn-primary" onClick={addOperation}>
              <Icon name="add" /> {t('addOperation')}
            </button>
          </div>
        }
      />
      {!style.active && <NoticeBox kind="pending">{t('styleOffNotice')}</NoticeBox>}
      <section className="ov-card list-section" aria-label={t('operationsHeading')}>
        <ListBar
          tab={tab}
          onTab={setTab}
          counts={Object.fromEntries(Object.entries(inTab).map(([k, f]) => [k, style.operations.filter(f).length]))}
          query={query}
          onQuery={setQuery}
          hint={t('searchOperationHint')}
        />
        {ops.length === 0 ? (
          <Empty
            tab={style.operations.length === 0 ? 'all' : tab}
            query={q}
            none={style.operations.length === 0 ? t('noOperationsYet') : t('nothingHere')}
            onClear={() => setQuery('')}
          />
        ) : (
          <>
            <div className={`list-host${opsMore.scroll}`}>
              <table className="table list-table people-table">
                <thead>
                  <tr>
                    <th>{t('colOperation')}</th>
                    <th>{t('colPriceNow')}</th>
                    <th>{t('colJobRoles')}</th>
                    <th>
                      <span className="visually-hidden">{t('colActions')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {opsMore.items.map((op) => (
                    <tr key={op.id}>
                      <td>
                        <Item name={op.name} off={!op.active} />
                      </td>
                      <td>{price(op)}</td>
                      <td>{roles(op)}</td>
                      <td className="cell-end">{actions(op)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="list-cards">
                {opsMore.items.map((op) => (
                  <div className="person-card op-item" key={op.id}>
                    <Item name={op.name} about={roles(op)} off={!op.active} />
                    {price(op)}
                    {actions(op)}
                  </div>
                ))}
              </div>
            </div>
            {opsMore.button}
          </>
        )}
      </section>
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
      closeX
      onClose={() => onClose(false)}
      actions={
        <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
          {busy ? <Spinner light label={t('saving')} /> : t('save')}
        </button>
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
        placeholder={t('styleNameHint')}
        hint={existing ? t('renameHint') : undefined}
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
      closeX
      onClose={() => onClose(false)}
      actions={
        <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
          {busy ? <Spinner light label={t('saving')} /> : t('save')}
        </button>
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
        hint={editing ? t('renameHint') : undefined}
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
            <span>{r.name}</span>
            {r.getsAll && <span className="small muted">{t('getsAllOperations')}</span>}
          </label>
        ))}
      </fieldset>
      {!editing && (
        <TextField
          label={t('pricePerPiece')}
          labelExtra={<span className="optional">{t('optional')}</span>}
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
          <ActionRow
            icon={existing.active ? 'block' : 'check'}
            label={existing.active ? t('switchOff') : t('switchOn')}
            danger={existing.active}
            disabled={busy}
            onClick={switchOperation}
          />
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
      closeX
      onClose={() => onClose(false)}
      actions={
        <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
          {busy ? <Spinner light label={t('saving')} /> : t('savePrice')}
        </button>
      }
    >
      <div className="price-box">
        <span>{t('colPriceNow')}</span>
        {operation.rate == null ? (
          <StatusBadge kind="pending">{t('ratePending')}</StatusBadge>
        ) : (
          <b>{t('perPiece', { price: peso(operation.rate) })}</b>
        )}
      </div>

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
          error={errors.from ?? fieldErr.from}
        />
      </div>
      <p className="small muted">
        {!first
          ? t('newPriceRule')
          : operation.lines > 0
            ? t('firstPriceCovers', { count: operation.lines })
            : t('firstPriceNoLines')}
      </p>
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
      {past.length > 0 && (
        <section>
          <h3 className="sub-title">
            <Icon name="history" size={18} /> {t('priceHistory')}
          </h3>
          <ul className="price-list">
            {past.map((r, i) => (
              <li key={r.id}>
                <span>
                  <b>{peso(r.rate)}</b> <span className="muted">{t('fromDate', { date: date(r.from) })}</span>
                </span>
                {i === 0 && <StatusBadge kind="ok">{t('inEffect')}</StatusBadge>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </Dialog>
  );
}
