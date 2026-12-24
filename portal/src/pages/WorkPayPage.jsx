import { useState } from 'react';
import { errorText, useLanguage } from '../i18n/index.jsx';
import { useClock, useLoad, useRepo } from '../lib/context.jsx';
import { FieldLimits, peso } from '../lib/models.js';
import { manilaDate, periodRange, stillOpen, waitingLong } from '../lib/oversight.js';
import { mapPortalError } from '../lib/repository.js';
import {
  Dialog,
  KpiCards,
  NoticeBox,
  Person,
  SearchBox,
  Skeleton,
  StatusBadge,
  useDialogs,
  useMore,
} from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { PageHead } from './Shell.jsx';
import { PeriodSelect, useFormats } from './oversightParts.jsx';

const whole = (n) => Number(n).toLocaleString('en-PH');
/** Never a peso amount for work without a price. */
const money = (t, amount, unpriced) => (unpriced > 0 && amount === 0 ? t('ratePending') : peso(amount));
const paidAmount = (r) => r.paidAmount ?? r.total;

/**
 * Module 4 – Work & pay (Ken, 2026-12-21; redesigned 2026-12-24), read only.
 *
 * Ken's notes on M4-03 / M4-06 / M4-07: the list shows ONE ROW PER EMPLOYEE
 * (their numbers for the period and their warnings); opening an employee
 * shows that employee's work days and requests & payments. Every list shows
 * 10 rows, then "See all". "Saved offline" is not shown to the Super Admin.
 *
 * The warnings are tabs (they count employees); a label stands beside the
 * number it is about.
 */
export function WorkPayPage({ version, flag: startFlag = null }) {
  const { t } = useLanguage();
  const repo = useRepo();
  const f = useFormats();
  const now = useClock()();
  const today = manilaDate(now);
  const [period, setPeriod] = useState({ period: 'thisWeek', from: today, to: today });
  const [flag, setFlag] = useState(['forgot', 'waiting', 'pending'].includes(startFlag) ? startFlag : 'all');
  const [query, setQuery] = useState('');
  const [employeeId, setEmployeeId] = useState(null);
  const [from, to] = period.period === 'custom' ? [period.from, period.to] : periodRange(period.period, today);
  const data = useLoad(() => repo.workPay(from, to), `${version}|${from}|${to}`);
  const wp = data.data;
  const q = query.trim().toLowerCase();

  const inRange = (d) => d.workDate >= from && d.workDate <= to;
  const ctx = { wp, now, today, from, to, inRange };

  // One row per employee who has something in this period (or waiting).
  const everyone = (wp?.employees ?? [])
    .map((e) => summary(e, ctx))
    .filter((x) => x.days.length + x.requests.length > 0);
  const inTab = {
    all: () => true,
    forgot: (x) => x.forgot > 0,
    waiting: (x) => x.waitingLong > 0,
    pending: (x) => x.pending > 0,
  };
  const rows = everyone.filter((x) => inTab[flag](x) && (!q || x.employee.name.toLowerCase().includes(q)));
  const more = useMore(rows, `${q}|${flag}|${from}|${to}`);

  const head = {
    subtitle: from && to ? `${f.day(from)} – ${f.day(to)}` : undefined,
    action: <PeriodSelect value={period} onChange={setPeriod} />,
  };

  const opened = employeeId ? summaryOf(employeeId, ctx) : null;
  if (opened) {
    return (
      <EmployeeView key={employeeId} row={opened} ctx={ctx} flag={flag} head={head} onBack={() => setEmployeeId(null)} />
    );
  }

  const periodDays = (wp?.days ?? []).filter(inRange);
  const awaiting = (wp?.requests ?? []).filter((r) => r.status === 'awaiting');
  const paid = (wp?.requests ?? []).filter(
    (r) => r.status === 'paid' && r.paidAt && manilaDate(r.paidAt) >= from && manilaDate(r.paidAt) <= to,
  );
  const sum = (list, value) => list.reduce((s, x) => s + value(x), 0);

  const work = (x) => (
    <>
      <span>
        {t('daysCount', { count: x.days.length })} · {t('piecesCount', { count: x.pieces })}
      </span>
      {x.forgot > 0 && <StatusBadge kind="pending">{t('flagAutoTimeOutCount', { count: x.forgot })}</StatusBadge>}
    </>
  );
  const waits = (x) => (
    <>
      {x.waiting > 0 || x.waitingUnpriced > 0 ? (
        <b>{money(t, x.waiting, x.waitingUnpriced)}</b>
      ) : (
        <span className="muted">—</span>
      )}
      {x.waitingLong > 0 && <StatusBadge kind="error">{t('flagWaitingLong')}</StatusBadge>}
    </>
  );
  const earned = (x) => (
    <>
      <span>{money(t, x.amount, x.unpriced)}</span>
      {x.pending > 0 && <StatusBadge kind="pending">{t('ratePendingCount', { count: x.pending })}</StatusBadge>}
    </>
  );

  return (
    <div className="page">
      <PageHead title={t('workPayTitle')} {...head} />
      <KpiCards
        label={t('workPayTitle')}
        ready={wp != null}
        items={[
          {
            icon: 'hourglass_empty',
            label: t('colWaitingPay'),
            value: money(t, sum(awaiting, (r) => r.total), sum(awaiting, (r) => r.unpriced)),
            note: t('requestsCount', { count: awaiting.length }),
          },
          {
            icon: 'payments_outlined',
            label: t('colPaid'),
            value: peso(sum(paid, paidAmount)),
            note: t('requestsCount', { count: paid.length }),
          },
          { icon: 'schedule', label: t('metricDaysRecorded'), value: whole(periodDays.length) },
          { icon: 'checkroom_outlined', label: t('metricPieces'), value: whole(sum(periodDays, (d) => d.pieces)) },
        ]}
      />
      <section className="ov-card list-section" aria-label={t('employeesHeading')}>
        <div className="list-bar">
          <Tabs
            label={t('needsAttention')}
            className="segmented-4"
            value={flag}
            onChange={setFlag}
            options={[
              ['all', t('all')],
              ['forgot', t('warnForgotTimeOut')],
              ['waiting', t('tabWaitingLong')],
              ['pending', t('tabNoPrice')],
            ].map(([id, label]) => [id, label, wp ? everyone.filter(inTab[id]).length : null])}
          />
          <SearchBox
            label={t('search')}
            value={query}
            onChange={setQuery}
            maxLength={FieldLimits.search}
            placeholder={t('searchEmployeeHint')}
          />
        </div>

        {data.error ? (
          <div>
            <NoticeBox kind="error">{errorText(t, mapPortalError(data.error).error)}</NoticeBox>
            <button type="button" className="btn btn-text" onClick={data.reload}>
              {t('retry')}
            </button>
          </div>
        ) : !wp ? (
          <div className="skeleton-rows" role="progressbar" aria-label={t('workPayTitle')}>
            {[1, 2, 3, 4].map((x) => (
              <Skeleton key={x} height={48} />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <Empty
            icon={q ? 'search' : flag === 'all' ? 'groups_outlined' : 'check'}
            good={!q && flag !== 'all'}
            text={q ? t('noMatches') : flag === 'all' ? t('noWorkInPeriod') : t('ovAllClear')}
          >
            {q && (
              <button type="button" className="btn btn-outline" onClick={() => setQuery('')}>
                {t('clearSearch')}
              </button>
            )}
          </Empty>
        ) : (
          <>
            <div className={`list-host${more.scroll}`}>
              <table className="table list-table people-table">
                <thead>
                  <tr>
                    <th>{t('colEmployee')}</th>
                    <th>{t('colOutput')}</th>
                    <th>{t('colEarned')}</th>
                    <th>{t('colWaitingPay')}</th>
                    <th>{t('colLastPaid')}</th>
                    <th>
                      <span className="visually-hidden">{t('view')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {more.items.map((x) => (
                    <tr key={x.employee.id}>
                      <td>
                        <Person name={x.employee.name} email={x.employee.jobRole ?? '—'} />
                      </td>
                      <td>
                        <span className="stack">{work(x)}</span>
                      </td>
                      <td>
                        <span className="stack">{earned(x)}</span>
                      </td>
                      <td>
                        <span className="stack">{waits(x)}</span>
                      </td>
                      <td>
                        {x.lastPaid ? (
                          <span className="stack">
                            <span>{peso(paidAmount(x.lastPaid))}</span>
                            <span className="small muted">{f.date(x.lastPaid.paidAt)}</span>
                          </span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td className="cell-end">
                        <ViewButton what={x.employee.name} onClick={() => setEmployeeId(x.employee.id)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="list-cards">
                {more.items.map((x) => (
                  <button
                    type="button"
                    className="person-card"
                    key={x.employee.id}
                    onClick={() => setEmployeeId(x.employee.id)}
                  >
                    <Person name={x.employee.name} email={x.employee.jobRole ?? '—'} />
                    <span className="last-used">{work(x)}</span>
                    <span className="pair-row">
                      <span className="stack">
                        <span className="small muted">{t('colEarned')}</span>
                        {earned(x)}
                      </span>
                      <span className="stack">
                        <span className="small muted">{t('colWaitingPay')}</span>
                        {waits(x)}
                      </span>
                    </span>
                    <Icon name="chevron_right" size={20} className="ov-go" />
                  </button>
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

/** One employee's numbers for the period (the employee list row). */
function summary(employee, { wp, now, today, inRange }) {
  const days = (wp?.days ?? []).filter((d) => d.employeeId === employee.id && inRange(d));
  const requests = (wp?.requests ?? []).filter((r) => r.employeeId === employee.id);
  const unpaidDays = (wp?.days ?? []).filter((d) => d.employeeId === employee.id && d.status !== 'paid');
  const awaiting = requests.filter((r) => r.status === 'awaiting');
  const paid = requests.filter((r) => r.status === 'paid' && r.paidAt).sort((a, b) => b.paidAt - a.paidAt);
  return {
    employee,
    days,
    requests,
    pieces: days.reduce((s, d) => s + d.pieces, 0),
    amount: days.reduce((s, d) => s + d.amount, 0),
    unpriced: days.reduce((s, d) => s + d.pending, 0),
    waiting: awaiting.reduce((s, r) => s + r.total, 0),
    waitingUnpriced: awaiting.reduce((s, r) => s + r.unpriced, 0),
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

/** Tabs with a count each: [[id, label, count]]. */
function Tabs({ label, className = '', value, onChange, options }) {
  return (
    <div className={`segmented ${className}`} role="tablist" aria-label={label}>
      {options.map(([id, text, count]) => (
        <button
          type="button"
          role="tab"
          key={id}
          aria-selected={value === id}
          className={`seg${value === id ? ' seg-on' : ''}`}
          onClick={() => onChange(id)}
        >
          {text} {count != null && <span className="seg-count">{count}</span>}
        </button>
      ))}
    </div>
  );
}

function Empty({ icon, good, text, children }) {
  return (
    <div className="empty">
      <span className={`chip${good ? ' chip-ok' : ''}`}>
        <Icon name={icon} size={24} />
      </span>
      <p>{text}</p>
      {children}
    </div>
  );
}

function ViewButton({ what, onClick }) {
  const { t } = useLanguage();
  return (
    <button type="button" className="btn btn-soft" aria-label={`${t('view')}: ${what}`} onClick={onClick}>
      {t('view')}
    </button>
  );
}

const dayKinds = { paid: 'ok', recording: 'info' };
function DayStatus({ status }) {
  const { t } = useLanguage();
  return <StatusBadge kind={dayKinds[status] ?? 'pending'}>{t(`dayStatus_${status}`)}</StatusBadge>;
}

/**
 * One employee (Ken's M4-03 note): their numbers, then their work days and
 * their requests & payments, 10 rows each with "See all". Read only. Coming
 * from a warning, the filter starts on that warning.
 */
function EmployeeView({ row, ctx, flag, head, onBack }) {
  const { t } = useLanguage();
  const { open } = useDialogs();
  const f = useFormats();
  const { wp, now, today } = ctx;
  const [view, setView] = useState(flag === 'waiting' ? 'requests' : 'days');
  const [filter, setFilter] = useState(flag);
  const e = row.employee;

  const dayFilters = {
    all: () => true,
    recording: (d) => d.status === 'recording',
    recorded: (d) => d.status === 'recorded',
    awaiting: (d) => d.status === 'awaiting',
    paid: (d) => d.status === 'paid',
    forgot: (d) => d.autoTimedOut || stillOpen(d, today),
    pending: (d) => d.pending > 0 && d.status !== 'paid',
  };
  const requestFilters = {
    all: () => true,
    awaiting: (r) => r.status === 'awaiting',
    paid: (r) => r.status === 'paid',
    waiting: (r) => waitingLong(r, now),
  };
  const filterText = {
    all: t('all'),
    forgot: t('warnForgotTimeOut'),
    pending: t('tabNoPrice'),
    waiting: t('tabWaitingLong'),
  };
  const filters = view === 'days' ? dayFilters : requestFilters;
  const days = view === 'days' ? row.days.filter(dayFilters[filter]) : [];
  const requests = view === 'requests' ? row.requests.filter(requestFilters[filter]) : [];
  const resetKey = `${view}|${filter}|${ctx.from}|${ctx.to}`;
  const daysMore = useMore(days, resetKey);
  const reqMore = useMore(requests, resetKey);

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

  const dayLabels = (d) => (
    <span className="flag-row">
      <DayStatus status={d.status} />
      {d.autoTimedOut && <StatusBadge kind="pending">{t('flagAutoTimeOut')}</StatusBadge>}
      {stillOpen(d, today) && <StatusBadge kind="pending">{t('flagStillOpen')}</StatusBadge>}
      {d.pending > 0 && <StatusBadge kind="pending">{t('ratePendingCount', { count: d.pending })}</StatusBadge>}
      {d.changed && <StatusBadge kind="info">{t('flagChangedByDina')}</StatusBadge>}
    </span>
  );
  const requestLabels = (r) => (
    <span className="flag-row">
      <DayStatus status={r.status} />
      {waitingLong(r, now) && <StatusBadge kind="error">{t('flagWaitingLong')}</StatusBadge>}
      {r.unpriced > 0 && r.status !== 'paid' && (
        <StatusBadge kind="pending">{t('ratePendingCount', { count: r.unpriced })}</StatusBadge>
      )}
      {r.adjustedAt && <StatusBadge kind="info">{t('flagAdjusted')}</StatusBadge>}
    </span>
  );
  const dayName = (d) => `${f.day(d.workDate)}${d.sessionNo > 1 ? ` (${d.sessionNo})` : ''}`;
  const output = (d) => (d.lines.length === 0 ? t('noOutput') : t('piecesCount', { count: d.pieces }));
  const amountOf = (r) => (r.status === 'paid' ? peso(paidAmount(r)) : money(t, r.total, r.unpriced));
  const paidOn = (r) => (r.paidAt ? `${f.date(r.paidAt)} · ${methodText(t, r)}` : '—');

  return (
    <div className="page">
      <button type="button" className="btn btn-text back-link" onClick={onBack}>
        <Icon name="arrow_back" size={18} /> {t('allEmployees')}
      </button>
      <PageHead
        title={e.name}
        action={head.action}
        subtitle={[
          e.workerType && t(e.workerType === 'outside' ? 'workerOutside' : 'workerInside'),
          e.jobRole,
          head.subtitle,
        ]
          .filter(Boolean)
          .join(' · ')}
      />
      <KpiCards
        label={e.name}
        ready
        items={[
          {
            icon: 'payments_outlined',
            label: t('colEarned'),
            value: money(t, row.amount, row.unpriced),
          },
          {
            icon: 'hourglass_empty',
            label: t('colWaitingPay'),
            value: money(t, row.waiting, row.waitingUnpriced),
          },
          { icon: 'schedule', label: t('metricDaysRecorded'), value: whole(row.days.length) },
          { icon: 'checkroom_outlined', label: t('metricPieces'), value: whole(row.pieces) },
        ]}
      />
      <section className="ov-card list-section" aria-label={e.name}>
        <div className="list-bar">
          <Tabs
            label={e.name}
            className="segmented-2"
            value={view}
            onChange={(v) => {
              setView(v);
              setFilter('all');
            }}
            options={[
              ['days', t('viewWorkDays'), row.days.length],
              ['requests', t('viewRequests'), row.requests.length],
            ]}
          />
          <select
            className="input select list-select"
            aria-label={t('filterStatus')}
            value={filter}
            onChange={(x) => setFilter(x.target.value)}
          >
            {Object.keys(filters).map((k) => (
              <option key={k} value={k}>
                {filterText[k] ?? t(`dayStatus_${k}`)}
              </option>
            ))}
          </select>
        </div>

        {view === 'days' ? (
          days.length === 0 ? (
            <Empty icon="schedule" text={t('noWorkDays')} />
          ) : (
            <>
              <div className={`list-host${daysMore.scroll}`}>
                <table className="table list-table people-table">
                  <thead>
                    <tr>
                      <th>{t('colDate')}</th>
                      <th>{t('colOutput')}</th>
                      <th>{t('colAmount')}</th>
                      <th>{t('colStatus')}</th>
                      <th>
                        <span className="visually-hidden">{t('view')}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {daysMore.items.map((d) => (
                      <tr key={d.id}>
                        <td>
                          <span className="stack">
                            <b className="item-title">{dayName(d)}</b>
                            <span className="small muted">
                              <Times day={d} />
                            </span>
                          </span>
                        </td>
                        <td>{output(d)}</td>
                        <td>
                          <b>{money(t, d.amount, d.pending)}</b>
                        </td>
                        <td>{dayLabels(d)}</td>
                        <td className="cell-end">
                          <ViewButton what={dayName(d)} onClick={() => openDay(d)} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="list-cards">
                  {daysMore.items.map((d) => (
                    <button type="button" className="person-card" key={d.id} onClick={() => openDay(d)}>
                      <span className="stack">
                        <b className="item-title">{dayName(d)}</b>
                        <span className="small muted">
                          <Times day={d} />
                        </span>
                      </span>
                      <span>
                        <b>{money(t, d.amount, d.pending)}</b> · {output(d)}
                      </span>
                      {dayLabels(d)}
                      <Icon name="chevron_right" size={20} className="ov-go" />
                    </button>
                  ))}
                </div>
              </div>
              {daysMore.button}
            </>
          )
        ) : requests.length === 0 ? (
          <Empty icon="payments_outlined" text={t('noRequests')} />
        ) : (
          <>
            <div className={`list-host${reqMore.scroll}`}>
              <table className="table list-table people-table">
                <thead>
                  <tr>
                    <th>{t('colSent')}</th>
                    <th>{t('colAmount')}</th>
                    <th>{t('colStatus')}</th>
                    <th>{t('paidOnLabel')}</th>
                    <th>
                      <span className="visually-hidden">{t('view')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {reqMore.items.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <span className="stack">
                          <b className="item-title">{f.date(r.requestedAt)}</b>
                          <span className="small muted">{t('daysCount', { count: r.dayIds.length })}</span>
                        </span>
                      </td>
                      <td>
                        <b>{amountOf(r)}</b>
                      </td>
                      <td>{requestLabels(r)}</td>
                      <td>{paidOn(r)}</td>
                      <td className="cell-end">
                        <ViewButton what={f.date(r.requestedAt)} onClick={() => openRequest(r)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="list-cards">
                {reqMore.items.map((r) => (
                  <button type="button" className="person-card" key={r.id} onClick={() => openRequest(r)}>
                    <span className="stack">
                      <b className="item-title">{f.date(r.requestedAt)}</b>
                      <span className="small muted">{t('daysCount', { count: r.dayIds.length })}</span>
                    </span>
                    <b>{amountOf(r)}</b>
                    {requestLabels(r)}
                    <Icon name="chevron_right" size={20} className="ov-go" />
                  </button>
                ))}
              </div>
            </div>
            {reqMore.button}
          </>
        )}
      </section>
    </div>
  );
}

const methodText = (t, r) => (r.method === 'gcash' ? 'GCash' : t('cash'));

/** "8:05 AM – 5:00 PM", or "… – still recording". */
function Times({ day }) {
  const { t } = useLanguage();
  const f = useFormats();
  return `${f.time(day.timeIn)} – ${day.timeOut ? f.time(day.timeOut) : t('stillRecording')}`;
}

/** One work day: amount, times and every output line (read only). */
function DayDialog({ day, name, onClose }) {
  const { t } = useLanguage();
  const f = useFormats();
  return (
    <Dialog
      wide
      closeX
      fixed
      title={`${name} · ${f.day(day.workDate)}`}
      onClose={() => onClose()}
      top={
        <div className="price-box">
          <span className="stack">
            <b>{money(t, day.amount, day.pending)}</b>
            <span>
              {t('piecesCount', { count: day.pieces })} · <Times day={day} />
            </span>
          </span>
          <DayStatus status={day.status} />
        </div>
      }
    >
      {day.autoTimedOut && <NoticeBox kind="pending">{t('autoTimeOutNotice')}</NoticeBox>}
      {day.zeroReason && (
        <NoticeBox kind="info">
          {t('zeroReasonLabel')}: {day.zeroReason}
        </NoticeBox>
      )}
      <ul className="output-list">
        {day.lines.map((l) => (
          <li key={l.id} className={l.removed ? 'output-removed' : undefined}>
            <div>
              <b>{l.operation}</b>
              <span className="small muted">
                {l.style} · {whole(l.pieces)}
                {l.rate != null && ` × ${peso(l.rate)}`}
              </span>
              {l.removed && <span className="output-note">{t('lineRemoved')}</span>}
              {l.addedInReview && <span className="output-note">{t('lineAdded')}</span>}
              {l.originalPieces != null && (
                <span className="output-note">{t('lineChangedPieces', { from: l.originalPieces, to: l.pieces })}</span>
              )}
              {l.originalLabel && (
                <span className="output-note">{t('lineChangedFrom', { label: l.originalLabel })}</span>
              )}
            </div>
            {l.removed ? (
              '—'
            ) : l.rate == null ? (
              <StatusBadge kind="pending">{t('ratePending')}</StatusBadge>
            ) : (
              <b>{peso(l.rate * l.pieces)}</b>
            )}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

/** One payment request: amount, payment details, adjustments and its days. */
function RequestDialog({ request: r, name, days, onClose }) {
  const { t } = useLanguage();
  const f = useFormats();
  const isPaid = r.status === 'paid';
  const rows = [
    [t('colSent'), f.stamp(r.requestedAt)],
    ...(r.reviewer ? [[t('reviewerLabel'), r.reviewer]] : []),
    ...(r.paidAt ? [[t('paidOnLabel'), `${f.stamp(r.paidAt)} · ${methodText(t, r)}`]] : []),
    ...(r.note ? [[t('noteLabel'), r.note]] : []),
    ...(r.adjustedAt
      ? [
          [
            t('adjustedLabel'),
            t('adjustedText', {
              from: peso(r.previousAmount ?? 0),
              to: peso(paidAmount(r)),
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
      closeX
      fixed
      title={t('requestOf', { name })}
      onClose={() => onClose()}
      top={
        <div className="price-box">
          <b>{isPaid ? peso(paidAmount(r)) : money(t, r.total, r.unpriced)}</b>
          <DayStatus status={r.status} />
        </div>
      }
    >
      {r.unpriced > 0 && !isPaid && (
        <NoticeBox kind="pending">{t('requestUnpricedNotice', { count: r.unpriced })}</NoticeBox>
      )}
      <dl className="detail-list">
        {rows.map(([k, v]) => (
          <div className="detail-row" key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <h3 className="sub-title">{t('daysInRequest')}</h3>
      <ul className="output-list">
        {days.map((d) => (
          <li key={d.id}>
            <div>
              <b>{f.day(d.workDate)}</b>
              <span className="small muted">
                {d.lines.length === 0 ? t('noOutput') : t('piecesCount', { count: d.pieces })}
              </span>
            </div>
            <b>{money(t, d.amount, d.pending)}</b>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
