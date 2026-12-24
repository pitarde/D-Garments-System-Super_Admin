/**
 * Modules 5 and 6 – analytics, reports and the 3-weekly archive (Ken,
 * 2026-12-22). The numbers and rules (low output, prediction, suggestions)
 * come from the database (analytics_snapshot), so the portal and Dina's app
 * always agree. Read only.
 */
import { addDays, mondayOf } from './oversight.js';

const num = (v) => Number(v ?? 0);
const orNull = (v) => (v == null ? null : Number(v));

const totals = (x) => ({
  pieces: num(x?.pieces),
  amount: num(x?.amount),
  workerDays: num(x?.worker_days),
  workers: num(x?.workers),
});

export function analyticsFromJson(j) {
  const f = j?.forecast ?? {};
  const o = j?.oversight;
  return {
    today: String(j?.today ?? ''),
    from: String(j?.from ?? ''),
    to: String(j?.to ?? ''),
    now: { ...totals(j?.now), zeroDays: num(j?.now?.zero_days), unpriced: num(j?.now?.unpriced) },
    previous: { ...totals(j?.previous), from: j?.previous?.from ?? '', to: j?.previous?.to ?? '' },
    series: (j?.series ?? []).map((x) => ({ date: x.date, pieces: num(x.pieces), amount: num(x.amount) })),
    employees: (j?.employees ?? []).map((e) => ({
      id: e.id,
      name: e.name,
      jobRole: e.job_role ?? null,
      days: num(e.days),
      zeroDays: num(e.zero_days),
      pieces: num(e.pieces),
      amount: num(e.amount),
      unpriced: num(e.unpriced),
      perDay: orNull(e.per_day),
      usual: orNull(e.usual),
      changePct: orNull(e.change_pct),
      low: e.low ?? null,
    })),
    operations: (j?.operations ?? []).map((x) => ({
      id: x.id,
      style: x.style,
      operation: x.operation,
      pieces: num(x.pieces),
      amount: num(x.amount),
      workers: num(x.workers),
      unpriced: num(x.unpriced),
      previous: num(x.previous),
      behind: x.behind === true,
    })),
    forecast: {
      enough: f.enough === true,
      weeks: num(f.weeks),
      from: f.from ?? '',
      to: f.to ?? '',
      pieces: num(f.pieces),
      amount: num(f.amount),
      history: (f.history ?? []).map((x) => ({ date: x.from, pieces: num(x.pieces), amount: num(x.amount) })),
    },
    suggestions: j?.suggestions ?? [],
    unpaidNow: num(j?.unpaid_now),
    paid: num(j?.paid),
    oversight: o
      ? {
          autoTimeOuts: num(o.auto_time_outs),
          zeroDays: num(o.zero_days),
          corrections: num(o.corrections),
          requestsPaid: num(o.requests_paid),
          daysToPay: orNull(o.days_to_pay),
          adjusted: num(o.adjusted),
        }
      : null,
  };
}

/**
 * style_snapshot(): every style of the catalog, A–Z, with its totals and
 * `idle` = its operations without output in the period.
 */
export const stylesFromJson = (rows) =>
  (rows ?? []).map((s) => ({
    name: s.style,
    pieces: num(s.pieces),
    amount: num(s.amount),
    workers: num(s.workers),
    unpriced: num(s.unpriced),
    idle: s.idle ?? [],
  }));

/** Change in % against the period before; null when there was nothing. */
export const changePct = (now, before) => (before > 0 ? Math.round((now / before - 1) * 100) : null);

/**
 * Why the value of the work changed, split in two parts that add up to the
 * whole change: more/fewer work days, and more/less work per day.
 */
export function changeDrivers(now, before) {
  if (!(before.amount > 0) || !(before.workerDays > 0)) return null;
  const perDayBefore = before.amount / before.workerDays;
  const total = now.amount - before.amount;
  const days = (now.workerDays - before.workerDays) * perDayBefore;
  return { total, days, perDay: total - days };
}

/** Bars for the chart: one per day, or one per week (Mon) over 31 days. */
export function chartBars(series) {
  if (series.length <= 31) return { weekly: false, bars: series };
  const weeks = new Map();
  for (const x of series) {
    const monday = mondayOf(x.date);
    const w = weeks.get(monday) ?? { date: monday, pieces: 0, amount: 0 };
    w.pieces += x.pieces;
    w.amount += x.amount;
    weeks.set(monday, w);
  }
  return { weekly: true, bars: [...weeks.values()] };
}

/** A round axis end at or above the biggest value (1, 2, 2.5, 5 × 10ⁿ). */
export function niceMax(max) {
  if (!(max > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 2.5, 5, 10].map((k) => k * p).find((v) => v >= max);
}

// ---------------------------------------------------------------- reports

export function reportFromJson(j) {
  return {
    from: String(j?.from ?? ''),
    to: String(j?.to ?? ''),
    madeAt: j?.made_at ? new Date(j.made_at) : null,
    summary: {
      workers: num(j?.summary?.workers),
      workerDays: num(j?.summary?.worker_days),
      pieces: num(j?.summary?.pieces),
      amount: num(j?.summary?.amount),
      unpriced: num(j?.summary?.unpriced),
      paid: num(j?.summary?.paid),
      payments: num(j?.summary?.payments),
    },
    employees: (j?.employees ?? []).map((e) => ({ ...e, pieces: num(e.pieces), amount: num(e.amount), paid: num(e.paid) })),
    operations: (j?.operations ?? []).map((o) => ({ ...o, pieces: num(o.pieces), amount: num(o.amount) })),
    lines: (j?.lines ?? []).map((l) => ({ ...l, pieces: num(l.pieces), rate: orNull(l.rate), amount: orNull(l.amount) })),
    days: (j?.days ?? []).map((d) => ({
      ...d,
      time_in: d.time_in ? new Date(d.time_in) : null,
      time_out: d.time_out ? new Date(d.time_out) : null,
    })),
    payments: (j?.payments ?? []).map((p) => ({
      ...p,
      amount: num(p.amount),
      requested_at: p.requested_at ? new Date(p.requested_at) : null,
      paid_at: p.paid_at ? new Date(p.paid_at) : null,
    })),
  };
}

export function archivesFromJson(j) {
  return {
    nextFrom: j?.next_from ?? null,
    nextTo: j?.next_to ?? null,
    // Saved shortly after midnight of the day after the last Sunday.
    nextOn: j?.next_to ? addDays(j.next_to, 1) : null,
    archives: (j?.archives ?? []).map((a) => ({
      id: a.id,
      from: a.from,
      to: a.to,
      createdAt: new Date(a.created_at),
      amount: num(a.summary?.amount),
      pieces: num(a.summary?.pieces),
      paid: num(a.summary?.paid),
    })),
  };
}
