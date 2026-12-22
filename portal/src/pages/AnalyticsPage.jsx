import { useState } from 'react';
import { errorText, useLanguage } from '../i18n/index.jsx';
import { useClock, useLoad, useRepo } from '../lib/context.jsx';
import { peso } from '../lib/models.js';
import { chartBars, changeDrivers, changePct } from '../lib/insights.js';
import { manilaDate, periodRange } from '../lib/oversight.js';
import { mapPortalError } from '../lib/repository.js';
import { NoticeBox, Spinner, StatusBadge, useMore } from '../components/ui.jsx';
import { BarChart } from '../components/BarChart.jsx';
import { Icon } from '../components/icons.jsx';
import { Metrics, PageHead } from './Shell.jsx';
import { PeriodFilter, useFormats } from './oversightParts.jsx';

const whole = (n) => Number(n).toLocaleString('en-PH');
const shortPeso = (n) => `₱${Number(n).toLocaleString('en-PH', { maximumFractionDigits: 1 })}`;

/**
 * Module 5 – Ken's analytics (2026-12-22), read only. Four parts: what
 * happened, why, what may come next, what to do. Dina has her own dashboard
 * in the app with the same numbers; only this one has "Checks" (oversight).
 */
export function AnalyticsPage({ version, onOpen }) {
  const { t } = useLanguage();
  const repo = useRepo();
  const today = manilaDate(useClock()());
  const [period, setPeriod] = useState({ period: 'thisWeek', from: today, to: today });
  const [from, to] = period.period === 'custom' ? [period.from, period.to] : periodRange(period.period, today);
  const load = useLoad(() => repo.analytics(from, to), `${version}|${from}|${to}`);
  const a = load.data;

  return (
    <div className="page">
      <PageHead title={t('analyticsTitle')} subtitle={t('analyticsSubtitle')} />
      <div className="filter-grid">
        <PeriodFilter value={period} onChange={setPeriod} />
      </div>
      {load.error ? (
        <div>
          <NoticeBox kind="error">{errorText(t, mapPortalError(load.error).error)}</NoticeBox>
          <button type="button" className="btn btn-text" onClick={load.reload}>
            {t('retry')}
          </button>
        </div>
      ) : !a ? (
        <div className="loading-box">
          <Spinner label={t('analyticsTitle')} />
        </div>
      ) : (
        <Dashboard a={a} onOpen={onOpen} />
      )}
    </div>
  );
}

function Dashboard({ a, onOpen }) {
  const { t } = useLanguage();
  const f = useFormats();
  const versus = (now, before) => {
    const pct = changePct(now, before);
    if (pct == null) return t('anNoCompare');
    if (pct === 0) return t('anSame');
    return t(pct > 0 ? 'anMore' : 'anLess', { percent: Math.abs(pct) });
  };
  return (
    <>
      <Metrics
        items={[
          { label: t('anWorkValue'), value: peso(a.now.amount), note: versus(a.now.amount, a.previous.amount) },
          { label: t('colPieces'), value: whole(a.now.pieces), note: versus(a.now.pieces, a.previous.pieces) },
          { label: t('anWorkDays'), value: whole(a.now.workerDays), note: t('anWorkersCount', { count: a.now.workers }) },
          { label: t('anUnpaidNow'), value: peso(a.unpaidNow), note: t('anPaidPeriod', { amount: peso(a.paid) }) },
        ]}
      />
      <p className="small muted compare-note">
        {t('anComparedWith', { from: f.day(a.previous.from), to: f.day(a.previous.to) })}
        {a.now.unpriced > 0 && ` ${t('anUnpricedNote', { count: a.now.unpriced })}`}
      </p>
      <div className="insight-grid">
        <Happened a={a} />
        <Forecast forecast={a.forecast} />
      </div>
      <Suggestions items={a.suggestions} onOpen={onOpen} />
      <Why a={a} />
      <EmployeesPart rows={a.employees} resetKey={`${a.from}|${a.to}`} />
      <OperationsPart rows={a.operations} resetKey={`${a.from}|${a.to}`} />
      {a.oversight && <Oversight o={a.oversight} />}
    </>
  );
}

/** Descriptive: value or pieces per day (per week over 31 days). */
function Happened({ a }) {
  const { t } = useLanguage();
  const f = useFormats();
  const [measure, setMeasure] = useState('amount');
  const [table, setTable] = useState(false);
  const { weekly, bars } = chartBars(a.series);
  const format = measure === 'amount' ? peso : whole;
  const rows = bars.map((b) => ({
    key: b.date,
    label: weekly ? t('anWeekOf', { date: f.day(b.date) }) : f.day(b.date),
    short: f.short(b.date),
    value: b[measure],
  }));
  return (
    <section className="card insight-card" aria-labelledby="an-happened">
      <div className="insight-head">
        <h2 className="section-title" id="an-happened">
          {t('anHappened')}
        </h2>
        <div className="segmented segmented-small" role="group" aria-label={t('anMeasure')}>
          {[
            ['amount', t('anWorkValue')],
            ['pieces', t('colPieces')],
          ].map(([id, label]) => (
            <button
              type="button"
              key={id}
              className={`seg${measure === id ? ' seg-on' : ''}`}
              aria-pressed={measure === id}
              onClick={() => setMeasure(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {rows.every((r) => r.value === 0) ? (
        <p className="muted insight-empty">{t('anNoWork')}</p>
      ) : table ? (
        <div className="insight-table">
          <table className="table">
            <thead>
              <tr>
                <th>{t(weekly ? 'anWeek' : 'colDate')}</th>
                <th className="cell-end">{measure === 'amount' ? t('anWorkValue') : t('colPieces')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td>{r.label}</td>
                  <td className="cell-end">{format(r.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <BarChart
          bars={rows}
          format={format}
          axisFormat={measure === 'amount' ? shortPeso : whole}
          label={t(weekly ? 'anPerWeek' : 'anPerDay')}
        />
      )}
      <button type="button" className="btn btn-text" onClick={() => setTable((v) => !v)}>
        {t(table ? 'anShowChart' : 'anShowTable')}
      </button>
    </section>
  );
}

/** Predictive: the average of the last 4 full weeks (Ken's choice). */
function Forecast({ forecast }) {
  const { t } = useLanguage();
  const f = useFormats();
  return (
    <section className="card insight-card" aria-labelledby="an-next">
      <h2 className="section-title" id="an-next">
        {t('anNextWeek')}
      </h2>
      <p className="small muted">{t('weekOf', { from: f.day(forecast.from), to: f.day(forecast.to) })}</p>
      {forecast.enough ? (
        <>
          <p className="forecast-value">{t('anAbout', { value: peso(forecast.amount) })}</p>
          <p>{t('anAboutPieces', { count: whole(forecast.pieces) })}</p>
          <p className="small muted">{t('anForecastHow', { count: forecast.weeks })}</p>
          <dl className="mini-list forecast-weeks">
            {forecast.history.map((w) => (
              <div key={w.date}>
                <dt>{t('anWeekOf', { date: f.short(w.date) })}</dt>
                <dd>{peso(w.amount)}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <NoticeBox>{t('anNotEnough', { count: forecast.weeks })}</NoticeBox>
      )}
    </section>
  );
}

/** Prescriptive: what to do next, the most urgent first. */
function Suggestions({ items, onOpen }) {
  const { t } = useLanguage();
  const more = useMore(items);
  const target = { price_missing: ['catalog'], request_waiting: ['workpay', 'waiting'], forgot_time_out: ['workpay'], low_output: ['workpay'] };
  const text = (x) => {
    const key = x.code === 'low_output' && x.zero_days > 0 ? 'anDo_low_output_zero' : `anDo_${x.code}`;
    return t(key, { ...x, zeroDays: x.zero_days });
  };
  return (
    <section aria-labelledby="an-do">
      <h2 className="section-title" id="an-do">
        {t('anDo')}
      </h2>
      {items.length === 0 ? (
        <NoticeBox kind="ok">{t('anNothingToDo')}</NoticeBox>
      ) : (
        <ul className={`card suggestion-list${more.scroll}`}>
          {more.items.map((x) => (
            <li key={`${x.code}|${x.name ?? ''}|${x.style ?? ''}|${x.operation ?? ''}`}>
              <Icon name="lightbulb_outlined" size={22} />
              <span>{text(x)}</span>
              {target[x.code] && (
                <button
                  type="button"
                  className="btn btn-text"
                  aria-label={`${t('anOpen')}: ${text(x)}`}
                  onClick={() => onOpen(...target[x.code])}
                >
                  {t('anOpen')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {more.button}
    </section>
  );
}

/** Diagnostic: the change split into work days and work per day. */
function Why({ a }) {
  const { t } = useLanguage();
  const d = changeDrivers(a.now, a.previous);
  const signed = (n) => `${n < 0 ? '−' : '+'}${peso(Math.abs(n))}`;
  return (
    <section aria-labelledby="an-why">
      <h2 className="section-title" id="an-why">
        {t('anWhy')}
      </h2>
      <div className="card insight-card">
        {d ? (
          <dl className="driver-list">
            <div>
              <dt>{t('anChangeTotal')}</dt>
              <dd>{signed(d.total)}</dd>
            </div>
            <div>
              <dt>
                {t('anFromDays')}{' '}
                <span className="small muted">
                  {t('anBeforeNow', { before: whole(a.previous.workerDays), now: whole(a.now.workerDays) })}
                </span>
              </dt>
              <dd>{signed(d.days)}</dd>
            </div>
            <div>
              <dt>
                {t('anFromPerDay')}{' '}
                <span className="small muted">
                  {t('anBeforeNow', {
                    before: peso(a.previous.amount / a.previous.workerDays),
                    now: peso(a.now.workerDays ? a.now.amount / a.now.workerDays : 0),
                  })}
                </span>
              </dt>
              <dd>{signed(d.perDay)}</dd>
            </div>
          </dl>
        ) : (
          <p className="muted insight-empty">{t('anNoCompare')}</p>
        )}
      </div>
    </section>
  );
}

function EmployeesPart({ rows, resetKey }) {
  const { t } = useLanguage();
  const more = useMore(rows, resetKey);
  const change = (e) =>
    e.changePct == null ? (
      <span className="muted">{t(e.unpriced > 0 ? 'ratePending' : 'anNoUsual')}</span>
    ) : (
      <span className="flag-row">
        {e.changePct > 0 ? `+${e.changePct}` : String(e.changePct).replace('-', '−')}%
        {e.low && <StatusBadge kind="pending">{t('anLow')}</StatusBadge>}
      </span>
    );
  const money = (v) => (v == null ? <span className="muted">—</span> : peso(v));
  return (
    <section aria-labelledby="an-employees">
      <h2 className="section-title" id="an-employees">
        {t('anEmployees')}
      </h2>
      <p className="small muted section-help">{t('anLowRule')}</p>
      {rows.length === 0 ? (
        <div className="empty-card">{t('anNoWork')}</div>
      ) : (
        <div className={`list-host${more.scroll}`}>
          <table className="table list-table">
            <thead>
              <tr>
                <th>{t('colEmployee')}</th>
                <th>{t('colDays')}</th>
                <th>{t('colPieces')}</th>
                <th>{t('anWorkValue')}</th>
                <th>{t('anPerDayShort')}</th>
                <th>{t('anUsual')}</th>
                <th>{t('anChange')}</th>
              </tr>
            </thead>
            <tbody>
              {more.items.map((e) => (
                <tr key={e.id}>
                  <td>
                    <b>{e.name}</b>
                    <span className="small muted block">{e.jobRole ?? '—'}</span>
                  </td>
                  <td>{e.days}</td>
                  <td>{whole(e.pieces)}</td>
                  <td>{peso(e.amount)}</td>
                  <td>{money(e.perDay)}</td>
                  <td>{money(e.usual)}</td>
                  <td>{change(e)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="list-cards">
            {more.items.map((e) => (
              <div className="card list-card op-card" key={e.id}>
                <span className="card-top">
                  <b>{e.name}</b>
                  {change(e)}
                </span>
                <span className="small muted">
                  {t('daysCount', { count: e.days })} · {t('piecesCount', { count: e.pieces })} · {peso(e.amount)}
                </span>
                <span className="small">
                  {t('anPerDayShort')}: {money(e.perDay)} · {t('anUsual')}: {money(e.usual)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
      {more.button}
    </section>
  );
}

function OperationsPart({ rows, resetKey }) {
  const { t } = useLanguage();
  const more = useMore(rows, resetKey);
  const top = Math.max(1, ...rows.map((r) => r.pieces));
  return (
    <section aria-labelledby="an-operations">
      <h2 className="section-title" id="an-operations">
        {t('anOperations')}
      </h2>
      {rows.length === 0 ? (
        <div className="empty-card">{t('anNoWork')}</div>
      ) : (
        <ul className={`card meter-list${more.scroll}`}>
          {more.items.map((o) => (
            <li key={o.id}>
              <span className="meter-name">
                <b>{o.operation}</b> <span className="small muted">{o.style}</span>{' '}
                {o.behind && <StatusBadge kind="pending">{t('anBehind')}</StatusBadge>}
              </span>
              <span className="meter" aria-hidden="true">
                <span style={{ width: `${(o.pieces / top) * 100}%` }} />
              </span>
              <span className="meter-value">
                <b>{t('piecesCount', { count: whole(o.pieces) })}</b>
                <span className="small muted">
                  {o.unpriced > 0 && o.amount === 0 ? t('ratePending') : peso(o.amount)} ·{' '}
                  {t('anWorkersCount', { count: o.workers })} · {t('anBefore', { count: whole(o.previous) })}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {more.button}
    </section>
  );
}

/** Only for the Super Admin: is the record keeping going well? */
function Oversight({ o }) {
  const { t } = useLanguage();
  const items = [
    [t('warnForgotTimeOut'), o.autoTimeOuts],
    [t('anZeroDays'), o.zeroDays],
    [t('anCorrections'), o.corrections],
    [t('anRequestsPaid'), o.requestsPaid],
    [t('anDaysToPay'), o.daysToPay == null ? '—' : o.daysToPay],
    [t('anAdjusted'), o.adjusted],
  ];
  return (
    <section aria-labelledby="an-checks">
      <h2 className="section-title" id="an-checks">
        {t('anChecks')}
      </h2>
      <dl className="card check-list">
        {items.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
