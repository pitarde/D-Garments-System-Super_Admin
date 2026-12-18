import { useLanguage } from '../i18n/index.jsx';
import { useClock, useLoad, useRepo } from '../lib/context.jsx';
import { Role, isFlagged } from '../lib/models.js';
import { Metrics, PageHead } from './Shell.jsx';

/** Module 1 landing page: accounts and sign-up requests at a glance. */
export function OverviewPage({ me, version, onOpen }) {
  const { t } = useLanguage();
  const repo = useRepo();
  const now = useClock()();
  const requests = useLoad(() => repo.requests(), version);
  const accounts = useLoad(() => repo.accounts(), version);
  const loading = requests.loading || accounts.loading;
  const people = (accounts.data ?? []).filter((a) => a.role !== Role.superAdmin);
  const n = (v) => (loading ? '…' : String(v));
  const firstName = me.fullName.split(' ')[0];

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
    </div>
  );
}
