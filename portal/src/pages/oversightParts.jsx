import { useLanguage } from '../i18n/index.jsx';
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
