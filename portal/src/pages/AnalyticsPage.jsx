import { useState } from 'react';
import { errorText, useLanguage } from '../i18n/index.jsx';
import { useClock, useLoad, useRepo } from '../lib/context.jsx';
import { nameDeleted, peso } from '../lib/models.js';
import { chartBars, changeDrivers, changePct } from '../lib/insights.js';
import { manilaDate, periodRange } from '../lib/oversight.js';
import { useSeen } from '../lib/useSeen.js';
import { mapPortalError } from '../lib/repository.js';
import { DeltaPill, KpiCards, NoticeBox, Person, Skeleton, StatusBadge, useMore } from '../components/ui.jsx';
import { BarChart } from '../components/BarChart.jsx';
import { Icon } from '../components/icons.jsx';
import { PageHead } from './Shell.jsx';
import { PeriodSelect, useFormats } from './oversightParts.jsx';

const whole = (n) => Number(n).toLocaleString('en-PH');
const shortPeso = (n) => `₱${Number(n).toLocaleString('en-PH', { maximumFractionDigits: 1 })}`;
/** Never a peso amount for work without a price. */
const money = (t, amount, unpriced) => (unpriced > 0 && amount === 0 ? t('ratePending') : peso(amount));

/**
 * Module 5 – Ken's analytics (2026-12-22; redesigned 2026-12-24), read only:
 * the numbers, what to do, what happened, what may come next and why, then
 * the employees and operations. Dina has her own dashboard in the app with
 * the same numbers; only this one has "Record checks" (oversight).
 */
export function AnalyticsPage({ version, onOpen }) {
  const { t } = useLanguage();
  const repo = useRepo();
  const f = useFormats();
  const today = manilaDate(useClock()());
  const [period, setPeriod] = useState({ period: 'thisWeek', from: today, to: today });
  const [from, to] = period.period === 'custom' ? [period.from, period.to] : periodRange(period.period, today);
  const load = useLoad(() => repo.analytics(from, to), `${version}|${from}|${to}`);
  const a = nameDeleted(load.data, t);
  const compared = a && (a.previous.pieces > 0 || a.previous.amount > 0);

  const versus = (now, before) => {
    const pct = changePct(now, before);
    return pct == null ? null : (
      <>
        <DeltaPill pct={pct} /> {t('anVsBefore')}
      </>
    );
  };

  return (
    <div className="page">
      <PageHead
        title={t('analyticsTitle')}
        subtitle={from && to ? `${f.day(from)} – ${f.day(to)}` : undefined}
        action={<PeriodSelect value={period} onChange={setPeriod} />}
      />
      {load.error ? (
        <div>
          <NoticeBox kind="error">{errorText(t, mapPortalError(load.error).error)}</NoticeBox>
          <button type="button" className="btn btn-text" onClick={load.reload}>
            {t('retry')}
          </button>
        </div>
      ) : (
        <>
          <KpiCards
            label={t('analyticsTitle')}
            ready={a != null}
            items={[
              {
                icon: 'payments_outlined',
                label: t('anWorkValue'),
                value: a && money(t, a.now.amount, a.now.unpriced),
                note: a && versus(a.now.amount, a.previous.amount),
              },
              {
                icon: 'checkroom_outlined',
                label: t('colPieces'),
                value: a && whole(a.now.pieces),
                note: a && versus(a.now.pieces, a.previous.pieces),
              },
              {
                icon: 'schedule',
                label: t('anWorkDays'),
                value: a && whole(a.now.workerDays),
                note: a && t('anWorkersCount', { count: a.now.workers }),
              },
              {
                icon: 'hourglass_empty',
                label: t('anUnpaidNow'),
                value: a && peso(a.unpaidNow),
                note: a && t('anPaidPeriod', { amount: peso(a.paid) }),
              },
            ]}
          />
          {(compared || a?.now.unpriced > 0) && (
            <p className="kpi-foot">
              {compared && t('anComparedWith', { from: f.day(a.previous.from), to: f.day(a.previous.to) })}
              {a.now.unpriced > 0 && ` ${t('anUnpricedNote', { count: a.now.unpriced })}`}
            </p>
          )}
          {a ? <Dashboard a={a} today={today} version={version} onOpen={onOpen} /> : <Loading label={t('analyticsTitle')} />}
        </>
      )}
    </div>
  );
}

function Loading({ label }) {
  return (
    <div className="ov-grid" role="progressbar" aria-label={label}>
      <Skeleton height={300} />
      <Skeleton height={300} />
    </div>
  );
}

function Dashboard({ a, today, version, onOpen }) {
  const resetKey = `${a.from}|${a.to}`;
  return (
    <div className="ov-grid">
      <Suggestions items={a.suggestions} onOpen={onOpen} />
      <Happened a={a} today={today} />
      <Forecast forecast={a.forecast} />
      <Why a={a} />
      <Employees rows={a.employees} resetKey={resetKey} />
      <Operations rows={a.operations} from={a.from} to={a.to} version={version} />
      {a.oversight && <Oversight o={a.oversight} />}
    </div>
  );
}

function Card({ id, title, side, wide, children }) {
  return (
    <section className={`ov-card${wide ? ' ov-wide' : ''}`} aria-labelledby={id}>
      <div className="ov-head">
        <h2 id={id}>{title}</h2>
        {side}
      </div>
      {children}
    </section>
  );
}

/** Descriptive: value or pieces per day (per week over 31 days). */
function Happened({ a, today }) {
  const { t } = useLanguage();
  const f = useFormats();
  const [measure, setMeasure] = useState('amount');
  const [table, setTable] = useState(false);
  const { weekly, bars } = chartBars(a.series);
  const format = measure === 'amount' ? peso : whole;
  const rows = bars.map((b) => ({
    key: b.date,
    label: weekly ? t('anWeekOf', { date: f.day(b.date) }) : f.day(b.date),
    short: bars.length <= 7 && !weekly ? f.weekday(b.date) : f.short(b.date),
    value: b[measure],
  }));
  return (
    <Card
      id="an-happened"
      title={t('anHappened')}
      side={
        <div className="segmented segmented-small" role="group" aria-label={t('anMeasure')}>
          {[
            ['amount', t('ovValue')],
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
      }
    >
      {rows.every((r) => r.value === 0) ? (
        <p className="ov-empty">{t('anNoWork')}</p>
      ) : (
        <>
          {table ? (
            <div className="chart-table">
              <table className="table people-table">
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
              key={`${a.from}|${a.to}`} // another period: all bars grow again
              bars={rows}
              height={210}
              highlight={weekly ? undefined : today}
              format={format}
              axisFormat={measure === 'amount' ? shortPeso : whole}
              label={t(weekly ? 'anPerWeek' : 'anPerDay')}
            />
          )}
          <button type="button" className="ov-link" onClick={() => setTable((v) => !v)}>
            {t(table ? 'anShowChart' : 'anShowTable')}
          </button>
        </>
      )}
    </Card>
  );
}

const lookOf = {
  price_missing: ['price_change_outlined', ['catalog']],
  request_waiting: ['hourglass_empty', ['workpay', 'waiting']],
  forgot_time_out: ['schedule', ['workpay', 'forgot']],
  low_output: ['groups_outlined', ['workpay']],
};

/** Prescriptive: what to do next, the most urgent first. */
function Suggestions({ items, onOpen }) {
  const { t } = useLanguage();
  const more = useMore(items);
  const text = (x) => {
    const key = x.code === 'low_output' && x.zero_days > 0 ? 'anDo_low_output_zero' : `anDo_${x.code}`;
    return t(key, { ...x, zeroDays: x.zero_days });
  };
  return (
    <Card id="an-do" title={t('anDo')}>
      {items.length === 0 ? (
        <div className="empty">
          <span className="chip chip-ok">
            <Icon name="check" size={24} />
          </span>
          <p>{t('anNothingToDo')}</p>
        </div>
      ) : (
        <>
          <div className={`todo${more.scroll}`}>
            {more.items.map((x) => {
              const [icon, target] = lookOf[x.code] ?? ['lightbulb_outlined'];
              const Row = target ? 'button' : 'div';
              return (
                <Row
                  key={`${x.code}|${x.name ?? ''}|${x.style ?? ''}|${x.operation ?? ''}`}
                  className={`ov-row${target ? '' : ' ov-row-still'}`}
                  {...(target && {
                    type: 'button',
                    'aria-label': `${t('anOpen')}: ${text(x)}`,
                    onClick: () => onOpen(...target),
                  })}
                >
                  <span className="chip chip-warm">
                    <Icon name={icon} size={20} />
                  </span>
                  <span className="todo-text">{text(x)}</span>
                  {target && <Icon name="chevron_right" size={20} className="ov-go" />}
                </Row>
              );
            })}
          </div>
          {more.button}
        </>
      )}
    </Card>
  );
}

/** Predictive: the average of the last 4 full weeks (Ken's choice). */
function Forecast({ forecast }) {
  const { t } = useLanguage();
  const f = useFormats();
  return (
    <Card
      id="an-next"
      title={t('anNextWeek')}
      side={
        <span className="small muted">{t('weekOf', { from: f.short(forecast.from), to: f.short(forecast.to) })}</span>
      }
    >
      {forecast.enough ? (
        <>
          <p className="big-number">{t('anAbout', { value: peso(forecast.amount) })}</p>
          <p className="muted big-note">{t('anAboutPieces', { count: whole(forecast.pieces) })}</p>
          <ul className="output-list">
            {forecast.history.map((w) => (
              <li key={w.date}>
                <span className="muted">{t('anWeekOf', { date: f.short(w.date) })}</span>
                <b>{peso(w.amount)}</b>
              </li>
            ))}
          </ul>
          <p className="small muted">{t('anForecastHow', { count: forecast.weeks })}</p>
        </>
      ) : (
        <p className="ov-empty">{t('anNotEnough', { count: forecast.weeks })}</p>
      )}
    </Card>
  );
}

/** Diagnostic: the change split into work days and work per day. */
function Why({ a }) {
  const { t } = useLanguage();
  const d = changeDrivers(a.now, a.previous);
  const signed = (n) => `${n < 0 ? '−' : '+'}${peso(Math.abs(n))}`;
  const parts = d && [
    [
      t('anFromDays'),
      t('anBeforeNow', { before: whole(a.previous.workerDays), now: whole(a.now.workerDays) }),
      d.days,
    ],
    [
      t('anFromPerDay'),
      t('anBeforeNow', {
        before: peso(a.previous.amount / a.previous.workerDays),
        now: peso(a.now.workerDays ? a.now.amount / a.now.workerDays : 0),
      }),
      d.perDay,
    ],
  ];
  return (
    <Card id="an-why" title={t('anWhy')}>
      {d ? (
        <>
          <p className="big-number">{signed(d.total)}</p>
          <p className="muted big-note">{t('anChangeTotal')}</p>
          <ul className="output-list">
            {parts.map(([label, note, value]) => (
              <li key={label}>
                <div>
                  <span>{label}</span>
                  <span className="small muted">{note}</span>
                </div>
                <b>{signed(value)}</b>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="ov-empty">{t('anNoCompare')}</p>
      )}
    </Card>
  );
}

function Employees({ rows, resetKey }) {
  const { t } = useLanguage();
  const more = useMore(rows, resetKey);
  const output = (e) => `${t('daysCount', { count: e.days })} · ${t('piecesCount', { count: e.pieces })}`;
  const perDay = (e) => (
    <>
      <b>{e.perDay == null ? '—' : peso(e.perDay)}</b>
      <span className="small muted">{e.usual == null ? t('anNoUsual') : t('anUsually', { value: peso(e.usual) })}</span>
    </>
  );
  const change = (e) =>
    e.changePct == null ? (
      <span className="muted">—</span>
    ) : (
      <span className="flag-row">
        <DeltaPill pct={e.changePct} warn={e.low === true} />
        {e.low && <StatusBadge kind="pending">{t('anLow')}</StatusBadge>}
      </span>
    );
  return (
    <Card id="an-employees" title={t('anEmployees')} wide>
      <p className="list-note">{t('anLowRule')}</p>
      {rows.length === 0 ? (
        <p className="ov-empty">{t('anNoWork')}</p>
      ) : (
        <>
          <div className={`list-host${more.scroll}`}>
            <table className="table list-table people-table">
              <thead>
                <tr>
                  <th>{t('colEmployee')}</th>
                  <th>{t('colOutput')}</th>
                  <th>{t('anWorkValue')}</th>
                  <th>{t('anPerDayShort')}</th>
                  <th>{t('anChange')}</th>
                </tr>
              </thead>
              <tbody>
                {more.items.map((e) => (
                  <tr key={e.id}>
                    <td>
                      <Person name={e.name} email={e.jobRole ?? '—'} />
                    </td>
                    <td>{output(e)}</td>
                    <td>{money(t, e.amount, e.unpriced)}</td>
                    <td>
                      <span className="stack">{perDay(e)}</span>
                    </td>
                    <td>{change(e)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="list-cards">
              {more.items.map((e) => (
                <div className="person-card op-item" key={e.id}>
                  <Person name={e.name} email={e.jobRole ?? '—'} />
                  <span>
                    {output(e)} · {money(t, e.amount, e.unpriced)}
                  </span>
                  <span className="pair-row">
                    <span className="stack">
                      <span className="small muted">{t('anPerDayShort')}</span>
                      {perDay(e)}
                    </span>
                    <span className="stack">
                      <span className="small muted">{t('anChange')}</span>
                      {change(e)}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </div>
          {more.button}
        </>
      )}
    </Card>
  );
}

/**
 * Ken (2026-12-24): choose a style, then see that style's operations: the
 * ones with output, the most pieces first, and the ones without. It starts
 * on the style with the most pieces.
 */
function Operations({ rows, from, to, version }) {
  const { t } = useLanguage();
  const repo = useRepo();
  const load = useLoad(() => repo.styleTotals(from, to), `${version}|${from}|${to}`);
  const styles = load.data ?? [];
  const [chosen, setChosen] = useState(null);
  const style =
    styles.find((s) => s.name === chosen) ??
    styles.reduce((best, s) => (best == null || s.pieces > best.pieces ? s : best), null);
  const mine = rows.filter((o) => o.style === style?.name).sort((a, b) => b.pieces - a.pieces);
  const more = useMore(mine, `${style?.name}|${from}|${to}`);
  const top = Math.max(1, ...mine.map((o) => o.pieces));
  const [seenRef, seen] = useSeen();
  return (
    <Card
      id="an-operations"
      title={t('anOperations')}
      wide
      side={
        style && (
          <select
            className="input select list-select"
            aria-label={t('anChooseStyle')}
            value={style.name}
            onChange={(e) => setChosen(e.target.value)}
          >
            {styles.map((s) => (
              <option key={s.name} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>
        )
      }
    >
      {load.error ? (
        <div>
          <NoticeBox kind="error">{errorText(t, mapPortalError(load.error).error)}</NoticeBox>
          <button type="button" className="btn btn-text" onClick={load.reload}>
            {t('retry')}
          </button>
        </div>
      ) : !load.data ? (
        <Skeleton height={180} />
      ) : !style ? (
        <p className="ov-empty">{t('noStylesYet')}</p>
      ) : (
        <>
          <p className="style-sum" role="status">
            <b>{t('piecesCount', { count: whole(style.pieces) })}</b> · {money(t, style.amount, style.unpriced)} ·{' '}
            {t('anWorkersCount', { count: style.workers })}
          </p>
          {mine.length === 0 ? (
            <p className="ov-empty">{t('anNoWork')}</p>
          ) : (
            <ul ref={seenRef} className={`op-bars${more.scroll}${seen ? '' : ' grow-wait'}`}>
              {more.items.map((o, i) => (
                <li key={o.id}>
                  <div className="people-line">
                    <span className="item-name">
                      <b>{o.operation}</b>
                      {o.behind && <StatusBadge kind="pending">{t('anBehind')}</StatusBadge>}
                    </span>
                    <b className="nowrap">{t('piecesCount', { count: whole(o.pieces) })}</b>
                  </div>
                  <span className="op-bar" aria-hidden="true">
                    <span style={{ width: `${(o.pieces / top) * 100}%`, '--at': Math.min(i / 10, 1) }} />
                  </span>
                  <span className="small muted">
                    {money(t, o.amount, o.unpriced)} · {t('anWorkersCount', { count: o.workers })} ·{' '}
                    {t('anBefore', { count: whole(o.previous) })}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {more.button}
          {style.idle.length > 0 && (
            <section className="idle" aria-labelledby="an-idle">
              <h3 id="an-idle">
                {t('anIdle')} <span className="seg-count">{style.idle.length}</span>
              </h3>
              <ul>
                {style.idle.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </Card>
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
    <Card id="an-checks" title={t('anChecks')} wide>
      <dl className="checks">
        {items.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
