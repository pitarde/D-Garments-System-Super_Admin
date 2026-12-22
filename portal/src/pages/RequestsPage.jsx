import { useState } from 'react';
import { useLanguage, errorText } from '../i18n/index.jsx';
import { useLoad, useRepo } from '../lib/context.jsx';
import { FieldLimits, PortalError, WorkerType, tidyName } from '../lib/models.js';
import { mapPortalError } from '../lib/repository.js';
import {
  Dialog,
  Initials,
  NoticeBox,
  Spinner,
  StatusBadge,
  TextField,
  useConfirm,
  useDialogs,
  usePasswordOnce,
  useMore,
} from '../components/ui.jsx';
import { PageHead } from './Shell.jsx';

/** Sign-up requests: Pending and Declined lists, search, and review. */
export function RequestsPage({ version, onChanged }) {
  const { t, lang } = useLanguage();
  const repo = useRepo();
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
  const work = (r) =>
    `${r.workerType === WorkerType.inside ? t('workerInside') : t('workerOutside')} · ${r.jobRoleName}`;
  const badge = (r) =>
    r.declined ? (
      <StatusBadge kind="error">{t('statusDeclined')}</StatusBadge>
    ) : (
      <StatusBadge kind="pending">{t('statusPending')}</StatusBadge>
    );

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
      <PageHead title={t('requestsTitle')} subtitle={t('requestsSubtitle')} />
      <div className="filter-bar">
        <div className="segmented" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={!declinedTab}
            className={!declinedTab ? 'seg seg-on' : 'seg'}
            onClick={() => setDeclinedTab(false)}
          >
            {t('tabPending', { count: pending.length })}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={declinedTab}
            className={declinedTab ? 'seg seg-on' : 'seg'}
            onClick={() => setDeclinedTab(true)}
          >
            {t('tabDeclined', { count: declined.length })}
          </button>
        </div>
        <div className="filter-search">
          <TextField
            label={t('search')}
            value={query}
            onChange={setQuery}
            maxLength={FieldLimits.search}
            placeholder={t('searchRequestsHint')}
          />
        </div>
      </div>

      {data.loading && !data.data ? (
        <div className="loading-box">
          <Spinner label={t('requestsTitle')} />
        </div>
      ) : data.error ? (
        <div>
          <NoticeBox kind="error">{errorText(t, mapPortalError(data.error).error)}</NoticeBox>
          <button type="button" className="btn btn-text" onClick={data.reload}>
            {t('retry')}
          </button>
        </div>
      ) : shown.length === 0 ? (
        <div className="empty-card">
          {q ? t('noMatches') : declinedTab ? t('noDeclinedRequests') : t('noPendingRequests')}
        </div>
      ) : (
        <>
        <div className={`list-host${more.scroll}`}>
          {/* Wide content: a table. Narrower: cards (two, then one per line). */}
          <table className="table list-table">
            <thead>
              <tr>
                <th>{t('colName')}</th>
                <th>{t('colGmail')}</th>
                <th>{t('colWorkerType')}</th>
                <th>{t('colSubmitted')}</th>
                <th>{t('colStatus')}</th>
                <th>
                  <span className="visually-hidden">{t('review')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {more.items.map((r) => (
                <tr key={r.id}>
                  <td>
                    <span className="name-cell">
                      <Initials name={r.fullName} />
                      <b>{r.fullName}</b>
                    </span>
                  </td>
                  <td className="ellipsis">{r.email}</td>
                  <td>{work(r)}</td>
                  <td>{date.format(r.createdAt)}</td>
                  <td>{badge(r)}</td>
                  <td>
                    <button type="button" className="btn btn-teal btn-small" onClick={() => review(r)}>
                      {t('review')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="list-cards">
            {more.items.map((r) => (
              <button type="button" className="card list-card" key={r.id} onClick={() => review(r)}>
                <span className="name-cell">
                  <Initials name={r.fullName} />
                  <b>{r.fullName}</b>
                </span>
                <span className="ellipsis">{r.email}</span>
                <span className="small muted">
                  {work(r)} · {date.format(r.createdAt)}
                </span>
                {badge(r)}
              </button>
            ))}
          </div>
        </div>
        {more.button}
        </>
      )}
    </div>
  );
}

/**
 * Review: the details, an editable name (names are unique – Ken, 2026-12-17),
 * then Approve and register (shows the temporary password once) or Decline
 * (needs a reason). Declined requests can be deleted.
 */
function ReviewDialog({ request: r, onClose }) {
  const { t } = useLanguage();
  const repo = useRepo();
  const confirm = useConfirm();
  const { open, showToast } = useDialogs();
  const passwordOnce = usePasswordOnce();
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
      const result = await repo.approve(r.id, clean);
      onClose(true);
      await passwordOnce({ title: t('accountCreatedTitle'), name: clean, email: r.email, result });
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
    ...(r.declined ? [[t('colName'), r.fullName]] : []),
    [t('colGmail'), r.email],
    [t('mobileLabel'), r.mobileNo],
    [t('addressLabel'), r.address],
    [t('workerTypeLabel'), r.workerType === WorkerType.inside ? t('workerInside') : t('workerOutside')],
    [t('jobRoleLabel'), r.jobRoleName],
  ];

  return (
    <Dialog
      title={t('requestDetailTitle')}
      busy={busy}
      onClose={() => onClose(false)}
      actions={
        <>
          <button type="button" className="btn btn-outline" disabled={busy} onClick={() => onClose(false)}>
            {t('close')}
          </button>
          {r.declined ? (
            <button type="button" className="btn btn-danger" disabled={busy} onClick={remove}>
              {t('deleteRequest')}
            </button>
          ) : (
            <>
              <button type="button" className="btn btn-outline-danger" disabled={busy} onClick={decline}>
                {t('decline')}
              </button>
              <button type="button" className="btn btn-teal" disabled={busy} onClick={approve} aria-busy={busy}>
                {busy ? <Spinner light label={t('approveAndRegister')} /> : t('approveAndRegister')}
              </button>
            </>
          )}
        </>
      }
    >
      <p>{t('requestDetailBody')}</p>
      {!r.declined && (
        <TextField
          label={t('colName')}
          value={name}
          onChange={(v) => {
            setName(v);
            setNameError(null);
          }}
          maxLength={FieldLimits.name}
          hint={t('uniqueNameHelp')}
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
        <NoticeBox>{t('approveNote')}</NoticeBox>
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
