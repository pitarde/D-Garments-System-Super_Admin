import { useLanguage } from '../i18n/index.jsx';
import { MANILA, manilaDate } from '../lib/oversight.js';
import { SelectField, TextField } from '../components/ui.jsx';

/** Date and time texts in the portal language, always Manila time. */
export function useFormats() {
  const { lang } = useLanguage();
  const locale = lang === 'fil' ? 'fil-PH' : 'en-PH';
  const day = new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const short = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const longDay = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: MANILA });
  const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: MANILA });
  const stamp = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: MANILA });
  return {
    /** "Sat, Dec 19" for a "2026-12-19" business date. */
    day: (iso) => day.format(new Date(`${iso}T00:00:00Z`)),
    /** "Dec 19" (chart) and "Dec 19, 2026" (files) for a business date. */
    short: (iso) => short.format(new Date(`${iso}T00:00:00Z`)),
    longDay: (iso) => longDay.format(new Date(`${iso}T00:00:00Z`)),
    /** "2026-12-19" in Manila, for files. */
    iso: (d) => (d ? manilaDate(d) : ''),
    date: (d) => (d ? date.format(d) : '—'),
    time: (d) => (d ? time.format(d) : '—'),
    stamp: (d) => (d ? stamp.format(d) : '—'),
  };
}

/**
 * Period filter: This week (Mon–Sun) / Last week / This month / Last 30 days
 * / Custom (two dates). `value` = { period, from, to }.
 */
export function PeriodFilter({ value, onChange }) {
  const { t } = useLanguage();
  return (
    <>
      <SelectField
        label={t('filterPeriod')}
        value={value.period}
        onChange={(v) => onChange({ ...value, period: v ?? 'thisWeek' })}
        options={[
          ['thisWeek', t('periodThisWeek')],
          ['lastWeek', t('periodLastWeek')],
          ['thisMonth', t('periodThisMonth')],
          ['last30', t('periodLast30')],
          ['custom', t('periodCustom')],
        ]}
      />
      {value.period === 'custom' && (
        <>
          <TextField
            label={t('fromLabel')}
            type="date"
            value={value.from}
            onChange={(v) => onChange({ ...value, from: v })}
          />
          <TextField
            label={t('toLabel')}
            type="date"
            value={value.to}
            onChange={(v) => onChange({ ...value, to: v })}
          />
        </>
      )}
    </>
  );
}
