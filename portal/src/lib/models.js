/** Data shapes and business rules for the Super Admin portal (Sprint 1). */

export const Role = { employee: 'employee', admin: 'admin', superAdmin: 'super_admin' };
export const WorkerType = { inside: 'inside', outside: 'outside' };
export const Payment = { cash: 'cash', gcash: 'gcash' };

/** Errors the screens know how to explain (texts in i18n: error*). */
export const PortalError = {
  noInternet: 'noInternet',
  generic: 'generic',
  wrongLogin: 'wrongLogin',
  notSuperAdmin: 'notSuperAdmin',
  alreadyRegistered: 'alreadyRegistered',
  duplicate: 'duplicate',
  unpaidOutput: 'unpaidOutput',
  lastAdmin: 'lastAdmin',
  serverFunction: 'serverFunction',
  resetLinkInvalid: 'resetLinkInvalid',
  // Sign-in protection (Ken, 2026-12-24)
  locked: 'locked',
  wrongCode: 'wrongCode',
  idle: 'idle',
  nameTaken: 'nameTaken',
  requestWaiting: 'requestWaiting',
  // Module 3 – catalog and prices
  catalogNameTaken: 'catalogNameTaken',
  catalogNameInvalid: 'catalogNameInvalid',
  priceInvalid: 'priceInvalid',
  priceDatePast: 'priceDatePast',
  priceLocked: 'priceLocked',
  switchOffFirst: 'switchOffFirst',
  unpaidNeedsPrice: 'unpaidNeedsPrice',
  someoneRecording: 'someoneRecording',
  imageUnreadable: 'imageUnreadable',
  // Module 4 – oversight
  rangeInvalid: 'rangeInvalid',
};

export class PortalException extends Error {
  constructor(error, detail, info) {
    super(detail ?? error);
    this.info = info;
    this.error = error;
    this.detail = detail;
  }
}

/** Ken's password rule: at least 12 characters, 1 capital, 1 special. */
export const PasswordRules = {
  longEnough: (p) => p.length >= 12,
  hasUpper: (p) => /[A-Z]/.test(p),
  hasSpecial: (p) => /[^A-Za-z0-9]/.test(p),
  ok: (p) => PasswordRules.longEnough(p) && PasswordRules.hasUpper(p) && PasswordRules.hasSpecial(p),
};

/**
 * Maximum characters per kind of text box (Ken, 2026-12-17), at or below the
 * database limits (full name 100, address 300, GCash 20).
 */
export const FieldLimits = {
  name: 60,
  email: 50,
  mobile: 13, // 0917 123 4567
  gcash: 13,
  address: 100,
  password: 64,
  reason: 200,
  search: 60,
  // Module 3: style / operation names (the database allows 2–60) and a
  // price typed as text, e.g. "1,250.50".
  catalogName: 60,
  price: 9,
};

/** An error of the sign-in with its details: { error, left } or { error, until }. */
export const errorInfo = (e) => (e?.info ? { error: e.error, ...e.info } : e.error);

export const emailPattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** Philippine mobile number (Ken, 2026-12-23): 11 digits, "0917 123 4567". */
export const phonePattern = /^09\d{2} \d{3} \d{4}$/;

/** Puts the spaces in while typing; "+63 917…" and "917…" become "0917…". */
export function formatPhMobile(text) {
  let d = (text ?? '').replace(/\D/g, '');
  if (d.startsWith('63')) d = `0${d.slice(2)}`;
  if (d.startsWith('9')) d = `0${d}`;
  d = d.slice(0, 11);
  return [d.slice(0, 4), d.slice(4, 7), d.slice(7)].filter(Boolean).join(' ');
}

/** A saved number for the form: spaced when it is a real PH mobile number. */
export function showPhMobile(saved) {
  const spaced = formatPhMobile(saved);
  const digits = (saved ?? '').replace(/\D/g, '').length;
  return phonePattern.test(spaced) && digits <= 12 ? spaced : (saved ?? '');
}

/** Collapse repeated spaces and trim (names are also usernames). */
export const tidyName = (s) => s.trim().replace(/\s+/g, ' ');

const DAY = 24 * 60 * 60 * 1000;

/** `waiting` = has a payment request that is not paid yet: the role is locked. */
export function accountFromRow(j, waiting = false) {
  return {
    id: j.id,
    fullName: j.full_name,
    email: j.email,
    role: j.role,
    workerType: j.worker_type ?? null,
    jobRoleId: j.job_role_id ?? null,
    jobRoleName: j.job_roles?.name ?? null,
    mobileNo: j.mobile_no ?? null,
    address: j.address ?? null,
    paymentMethod: j.payment_pref === 'gcash' ? Payment.gcash : Payment.cash,
    gcashNo: j.gcash_no ?? null,
    isActive: j.is_active ?? true,
    lastSeenAt: j.last_seen_at ? new Date(j.last_seen_at) : null,
    requestWaiting: waiting,
  };
}

/**
 * Ken's rule: accounts not used for 15 days are logged out by the app and
 * flagged in the portal (not the Super Admin, who uses the portal).
 */
export function isFlagged(account, now) {
  return (
    account.role !== Role.superAdmin &&
    account.isActive &&
    account.lastSeenAt != null &&
    now - account.lastSeenAt > 15 * DAY
  );
}

export function daysSince(date, now) {
  return Math.floor((now - date) / DAY);
}

export function requestFromRow(j) {
  return {
    id: j.id,
    fullName: j.full_name,
    email: j.email,
    mobileNo: j.mobile_no,
    address: j.address,
    workerType: j.worker_type === 'outside' ? WorkerType.outside : WorkerType.inside,
    jobRoleName: j.job_roles?.name ?? '',
    declined: j.status === 'declined',
    declineReason: j.decline_reason ?? null,
    createdAt: new Date(j.created_at),
  };
}

/** Result of approve / create: whether the "account ready" email went out. */
export function createdFrom(j) {
  return { emailSent: j?.email_sent === true };
}

// ------------------------------------------------------------ Module 3: catalog

/** The highest price the database accepts for one piece. */
export const MAX_PRICE = 99999.99;

/**
 * Reads a price typed by the Super Admin: "1.08", "₱6", "1,250.50".
 * Returns a number with at most 2 decimals, or null when it is not a valid
 * price (empty, 0, negative, more than 2 decimals, above MAX_PRICE).
 */
export function parsePrice(text) {
  const clean = String(text ?? '').replace(/[₱,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const n = Number(clean);
  return n > 0 && n <= MAX_PRICE ? n : null;
}

/** ₱1.08 / ₱1,250.00 (always 2 decimals, like the app). */
/** "Maria Clara Reyes" → "MR" (round avatars). */
export function initials(name) {
  const words = name.trim().split(/\s+/);
  const last = words.length > 1 ? words.at(-1)[0] : '';
  return ((words[0]?.[0] ?? '') + last).toUpperCase();
}

export const peso = (n) =>
  `₱${Number(n).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** A–Z by name, ignoring capitals (Ken, M3-17 note: no manual order). */
export const sortAZ = (items) =>
  [...items].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));

/** catalog_admin_snapshot() → the shape the Catalog page uses (A–Z). */
export function catalogFromJson(j) {
  const today = String(j?.today ?? '');
  const jobRoles = (j?.job_roles ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    getsAll: r.gets_all === true,
  }));
  const styles = sortAZ(j?.styles ?? []).map((s) => ({
    id: s.id,
    name: s.name,
    active: s.active !== false,
    image: s.image ?? null,
    operations: sortAZ(s.operations ?? []).map((o) => {
      const rates = (o.rates ?? []).map((r) => ({
        id: r.id,
        rate: Number(r.rate),
        from: String(r.from),
        setAt: r.set_at ? new Date(r.set_at) : null,
        setBy: r.set_by ?? null,
      }));
      // Planned = starts after today; the soonest one is "next".
      const planned = rates.filter((r) => r.from > today).sort((a, b) => (a.from < b.from ? -1 : 1));
      return {
        id: o.id,
        name: o.name,
        sequence: o.sequence,
        active: o.active !== false,
        image: o.image ?? null,
        jobRoleIds: o.job_role_ids ?? [],
        rate: o.rate == null ? null : Number(o.rate),
        lines: Number(o.lines ?? 0),
        rates,
        planned,
        next: planned[0] ?? null,
      };
    }),
  }));
  return { today, jobRoles, styles };
}

/** Counts for a style (or the whole catalog): on, rate pending, planned. */
export function catalogCounts(operations) {
  const on = operations.filter((o) => o.active);
  return {
    operations: on.length,
    pending: on.filter((o) => o.rate == null).length,
    planned: on.filter((o) => o.next).length,
  };
}

/** The database calls everybody who was deleted this (sa_delete_account). */
const DELETED = 'Deleted person';

/** The same data with that name in the language of the portal. */
export function nameDeleted(value, t) {
  const word = t('deletedPerson');
  if (word === DELETED) return value;
  const walk = (v) => {
    if (v === DELETED) return word;
    if (Array.isArray(v)) return v.map(walk);
    if (v && Object.getPrototypeOf(v) === Object.prototype)
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value);
}
