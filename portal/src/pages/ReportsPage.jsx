import { useState } from 'react';
import { errorText, useLanguage } from '../i18n/index.jsx';
import { useClock, useLoad, useRepo } from '../lib/context.jsx';
import { peso } from '../lib/models.js';
import { manilaDate, periodRange } from '../lib/oversight.js';
import { mapPortalError } from '../lib/repository.js';
import { reportExcel, reportFileName, reportPdf, reportSections, saveBlob } from '../lib/reportFiles.js';
import { NoticeBox, Spinner, useDialogs, useMore } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { Metrics, PageHead } from './Shell.jsx';
import { PeriodFilter, useFormats } from './oversightParts.jsx';

const whole = (n) => Number(n).toLocaleString('en-PH');

/**
 * Module 6 – Reports (Ken, 2026-12-22): any period as PDF or Excel, and the
 * automatic 3-weekly archives. Read only.
 */
export function ReportsPage({ version }) {
  const { t } = useLanguage();
  const repo = useRepo();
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
      <PageHead title={t('reportsTitle')} subtitle={t('reportsSubtitle')} />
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
      ) : !r ? (
        <div className="loading-box">
          <Spinner label={t('reportsTitle')} />
        </div>
      ) : (
        <>
          <Metrics
            items={[
              { label: t('repEmployees'), value: whole(s.workers) },
              { label: t('colPieces'), value: whole(s.pieces) },
              { label: t('anWorkValue'), value: peso(s.amount) },
              { label: t('colPaid'), value: peso(s.paid) },
            ]}
          />
          <p className="small muted section-help">{t('repContents')}</p>
          <div className="button-row">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!ready || !!busy}
              onClick={() => make('main', 'Report', 'pdf', async () => r)}
            >
              <Icon name="download" size={18} />
              {busy === 'main-pdf' ? t('repMaking') : t('repPdf')}
            </button>
            <button
              type="button"
              className="btn btn-outline"
              disabled={!ready || !!busy}
              onClick={() => make('main', 'Report', 'xlsx', async () => r)}
            >
              <Icon name="download" size={18} />
              {busy === 'main-xlsx' ? t('repMaking') : t('repExcel')}
            </button>
          </div>
        </>
      )}
      <Archives version={version} busy={busy} make={make} />
    </div>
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

function Archives({ version, busy, make }) {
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
          className="btn btn-outline btn-small"
          disabled={!!busy}
          aria-label={t('repArchiveFile', { type: label, from: f.day(a.from), to: f.day(a.to) })}
          onClick={() => make(a.id, 'Archive', ext, () => repo.archive(a.id))}
        >
          <Icon name="download" size={18} />
          {busy === `${a.id}-${ext}` ? t('repMaking') : label}
        </button>
      ))}
    </span>
  );
  return (
    <section className="archive-part" aria-labelledby="rep-archives">
      <h2 className="section-title" id="rep-archives">
        {t('repArchives')}
      </h2>
      <p className="small muted section-help">{t('repArchivesHelp')}</p>
      {load.error ? (
        <>
          <NoticeBox kind="error">{errorText(t, mapPortalError(load.error).error)}</NoticeBox>
          <button type="button" className="btn btn-text" onClick={load.reload}>
            {t('retry')}
          </button>
        </>
      ) : !data ? (
        <div className="loading-box">
          <Spinner label={t('repArchives')} />
        </div>
      ) : (
        <>
          {data.nextFrom && (
            <NoticeBox>
              {t('repNextArchive', { from: f.day(data.nextFrom), to: f.day(data.nextTo), on: f.day(data.nextOn) })}
            </NoticeBox>
          )}
          {data.archives.length === 0 ? (
            <div className="empty-card archive-empty">{t('repNoArchives')}</div>
          ) : (
            <div className={`list-host archive-list${more.scroll}`}>
              <table className="table list-table">
                <thead>
                  <tr>
                    <th>{t('repPeriod')}</th>
                    <th>{t('colPieces')}</th>
                    <th>{t('anWorkValue')}</th>
                    <th>{t('colPaid')}</th>
                    <th>{t('repSavedOn')}</th>
                    <th className="cell-end">{t('repFiles')}</th>
                  </tr>
                </thead>
                <tbody>
                  {more.items.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <b>
                          {f.longDay(a.from)} – {f.longDay(a.to)}
                        </b>
                      </td>
                      <td>{whole(a.pieces)}</td>
                      <td>{peso(a.amount)}</td>
                      <td>{peso(a.paid)}</td>
                      <td>{f.date(a.createdAt)}</td>
                      <td className="cell-end">{files(a)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="list-cards">
                {more.items.map((a) => (
                  <div className="card list-card op-card" key={a.id}>
                    <b>
                      {f.longDay(a.from)} – {f.longDay(a.to)}
                    </b>
                    <span className="small muted">
                      {t('piecesCount', { count: whole(a.pieces) })} · {peso(a.amount)}
                    </span>
                    {files(a)}
                  </div>
                ))}
              </div>
            </div>
          )}
          {more.button}
        </>
      )}
    </section>
  );
}
