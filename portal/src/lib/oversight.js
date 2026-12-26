/**
 * Module 4 – Super Admin oversight (Ken, 2026-12-21): Work & pay, Audit
 * trail and warnings. Read only (BR-9: the Super Admin never records,
 * approves or pays). Dates are business dates in Asia/Manila.
 */

export const MANILA = 'Asia/Manila';

/** "2026-12-21" for a Date, in Manila. */
export function manilaDate(date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: MANILA }).format(date);
}

/** Adds n days to a "YYYY-MM-DD" date. */
export function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The Monday of the week of a "YYYY-MM-DD" date (payroll week Mon–Sun). */
export function mondayOf(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  const back = (d.getUTCDay() + 6) % 7;
  return addDays(iso, -back);
}

/** Period choices for the filters: [from, to] for a given "today". */
export function periodRange(period, today) {
  switch (period) {
    case 'thisWeek': {
      const m = mondayOf(today);
      return [m, addDays(m, 6)];
    }
    case 'lastWeek': {
      const m = addDays(mondayOf(today), -7);
      return [m, addDays(m, 6)];
    }
    case 'thisMonth':
      return [`${today.slice(0, 8)}01`, today];
    case 'last30':
    default:
      return [addDays(today, -29), today];
  }
}

const num = (v) => (v == null ? null : Number(v));
const time = (v) => (v ? new Date(v) : null);

/** One work day (day_json) with its amount worked out. */
export function dayFromJson(d) {
  const lines = (d.lines ?? []).map((l) => ({
    id: l.id,
    style: l.style,
    operation: l.operation,
    pieces: Number(l.pieces),
    rate: num(l.rate),
    originalPieces: l.original_pieces ?? null,
    originalLabel: l.original_label ?? null,
    addedInReview: l.added_in_review === true,
    removed: l.removed === true,
  }));
  const counted = lines.filter((l) => !l.removed);
  return {
    id: d.id,
    employeeId: d.employee_id,
    workDate: String(d.work_date),
    sessionNo: d.session_no ?? 1,
    status: d.status,
    timeIn: time(d.time_in),
    timeOut: time(d.time_out),
    zeroReason: d.zero_reason ?? null,
    requestId: d.request_id ?? null,
    savedOffline: d.saved_offline === true,
    autoTimedOut: d.auto_timed_out === true,
    lines,
    pieces: counted.reduce((s, l) => s + l.pieces, 0),
    amount: counted.reduce((s, l) => s + (l.rate == null ? 0 : l.pieces * l.rate), 0),
    pending: counted.filter((l) => l.rate == null).length,
    changed: lines.some((l) => l.removed || l.addedInReview || l.originalPieces != null || l.originalLabel),
  };
}

export function requestFromJson(r) {
  return {
    id: r.id,
    employeeId: r.employee_id,
    requestedAt: time(r.requested_at),
    status: r.status,
    reviewer: r.reviewer ?? null,
    paidAt: time(r.paid_at),
    method: r.method ?? null,
    note: r.note ?? null,
    paidAmount: num(r.paid_amount),
    previousAmount: num(r.previous_amount),
    adjustedBy: r.adjusted_by ?? null,
    adjustedAt: time(r.adjusted_at),
    total: num(r.total) ?? 0,
    unpriced: Number(r.unpriced ?? 0),
    dayIds: r.day_ids ?? [],
  };
}

export function warningsFromJson(w) {
  return {
    offlineDays: Number(w?.offline_days ?? 0),
    forgotTimeOut: Number(w?.forgot_time_out ?? 0),
    waitingLong: Number(w?.waiting_long ?? 0),
    ratePending: Number(w?.rate_pending ?? 0),
    from: w?.from ?? null,
    to: w?.to ?? null,
  };
}

/** work_pay_snapshot() → the Work & pay page. */
export function workPayFromJson(j) {
  return {
    today: String(j?.today ?? ''),
    from: String(j?.from ?? ''),
    to: String(j?.to ?? ''),
    employees: (j?.employees ?? []).map((e) => ({
      id: e.id,
      name: e.name,
      workerType: e.worker_type ?? null,
      jobRole: e.job_role ?? null,
      active: e.active !== false,
    })),
    days: (j?.days ?? []).map(dayFromJson),
    requests: (j?.requests ?? []).map(requestFromJson),
    warnings: warningsFromJson(j?.warnings),
  };
}

/** True when the request is waiting for Dina for more than 3 days. */
export const waitingLong = (r, now) =>
  r.status === 'awaiting' && r.requestedAt && now - r.requestedAt > 3 * 24 * 60 * 60 * 1000;

/** A day still "Recording" after its date has ended (before the auto time out). */
export const stillOpen = (d, today) => d.status === 'recording' && d.workDate < today;

// ------------------------------------------------------------------ audit

/** Fields that are internal and never shown (A–Z order replaced "sequence"). */
const hiddenFields = new Set([
  'sequence',
  'status_token',
  'created_by',
  'reviewed_by',
  'reviewed_at',
  'profile_id',
  'garment_id',
  'operation_id',
  'employee_id',
  'reviewer_id',
  'adjusted_by',
  'adjusted_at',
  'username',
  'pay_unit',
  'default_pay_unit',
]);

/** sa_unpaid() or one saved copy: what is not paid yet, day by day. */
export function unpaidFromJson(j) {
  const days = (j?.days ?? []).map(dayFromJson);
  return {
    madeAt: time(j?.made_at),
    name: j?.name ?? '',
    jobRole: j?.job_role ?? '',
    method: j?.method ?? null,
    gcashNo: j?.gcash_no ?? null,
    days,
    pieces: days.reduce((s, d) => s + d.pieces, 0),
    amount: days.reduce((s, d) => s + d.amount, 0),
    pending: days.reduce((s, d) => s + d.pending, 0),
  };
}

export function auditFromJson(j) {
  return {
    from: String(j?.from ?? ''),
    to: String(j?.to ?? ''),
    items: (j?.items ?? [])
      .map((x) => {
        const changes = Object.fromEntries(
          Object.entries(x.changes ?? {}).filter(([k]) => !hiddenFields.has(k)),
        );
        return {
          id: String(x.id),
          at: new Date(x.at),
          kind: x.kind,
          table: x.table ?? null,
          action: x.action,
          actor: x.actor ?? null,
          actorRole: x.actor_role ?? null,
          subject: x.subject ?? '',
          workDate: x.work_date ?? null,
          old: x.old ?? null,
          new: x.new ?? null,
          changes,
        };
      })
      // An update whose only changes were internal fields says nothing.
      .filter((x) => x.kind === 'output' || x.action !== 'update' || Object.keys(x.changes).length > 0),
  };
}
