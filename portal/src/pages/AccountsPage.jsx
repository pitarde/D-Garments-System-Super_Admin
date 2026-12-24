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
import {
  Dialog,
  Initials,
  NoticeBox,
  SelectField,
  Spinner,
  StatusBadge,
  TextField,
  useConfirm,
  useDialogs,
  usePasswordOnce,
  useMore,
} from '../components/ui.jsx';
import { Metrics, PageHead } from './Shell.jsx';
import { Icon } from '../components/icons.jsx';

/** Accounts: search and filters, 15-day flags, create, edit and access. */
export function AccountsPage({ version, onChanged }) {
  const { t } = useLanguage();
  const repo = useRepo();
  const now = useClock()();
  const { open } = useDialogs();
  const data = useLoad(() => repo.accounts(), version);
  const [query, setQuery] = useState('');
  const [role, setRole] = useState(null);
  const [worker, setWorker] = useState(null);
  const [status, setStatus] = useState('all');

  const all = data.data ?? [];
  const people = all.filter((a) => a.role !== Role.superAdmin);
  const q = query.trim().toLowerCase();
  const shown = all.filter((a) => {
    if (q && !a.fullName.toLowerCase().includes(q) && !a.email.includes(q)) return false;
    if (role && a.role !== role) return false;
    if (worker && a.workerType !== worker) return false;
    if (status === 'active') return a.isActive;
    if (status === 'inactive') return !a.isActive;
    if (status === 'flagged') return isFlagged(a, now);
    return true;
  });
  const more = useMore(shown, `${q}|${role}|${worker}|${status}`);
  const n = (v) => (data.loading && !data.data ? '…' : String(v));

  const roleLabel = (r) =>
    r === Role.admin ? t('roleAdmin') : r === Role.superAdmin ? t('roleSuperAdmin') : t('roleEmployee');
  const work = (a) =>
    a.workerType
      ? `${a.workerType === WorkerType.inside ? t('workerInside') : t('workerOutside')}${
          a.jobRoleName ? ` · ${a.jobRoleName}` : ''
        }`
      : '—';
  const lastUsed = (a) => {
    if (!a.lastSeenAt) return t('neverSignedIn');
    const days = daysSince(a.lastSeenAt, now);
    return days <= 0 ? t('today') : t('daysAgo', { count: days });
  };
  const badge = (a) =>
    !a.isActive ? (
      <StatusBadge kind="error">{t('statusInactive')}</StatusBadge>
    ) : isFlagged(a, now) ? (
      <StatusBadge kind="pending">{t('flagged15')}</StatusBadge>
    ) : (
      <StatusBadge kind="ok">{t('statusActive')}</StatusBadge>
    );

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
        subtitle={t('accountsSubtitle')}
        action={
          <button type="button" className="btn btn-primary" onClick={() => openForm(null)}>
            <Icon name="add" /> {t('addAccount')}
          </button>
        }
      />
      <Metrics
        items={[
          { label: t('metricActive'), value: n(people.filter((a) => a.isActive).length) },
          { label: t('metricInactive'), value: n(people.filter((a) => !a.isActive).length) },
          {
            label: t('metricFlagged'),
            value: n(people.filter((a) => isFlagged(a, now)).length),
            tone: 'error',
          },
        ]}
      />
      <div className="filter-bar">
        <div className="filter-search">
          <TextField
            label={t('search')}
            value={query}
            onChange={setQuery}
            maxLength={FieldLimits.search}
            placeholder={t('searchAccountsHint')}
          />
        </div>
        <div className="filter-selects">
          <SelectField
            label={t('filterRole')}
            value={role}
            onChange={setRole}
            placeholder={t('all')}
            options={[
              [Role.employee, t('roleEmployee')],
              [Role.admin, t('roleAdmin')],
            ]}
          />
          <SelectField
            label={t('filterWorkerType')}
            value={worker}
            onChange={setWorker}
            placeholder={t('all')}
            options={[
              [WorkerType.inside, t('workerInside')],
              [WorkerType.outside, t('workerOutside')],
            ]}
          />
          <SelectField
            label={t('filterStatus')}
            value={status}
            onChange={(v) => setStatus(v ?? 'all')}
            options={[
              ['all', t('all')],
              ['active', t('statusActive')],
              ['inactive', t('statusInactive')],
              ['flagged', t('flagged15')],
            ]}
          />
        </div>
      </div>

      {data.loading && !data.data ? (
        <div className="loading-box">
          <Spinner label={t('accountsTitle')} />
        </div>
      ) : data.error ? (
        <div>
          <NoticeBox kind="error">{errorText(t, mapPortalError(data.error).error)}</NoticeBox>
          <button type="button" className="btn btn-text" onClick={data.reload}>
            {t('retry')}
          </button>
        </div>
      ) : shown.length === 0 ? (
        <div className="empty-card">{t('noAccounts')}</div>
      ) : (
        <>
        <div className={`list-host${more.scroll}`}>
          <table className="table list-table">
            <thead>
              <tr>
                <th>{t('colAccount')}</th>
                <th>{t('colRole')}</th>
                <th>{t('colType')}</th>
                <th>{t('colLastActive')}</th>
                <th>{t('colStatus')}</th>
                <th>
                  <span className="visually-hidden">{t('edit')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {more.items.map((a) => (
                <tr key={a.id}>
                  <td>
                    <span className="name-cell">
                      <Initials name={a.fullName} />
                      <span>
                        <b>{a.fullName}</b>
                        <span className="small muted block ellipsis">{a.email}</span>
                      </span>
                    </span>
                  </td>
                  <td>{roleLabel(a.role)}</td>
                  <td>{work(a)}</td>
                  <td>{lastUsed(a)}</td>
                  <td>{badge(a)}</td>
                  <td>
                    {a.role !== Role.superAdmin && (
                      <button type="button" className="btn btn-outline btn-small" onClick={() => openForm(a)}>
                        {t('edit')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="list-cards">
            {more.items.map((a) => (
              <button
                type="button"
                className="card list-card"
                key={a.id}
                disabled={a.role === Role.superAdmin}
                onClick={() => openForm(a)}
              >
                <span className="name-cell">
                  <Initials name={a.fullName} />
                  <b>{a.fullName}</b>
                </span>
                <span className="ellipsis">{a.email}</span>
                <span className="small muted">
                  {roleLabel(a.role)} · {work(a)}
                </span>
                <span className="small muted">{lastUsed(a)}</span>
                {badge(a)}
              </button>
            ))}
          </div>
        </div>
        {more.button}
        </>
      )}
      <p className="small muted">{t('flagNote')}</p>
    </div>
  );
}

/**
 * Create (existing = null) or edit an account. Worker type and job role only
 * for employees. Editing also shows Access: deactivate / reactivate, delete
 * (only without history) and Generate new password.
 */
function AccountForm({ existing, onClose }) {
  const { t } = useLanguage();
  const repo = useRepo();
  const confirm = useConfirm();
  const { open, showToast } = useDialogs();
  const passwordOnce = usePasswordOnce();
  const roles = useLoad(() => repo.jobRoles());
  const editing = existing != null;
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
    gcashNo: f.paymentMethod === Payment.gcash ? f.gcashNo.trim() : null,
  });

  const validate = () => {
    const e = {};
    if (tidyName(f.fullName).length < 2) e.fullName = t('fieldRequired');
    if (!f.email.trim()) e.email = t('fieldRequired');
    else if (!emailPattern.test(f.email.trim().toLowerCase())) e.email = t('gmailInvalid');
    if (f.mobileNo.trim() && !phonePattern.test(f.mobileNo.trim())) e.mobileNo = t('mobileInvalid');
    if (f.role === Role.employee) {
      if (!f.workerType) e.workerType = t('fieldRequired');
      if (!f.jobRoleId) e.jobRoleId = t('fieldRequired');
    }
    if (f.paymentMethod === Payment.gcash && !f.gcashNo.trim()) e.gcashNo = t('gcashRequired');
    else if (f.paymentMethod === Payment.gcash && !phonePattern.test(f.gcashNo.trim())) e.gcashNo = t('mobileInvalid');
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const run = async (action) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      const err = mapPortalError(e).error;
      if (err === PortalError.hasHistory) {
        setBusy(false);
        await cannotDelete();
        return;
      }
      if (err === PortalError.nameTaken) setErrors((x) => ({ ...x, fullName: t('errorNameTaken') }));
      else setError(err);
    }
    setBusy(false);
  };

  const save = () => {
    if (!validate()) return;
    const data = input();
    run(async () => {
      if (editing) {
        await repo.updateAccount(existing.id, data);
        onClose(true);
        showToast(t('accountSaved'));
        return;
      }
      const result = await repo.createAccount(data);
      onClose(true);
      await passwordOnce({ title: t('accountCreatedTitle'), name: data.fullName, email: data.email, result });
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
      title: t('deleteConfirmTitle'),
      body: t('deleteConfirmBody'),
      confirmLabel: t('deleteAccount'),
    });
    if (!ok) return;
    run(async () => {
      await repo.deleteAccount(existing.id);
      onClose(true);
      showToast(t('deletedAccount'));
    });
  };

  const cannotDelete = async () => {
    const deactivate = await open((close) => (
      <Dialog
        title={t('cannotDeleteTitle')}
        onClose={() => close(false)}
        actions={
          <>
            <button type="button" className="btn btn-outline" onClick={() => close(false)}>
              {t('close')}
            </button>
            {existing.isActive && (
              <button type="button" className="btn btn-primary" onClick={() => close(true)}>
                {t('deactivateInstead')}
              </button>
            )}
          </>
        }
      >
        <NoticeBox kind="pending">{t('cannotDeleteBody')}</NoticeBox>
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

  /** "Generate new password": old one stops working; new one shown once. */
  const generate = async () => {
    const ok = await confirm({
      title: t('generateConfirmTitle'),
      body: t('generateConfirmBody', { name: existing.fullName }),
      confirmLabel: t('generatePassword'),
    });
    if (!ok) return;
    run(async () => {
      const result = await repo.resetPassword(existing.id);
      setBusy(false);
      await passwordOnce({
        title: t('newPasswordMadeTitle'),
        name: existing.fullName,
        email: existing.email,
        result,
      });
    });
  };

  const isEmployee = f.role === Role.employee;

  return (
    <Dialog
      wide
      title={editing ? t('editAccountTitle') : t('createAccountTitle')}
      busy={busy}
      onClose={() => onClose(false)}
      actions={
        <>
          <button type="button" className="btn btn-outline" disabled={busy} onClick={() => onClose(false)}>
            {t('cancel')}
          </button>
          <button type="button" className="btn btn-teal" disabled={busy} onClick={save} aria-busy={busy}>
            {busy ? <Spinner light /> : editing ? t('saveChanges') : t('createAccount')}
          </button>
        </>
      }
    >
      {error && <NoticeBox kind="error">{errorText(t, error)}</NoticeBox>}
      <div className="form-grid">
        <TextField
          label={t('fullNameLabel')}
          value={f.fullName}
          onChange={set('fullName')}
          maxLength={FieldLimits.name}
          hint={t('usernameNote')}
          error={errors.fullName}
        />
        <TextField
          label={t('gmailLabel')}
          type="email"
          value={f.email}
          onChange={set('email')}
          maxLength={FieldLimits.email}
          readOnly={editing}
          hint={editing ? t('emailLocked') : undefined}
          error={errors.email}
        />
        <TextField
          label={t('mobileLabel')}
          value={f.mobileNo}
          onChange={(v) => set('mobileNo')(formatPhMobile(v))}
          inputMode="tel"
          error={errors.mobileNo}
        />
        <TextField
          label={t('addressLabel')}
          value={f.address}
          onChange={set('address')}
          maxLength={FieldLimits.address}
        />
        <SelectField
          label={t('roleLabel')}
          value={f.role}
          onChange={(v) => set('role')(v ?? Role.employee)}
          options={[
            [Role.employee, t('roleEmployee')],
            [Role.admin, t('roleAdmin')],
          ]}
        />
        {isEmployee ? (
          <SelectField
            label={t('workerTypeLabel')}
            value={f.workerType}
            onChange={set('workerType')}
            placeholder=""
            options={[
              [WorkerType.inside, t('workerInside')],
              [WorkerType.outside, t('workerOutside')],
            ]}
            error={errors.workerType}
          />
        ) : (
          <p className="small muted form-note">{t('employeeOnly')}</p>
        )}
        {isEmployee && (
          <SelectField
            label={t('jobRoleLabel')}
            value={f.jobRoleId}
            onChange={set('jobRoleId')}
            placeholder=""
            disabled={roles.loading}
            options={(roles.data ?? []).map((r) => [r.id, r.name])}
            error={errors.jobRoleId}
          />
        )}
        <SelectField
          label={t('paymentMethodLabel')}
          value={f.paymentMethod}
          onChange={(v) => set('paymentMethod')(v ?? Payment.cash)}
          options={[
            [Payment.cash, t('paymentCash')],
            [Payment.gcash, t('paymentGcash')],
          ]}
        />
        {f.paymentMethod === Payment.gcash && (
          <TextField
            label={t('gcashLabel')}
            value={f.gcashNo}
            onChange={(v) => set('gcashNo')(formatPhMobile(v))}
            inputMode="tel"
            error={errors.gcashNo}
          />
        )}
      </div>

      {editing && (
        <section className="access" aria-labelledby="access-title">
          <h3 id="access-title" className="access-title">
            {t('accessTitle')}
          </h3>
          <div className="button-row">
            {existing.isActive ? (
              <button type="button" className="btn btn-outline-danger" disabled={busy} onClick={() => setActive(false)}>
                {t('deactivate')}
              </button>
            ) : (
              <button type="button" className="btn btn-outline" disabled={busy} onClick={() => setActive(true)}>
                {t('reactivate')}
              </button>
            )}
            <button type="button" className="btn btn-outline-danger" disabled={busy} onClick={remove}>
              {t('deleteAccount')}
            </button>
            <button type="button" className="btn btn-outline" disabled={busy} onClick={generate}>
              {t('generatePassword')}
            </button>
          </div>
          <p className="small muted">{t('generatePasswordNote')}</p>
        </section>
      )}
    </Dialog>
  );
}
