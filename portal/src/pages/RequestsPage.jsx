import { useState } from 'react';
import { useLanguage, errorText } from '../i18n/index.jsx';
import { useClock, useLoad, useRepo } from '../lib/context.jsx';
import { FieldLimits, PortalError, WorkerType, daysSince, tidyName } from '../lib/models.js';
import { mapPortalError } from '../lib/repository.js';
import {
  Dialog,
  NoticeBox,
  Person,
  SearchBox,
  Skeleton,
  Spinner,
  TextField,
  useConfirm,
  useDialogs,
  useAccountCreated,
  useMore,
} from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { PageHead } from './Shell.jsx';

const workOf = (t, r) =>
  `${r.workerType === WorkerType.inside ? t('workerInside') : t('workerOutside')} · ${r.jobRoleName}`;

/**
 * Sign-up requests (redesigned 2026-12-24): one card with Pending | Declined,
 * search and the people. The tab already says the status, so the rows don't
 * repeat it; Declined shows the reason instead.
 */
export function RequestsPage({ version, onChanged }) {
  const { t, lang } = useLanguage();
  const repo = useRepo();
  const now = useClock()();
  const { open } = useDialogs();
  const data = useLoad(() => repo.requests(), version);
  const [declinedTab, setDeclinedTab] = useState(false);
  const [query, setQuery] = useState('');

  const all = data.data ?? [];
  const pending = all.filter((r) => !r.declined);
  const declined = all.filter((r) => r.declined);
  const q = query.trim().toLowerCase();
  const shown = (declinedTab ? declined : pending).filter(
    (r) => !q || r.fullName.toLowerCase().includes(q) || r.email.includes(q),
  );
  const more = useMore(shown, `${declinedTab}|${q}`);
  const date = new Intl.DateTimeFormat(lang === 'fil' ? 'fil-PH' : 'en-PH', { dateStyle: 'medium' });
  /** "Today" / "2 days ago"; the exact date shows when pointed at. */
  const sent = (r) => {
    const days = daysSince(r.createdAt, now);
    return (
      <time dateTime={r.createdAt.toISOString()} title={date.format(r.createdAt)}>
        {days <= 0 ? t('today') : t('daysAgo', { count: days })}
      </time>
    );
  };

  const review = (r) =>
    open((close) => (
      <ReviewDialog
        request={r}
        onClose={(changed) => {
          close();
          if (changed) {
            onChanged();
            data.reload();
          }
        }}
      />
    ));

  return (
    <div className="page">
      <PageHead title={t('requestsTitle')} />
      <section className="ov-card list-section" aria-label={t('requestsTitle')}>
        <div className="list-bar">
          <div className="segmented" role="tablist">
            {[
              [false, t('statusPending'), pending.length],
              [true, t('statusDeclined'), declined.length],
            ].map(([value, label, count]) => (
              <button
                type="button"
                role="tab"
                key={label}
                aria-selected={declinedTab === value}
                className={`seg${declinedTab === value ? ' seg-on' : ''}`}
                onClick={() => setDeclinedTab(value)}
              >
                {label} {data.data && <span className="seg-count">{count}</span>}
              </button>
            ))}
          </div>
          <SearchBox
            label={t('search')}
            value={query}
            onChange={setQuery}
            maxLength={FieldLimits.search}
            placeholder={t('searchRequestsHint')}
          />
        </div>

        {data.error ? (
          <div>
            <NoticeBox kind="error">{errorText(t, mapPortalError(data.error).error)}</NoticeBox>
            <button type="button" className="btn btn-text" onClick={data.reload}>
              {t('retry')}
            </button>
          </div>
        ) : !data.data ? (
          <div className="skeleton-rows" role="progressbar" aria-label={t('requestsTitle')}>
            {[1, 2, 3].map((x) => (
              <Skeleton key={x} height={48} />
            ))}
          </div>
        ) : shown.length === 0 ? (
          <div className="empty">
            <span className={`chip${q ? '' : ' chip-ok'}`}>
              <Icon name={q ? 'search' : 'check'} size={24} />
            </span>
            <p>{q ? t('noMatches') : declinedTab ? t('noDeclinedRequests') : t('noPendingRequests')}</p>
            {q && (
              <button type="button" className="btn btn-outline" onClick={() => setQuery('')}>
                {t('clearSearch')}
              </button>
            )}
          </div>
        ) : (
          <>
            <div className={`list-host${more.scroll}`}>
              {/* Wide content: a table. Narrower: cards (two, then one per line). */}
              <table className="table list-table people-table">
                <thead>
                  <tr>
                    <th>{t('colPerson')}</th>
                    <th>{t('colWork')}</th>
                    {declinedTab && <th>{t('colReason')}</th>}
                    <th>{t('colSubmitted')}</th>
                    <th>
                      <span className="visually-hidden">{t('review')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {more.items.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <Person name={r.fullName} email={r.email} />
                      </td>
                      <td>{workOf(t, r)}</td>
                      {declinedTab && <td className="reason-cell">{r.declineReason ?? '—'}</td>}
                      <td>{sent(r)}</td>
                      <td className="cell-end">
                        <button type="button" className="btn btn-soft" onClick={() => review(r)}>
                          {t('review')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="list-cards">
                {more.items.map((r) => (
                  <button type="button" className="person-card" key={r.id} onClick={() => review(r)}>
                    <Person name={r.fullName} email={r.email} />
                    <span className="person-card-foot">
                      <span>{workOf(t, r)}</span>
                      {sent(r)}
                    </span>
                    {r.declined && <span className="person-card-reason">{r.declineReason ?? '—'}</span>}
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

/**
 * Review: the details, an editable name (names are unique – Ken, 2026-12-17),
 * then Approve and register (tells how the person signs in) or Decline
 * (needs a reason). Declined requests can be deleted.
 */
function ReviewDialog({ request: r, onClose }) {
  const { t } = useLanguage();
  const repo = useRepo();
  const confirm = useConfirm();
  const { open, showToast } = useDialogs();
  const accountCreated = useAccountCreated();
  const [name, setName] = useState(r.fullName);
  const [nameError, setNameError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const run = async (action) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      const err = mapPortalError(e).error;
      if (err === PortalError.nameTaken) setNameError(t('errorNameTaken'));
      else setError(err);
      setBusy(false);
    }
  };

  const approve = () => {
    const clean = tidyName(name);
    if (clean.length < 2) {
      setNameError(t('fieldRequired'));
      return;
    }
    run(async () => {
      const { emailSent } = await repo.approve(r.id, clean);
      onClose(true);
      await accountCreated({ name: clean, email: r.email, emailSent });
    });
  };

  const decline = async () => {
    const reason = await open((close) => <DeclineDialog onClose={close} />);
    if (reason) {
      run(async () => {
        await repo.decline(r.id, reason);
        onClose(true);
        showToast(t('declinedDone'));
      });
    }
  };

  const remove = async () => {
    const ok = await confirm({
      title: t('deleteRequestTitle'),
      body: t('deleteRequestBody'),
      confirmLabel: t('deleteRequest'),
    });
    if (ok) {
      run(async () => {
        await repo.deleteRequest(r.id);
        onClose(true);
        showToast(t('deletedDone'));
      });
    }
  };

  const rows = [
    [t('colWork'), workOf(t, r)],
    [t('mobileLabel'), r.mobileNo],
    [t('addressLabel'), r.address],
  ];

  return (
    <Dialog
      title={t('requestDetailTitle')}
      busy={busy}
      closeX
      onClose={() => onClose(false)}
      actions={
        <>
          {r.declined ? (
            <button type="button" className="btn btn-danger" disabled={busy} onClick={remove}>
              {t('deleteRequest')}
            </button>
          ) : (
            <>
              <button type="button" className="btn btn-outline-danger" disabled={busy} onClick={decline}>
                {t('decline')}
              </button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={approve} aria-busy={busy}>
                {busy ? <Spinner light label={t('approveAndRegister')} /> : t('approveAndRegister')}
              </button>
            </>
          )}
        </>
      }
    >
      <Person name={r.fullName} email={r.email} />
      {!r.declined && (
        <TextField
          label={t('colName')}
          value={name}
          onChange={(v) => {
            setName(v);
            setNameError(null);
          }}
          maxLength={FieldLimits.name}
          error={nameError}
        />
      )}
      <dl className="detail-list">
        {rows.map(([label, value]) => (
          <div className="detail-row" key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {r.declined ? (
        <NoticeBox kind="error">{t('declinedReason', { reason: r.declineReason ?? '' })}</NoticeBox>
      ) : (
        <p className="small muted">{t('approveNote')}</p>
      )}
      {error && <NoticeBox kind="error">{errorText(t, error)}</NoticeBox>}
    </Dialog>
  );
}

/** Decline: a reason is required (the person sees it in the app). */
function DeclineDialog({ onClose }) {
  const { t } = useLanguage();
  const [reason, setReason] = useState('');
  const [error, setError] = useState(null);
  const submit = () => {
    if (!reason.trim()) {
      setError(t('declineReasonRequired'));
      return;
    }
    onClose(reason.trim());
  };
  return (
    <Dialog
      title={t('declineTitle')}
      onClose={() => onClose(null)}
      actions={
        <>
          <button type="button" className="btn btn-outline" onClick={() => onClose(null)}>
            {t('cancel')}
          </button>
          <button type="button" className="btn btn-danger" onClick={submit}>
            {t('declineRequest')}
          </button>
        </>
      }
    >
      <p>{t('declineBody')}</p>
      <TextField
        label={t('declineReasonLabel')}
        value={reason}
        onChange={(v) => {
          setReason(v);
          setError(null);
        }}
        multiline
        maxLength={FieldLimits.reason}
        autoFocus
        error={error}
      />
    </Dialog>
  );
}
