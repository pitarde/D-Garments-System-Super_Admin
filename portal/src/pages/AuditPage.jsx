import { useState } from 'react';
import { errorText, useLanguage } from '../i18n/index.jsx';
import { useClock, useLoad, useRepo } from '../lib/context.jsx';
import { FieldLimits, peso } from '../lib/models.js';
import { manilaDate, periodRange } from '../lib/oversight.js';
import { mapPortalError } from '../lib/repository.js';
import { Dialog, NoticeBox, SelectField, Spinner, StatusBadge, TextField, useDialogs, useMore } from '../components/ui.jsx';
import { PageHead } from './Shell.jsx';
import { PeriodFilter, useFormats } from './oversightParts.jsx';

const KINDS = ['output', 'payment', 'account', 'signup', 'catalog', 'price'];

/**
 * Module 4 – Audit trail (Ken, 2026-12-21: everything): Dina's changes to
 * recorded output, payments and adjustments, accounts, sign-up requests, the
 * catalog and prices – who, what and when, newest first. Read only; the log
 * itself can never be changed.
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
  const actorOf = (x) => x.actor ?? t('actorSystem');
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
  const kindBadge = (x) => <StatusBadge kind="info">{t(`auditKind_${x.kind}`)}</StatusBadge>;

  return (
    <div className="page">
      <PageHead title={t('auditTitle')} subtitle={t('auditSubtitle')} />
      <div className="filter-grid">
        <div>
          <TextField
            label={t('search')}
            value={query}
            onChange={setQuery}
            maxLength={FieldLimits.search}
            placeholder={t('searchAuditHint')}
          />
        </div>
          <PeriodFilter value={period} onChange={setPeriod} />
          <SelectField
            label={t('filterKind')}
            value={kind}
            onChange={setKind}
            placeholder={t('all')}
            options={KINDS.map((k) => [k, t(`auditKind_${k}`)])}
          />
          <SelectField
            label={t('filterWho')}
            value={who}
            onChange={setWho}
            placeholder={t('all')}
            options={people.map((p) => [p, p])}
          />
      </div>
      <p className="small muted">{t('auditCount', { count: shown.length })}</p>

      {data.loading && !data.data ? (
        <div className="loading-box">
          <Spinner label={t('auditTitle')} />
        </div>
      ) : data.error ? (
        <div>
          <NoticeBox kind="error">{errorText(t, mapPortalError(data.error).error)}</NoticeBox>
          <button type="button" className="btn btn-text" onClick={data.reload}>
            {t('retry')}
          </button>
        </div>
      ) : shown.length === 0 ? (
        <div className="empty-card">{t('noAuditItems')}</div>
      ) : (
        <>
        <div className={`list-host${more.scroll}`}>
          <table className="table list-table">
            <thead>
              <tr>
                <th>{t('colWhen')}</th>
                <th>{t('colWho')}</th>
                <th>{t('colKind')}</th>
                <th>{t('colWhat')}</th>
              </tr>
            </thead>
            <tbody>
              {more.items.map((x) => {
                const d = describe(x, roleNames);
                return (
                  <tr key={`${x.kind}-${x.id}`}>
                    <td className="nowrap">
                      <button type="button" className="link-btn" onClick={() => openItem(x)}>
                        {f.stamp(x.at)}
                      </button>
                    </td>
                    <td>{actorOf(x)}</td>
                    <td>{kindBadge(x)}</td>
                    <td>
                      <b>{x.subject}</b>
                      <span className="block">{d.title}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="list-cards">
            {more.items.map((x) => {
              const d = describe(x, roleNames);
              return (
                <button type="button" className="card list-card" key={`${x.kind}-${x.id}`} onClick={() => openItem(x)}>
                  <span className="card-top">
                    <b>{x.subject}</b>
                    {kindBadge(x)}
                  </span>
                  <span>{d.title}</span>
                  <span className="small muted">
                    {actorOf(x)} · {f.stamp(x.at)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        {more.button}
        </>
      )}
      <p className="small muted">{t('auditNote')}</p>
    </div>
  );
}

function AuditDialog({ item, text, actor, onClose }) {
  const { t } = useLanguage();
  const f = useFormats();
  return (
    <Dialog
      title={t(`auditKind_${item.kind}`)}
      onClose={onClose}
      actions={
        <button type="button" className="btn btn-primary" onClick={onClose}>
          {t('close')}
        </button>
      }
    >
      <dl className="detail-list">
        <div className="detail-row">
          <dt>{t('colWhen')}</dt>
          <dd>{f.stamp(item.at)}</dd>
        </div>
        <div className="detail-row">
          <dt>{t('colWho')}</dt>
          <dd>{actor}</dd>
        </div>
        <div className="detail-row">
          <dt>{t('colSubject')}</dt>
          <dd>{item.subject}</dd>
        </div>
        <div className="detail-row">
          <dt>{t('colWhat')}</dt>
          <dd>{text.title}</dd>
        </div>
      </dl>
      {text.details.length > 0 && (
        <table className="table mini-table">
          <thead>
            <tr>
              <th>{t('colField')}</th>
              <th>{t('colBefore')}</th>
              <th>{t('colAfter')}</th>
            </tr>
          </thead>
          <tbody>
            {text.details.map((d) => (
              <tr key={d.field}>
                <td>{d.field}</td>
                <td>{d.before}</td>
                <td>{d.after}</td>
              </tr>
            ))}
          </tbody>
        </table>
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
        else if ('is_active' in c) title = n('is_active') ? t('auditSwitchedOn') : t('auditSwitchedOff');
        else if ('name' in c) title = t('auditRenamed', { from: o('name'), to: n('name') });
        else title = changedText();
      }
    }
    return { title, details: x.kind === 'output' ? [] : details };
  };
}
