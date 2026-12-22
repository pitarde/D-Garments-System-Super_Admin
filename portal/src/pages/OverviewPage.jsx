import { useLanguage } from '../i18n/index.jsx';
import { useClock, useLoad, useRepo } from '../lib/context.jsx';
import { Role, isFlagged } from '../lib/models.js';
import { Icon } from '../components/icons.jsx';
import { Metrics, PageHead } from './Shell.jsx';
import { useFormats } from './oversightParts.jsx';

/**
 * Landing page: accounts and sign-up requests at a glance, then (Module 4)
 * "Needs attention": this week's warnings, each opening Work & pay already
 * filtered. Updates live.
 */
export function OverviewPage({ me, version, onOpen }) {
  const { t } = useLanguage();
  const repo = useRepo();
  const now = useClock()();
  const f = useFormats();
  const requests = useLoad(() => repo.requests(), version);
  const accounts = useLoad(() => repo.accounts(), version);
  const warnings = useLoad(() => repo.overviewWarnings?.() ?? Promise.resolve(null), version);
  const loading = requests.loading || accounts.loading;
  const people = (accounts.data ?? []).filter((a) => a.role !== Role.superAdmin);
  const n = (v) => (loading ? '…' : String(v));
  const firstName = me.fullName.split(' ')[0];
  const w = warnings.data;

  const items = [
    ['forgot', 'schedule', t('warnForgotTimeOut'), t('warnForgotHelp'), w?.forgotTimeOut],
    ['waiting', 'hourglass_empty', t('warnWaitingLong'), t('warnWaitingHelp'), w?.waitingLong],
    ['pending', 'price_change_outlined', t('warnRatePending'), t('warnPendingHelp'), w?.ratePending],
  ];

  return (
    <div className="page">
      <PageHead title={t('overviewTitle', { name: firstName })} subtitle={t('overviewBody')} />
      <Metrics
        items={[
          {
            label: t('metricPendingRequests'),
            value: n((requests.data ?? []).filter((r) => !r.declined).length),
            tone: 'warning',
          },
          { label: t('metricActive'), value: n(people.filter((a) => a.isActive).length) },
          { label: t('metricInactive'), value: n(people.filter((a) => !a.isActive).length) },
          {
            label: t('metricFlagged'),
            value: n(people.filter((a) => isFlagged(a, now)).length),
            tone: 'error',
          },
        ]}
      />
      <div className="button-row">
        <button type="button" className="btn btn-primary" onClick={() => onOpen('requests')}>
          {t('openRequests')}
        </button>
        <button type="button" className="btn btn-outline" onClick={() => onOpen('accounts')}>
          {t('openAccounts')}
        </button>
      </div>

      {repo.overviewWarnings && (
        <section aria-labelledby="attention">
          <h2 className="section-title" id="attention">
            {t('needsAttention')}
            {w?.from && (
              <span className="small muted">
                {' '}
                · {t('weekOf', { from: f.day(w.from), to: f.day(w.to) })}
              </span>
            )}
          </h2>
          <div className="attention-grid">
            {items.map(([key, icon, label, help, count]) => (
              <button
                type="button"
                key={key}
                className={`card attention-card${count ? ' attention-hot' : ''}`}
                onClick={() => onOpen('workpay', key)}
              >
                <Icon name={icon} size={24} />
                <span className="attention-text">
                  <b className="attention-count">{count ?? '…'}</b>
                  <span>{label}</span>
                  <span className="small muted">{help}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
