import { useState } from 'react';
import { useLanguage } from '../i18n/index.jsx';
import { useLoad, useRepo } from '../lib/context.jsx';
import { peso, showPhMobile } from '../lib/models.js';
import { manilaDate } from '../lib/oversight.js';
import { reportExcel, saveBlob } from '../lib/reportFiles.js';
import { Dialog, NoticeBox, Skeleton, Spinner, StatusBadge, useDialogs } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { DayTable, useFormats } from './oversightParts.jsx';

/** The Excel tables of one person's unpaid output: every line, then the days. */
export function unpaidSections(t, f, u) {
  const text = (label, width) => ({ label, type: 'text', width });
  const int = (label) => ({ label, type: 'int', width: 11 });
  const php = (label) => ({ label: `${label} (PHP)`, type: 'money', width: 16 });
  const pending = t('ratePending');
  const total = u.pending > 0 && u.amount === 0 ? pending : u.amount;
  return [
    {
      title: t('unpaidSheet'),
      columns: [text(t('colDate'), 13), text(t('colStyle'), 20), text(t('colOperation'), 26), int(t('colPieces')),
        php(t('colRate')), php(t('colAmount')), text(t('colStatus'), 16)],
      rows: [
        ...u.days.flatMap((d) =>
          d.lines
            .filter((l) => !l.removed)
            .map((l) => [d.workDate, l.style, l.operation, l.pieces, l.rate ?? pending,
              l.rate == null ? pending : Math.round(l.rate * l.pieces * 100) / 100, t(`dayStatus_${d.status}`)]),
        ),
        [t('totalLabel'), '', '', u.pieces, '', total, ''],
      ],
    },
    {
      title: t('viewWorkDays'),
      columns: [text(t('colDate'), 13), text(t('repTimeIn'), 11), text(t('repTimeOut'), 11), int(t('colPieces')),
        php(t('colAmount')), text(t('colStatus'), 16), text(t('colNotes'), 40)],
      rows: u.days.map((d) => [d.workDate, d.timeIn ? f.time(d.timeIn) : '', d.timeOut ? f.time(d.timeOut) : '',
        d.pieces, d.pending > 0 && d.amount === 0 ? pending : d.amount, t(`dayStatus_${d.status}`), d.zeroReason ?? '']),
    },
  ];
}

/**
 * One employee's output that is not paid yet (Ken, 2026-12-26): what the
 * system has now, and the copies it saved every night. When the records are
 * damaged or can't be read, a copy still shows what to pay. Every one of them
 * can be downloaded as Excel.
 */
export function UnpaidDialog({ id, name, onClose }) {
  const { t } = useLanguage();
  const f = useFormats();
  const repo = useRepo();
  const { showToast } = useDialogs();
  const now = useLoad(() => repo.unpaid(id));
  const copies = useLoad(() => repo.unpaidCopies(id));
  const [busy, setBusy] = useState(null);
  const u = now.data;

  const download = async (key, data) => {
    setBusy(key);
    try {
      const pays = data.method === 'gcash' ? `GCash ${showPhMobile(data.gcashNo)}` : t('cash');
      const blob = await reportExcel({
        title: `${data.name || name} · ${t('unpaidTitle')}`,
        subtitle: `${t('unpaidMade', { date: f.stamp(data.madeAt) })} · ${t('unpaidPayBy', { method: pays })}`,
        sections: unpaidSections(t, f, data),
      });
      const who = (data.name || name).normalize('NFD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
      saveBlob(blob, `Unpaid-${who}-${manilaDate(data.madeAt)}.xlsx`);
      showToast(t('repSaved'));
    } catch {
      showToast(t('repFailed'));
    } finally {
      setBusy(null);
    }
  };
  const money = (x) => (x.pending > 0 && x.amount === 0 ? t('ratePending') : peso(x.amount));

  return (
    <Dialog
      wide
      closeX
      fixed
      title={t('unpaidOf', { name })}
      onClose={() => onClose()}
      top={
        <div className="price-box">
          {u ? (
            <span className="stack">
              <b>{money(u)}</b>
              <span>
                {t('daysCount', { count: u.days.length })} · {t('piecesCount', { count: u.pieces })}
              </span>
            </span>
          ) : now.error ? (
            <b>—</b>
          ) : (
            <Skeleton height={40} width="50%" />
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={!u || u.days.length === 0 || !!busy}
            aria-busy={busy === 'now'}
            onClick={() => download('now', u)}
          >
            {busy === 'now' ? <Spinner light /> : <Icon name="download" size={18} />} {t('downloadExcelNow')}
          </button>
        </div>
      }
    >
      {now.error && <NoticeBox kind="error">{t('unpaidLiveFailed')}</NoticeBox>}
      {u && u.days.length === 0 && <p className="muted">{t('unpaidNone')}</p>}
      {u?.days.map((d) => (
        <section className="unpaid-day" key={d.id}>
          <h3 className="sub-title">
            {f.day(d.workDate)}
            <StatusBadge kind={d.status === 'recording' ? 'info' : 'pending'}>{t(`dayStatus_${d.status}`)}</StatusBadge>
          </h3>
          {d.lines.length > 0 ? <DayTable day={d} /> : <p className="muted">{d.zeroReason ?? t('noOutput')}</p>}
        </section>
      ))}

      <section className="unpaid-day">
        <h3 className="sub-title">
          <Icon name="history" size={18} /> {t('unpaidCopies')}
        </h3>
        <p className="small muted">{t('unpaidCopiesHelp')}</p>
        {copies.error ? (
          <NoticeBox kind="error">{t('repFailed')}</NoticeBox>
        ) : !copies.data ? (
          <Skeleton height={48} />
        ) : copies.data.length === 0 ? (
          <p className="muted">{t('unpaidNoCopies')}</p>
        ) : (
          <ul className="output-list">
            {copies.data.map((c) => (
              <li key={c.id}>
                <div>
                  <b>{f.stamp(c.savedAt)}</b>
                  <span className="small muted">
                    {money(c)} · {t('daysCount', { count: c.days.length })}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-soft"
                  disabled={!!busy}
                  aria-label={t('excelOf', { date: f.stamp(c.savedAt) })}
                  onClick={() => download(c.id, c)}
                >
                  {busy === c.id ? <Spinner /> : <Icon name="download" size={18} />} Excel
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Dialog>
  );
}
