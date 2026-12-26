import { useState } from 'react';
import { errorText, useLanguage } from '../i18n/index.jsx';
import { useClock, useLoad, useRepo } from '../lib/context.jsx';
import { Role, initials, isFlagged, nameDeleted, peso } from '../lib/models.js';
import { changePct } from '../lib/insights.js';
import { useSeen } from '../lib/useSeen.js';
import { manilaDate, periodRange } from '../lib/oversight.js';
import { mapPortalError } from '../lib/repository.js';
import { BarChart } from '../components/BarChart.jsx';
import { Icon } from '../components/icons.jsx';
import { NoticeBox } from '../components/ui.jsx';
import { PageHead } from './Shell.jsx';
import { useFormats } from './oversightParts.jsx';

const whole = (n) => Number(n).toLocaleString('en-PH');
const shortPeso = (n) => `₱${Number(n).toLocaleString('en-PH', { maximumFractionDigits: 1 })}`;

const Skeleton = ({ height, width }) => <span className="skeleton" style={{ height, width }} aria-hidden="true" />;

function Unavailable() {
  const { t } = useLanguage();
  return <span className="ov-unavailable" title={t('ovUnavailable')} aria-label={t('ovUnavailable')}>—</span>;
}

export function OverviewPage({ me, version, onOpen }) {
  const { t } = useLanguage();
  const repo = useRepo();
  const now = useClock()();
  const f = useFormats();
  const today = manilaDate(now);
  const [from, to] = periodRange('thisWeek', today);
  const requests = useLoad(() => repo.requests(), version);
  const accounts = useLoad(() => repo.accounts(), version);
  const warnings = useLoad(() => repo.overviewWarnings(), version);
  const loaded = useLoad(() => repo.analytics(from, to), `${version}|${from}`);
  const analytics = { ...loaded, data: nameDeleted(loaded.data, t) };
  const loads = [requests, accounts, warnings, analytics];
  const failed = loads.find((x) => x.error);
  const waiting = requests.data?.filter((r) => !r.declined).length;
  const week = t('weekOf', { from: f.day(from), to: f.day(to) });

  return (
    <div className="page overview">
      <PageHead
        title={t('overviewTitle', { name: me.fullName.split(' ')[0] })}
        subtitle={week}
        action={
          waiting > 0 && (
            <button type="button" className="btn btn-primary" onClick={() => onOpen('requests')}>
              {t('openRequests')}
              <Icon name="chevron_right" size={18} />
            </button>
          )
        }
      />
      {failed && (
        <div className="ov-error">
          <NoticeBox kind="error">{errorText(t, mapPortalError(failed.error).error)}</NoticeBox>
          <button
            type="button"
            className="btn btn-text"
            onClick={() => loads.filter((x) => x.error).forEach((x) => x.reload())}
          >
            {t('retry')}
          </button>
        </div>
      )}
      <Kpis analytics={analytics} />
      <div className="ov-grid">
        <Attention warnings={warnings} requests={requests} waiting={waiting} onOpen={onOpen} />
        <Week analytics={analytics} today={today} />
        <Accounts accounts={accounts} now={now} onOpen={onOpen} />
        <People analytics={analytics} onOpen={onOpen} />
      </div>
    </div>
  );
}

/** Never a peso amount for work without a price. */
const money = (t, amount, unpriced) => (unpriced > 0 && amount === 0 ? t('ratePending') : peso(amount));

function Kpis({ analytics: { data: a, loading } }) {
  const { t } = useLanguage();
  const items = [
    {
      icon: 'payments_outlined',
      label: t('anWorkValue'),
      value: a && money(t, a.now.amount, a.now.unpriced),
      note: a && <Delta now={a.now.amount} before={a.previous.amount} />,
    },
    {
      icon: 'checkroom_outlined',
      label: t('colPieces'),
      value: a && whole(a.now.pieces),
      note: a && <Delta now={a.now.pieces} before={a.previous.pieces} />,
    },
    {
      icon: 'schedule',
      label: t('anWorkDays'),
      value: a && whole(a.now.workerDays),
      note: a && t('anWorkersCount', { count: a.now.workers }),
    },
    {
      icon: 'hourglass_empty',
      label: t('ovUnpaid'),
      value: a && peso(a.unpaidNow),
      note: a && t('ovPaid', { amount: peso(a.paid) }),
    },
  ];
  return (
    <section className="kpis" aria-label={t('periodThisWeek')} aria-busy={loading}>
      {items.map(({ icon, label, value, note }) => (
        <div className="kpi" key={label}>
          <span className="kpi-label">
            <span className="chip">
              <Icon name={icon} size={20} />
            </span>
            {label}
          </span>
          {a ? (
            <>
              <b className="kpi-value">{value}</b>
              <span className="kpi-note">{note}</span>
            </>
          ) : loading ? (
            <>
              <Skeleton height={32} width="70%" />
              <Skeleton height={16} width="50%" />
            </>
          ) : <b className="kpi-value"><Unavailable /></b>}
        </div>
      ))}
    </section>
  );
}

/** "↑ 20% vs last week"; nothing when there is nothing to compare with. */
function Delta({ now, before }) {
  const { t } = useLanguage();
  const pct = changePct(now, before);
  if (pct == null) return null;
  if (pct === 0) return t('ovSame');
  return (
    <>
      <span className={`delta ${pct > 0 ? 'delta-up' : 'delta-down'}`}>
        <Icon name={pct > 0 ? 'arrow_upward' : 'arrow_downward'} size={14} />
        {Math.abs(pct)}%
      </span>
      <span className="visually-hidden">{t(pct > 0 ? 'ovMore' : 'ovLess')}</span> {t('ovVsLastWeek')}
    </>
  );
}

function CardHead({ id, title, children }) {
  return (
    <div className="ov-head">
      <h2 id={id}>{title}</h2>
      {children}
    </div>
  );
}

/** What waits for Ken, his own task first. A green check = nothing to do. */
function Attention({ warnings, requests, waiting, onOpen }) {
  const { t } = useLanguage();
  const w = warnings.data;
  const rows = [
    ['how_to_reg_outlined', t('navRequests'), waiting, requests.loading, () => onOpen('requests')],
    ['schedule', t('warnForgotTimeOut'), w?.forgotTimeOut, warnings.loading, () => onOpen('workpay', 'forgot')],
    ['hourglass_empty', t('ovWaiting'), w?.waitingLong, warnings.loading, () => onOpen('workpay', 'waiting')],
    ['price_change_outlined', t('ovNoPrice'), w?.ratePending, warnings.loading, () => onOpen('workpay', 'pending')],
  ];
  const clear = rows.every(([, , n]) => n === 0);
  return (
    <section className="ov-card" aria-labelledby="ov-attention">
      <CardHead id="ov-attention" title={t('needsAttention')}>
        {clear && <span className="ov-clear"><Icon name="check" size={16} />{t('ovAllClear')}</span>}
      </CardHead>
      <div className="ov-rows">
        {rows.map(([icon, label, n, loading, open]) => (
          <button type="button" className="ov-row" key={label} onClick={open}>
            <span className={`chip${n > 0 ? ' chip-warm' : ''}`}>
              <Icon name={icon} size={20} />
            </span>
            <span className="ov-row-label">{label}</span>
            {n == null && loading ? (
              <Skeleton height={22} width={28} />
            ) : (
              <b className={`ov-count${n > 0 ? ' ov-count-active' : ''}`}>{n == null ? <Unavailable /> : whole(n)}</b>
            )}
            <Icon name="chevron_right" size={20} className="ov-go" />
          </button>
        ))}
      </div>
    </section>
  );
}

function Week({ analytics: { data: a, loading }, today }) {
  const { t } = useLanguage();
  const f = useFormats();
  const [measure, setMeasure] = useState('amount');
  const amount = measure === 'amount';
  return (
    <section className="ov-card" aria-labelledby="ov-week" aria-busy={loading}>
      <CardHead id="ov-week" title={t('ovThisWeek')}>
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
      </CardHead>
      {!a ? (
        loading ? <Skeleton height={250} /> : <p className="ov-empty">{t('ovUnavailable')}</p>
      ) : a.series.every((x) => x.pieces === 0) ? (
        <p className="ov-empty">{t('anNoWork')}</p>
      ) : (
        <BarChart
          label={t('anPerDay')}
          height={210}
          highlight={today}
          format={amount ? peso : whole}
          axisFormat={amount ? shortPeso : whole}
          bars={a.series.map((x) => ({
            key: x.date,
            label: f.day(x.date),
            short: f.weekday(x.date),
            value: x[measure],
          }))}
        />
      )}
    </section>
  );
}

function Accounts({ accounts: { data: rows, loading }, now, onOpen }) {
  const { t } = useLanguage();
  const [seenRef, seen] = useSeen();
  const people = (rows ?? []).filter((x) => x.role !== Role.superAdmin);
  const unused = people.filter((x) => isFlagged(x, now)).length;
  const off = people.filter((x) => !x.isActive).length;
  const parts = [
    ['ok', t('ovInUse'), people.length - unused - off],
    ['warn', t('ovUnused'), unused],
    ['off', t('metricInactive'), off],
  ];
  return (
    <section className="ov-card" aria-labelledby="ov-accounts" aria-busy={loading}>
      <CardHead id="ov-accounts" title={t('navAccounts')}>
        <button type="button" className="ov-link" onClick={() => onOpen('accounts')}>
          {t('openAccounts')}
          <Icon name="chevron_right" size={18} />
        </button>
      </CardHead>
      {!rows ? (
        loading ? <Skeleton height={150} /> : <p className="ov-empty">{t('ovUnavailable')}</p>
      ) : (
        <>
          <div ref={seenRef} className={`split${seen ? '' : ' grow-wait'}`} aria-hidden="true">
            {parts.map(([tone, , n]) => n > 0 && <span key={tone} className={`tone-${tone}`} style={{ flexGrow: n }} />)}
          </div>
          <dl className="legend">
            {parts.map(([tone, label, n]) => (
              <div key={tone}>
                <dt>
                  <span className={`dot tone-${tone}`} aria-hidden="true" />
                  {label}
                </dt>
                <dd>{n}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </section>
  );
}

/** The five employees with the most work this week (the server's order). */
function People({ analytics: { data, loading }, onOpen }) {
  const { t } = useLanguage();
  const [seenRef, seen] = useSeen();
  const rows = data?.employees;
  const worked = (rows ?? []).filter((e) => e.pieces > 0).slice(0, 5);
  const top = Math.max(1, ...worked.map((e) => e.amount));
  return (
    <section className="ov-card" aria-labelledby="ov-people" aria-busy={loading}>
      <CardHead id="ov-people" title={t('ovTopEmployees')}>
        <button type="button" className="ov-link" onClick={() => onOpen('analytics')}>
          {t('ovSeeAnalytics')}
          <Icon name="chevron_right" size={18} />
        </button>
      </CardHead>
      {!rows ? (
        loading ? <Skeleton height={150} /> : <p className="ov-empty">{t('ovUnavailable')}</p>
      ) : worked.length === 0 ? (
        <p className="ov-empty">{t('anNoWork')}</p>
      ) : (
        <ol ref={seenRef} className={`people${seen ? '' : ' grow-wait'}`}>
          {worked.map((e, i) => (
            <li key={e.id}>
              <span className="avatar" aria-hidden="true">
                {initials(e.name)}
              </span>
              <div className="people-main">
                <div className="people-line">
                  <b className="ellipsis">{e.name}</b>
                  <b>{money(t, e.amount, e.unpriced)}</b>
                </div>
                <div className="people-line">
                  <span className="meter" aria-hidden="true">
                    <span style={{ width: `${(e.amount / top) * 100}%`, '--at': i / worked.length }} />
                  </span>
                  <span className="people-pieces">{t('ovPieces', { count: whole(e.pieces) })}</span>
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
