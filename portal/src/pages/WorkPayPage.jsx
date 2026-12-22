import { useState } from 'react';
import { errorText, useLanguage } from '../i18n/index.jsx';
import { useClock, useLoad, useRepo } from '../lib/context.jsx';
import { FieldLimits, peso } from '../lib/models.js';
import { manilaDate, periodRange, stillOpen, waitingLong } from '../lib/oversight.js';
import { mapPortalError } from '../lib/repository.js';
import {
  Dialog,
  Initials,
  NoticeBox,
  SelectField,
  Spinner,
  StatusBadge,
  TextField,
  useDialogs,
  useMore,
} from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { Metrics, PageHead } from './Shell.jsx';
import { PeriodFilter, useFormats } from './oversightParts.jsx';

/**
 * Module 4 – Work & pay (Ken, 2026-12-21), read only.
 *
 * Ken's notes on M4-03 / M4-06 / M4-07: the list shows ONE ROW PER EMPLOYEE
 * (their numbers for the period and their warnings); clicking an employee
 * opens that employee's work days and requests & payments. Every list shows
 * 10 rows, then "See all". "Saved offline" is not shown to the Super Admin.
 */
export function WorkPayPage({ version, flag: startFlag = null }) {
  const { t } = useLanguage();
  const repo = useRepo();
  const now = useClock()();
  const today = manilaDate(now);
  const [period, setPeriod] = useState({ period: 'thisWeek', from: today, to: today });
  const [flag, setFlag] = useState(startFlag === 'offline' ? null : startFlag);
  const [query, setQuery] = useState('');
  const [employeeId, setEmployeeId] = useState(null);
  const [from, to] = period.period === 'custom' ? [period.from, period.to] : periodRange(period.period, today);
  const data = useLoad(() => repo.workPay(from, to), `${version}|${from}|${to}`);
  const wp = data.data;
  const q = query.trim().toLowerCase();

  const inRange = (d) => d.workDate >= from && d.workDate <= to;
  const ctx = { wp, now, today, from, to, inRange, flag };

  // One row per employee who has something in this period (or waiting).
  const rows = (wp?.employees ?? [])
    .map((e) => summary(e, ctx))
    .filter((x) => x.days.length + x.requests.length > 0)
    .filter((x) => !q || x.employee.name.toLowerCase().includes(q))
    .filter((x) => {
      if (flag === 'forgot') return x.forgot > 0;
      if (flag === 'waiting') return x.waitingLong > 0;
      if (flag === 'pending') return x.pending > 0;
      return true;
    });
  const more = useMore(rows, `${q}|${flag}|${from}|${to}`);

  const periodDays = (wp?.days ?? []).filter(inRange);
  const awaiting = (wp?.requests ?? []).filter((r) => r.status === 'awaiting');
  const paidInPeriod = (wp?.requests ?? []).filter(
    (r) => r.status === 'paid' && r.paidAt && manilaDate(r.paidAt) >= from && manilaDate(r.paidAt) <= to,
  );
  const n = (v) => (data.loading && !wp ? '…' : v);
  const w = wp?.warnings;
  const warn = [
    ['forgot', t('warnForgotTimeOut'), w?.forgotTimeOut],
    ['waiting', t('warnWaitingLong'), w?.waitingLong],
    ['pending', t('warnRatePending'), w?.ratePending],
  ];

  const opened = employeeId ? rows.find((x) => x.employee.id === employeeId) ?? summaryOf(employeeId, ctx) : null;
  if (opened) {
    return (
      <EmployeeView
        row={opened}
        ctx={ctx}
        period={period}
        onPeriod={setPeriod}
        onBack={() => setEmployeeId(null)}
      />
    );
  }

  const notes = (x) => (
    <span className="flag-row">
      {x.forgot > 0 && <StatusBadge kind="pending">{t('flagAutoTimeOutCount', { count: x.forgot })}</StatusBadge>}
      {x.waitingLong > 0 && <StatusBadge kind="error">{t('flagWaitingLong')}</StatusBadge>}
      {x.pending > 0 && <StatusBadge kind="pending">{t('ratePendingCount', { count: x.pending })}</StatusBadge>}
    </span>
  );

  return (
    <div className="page">
      <PageHead title={t('workPayTitle')} subtitle={t('workPaySubtitle')} />
      <Metrics
        items={[
          { label: t('metricDaysRecorded'), value: n(String(periodDays.length)) },
          { label: t('metricPieces'), value: n(periodDays.reduce((s, d) => s + d.pieces, 0).toLocaleString('en-PH')) },
          {
            label: t('metricWaitingPay'),
            value: n(peso(awaiting.reduce((s, r) => s + r.total, 0))),
            tone: 'warning',
          },
          {
            label: t('metricPaidPeriod'),
            value: n(peso(paidInPeriod.reduce((s, r) => s + (r.paidAmount ?? r.total), 0))),
          },
        ]}
      />
      <section className="warn-strip" aria-label={t('needsAttention')}>
        {warn.map(([key, label, count]) => (
          <button
            type="button"
            key={key}
            className={`warn-chip${flag === key ? ' warn-chip-on' : ''}${count ? ' warn-chip-hot' : ''}`}
            aria-pressed={flag === key}
            onClick={() => setFlag((cur) => (cur === key ? null : key))}
          >
            <b>{count ?? '…'}</b> {label}
          </button>
        ))}
      </section>
      <div className="filter-grid">
        <div>
          <TextField
            label={t('search')}
            value={query}
            onChange={setQuery}
            maxLength={FieldLimits.search}
            placeholder={t('searchEmployeeHint')}
          />
        </div>
        <PeriodFilter value={period} onChange={setPeriod} />
      </div>
      {flag && (
        <p className="small">
          {t('showingOnly', { what: warn.find(([k]) => k === flag)?.[1] ?? '' })}{' '}
          <button type="button" className="btn btn-text" onClick={() => setFlag(null)}>
            {t('showAll')}
          </button>
        </p>
      )}
      <h2 className="section-title">{t('employeesHeading')}</h2>

      {data.loading && !wp ? (
        <div className="loading-box">
          <Spinner label={t('workPayTitle')} />
        </div>
      ) : data.error ? (
        <div>
          <NoticeBox kind="error">{errorText(t, mapPortalError(data.error).error)}</NoticeBox>
          <button type="button" className="btn btn-text" onClick={data.reload}>
            {t('retry')}
          </button>
        </div>
      ) : rows.length === 0 ? (
        <div className="empty-card">{t('noEmployeesWork')}</div>
      ) : (
        <>
          <div className={`list-host${more.scroll}`}>
            <table className="table list-table">
              <thead>
                <tr>
                  <th>{t('colEmployee')}</th>
                  <th>{t('colDays')}</th>
                  <th>{t('colPieces')}</th>
                  <th>{t('colEarned')}</th>
                  <th>{t('colWaitingPay')}</th>
                  <th>{t('colLastPaid')}</th>
                  <th>{t('colNotes')}</th>
                </tr>
              </thead>
              <tbody>
                {more.items.map((x) => (
                  <tr key={x.employee.id}>
                    <td>
                      <button
                        type="button"
                        className="link-btn name-cell"
                        onClick={() => setEmployeeId(x.employee.id)}
                      >
                        <Initials name={x.employee.name} />
                        <span>
                          {x.employee.name}
                          <span className="small muted block">{x.employee.jobRole ?? '—'}</span>
                        </span>
                      </button>
                    </td>
                    <td>{x.days.length}</td>
                    <td>{x.pieces.toLocaleString('en-PH')}</td>
                    <td>{peso(x.amount)}</td>
                    <td>{x.waiting > 0 ? <b>{peso(x.waiting)}</b> : <span className="muted">—</span>}</td>
                    <td>{x.lastPaid ? <LastPaid r={x.lastPaid} /> : <span className="muted">—</span>}</td>
                    <td>{notes(x)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="list-cards">
              {more.items.map((x) => (
                <button
                  type="button"
                  className="card list-card"
                  key={x.employee.id}
                  onClick={() => setEmployeeId(x.employee.id)}
                >
                  <span className="name-cell">
                    <Initials name={x.employee.name} />
                    <b>{x.employee.name}</b>
                  </span>
                  <span className="small muted">
                    {t('daysCount', { count: x.days.length })} · {t('piecesCount', { count: x.pieces })} ·{' '}
                    {peso(x.amount)}
                  </span>
                  {x.waiting > 0 && <span className="small">{t('waitingAmount', { amount: peso(x.waiting) })}</span>}
                  {notes(x)}
                </button>
              ))}
            </div>
          </div>
          {more.button}
        </>
      )}
      <p className="small muted">{t('workPayNote')}</p>
    </div>
  );
}

function LastPaid({ r }) {
  const f = useFormats();
  return (
    <span>
      {peso(r.paidAmount ?? r.total)}
      <span className="small muted block">{f.date(r.paidAt)}</span>
    </span>
  );
}

/** One employee's numbers for the period (the employee list row). */
function summary(employee, { wp, now, today, inRange }) {
  const days = (wp?.days ?? []).filter((d) => d.employeeId === employee.id && inRange(d));
  const requests = (wp?.requests ?? []).filter((r) => r.employeeId === employee.id);
  const unpaidDays = (wp?.days ?? []).filter((d) => d.employeeId === employee.id && d.status !== 'paid');
  const paid = requests.filter((r) => r.status === 'paid' && r.paidAt).sort((a, b) => b.paidAt - a.paidAt);
  return {
    employee,
    days,
    requests,
    pieces: days.reduce((s, d) => s + d.pieces, 0),
    amount: days.reduce((s, d) => s + d.amount, 0),
    waiting: requests.filter((r) => r.status === 'awaiting').reduce((s, r) => s + r.total, 0),
    lastPaid: paid[0] ?? null,
    forgot: days.filter((d) => d.autoTimedOut || stillOpen(d, today)).length,
    waitingLong: requests.filter((r) => waitingLong(r, now)).length,
    pending: unpaidDays.reduce((s, d) => s + d.pending, 0),
  };
}

function summaryOf(id, ctx) {
  const e = (ctx.wp?.employees ?? []).find((x) => x.id === id);
  return e ? summary(e, ctx) : null;
}

/**
 * One employee (Ken's M4-03 note): their numbers, then their work days and
 * their requests & payments, 10 rows each with "See all". Read only.
 */
function EmployeeView({ row, ctx, period, onPeriod, onBack }) {
  const { t } = useLanguage();
  const { open } = useDialogs();
  const f = useFormats();
  const { wp, now, today } = ctx;
  const [view, setView] = useState(ctx.flag === 'waiting' ? 'requests' : 'days');
  const [status, setStatus] = useState(null);
  const e = row.employee;
  const days = row.days.filter((d) => {
    if (status && d.status !== status) return false;
    if (ctx.flag === 'forgot') return d.autoTimedOut || stillOpen(d, today);
    if (ctx.flag === 'pending') return d.pending > 0 && d.status !== 'paid';
    return true;
  });
  const requests = row.requests.filter((r) => !status || r.status === status);
  const daysMore = useMore(days, `${status}|${ctx.from}|${ctx.to}`);
  const reqMore = useMore(requests, `${status}|${ctx.from}|${ctx.to}`);

  const openDay = (d) => open((close) => <DayDialog day={d} name={e.name} onClose={close} />);
  const openRequest = (r) =>
    open((close) => (
      <RequestDialog
        request={r}
        name={e.name}
        days={(wp?.days ?? []).filter((d) => r.dayIds.includes(d.id))}
        onClose={close}
      />
    ));
  const dayStatus = (s) => {
    const kind = s === 'paid' ? 'ok' : s === 'recording' ? 'info' : 'pending';
    return <StatusBadge kind={kind}>{t(`dayStatus_${s}`)}</StatusBadge>;
  };
  const dayFlags = (d) => (
    <span className="flag-row">
      {d.autoTimedOut && <StatusBadge kind="pending">{t('flagAutoTimeOut')}</StatusBadge>}
      {stillOpen(d, today) && <StatusBadge kind="pending">{t('flagStillOpen')}</StatusBadge>}
      {d.pending > 0 && <StatusBadge kind="pending">{t('ratePendingCount', { count: d.pending })}</StatusBadge>}
      {d.changed && <StatusBadge kind="info">{t('flagChangedByDina')}</StatusBadge>}
    </span>
  );
  const reqStatus = (r) =>
    r.status === 'paid' ? (
      <StatusBadge kind="ok">{t('dayStatus_paid')}</StatusBadge>
    ) : (
      <StatusBadge kind="pending">{t('dayStatus_awaiting')}</StatusBadge>
    );
  const reqFlags = (r) => (
    <span className="flag-row">
      {waitingLong(r, now) && <StatusBadge kind="error">{t('flagWaitingLong')}</StatusBadge>}
      {r.unpriced > 0 && r.status !== 'paid' && (
        <StatusBadge kind="pending">{t('ratePendingCount', { count: r.unpriced })}</StatusBadge>
      )}
      {r.adjustedAt && <StatusBadge kind="info">{t('flagAdjusted')}</StatusBadge>}
    </span>
  );
  const amountOf = (r) => peso(r.status === 'paid' ? (r.paidAmount ?? r.total) : r.total);
  const times = (d) => `${f.time(d.timeIn)} – ${d.timeOut ? f.time(d.timeOut) : t('stillRecording')}`;

  return (
    <div className="page">
      <button type="button" className="btn btn-text back-link" onClick={onBack}>
        <Icon name="arrow_back" size={18} /> {t('allEmployees')}
      </button>
      <PageHead
        title={e.name}
        subtitle={[
          e.workerType ? (e.workerType === 'outside' ? t('workerOutside') : t('workerInside')) : null,
          e.jobRole,
        ]
          .filter(Boolean)
          .join(' · ')}
      />
      <Metrics
        items={[
          { label: t('metricDaysRecorded'), value: String(row.days.length) },
          { label: t('metricPieces'), value: row.pieces.toLocaleString('en-PH') },
          { label: t('colEarned'), value: peso(row.amount) },
          { label: t('metricWaitingPay'), value: peso(row.waiting), tone: 'warning' },
        ]}
      />
      <div className="filter-grid">
        <PeriodFilter value={period} onChange={onPeriod} />
        <SelectField
          label={t('filterStatus')}
          value={status}
          onChange={setStatus}
          placeholder={t('all')}
          options={
            view === 'days'
              ? ['recording', 'recorded', 'awaiting', 'paid'].map((s) => [s, t(`dayStatus_${s}`)])
              : ['awaiting', 'paid'].map((s) => [s, t(`dayStatus_${s}`)])
          }
        />
      </div>
      <div className="segmented" role="tablist" aria-label={e.name}>
        {[
          ['days', t('viewWorkDays'), days.length],
          ['requests', t('viewRequests'), requests.length],
        ].map(([key, label, count]) => (
          <button
            type="button"
            role="tab"
            key={key}
            aria-selected={view === key}
            className={`seg${view === key ? ' seg-on' : ''}`}
            onClick={() => {
              setView(key);
              setStatus(null);
            }}
          >
            {label} ({count})
          </button>
        ))}
      </div>

      {view === 'days' ? (
        days.length === 0 ? (
          <div className="empty-card">{t('noWorkDays')}</div>
        ) : (
          <>
            <div className={`list-host${daysMore.scroll}`}>
              <table className="table list-table">
                <thead>
                  <tr>
                    <th>{t('colDate')}</th>
                    <th>{t('colTimes')}</th>
                    <th>{t('colOutput')}</th>
                    <th>{t('colAmount')}</th>
                    <th>{t('colStatus')}</th>
                    <th>{t('colNotes')}</th>
                  </tr>
                </thead>
                <tbody>
                  {daysMore.items.map((d) => (
                    <tr key={d.id}>
                      <td>
                        <button type="button" className="link-btn" onClick={() => openDay(d)}>
                          {f.day(d.workDate)}
                          {d.sessionNo > 1 ? ` (${d.sessionNo})` : ''}
                        </button>
                      </td>
                      <td className="nowrap">{times(d)}</td>
                      <td>{d.lines.length === 0 ? t('noOutput') : t('piecesCount', { count: d.pieces })}</td>
                      <td>{peso(d.amount)}</td>
                      <td>{dayStatus(d.status)}</td>
                      <td>{dayFlags(d)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="list-cards">
                {daysMore.items.map((d) => (
                  <button type="button" className="card list-card" key={d.id} onClick={() => openDay(d)}>
                    <span className="card-top">
                      <b>{f.day(d.workDate)}</b>
                      {dayStatus(d.status)}
                    </span>
                    <span className="small muted">{times(d)}</span>
                    <span className="small">
                      {d.lines.length === 0 ? t('noOutput') : t('piecesCount', { count: d.pieces })} ·{' '}
                      {peso(d.amount)}
                    </span>
                    {dayFlags(d)}
                  </button>
                ))}
              </div>
            </div>
            {daysMore.button}
          </>
        )
      ) : requests.length === 0 ? (
        <div className="empty-card">{t('noRequests')}</div>
      ) : (
        <>
          <div className={`list-host${reqMore.scroll}`}>
            <table className="table list-table">
              <thead>
                <tr>
                  <th>{t('colSent')}</th>
                  <th>{t('colDays')}</th>
                  <th>{t('colAmount')}</th>
                  <th>{t('colStatus')}</th>
                  <th>{t('colPaid')}</th>
                  <th>{t('colNotes')}</th>
                </tr>
              </thead>
              <tbody>
                {reqMore.items.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <button type="button" className="link-btn" onClick={() => openRequest(r)}>
                        {f.date(r.requestedAt)}
                      </button>
                    </td>
                    <td>{r.dayIds.length}</td>
                    <td>{amountOf(r)}</td>
                    <td>{reqStatus(r)}</td>
                    <td>
                      {r.paidAt ? `${f.date(r.paidAt)} · ${r.method === 'gcash' ? 'GCash' : t('cash')}` : '—'}
                    </td>
                    <td>{reqFlags(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="list-cards">
              {reqMore.items.map((r) => (
                <button type="button" className="card list-card" key={r.id} onClick={() => openRequest(r)}>
                  <span className="card-top">
                    <b>{f.date(r.requestedAt)}</b>
                    {reqStatus(r)}
                  </span>
                  <span className="small muted">{t('daysCount', { count: r.dayIds.length })}</span>
                  <span>
                    <b>{amountOf(r)}</b>
                  </span>
                  {reqFlags(r)}
                </button>
              ))}
            </div>
          </div>
          {reqMore.button}
        </>
      )}
    </div>
  );
}

/** One work day: times, status, flags and every output line (read only). */
function DayDialog({ day, name, onClose }) {
  const { t } = useLanguage();
  const f = useFormats();
  return (
    <Dialog
      wide
      title={`${name} · ${f.day(day.workDate)}`}
      onClose={onClose}
      actions={
        <button type="button" className="btn btn-primary" onClick={onClose}>
          {t('close')}
        </button>
      }
    >
      <dl className="detail-list">
        <div className="detail-row">
          <dt>{t('colTimes')}</dt>
          <dd>
            {f.time(day.timeIn)} – {day.timeOut ? f.time(day.timeOut) : t('stillRecording')}
          </dd>
        </div>
        <div className="detail-row">
          <dt>{t('colStatus')}</dt>
          <dd>{t(`dayStatus_${day.status}`)}</dd>
        </div>
        <div className="detail-row">
          <dt>{t('colAmount')}</dt>
          <dd>
            {peso(day.amount)} · {t('piecesCount', { count: day.pieces })}
          </dd>
        </div>
      </dl>
      {day.autoTimedOut && <NoticeBox kind="pending">{t('autoTimeOutNotice')}</NoticeBox>}
      {day.zeroReason && (
        <NoticeBox kind="info">
          {t('zeroReasonLabel')}: {day.zeroReason}
        </NoticeBox>
      )}
      {day.lines.length > 0 && (
        <table className="table mini-table">
          <thead>
            <tr>
              <th>{t('colOperation')}</th>
              <th>{t('colPieces')}</th>
              <th>{t('colRate')}</th>
              <th>{t('colAmount')}</th>
            </tr>
          </thead>
          <tbody>
            {day.lines.map((l) => (
              <tr key={l.id} className={l.removed ? 'row-off' : undefined}>
                <td>
                  <b>{l.operation}</b>
                  <span className="small muted block">{l.style}</span>
                  {l.removed && <span className="small block">{t('lineRemoved')}</span>}
                  {l.addedInReview && <span className="small block">{t('lineAdded')}</span>}
                  {l.originalPieces != null && (
                    <span className="small block">
                      {t('lineChangedPieces', { from: l.originalPieces, to: l.pieces })}
                    </span>
                  )}
                  {l.originalLabel && <span className="small block">{t('lineChangedFrom', { label: l.originalLabel })}</span>}
                </td>
                <td>{l.pieces}</td>
                <td>{l.rate == null ? <StatusBadge kind="pending">{t('ratePending')}</StatusBadge> : peso(l.rate)}</td>
                <td>{l.rate == null || l.removed ? '—' : peso(l.rate * l.pieces)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Dialog>
  );
}

/** One payment request: status, payment details, adjustments and its days. */
function RequestDialog({ request: r, name, days, onClose }) {
  const { t } = useLanguage();
  const f = useFormats();
  const rows = [
    [t('colSent'), f.stamp(r.requestedAt)],
    [t('colStatus'), r.status === 'paid' ? t('dayStatus_paid') : t('dayStatus_awaiting')],
    [t('reviewerLabel'), r.reviewer ?? '—'],
    [t('colAmount'), peso(r.status === 'paid' ? (r.paidAmount ?? r.total) : r.total)],
    ...(r.paidAt
      ? [
          [t('paidOnLabel'), f.stamp(r.paidAt)],
          [t('methodLabel'), r.method === 'gcash' ? 'GCash' : t('cash')],
        ]
      : []),
    ...(r.note ? [[t('noteLabel'), r.note]] : []),
    ...(r.adjustedAt
      ? [
          [
            t('adjustedLabel'),
            t('adjustedText', {
              from: peso(r.previousAmount ?? 0),
              to: peso(r.paidAmount ?? r.total),
              name: r.adjustedBy ?? '—',
              date: f.stamp(r.adjustedAt),
            }),
          ],
        ]
      : []),
  ];
  return (
    <Dialog
      wide
      title={t('requestOf', { name })}
      onClose={onClose}
      actions={
        <button type="button" className="btn btn-primary" onClick={onClose}>
          {t('close')}
        </button>
      }
    >
      <dl className="detail-list">
        {rows.map(([k, v]) => (
          <div className="detail-row" key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {r.unpriced > 0 && r.status !== 'paid' && (
        <NoticeBox kind="pending">{t('requestUnpricedNotice', { count: r.unpriced })}</NoticeBox>
      )}
      <h3 className="sub-title">{t('daysInRequest')}</h3>
      <ul className="price-list">
        {days.map((d) => (
          <li key={d.id}>
            <span>
              <b>{f.day(d.workDate)}</b>{' '}
              <span className="muted">
                {d.lines.length === 0 ? t('noOutput') : t('piecesCount', { count: d.pieces })}
              </span>
            </span>
            <span>{peso(d.amount)}</span>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
