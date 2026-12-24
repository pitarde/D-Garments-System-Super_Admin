import { useState } from 'react';
import { errorText, useLanguage } from '../i18n/index.jsx';
import { useClock, useLoad, useRepo } from '../lib/context.jsx';
import { peso } from '../lib/models.js';
import { manilaDate, periodRange } from '../lib/oversight.js';
import { mapPortalError } from '../lib/repository.js';
import { reportExcel, reportFileName, reportPdf, reportSections, saveBlob } from '../lib/reportFiles.js';
import { KpiCards, NoticeBox, Skeleton, Spinner, StatusBadge, useDialogs, useMore } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { PageHead } from './Shell.jsx';
import { PeriodSelect, useFormats } from './oversightParts.jsx';

const whole = (n) => Number(n).toLocaleString('en-PH');

/**
 * Module 6 – Reports (Ken, 2026-12-22): any period as PDF or Excel, and the
 * automatic 3-weekly archives (redesigned 2026-12-24). Read only.
 */
export function ReportsPage({ version }) {
  const { t } = useLanguage();
  const repo = useRepo();
  const f = useFormats();
  const today = manilaDate(useClock()());
  const [period, setPeriod] = useState({ period: 'thisWeek', from: today, to: today });
  const [from, to] = period.period === 'custom' ? [period.from, period.to] : periodRange(period.period, today);
  const load = useLoad(() => repo.report(from, to), `${version}|${from}|${to}`);
  const { busy, make } = useReportFiles();
  const r = load.data;
  const s = r?.summary;
  const ready = r && r.from === from && r.to === to;

  return (
    <div className="page">
      <PageHead
        title={t('reportsTitle')}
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
        <KpiCards
          label={t('reportsTitle')}
          ready={r != null}
          items={[
            {
              icon: 'payments_outlined',
              label: t('anWorkValue'),
              // Never a peso amount for work without a price.
              value: s && (s.unpriced > 0 && s.amount === 0 ? t('ratePending') : peso(s.amount)),
            },
            { icon: 'check', label: t('colPaid'), value: s && peso(s.paid) },
            { icon: 'groups_outlined', label: t('repEmployees'), value: s && whole(s.workers) },
            { icon: 'checkroom_outlined', label: t('colPieces'), value: s && whole(s.pieces) },
          ]}
        />
      )}
      <div className="ov-grid">
        <Download report={r} ready={ready} busy={busy} make={make} />
        <Archives version={version} today={today} busy={busy} make={make} />
        <Backup today={today} />
      </div>
    </div>
  );
}

/** What the file holds, with how much of each, and the two file types. */
function Download({ report: r, ready, busy, make }) {
  const { t } = useLanguage();
  const parts = [
    ['repEmployees', r?.employees],
    ['repOperations', r?.operations],
    ['repPayments', r?.payments],
    ['repLines', r?.lines],
    ['repDays', r?.days],
  ];
  const button = (ext, look, label) => (
    <button
      type="button"
      className={`btn ${look}`}
      disabled={!ready || !!busy}
      aria-busy={busy === `main-${ext}`}
      onClick={() => make('main', 'Report', ext, async () => r)}
    >
      {busy === `main-${ext}` ? <Spinner light={ext === 'pdf'} /> : <Icon name="download" size={18} />}
      {busy === `main-${ext}` ? t('repMaking') : label}
    </button>
  );
  return (
    <section className="ov-card rep-file" aria-labelledby="rep-file">
      <div className="ov-head">
        <h2 id="rep-file">{t('repInFile')}</h2>
      </div>
      <ul className="output-list">
        {parts.map(([label, rows]) => (
          <li key={label}>
            <span>{t(label)}</span>
            {rows ? <b>{whole(rows.length)}</b> : <Skeleton height={18} width={32} />}
          </li>
        ))}
      </ul>
      <div className="rep-buttons">
        {button('xlsx', 'btn-outline', t('repExcel'))}
        {button('pdf', 'btn-primary', t('repPdf'))}
      </div>
    </section>
  );
}

const BACKUP_KEY = 'portal-last-backup';

/**
 * Ken's own backup (2026-12-24): the free Supabase plan has none. One file
 * with every record; the card reminds him after 7 days. The date is kept in
 * this browser only.
 */
function Backup({ today }) {
  const { t } = useLanguage();
  const f = useFormats();
  const repo = useRepo();
  const { showToast } = useDialogs();
  const [last, setLast] = useState(() => window.localStorage.getItem(BACKUP_KEY));
  const [busy, setBusy] = useState(false);
  const late = !last || daysCounted(last, today) > 8;
  const download = async () => {
    setBusy(true);
    try {
      const data = await repo.backup();
      saveBlob(new Blob([JSON.stringify(data)], { type: 'application/json' }), `Dinas-Garments-Backup-${today}.json`);
      window.localStorage.setItem(BACKUP_KEY, today);
      setLast(today);
      showToast(t('backupSaved'));
    } catch (e) {
      const error = mapPortalError(e).error;
      showToast(error === 'generic' ? t('repFailed') : errorText(t, error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="ov-card wide" aria-labelledby="rep-backup">
      <div className="ov-head">
        <h2 id="rep-backup">{t('backupTitle')}</h2>
        <StatusBadge kind={late ? 'pending' : 'ok'}>
          {last ? t('backupLast', { date: f.longDay(last) }) : t('backupNever')}
        </StatusBadge>
      </div>
      <p className="list-note">{t('backupHelp')}</p>
      <div className="rep-buttons">
        <button type="button" className="btn btn-outline" disabled={busy} aria-busy={busy} onClick={download}>
          {busy ? <Spinner /> : <Icon name="download" size={18} />}
          {busy ? t('repMaking') : t('backupButton')}
        </button>
      </div>
    </section>
  );
}

/** Makes one file at a time; `busy` names the button that is working. */
function useReportFiles() {
  const { t } = useLanguage();
  const f = useFormats();
  const { showToast } = useDialogs();
  const [busy, setBusy] = useState(null);
  const make = async (id, kind, ext, getReport) => {
    setBusy(`${id}-${ext}`);
    try {
      const r = await getReport();
      const parts = {
        title: `Dina's Garments · ${t(kind === 'Archive' ? 'repArchiveTitle' : 'repReportTitle')}`,
        subtitle: t('repSubtitle', { from: f.longDay(r.from), to: f.longDay(r.to), made: f.stamp(r.madeAt) }),
        sections: reportSections(t, f, r),
        pageLabel: (page, pages) => t('repPage', { page, pages }),
        emptyText: t('repNothing'),
      };
      saveBlob(ext === 'pdf' ? await reportPdf(parts) : await reportExcel(parts), reportFileName(r, kind, ext));
      showToast(t('repSaved'));
    } catch (e) {
      const error = mapPortalError(e).error;
      showToast(error === 'generic' ? t('repFailed') : errorText(t, error));
    } finally {
      setBusy(null);
    }
  };
  return { busy, make };
}

/** Days from one "2026-12-14" to another, both counted. */
const daysCounted = (from, to) => Math.round((new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / 864e5) + 1;

/** The archive being filled now: its dates, how far it is, when it is saved. */
function NextArchive({ data, today }) {
  const { t } = useLanguage();
  const f = useFormats();
  const total = daysCounted(data.nextFrom, data.nextTo);
  const day = Math.min(total, Math.max(0, daysCounted(data.nextFrom, today)));
  return (
    <div className="next-archive">
      <div className="people-line">
        <b>{t('repNextArchive')}</b>
        <span>{t('repDayOf', { day, total })}</span>
      </div>
      <span className="op-bar" aria-hidden="true">
        <span style={{ width: `${(day / total) * 100}%` }} />
      </span>
      <span className="small">
        {t('repNextDates', { from: f.day(data.nextFrom), to: f.day(data.nextTo), on: f.day(data.nextOn) })}
      </span>
    </div>
  );
}

function Archives({ version, today, busy, make }) {
  const { t } = useLanguage();
  const f = useFormats();
  const repo = useRepo();
  const load = useLoad(() => repo.archives(), version);
  const data = load.data;
  const more = useMore(data?.archives ?? []);
  const files = (a) => (
    <span className="row-actions">
      {[
        ['pdf', 'PDF'],
        ['xlsx', 'Excel'],
      ].map(([ext, label]) => (
        <button
          type="button"
          key={ext}
          className="btn btn-soft"
          disabled={!!busy}
          aria-label={t('repArchiveFile', { type: label, from: f.day(a.from), to: f.day(a.to) })}
          onClick={() => make(a.id, 'Archive', ext, () => repo.archive(a.id))}
        >
          {busy === `${a.id}-${ext}` ? <Spinner label={t('repMaking')} /> : <Icon name="download" size={18} />}
          {label}
        </button>
      ))}
    </span>
  );
  return (
    <section className="ov-card" aria-labelledby="rep-archives">
      <div className="ov-head">
        <h2 id="rep-archives">{t('repArchives')}</h2>
      </div>
      <p className="list-note">{t('repArchivesHelp')}</p>
      {load.error ? (
        <>
          <NoticeBox kind="error">{errorText(t, mapPortalError(load.error).error)}</NoticeBox>
          <button type="button" className="btn btn-text" onClick={load.reload}>
            {t('retry')}
          </button>
        </>
      ) : !data ? (
        <div className="skeleton-rows" role="progressbar" aria-label={t('repArchives')}>
          <Skeleton height={92} />
          <Skeleton height={56} />
        </div>
      ) : (
        <>
          {data.nextFrom && <NextArchive data={data} today={today} />}
          {data.archives.length === 0 ? (
            <div className="empty">
              <span className="chip">
                <Icon name="summarize_outlined" size={24} />
              </span>
              <p>{t('repNoArchives')}</p>
            </div>
          ) : (
            <ul className={`output-list archive-rows${more.scroll}`}>
              {more.items.map((a) => (
                <li key={a.id}>
                  <div>
                    <b>
                      {f.short(a.from)} – {f.longDay(a.to)}
                    </b>
                    <span className="small muted">
                      {t('piecesCount', { count: whole(a.pieces) })} · {peso(a.amount)} ·{' '}
                      {t('anPaidPeriod', { amount: peso(a.paid) })}
                    </span>
                  </div>
                  {files(a)}
                </li>
              ))}
            </ul>
          )}
          {more.button}
        </>
      )}
    </section>
  );
}
