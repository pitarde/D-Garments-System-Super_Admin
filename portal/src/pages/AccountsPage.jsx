import { useState } from 'react';
import { useLanguage, errorText } from '../i18n/index.jsx';
import { useClock, useLoad, useRepo } from '../lib/context.jsx';
import {
  FieldLimits,
  Payment,
  PortalError,
  Role,
  WorkerType,
  daysSince,
  emailPattern,
  isFlagged,
  formatPhMobile,
  phonePattern,
  showPhMobile,
  tidyName,
} from '../lib/models.js';
import { mapPortalError } from '../lib/repository.js';
import { UnpaidDialog } from './UnpaidDialog.jsx';
import {
  Dialog,
  ActionRow,
  ChoiceField,
  NoticeBox,
  Person,
  SearchBox,
  SelectField,
  Skeleton,
  Spinner,
  StatusBadge,
  TextField,
  useConfirm,
  useDialogs,
  useAccountCreated,
  useMore,
} from '../components/ui.jsx';
import { PageHead } from './Shell.jsx';
import { Icon } from '../components/icons.jsx';

/**
 * Accounts: the tabs are the statuses with their counts (each account is in
 * one of them, like on the Overview) and search; both work for the two tables
 * below: Admins and Employees (with Inside / Outside), side by side on a wide
 * page, else Admins above Employees (Ken, 2026-12-26). Ken's
 * own account is not in the list: nothing can be changed there, and his name
 * is in the side bar.
 */
export function AccountsPage({ version, onChanged }) {
  const { t } = useLanguage();
  const repo = useRepo();
  const now = useClock()();
  const { open } = useDialogs();
  const data = useLoad(() => repo.accounts(), version);
  const [query, setQuery] = useState('');
  const [place, setPlace] = useState(null);
  const [status, setStatus] = useState('all');

  const people = (data.data ?? []).filter((a) => a.role !== Role.superAdmin);
  const statusOf = (a) => (!a.isActive ? 'inactive' : isFlagged(a, now) ? 'flagged' : 'active');
  const q = query.trim().toLowerCase();
  const shown = people.filter(
    (a) =>
      (status === 'all' || statusOf(a) === status) &&
      (!q || a.fullName.toLowerCase().includes(q) || a.email.includes(q)),
  );
  const admins = shown.filter((a) => a.role === Role.admin);
  const employees = shown.filter((a) => a.role !== Role.admin && (!place || a.workerType === place));
  const tabs = [
    ['all', t('all')],
    ['active', t('ovInUse')],
    ['flagged', t('tabUnused')],
    ['inactive', t('statusInactive')],
  ];

  const work = (a) =>
    [a.workerType && t(a.workerType === WorkerType.inside ? 'workerInside' : 'workerOutside'), a.jobRoleName]
      .filter(Boolean)
      .join(' · ') || '—';
  const lastUsed = (a) => {
    if (!a.lastSeenAt) return t('neverSignedIn');
    const days = daysSince(a.lastSeenAt, now);
    return days <= 0 ? t('today') : t('daysAgo', { count: days });
  };
  /** Only what is unusual gets a label. */
  const badge = (a) =>
    ({
      inactive: <StatusBadge kind="error">{t('statusInactive')}</StatusBadge>,
      flagged: <StatusBadge kind="pending">{t('flagged15')}</StatusBadge>,
    })[statusOf(a)];

  const openForm = (existing) =>
    open((close) => (
      <AccountForm
        existing={existing}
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
      <PageHead
        title={t('accountsTitle')}
        action={
          <button type="button" className="btn btn-primary" onClick={() => openForm(null)}>
            <Icon name="add" /> {t('addAccount')}
          </button>
        }
      />
      <section className="ov-card list-section" aria-label={t('accountsTitle')}>
        <div className="list-bar">
          <div className="segmented segmented-4" role="tablist" aria-label={t('filterStatus')}>
            {tabs.map(([id, label]) => (
              <button
                type="button"
                role="tab"
                key={id}
                aria-selected={status === id}
                className={`seg${status === id ? ' seg-on' : ''}`}
                onClick={() => setStatus(id)}
              >
                {label}{' '}
                {data.data && (
                  <span className="seg-count">
                    {id === 'all' ? people.length : people.filter((a) => statusOf(a) === id).length}
                  </span>
                )}
              </button>
            ))}
          </div>
          <SearchBox
            label={t('search')}
            value={query}
            onChange={setQuery}
            maxLength={FieldLimits.search}
            placeholder={t('searchAccountsHint')}
          />
        </div>

        {status === 'flagged' && <p className="list-note">{t('flagNote')}</p>}
        {data.error && (
          <div>
            <NoticeBox kind="error">{errorText(t, mapPortalError(data.error).error)}</NoticeBox>
            <button type="button" className="btn btn-text" onClick={data.reload}>
              {t('retry')}
            </button>
          </div>
        )}
      </section>
      {!data.error && (
        <div className="accounts-pair">
          <PeopleTable
            title={t('adminsHeading')}
            rows={data.data && admins}
            resetKey={`${q}|${status}`}
            empty={t(q ? 'noMatches' : 'noAdminsHere')}
            {...{ lastUsed, badge, openForm }}
          />
          <PeopleTable
            title={t('employeesHeading')}
            rows={data.data && employees}
            resetKey={`${q}|${place}|${status}`}
            filter={
              <select
                className="input select"
                aria-label={t('colWorkerType')}
                value={place ?? ''}
                onChange={(e) => setPlace(e.target.value || null)}
              >
                <option value="">{t('everyone')}</option>
                <option value={WorkerType.inside}>{t('workerInside')}</option>
                <option value={WorkerType.outside}>{t('workerOutside')}</option>
              </select>
            }
            empty={t(q || place ? 'noMatches' : 'noEmployeesHere')}
            onClear={
              q || place
                ? () => {
                    setQuery('');
                    setPlace(null);
                  }
                : null
            }
            {...{ work, lastUsed, badge, openForm }}
          />
        </div>
      )}
    </div>
  );
}

/** One table of accounts in its own card; without `work` there is no such column. */
function PeopleTable({ title, rows, resetKey, filter, empty, onClear, work, lastUsed, badge, openForm }) {
  const { t } = useLanguage();
  const more = useMore(rows ?? [], resetKey);
  return (
    <section className="ov-card list-section" aria-label={title}>
      <div className="ov-head">
        <h2>
          {title} {rows && <span className="seg-count">{rows.length}</span>}
        </h2>
        {filter}
      </div>
      {!rows ? (
        <div className="skeleton-rows" role="progressbar" aria-label={title}>
          {[1, 2, 3].map((x) => (
            <Skeleton key={x} height={48} />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <div className="empty empty-small">
          <p>{empty}</p>
          {onClear && (
            <button type="button" className="btn btn-outline" onClick={onClear}>
              {t('clearFilters')}
            </button>
          )}
        </div>
      ) : (
        <>
          <div className={`list-host${more.scroll}`}>
            <table className={`table list-table people-table accounts-table${work ? '' : ' no-work'}`} aria-label={title}>
              <thead>
                <tr>
                  <th>{t('colPerson')}</th>
                  {work && <th>{t('colWork')}</th>}
                  <th>{t('colLastActive')}</th>
                  <th>
                    <span className="visually-hidden">{t('edit')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {more.items.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <Person name={a.fullName} email={a.email} />
                    </td>
                    {work && <td>{work(a)}</td>}
                    <td>
                      <span className="last-used">
                        <span>{lastUsed(a)}</span>
                        {badge(a)}
                      </span>
                    </td>
                    <td className="cell-end">
                      <button type="button" className="btn btn-soft" onClick={() => openForm(a)}>
                        {t('edit')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="list-cards">
              {more.items.map((a) => (
                <button type="button" className="person-card" key={a.id} onClick={() => openForm(a)}>
                  <Person name={a.fullName} email={a.email} />
                  <span className="person-card-foot">
                    {work && <span>{work(a)}</span>}
                    <span>{lastUsed(a)}</span>
                  </span>
                  {badge(a)}
                  <Icon name="chevron_right" size={20} className="ov-go" />
                </button>
              ))}
            </div>
          </div>
          {more.button}
        </>
      )}
    </section>
  );
}

/**
 * Create (existing = null) in two short steps, or edit on one page. Worker
 * type, job role and payment only for employees. Editing also shows Access:
 * deactivate / reactivate and delete (only when nothing is unpaid).
 */
function AccountForm({ existing, onClose }) {
  const { t } = useLanguage();
  const repo = useRepo();
  const confirm = useConfirm();
  const { open, showToast } = useDialogs();
  const accountCreated = useAccountCreated();
  const roles = useLoad(() => repo.jobRoles());
  const editing = existing != null;
  // Creating: 1 = the person, 2 = work and pay.
  const [step, setStep] = useState(1);
  const [f, setF] = useState({
    fullName: existing?.fullName ?? '',
    email: existing?.email ?? '',
    mobileNo: showPhMobile(existing?.mobileNo),
    address: existing?.address ?? '',
    role: existing?.role ?? Role.employee,
    workerType: existing?.workerType ?? null,
    jobRoleId: existing?.jobRoleId ?? null,
    paymentMethod: existing?.paymentMethod ?? Payment.cash,
    gcashNo: showPhMobile(existing?.gcashNo),
  });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (key) => (value) => {
    setF((s) => ({ ...s, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const input = () => ({
    ...f,
    fullName: tidyName(f.fullName),
    email: f.email.trim().toLowerCase(),
    mobileNo: f.mobileNo.trim() || null,
    address: f.address.trim() || null,
    // An Admin is not paid through the system (Ken): nothing to choose, and
    // editing leaves what was saved before as it is.
    ...(f.role === Role.admin
      ? { paymentMethod: existing?.paymentMethod ?? Payment.cash, gcashNo: existing?.gcashNo ?? null }
      : { gcashNo: f.paymentMethod === Payment.gcash ? f.gcashNo.trim() : null }),
  });

  const personErrors = () => {
    const e = {};
    if (tidyName(f.fullName).length < 2) e.fullName = t('fieldRequired');
    if (!f.email.trim()) e.email = t('fieldRequired');
    else if (!emailPattern.test(f.email.trim().toLowerCase())) e.email = t('gmailInvalid');
    if (f.mobileNo.trim() && !phonePattern.test(f.mobileNo.trim())) e.mobileNo = t('mobileInvalid');
    return e;
  };
  const workErrors = () => {
    const e = {};
    if (f.role === Role.employee) {
      if (!f.workerType) e.workerType = t('fieldRequired');
      if (!f.jobRoleId) e.jobRoleId = t('fieldRequired');
      if (f.paymentMethod === Payment.gcash) {
        if (!f.gcashNo.trim()) e.gcashNo = t('gcashRequired');
        else if (!phonePattern.test(f.gcashNo.trim())) e.gcashNo = t('mobileInvalid');
      }
    }
    return e;
  };
  /** Shows the problems; true when there are none. */
  const passes = (e) => {
    setErrors(e);
    return Object.keys(e).length === 0;
  };
  const next = () => {
    if (passes(personErrors())) setStep(2);
  };

  const run = async (action) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      const err = mapPortalError(e).error;
      if (err === PortalError.unpaidOutput || err === PortalError.lastAdmin) {
        setBusy(false);
        await cannotDelete(err);
        return;
      }
      if (err === PortalError.nameTaken) {
        setErrors((x) => ({ ...x, fullName: t('errorNameTaken') }));
        setStep(1); // where the name is
      }
      else setError(err);
    }
    setBusy(false);
  };

  const save = () => {
    if (!passes({ ...personErrors(), ...workErrors() })) return;
    const data = input();
    run(async () => {
      if (editing) {
        await repo.updateAccount(existing.id, data);
        onClose(true);
        showToast(t('accountSaved'));
        return;
      }
      const { emailSent } = await repo.createAccount(data);
      onClose(true);
      await accountCreated({ name: data.fullName, email: data.email, emailSent });
    });
  };

  const setActive = async (active) => {
    if (!active) {
      const ok = await confirm({
        title: t('deactivateConfirmTitle'),
        body: t('deactivateConfirmBody'),
        confirmLabel: t('deactivate'),
      });
      if (!ok) return;
    }
    run(async () => {
      await repo.setActive(existing.id, active);
      onClose(true);
      showToast(active ? t('reactivatedDone') : t('deactivatedDone'));
    });
  };

  const remove = async () => {
    const ok = await confirm({
      title: t('deleteConfirmTitle', { name: existing.fullName }),
      body: t(existing.role === Role.admin ? 'deleteConfirmAdminBody' : 'deleteConfirmBody'),
      confirmLabel: t('deleteAccount'),
    });
    if (!ok) return;
    run(async () => {
      await repo.deleteAccount(existing.id);
      onClose(true);
      showToast(t('deletedAccount'));
    });
  };

  const cannotDelete = async (reason) => {
    // Deactivating sends the unpaid work to Dina; it is no help for the only Admin.
    const offerDeactivate = reason === PortalError.unpaidOutput && existing.isActive;
    const deactivate = await open((close) => (
      <Dialog
        title={t('cannotDeleteTitle')}
        onClose={() => close(false)}
        actions={
          <>
            <button type="button" className="btn btn-outline" onClick={() => close(false)}>
              {t('close')}
            </button>
            {offerDeactivate && (
              <button type="button" className="btn btn-primary" onClick={() => close(true)}>
                {t('deactivateInstead')}
              </button>
            )}
          </>
        }
      >
        <NoticeBox kind="pending">
          {t(
            reason === PortalError.lastAdmin
              ? 'lastAdminBody'
              : offerDeactivate
                ? 'cannotDeleteBody'
                : 'cannotDeletePaidBody',
          )}
        </NoticeBox>
      </Dialog>
    ));
    if (deactivate) {
      run(async () => {
        await repo.setActive(existing.id, false);
        onClose(true);
        showToast(t('deactivatedDone'));
      });
    }
  };

  const isEmployee = f.role === Role.employee;
  const optional = <span className="optional">{t('optional')}</span>;

  const personFields = (
    <div className="form-grid">
      <TextField
        label={t('fullNameLabel')}
        value={f.fullName}
        onChange={set('fullName')}
        maxLength={FieldLimits.name}
        error={errors.fullName}
        autoFocus={!editing}
      />
      {/* The Gmail is the sign-in: it can't change after creating. */}
      {!editing && (
        <TextField
          label={t('gmailLabel')}
          type="email"
          value={f.email}
          onChange={set('email')}
          maxLength={FieldLimits.email}
          placeholder="name@gmail.com"
          error={errors.email}
        />
      )}
      <TextField
        label={t('mobileLabel')}
        labelExtra={optional}
        value={f.mobileNo}
        onChange={(v) => set('mobileNo')(formatPhMobile(v))}
        inputMode="tel"
        placeholder="0917 123 4567"
        error={errors.mobileNo}
      />
      <TextField
        label={t('addressLabel')}
        labelExtra={optional}
        value={f.address}
        onChange={set('address')}
        maxLength={FieldLimits.address}
      />
    </div>
  );

  // A payment request is waiting: role and job role stay (Ken, 2026-12-24).
  // The database refuses it too.
  const roleLocked = editing && existing.requestWaiting;

  const workFields = (
    <div className="form-grid">
      {roleLocked && (
        <div className="form-wide">
          <NoticeBox kind="pending">{t('roleLocked')}</NoticeBox>
        </div>
      )}
      <ChoiceField
        label={t('roleLabel')}
        value={f.role}
        onChange={set('role')}
        disabled={roleLocked}
        options={[
          [Role.employee, t('roleEmployee')],
          [Role.admin, t('roleAdmin')],
        ]}
      />
      {isEmployee && (
        <ChoiceField
          label={t('workerTypeLabel')}
          value={f.workerType}
          onChange={set('workerType')}
          options={[
            [WorkerType.inside, t('workerInside')],
            [WorkerType.outside, t('workerOutside')],
          ]}
          error={errors.workerType}
        />
      )}
      {isEmployee && (
        <SelectField
          label={t('jobRoleLabel')}
          value={f.jobRoleId}
          onChange={set('jobRoleId')}
          placeholder={t('chooseJobRole')}
          disabled={roles.loading || roleLocked}
          options={(roles.data ?? []).map((r) => [r.id, r.name])}
          error={errors.jobRoleId}
        />
      )}
      {isEmployee && (
        <ChoiceField
          label={t('paymentMethodLabel')}
          value={f.paymentMethod}
          onChange={set('paymentMethod')}
          options={[
            [Payment.cash, t('paymentCash')],
            [Payment.gcash, t('paymentGcash')],
          ]}
        />
      )}
      {isEmployee && f.paymentMethod === Payment.gcash && (
        <TextField
          label={t('gcashLabel')}
          value={f.gcashNo}
          onChange={(v) => set('gcashNo')(formatPhMobile(v))}
          inputMode="tel"
          placeholder="0917 123 4567"
          error={errors.gcashNo}
        />
      )}
    </div>
  );

  const saveButton = (
    <button type="button" className="btn btn-primary" disabled={busy} onClick={save} aria-busy={busy}>
      {busy ? <Spinner light /> : editing ? t('saveChanges') : t('createAccount')}
    </button>
  );

  return (
    <Dialog
      wide
      closeX
      title={editing ? t('editAccountTitle') : t('createAccountTitle')}
      busy={busy}
      onClose={() => onClose(false)}
      actions={
        editing ? (
          saveButton
        ) : step === 1 ? (
          <button type="button" className="btn btn-primary" onClick={next}>
            {t('next')}
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-outline" disabled={busy} onClick={() => setStep(1)}>
              {t('back')}
            </button>
            {saveButton}
          </>
        )
      }
    >
      {error && <NoticeBox kind="error">{errorText(t, error)}</NoticeBox>}
      {editing ? (
        <>
          <Person name={existing.fullName} email={existing.email} />
          {personFields}
          {workFields}
          <section className="access" aria-labelledby="access-title">
            <h3 id="access-title" className="access-title">
              {t('accessTitle')}
            </h3>
            {existing.isActive ? (
              <ActionRow icon="block" label={t('deactivate')} danger disabled={busy} onClick={() => setActive(false)} />
            ) : (
              <ActionRow icon="check" label={t('reactivate')} disabled={busy} onClick={() => setActive(true)} />
            )}
            {existing.role === Role.employee && (
              <ActionRow
                icon="download"
                label={t('unpaidTitle')}
                disabled={busy}
                onClick={() =>
                  open((close) => <UnpaidDialog id={existing.id} name={existing.fullName} onClose={close} />)
                }
              />
            )}
            <ActionRow icon="delete_outlined" label={t('deleteAccount')} danger disabled={busy} onClick={remove} />
          </section>
        </>
      ) : (
        <>
          <Steps step={step} of={2} title={t(step === 1 ? 'stepPerson' : isEmployee ? 'stepWork' : 'roleLabel')} />
          {step === 1 ? personFields : workFields}
        </>
      )}
    </Dialog>
  );
}

/** "Step 1 of 2 · The person" and a bar. */
function Steps({ step, of, title }) {
  const { t } = useLanguage();
  return (
    <div className="steps">
      <p role="status">
        {t('stepOf', { step, of })} · <b>{title}</b>
      </p>
      <div className="steps-bar" aria-hidden="true">
        <span style={{ width: `${(step / of) * 100}%` }} />
      </div>
    </div>
  );
}
