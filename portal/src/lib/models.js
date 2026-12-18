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
  hasHistory: 'hasHistory',
  serverFunction: 'serverFunction',
  resetLinkInvalid: 'resetLinkInvalid',
  nameTaken: 'nameTaken',
};

export class PortalException extends Error {
  constructor(error, detail) {
    super(detail ?? error);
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
  mobile: 20,
  gcash: 20,
  address: 200,
  password: 64,
  reason: 200,
  search: 60,
};

export const emailPattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const phonePattern = /^\+?[0-9 ()-]{7,20}$/;

/** Collapse repeated spaces and trim (names are also usernames). */
export const tidyName = (s) => s.trim().replace(/\s+/g, ' ');

const DAY = 24 * 60 * 60 * 1000;

export function accountFromRow(j) {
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

/** Result of approve / create / "Generate password": shown once. */
export function passwordResultFrom(j) {
  return { password: String(j?.password ?? ''), emailSent: j?.email_sent === true };
}
