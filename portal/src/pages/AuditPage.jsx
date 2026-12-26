import { useState } from 'react';
import { errorText, useLanguage } from '../i18n/index.jsx';
import { useClock, useLoad, useRepo } from '../lib/context.jsx';
import { FieldLimits, nameDeleted, peso } from '../lib/models.js';
import { manilaDate, periodRange } from '../lib/oversight.js';
import { mapPortalError } from '../lib/repository.js';
import { Dialog, NoticeBox, SearchBox, Skeleton, useDialogs, useMore } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { PageHead } from './Shell.jsx';
import { PeriodSelect, useFormats } from './oversightParts.jsx';

/** Every kind of change with its icon (the same ones as in the side bar). */
const KINDS = {
  output: 'edit_outlined',
  payment: 'payments_outlined',
  account: 'groups_outlined',
  signup: 'how_to_reg_outlined',
  catalog: 'checkroom_outlined',
  price: 'price_change_outlined',
};

/**
 * Module 4 – Audit trail (Ken, 2026-12-21: everything): Dina's changes to
 * recorded output, payments and adjustments, accounts, sign-up requests, the
 * catalog and prices – who, what and when, newest first. Read only; the log
 * itself can never be changed. Since 2026-12-24 a list grouped by day.
 */
export function AuditPage({ version }) {
  const { t } = useLanguage();
  const repo = useRepo();
  const today = manilaDate(useClock()());
  const { open } = useDialogs();
  const f = useFormats();
  const describe = useDescribe();
  const [period, setPeriod] = useState({ period: 'last30', from: today, to: today });
  const [kind, setKind] = useState(null);
  const [who, setWho] = useState(null);
  const [query, setQuery] = useState('');
  const [from, to] = period.period === 'custom' ? [period.from, period.to] : periodRange(period.period, today);
  const roles = useLoad(() => repo.jobRoles(), version);
  const data = useLoad(() => repo.auditFeed(from, to), `${version}|${from}|${to}`);
  const items = data.data?.items ?? [];
  const roleNames = Object.fromEntries((roles.data ?? []).map((r) => [r.id, r.name]));
  const actorOf = (x) => (x.actor ? nameDeleted(x.actor, t) : t('actorSystem'));
  const people = [...new Set(items.map(actorOf))].sort((a, b) => a.localeCompare(b));
  const q = query.trim().toLowerCase();
  const shown = items.filter((x) => {
    if (kind && x.kind !== kind) return false;
    if (who && actorOf(x) !== who) return false;
    if (q && !`${x.subject} ${actorOf(x)}`.toLowerCase().includes(q)) return false;
    return true;
  });
  const more = useMore(shown, `${kind}|${who}|${q}|${from}|${to}`);

  const openItem = (x) =>
    open((close) => (
      <AuditDialog item={x} text={describe(x, roleNames)} actor={actorOf(x)} onClose={close} />
    ));
  // The rows on screen, grouped by their day in Manila (newest first).
  const days = [];
  for (const x of more.items) {
    const date = manilaDate(x.at);
    if (days.at(-1)?.date !== date) days.push({ date, items: [] });
    days.at(-1).items.push(x);
  }
  const filtered = !!(kind || who || q);

  return (
    <div className="page">
      <PageHead
        title={t('auditTitle')}
        subtitle={from && to ? `${f.day(from)} – ${f.day(to)}` : undefined}
        action={<PeriodSelect value={period} onChange={setPeriod} />}
      />
      <section className="ov-card list-section" aria-label={t('auditTitle')}>
        <div className="list-bar">
          <span className="feed-count" role="status">
            {data.data && t('auditCount', { count: shown.length })}
          </span>
          <div className="list-tools feed-tools">
            <select
              className="input select"
              aria-label={t('filterKind')}
              value={kind ?? ''}
              onChange={(e) => setKind(e.target.value || null)}
            >
              <option value="">{t('allKinds')}</option>
              {Object.keys(KINDS).map((k) => (
                <option key={k} value={k}>
                  {t(`auditKind_${k}`)}
                </option>
              ))}
            </select>
            <select
              className="input select"
              aria-label={t('filterWho')}
              value={who ?? ''}
              onChange={(e) => setWho(e.target.value || null)}
            >
              <option value="">{t('everyone')}</option>
              {people.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <SearchBox
              label={t('search')}
              value={query}
              onChange={setQuery}
              maxLength={FieldLimits.search}
              placeholder={t('searchAuditHint')}
            />
          </div>
        </div>

        {data.error ? (
          <div>
            <NoticeBox kind="error">{errorText(t, mapPortalError(data.error).error)}</NoticeBox>
            <button type="button" className="btn btn-text" onClick={data.reload}>
              {t('retry')}
            </button>
          </div>
        ) : !data.data ? (
          <div className="skeleton-rows" role="progressbar" aria-label={t('auditTitle')}>
            {[1, 2, 3, 4, 5].map((x) => (
              <Skeleton key={x} height={52} />
            ))}
          </div>
        ) : shown.length === 0 ? (
          <div className="empty">
            <span className="chip">
              <Icon name={filtered ? 'search' : 'fact_check_outlined'} size={24} />
            </span>
            <p>{filtered ? t('noMatches') : t('noAuditItems')}</p>
            {filtered && (
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => {
                  setKind(null);
                  setWho(null);
                  setQuery('');
                }}
              >
                {t('clearFilters')}
              </button>
            )}
          </div>
        ) : (
          <>
            <div className={`list-host feed${more.scroll}`}>
              {days.map((d) => (
                <section key={d.date} aria-label={f.day(d.date)}>
                  <h2 className="feed-day">
                    {d.date === today ? `${t('today')} · ` : ''}
                    {f.day(d.date)}
                  </h2>
                  {d.items.map((x) => (
                    <button
                      type="button"
                      className="feed-row"
                      key={`${x.kind}-${x.id}`}
                      onClick={() => openItem(x)}
                    >
                      <KindChip kind={x.kind} />
                      <span className="feed-text">
                        <b>{subjectOf(t, x)}</b>
                        <span>{describe(x, roleNames).title}</span>
                      </span>
                      <span className="feed-who">
                        <span>{actorOf(x)}</span>
                        <span>{f.time(x.at)}</span>
                      </span>
                      <Icon name="chevron_right" size={20} className="ov-go" />
                    </button>
                  ))}
                </section>
              ))}
            </div>
            {more.button}
          </>
        )}
      </section>
      <p className="kpi-foot">{t('auditNote')}</p>
    </div>
  );
}

/** Someone who was deleted has no name in the log any more. */
const subjectOf = (t, x) => (x.subject ? nameDeleted(x.subject, t) : t('deletedPerson'));

function KindChip({ kind }) {
  const { t } = useLanguage();
  return (
    <span className={`chip kind-${kind}`} title={t(`auditKind_${kind}`)}>
      <Icon name={KINDS[kind] ?? 'history'} size={20} label={t(`auditKind_${kind}`)} />
    </span>
  );
}

/** One change: what and who, then every field before and after. */
function AuditDialog({ item, text, actor, onClose }) {
  const { t } = useLanguage();
  const f = useFormats();
  const list = text.details.length > 0;
  const top = (
    <div className="price-box audit-top">
      <KindChip kind={item.kind} />
      <span className="stack">
        <b>{subjectOf(t, item)}</b>
        <span>{text.title}</span>
        <span className="small">
          {actor} · {f.stamp(item.at)}
        </span>
      </span>
    </div>
  );
  return (
    <Dialog closeX fixed="small" title={t(`auditKind_${item.kind}`)} onClose={() => onClose()} top={top}>
      {list && (
        <ul className="output-list audit-fields">
          {text.details.map((d) => (
            <li key={d.field}>
              <span className="muted">{d.field}</span>
              <span className="audit-values">
                {item.action !== 'insert' && <span className="audit-before">{d.before}</span>}
                {item.action !== 'insert' && item.action !== 'delete' && <span aria-label={t('changedTo')}>→</span>}
                {item.action !== 'delete' && <b>{d.after}</b>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

/** Turns one audit item into a plain sentence + before/after rows. */
function useDescribe() {
  const { t } = useLanguage();
  const f = useFormats();
  return (x, roleNames) => {
    const c = x.changes ?? {};
    const val = (field, v) => {
      if (v == null || v === '') return '—';
      if (field === 'job_role_id') return roleNames[v] ?? '—';
      if (field === 'rate' || field === 'paid_amount' || field === 'previous_amount') return peso(v);
      if (field === 'effective_from' || field === 'work_date') return f.day(String(v));
      if (field === 'paid_at' || field === 'requested_at') return f.stamp(new Date(v));
      if (field === 'image_path') return t('imageWord');
      if (typeof v === 'boolean') return v ? t('yes') : t('no');
      if (field === 'role') return t(v === 'admin' ? 'roleAdmin' : v === 'super_admin' ? 'roleSuperAdmin' : 'roleEmployee');
      if (field === 'worker_type') return v === 'outside' ? t('workerOutside') : t('workerInside');
      if (field === 'payment_pref' || field === 'method') return v === 'gcash' ? 'GCash' : t('cash');
      if (field === 'status' && x.kind === 'payment') return t(`dayStatus_${v}`);
      return String(v);
    };
    const label = (field) => t(`field_${field}`) === `field_${field}` ? field : t(`field_${field}`);
    const details = Object.entries(c).map(([field, { old, new: nw }]) => ({
      field: label(field),
      before: x.action === 'insert' ? '—' : val(field, old),
      after: x.action === 'delete' ? '—' : val(field, nw),
    }));
    // Up to 2 changed fields: "Job role: Sewer → Trimmer/Folder"; more: names only.
    const changedText = () =>
      t('auditChanged', {
        fields:
          details.length <= 2
            ? details.map((d) => `${d.field}: ${d.before} → ${d.after}`).join('; ')
            : details.map((d) => d.field).join(', '),
      });
    const n = (field) => c[field]?.new;
    const o = (field) => c[field]?.old;
    let title;
    switch (x.kind) {
      case 'output': {
        const oldL = x.old?.label;
        const newL = x.new?.label;
        if (x.action === 'added') title = t('auditOutputAdded', { label: newL, pieces: x.new?.pieces, date: f.day(String(x.workDate)) });
        else if (x.action === 'removed') title = t('auditOutputRemoved', { label: oldL, pieces: x.old?.pieces, date: f.day(String(x.workDate)) });
        else if (oldL && newL && oldL !== newL)
          title = t('auditOutputRelabel', { from: oldL, to: newL, date: f.day(String(x.workDate)) });
        else
          title = t('auditOutputPieces', { label: newL ?? oldL, from: x.old?.pieces, to: x.new?.pieces, date: f.day(String(x.workDate)) });
        break;
      }
      case 'price':
        title =
          x.action === 'delete'
            ? t('auditPriceRemoved', { price: peso(o('rate')), date: f.day(String(o('effective_from'))) })
            : t('auditPriceSet', { price: peso(n('rate')), date: f.day(String(n('effective_from'))) });
        break;
      case 'payment':
        if (x.action === 'insert') title = t('auditPaymentAsked');
        else if (n('status') === 'paid') title = t('auditPaymentPaid', { amount: peso(n('paid_amount')), method: val('method', n('method')) });
        else if ('paid_amount' in c) title = t('auditPaymentAdjusted', { from: peso(o('paid_amount')), to: peso(n('paid_amount')) });
        else title = changedText();
        break;
      case 'signup':
        if (x.action === 'insert') title = t('auditSignupSent');
        else if (x.action === 'delete') title = t('auditSignupDeleted');
        else if (n('status') === 'approved') title = t('auditSignupApproved');
        else if (n('status') === 'declined') title = t('auditSignupDeclined', { reason: n('decline_reason') ?? '—' });
        else title = changedText();
        break;
      case 'account':
        if (x.action === 'insert') title = t('auditAccountCreated', { role: val('role', n('role')) });
        else if (x.action === 'delete') title = t('auditAccountDeleted');
        else if ('is_active' in c) title = n('is_active') ? t('auditAccountReactivated') : t('auditAccountDeactivated');
        else if ('must_change_password' in c && Object.keys(c).length === 1)
          title = n('must_change_password') ? t('auditNewPassword') : t('auditOwnPassword');
        else if ('allow_time_in_again' in c && Object.keys(c).length === 1)
          title = n('allow_time_in_again') ? t('auditAllowAgain') : t('auditAllowAgainUsed');
        else title = changedText();
        break;
      default: {
        // Catalog: styles, operations, job roles and who may record what.
        if (x.table === 'job_role_operations')
          title = x.action === 'delete' ? t('auditRoleOpRemoved') : t('auditRoleOpAdded');
        else if (x.action === 'insert') title = t(x.table === 'garments' ? 'auditStyleAdded' : x.table === 'operations' ? 'auditOperationAdded' : 'auditJobRoleAdded');
        else if (n('deleted_at')) title = t('auditDeletedFromCatalog');
        else if ('is_active' in c) title = n('is_active') ? t('auditSwitchedOn') : t('auditSwitchedOff');
        else if ('image_path' in c) title = t(n('image_path') ? 'auditImageSaved' : 'auditImageRemoved');
        else if ('name' in c) title = t('auditRenamed', { from: o('name'), to: n('name') });
        else title = changedText();
      }
    }
    return { title, details: x.kind === 'output' ? [] : details };
  };
}
