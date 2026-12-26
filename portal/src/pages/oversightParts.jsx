import { useLanguage } from '../i18n/index.jsx';
import { peso } from '../lib/models.js';
import { MANILA, manilaDate } from '../lib/oversight.js';

/** Date and time texts in the portal language, always Manila time. */
export function useFormats() {
  const { lang } = useLanguage();
  const locale = lang === 'fil' ? 'fil-PH' : 'en-PH';
  const day = new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const short = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' });
  const longDay = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: MANILA });
  const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: MANILA });
  const stamp = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: MANILA });
  return {
    /** "Sat, Dec 19" for a "2026-12-19" business date. */
    day: (iso) => day.format(new Date(`${iso}T00:00:00Z`)),
    /** "Dec 19" (chart) and "Dec 19, 2026" (files) for a business date. */
    short: (iso) => short.format(new Date(`${iso}T00:00:00Z`)),
    /** "Sat". */
    weekday: (iso) => weekday.format(new Date(`${iso}T00:00:00Z`)),
    longDay: (iso) => longDay.format(new Date(`${iso}T00:00:00Z`)),
    /** "2026-12-19" in Manila, for files. */
    iso: (d) => (d ? manilaDate(d) : ''),
    date: (d) => (d ? date.format(d) : '—'),
    time: (d) => (d ? time.format(d) : '—'),
    stamp: (d) => (d ? stamp.format(d) : '—'),
  };
}

const periods = [
  ['thisWeek', 'periodThisWeek'],
  ['lastWeek', 'periodLastWeek'],
  ['thisMonth', 'periodThisMonth'],
  ['last30', 'periodLast30'],
  ['custom', 'periodCustom'],
];

/** The same periods as one small box for the page head (redesign). */
export function PeriodSelect({ value, onChange }) {
  const { t } = useLanguage();
  return (
    <div className="period-select">
      <select
        className="input select"
        aria-label={t('filterPeriod')}
        value={value.period}
        onChange={(e) => onChange({ ...value, period: e.target.value })}
      >
        {periods.map(([id, label]) => (
          <option key={id} value={id}>
            {t(label)}
          </option>
        ))}
      </select>
      {value.period === 'custom' &&
        ['from', 'to'].map((k) => (
          <input
            key={k}
            type="date"
            className="input"
            aria-label={t(`${k}Label`)}
            value={value[k]}
            onChange={(e) => onChange({ ...value, [k]: e.target.value })}
          />
        ))}
    </div>
  );
}

/**
 * One day's output as the table the employees see in the app (Ken,
 * 2026-12-26): navy heading, Operation (style under it) | Pieces | Rate |
 * Amount, and the sky blue Total. Dina's changes stand under the line.
 */
export function DayTable({ day }) {
  const { t } = useLanguage();
  const whole = (n) => Number(n).toLocaleString('en-PH');
  const pending = <span className="day-pending">{t('ratePending')}</span>;
  return (
    <table className="day-table">
      <thead>
        <tr>
          <th scope="col">{t('colOperation')}</th>
          <th scope="col">{t('colPieces')}</th>
          <th scope="col">{t('colRate')}</th>
          <th scope="col">{t('colAmount')}</th>
        </tr>
      </thead>
      <tbody>
        {day.lines.map((l) => (
          <tr key={l.id} className={l.removed ? 'day-removed' : undefined}>
            <td>
              <b>{l.operation}</b>
              <span className="day-style">{l.style}</span>
              {l.removed && <span className="output-note">{t('lineRemoved')}</span>}
              {l.addedInReview && <span className="output-note">{t('lineAdded')}</span>}
              {l.originalPieces != null && (
                <span className="output-note">{t('lineChangedPieces', { from: l.originalPieces, to: l.pieces })}</span>
              )}
              {l.originalLabel && (
                <span className="output-note">{t('lineChangedFrom', { label: l.originalLabel })}</span>
              )}
            </td>
            <td>{whole(l.pieces)}</td>
            <td>{l.removed ? '—' : l.rate == null ? pending : peso(l.rate)}</td>
            <td>{l.removed || l.rate == null ? '—' : peso(l.rate * l.pieces)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">{t('totalLabel')}</th>
          <td>{whole(day.pieces)}</td>
          <td />
          <td>{day.pending > 0 && day.amount === 0 ? pending : peso(day.amount)}</td>
        </tr>
      </tfoot>
    </table>
  );
}
