import {
  PortalError,
  PortalException,
  Role,
  Payment,
  accountFromRow,
  requestFromRow,
  createdFrom,
  catalogFromJson,
} from './models.js';
import { auditFromJson, unpaidFromJson, warningsFromJson, workPayFromJson } from './oversight.js';
import { analyticsFromJson, archivesFromJson, reportFromJson, stylesFromJson } from './insights.js';

/** Tables whose changes the portal shows live (Ken, Module 4: real time). */
export const liveTables = [
  'profiles',
  'registration_requests',
  'work_days',
  'output_lines',
  'output_changes',
  'payment_requests',
  'garments',
  'operations',
  'operation_rates',
  'job_role_operations',
  'seen_marks', // the counts follow on every device of the Super Admin
];

/**
 * Turns Supabase / network errors into errors the screens can explain.
 */
export function mapPortalError(e) {
  if (e instanceof PortalException) return e;
  const text = String(e?.message ?? e);
  const name = e?.name ?? '';
  if (
    name === 'AuthRetryableFetchError' ||
    name === 'FunctionsFetchError' ||
    /Failed to fetch|NetworkError|Load failed/i.test(text)
  ) {
    return new PortalException(PortalError.noInternet);
  }
  if (e?.code === 'invalid_credentials' || /Invalid login/i.test(text)) {
    return new PortalException(PortalError.wrongLogin);
  }
  if (text.includes('REQUEST_WAITING')) return new PortalException(PortalError.requestWaiting);
  if (text.includes('UNPAID_OUTPUT')) return new PortalException(PortalError.unpaidOutput);
  if (text.includes('LAST_ADMIN')) return new PortalException(PortalError.lastAdmin);
  // Module 3 (catalog functions sa_*).
  if (text.includes('NAME_TAKEN')) return new PortalException(PortalError.catalogNameTaken);
  if (text.includes('NAME_INVALID')) return new PortalException(PortalError.catalogNameInvalid);
  if (text.includes('PRICE_INVALID')) return new PortalException(PortalError.priceInvalid);
  if (text.includes('PRICE_DATE_PAST')) return new PortalException(PortalError.priceDatePast);
  if (text.includes('PRICE_LOCKED')) return new PortalException(PortalError.priceLocked);
  if (text.includes('SWITCH_OFF_FIRST')) return new PortalException(PortalError.switchOffFirst);
  if (text.includes('SOMEONE_RECORDING')) return new PortalException(PortalError.someoneRecording);
  if (text.includes('UNPAID_NEEDS_PRICE')) return new PortalException(PortalError.unpaidNeedsPrice);
  if (text.includes('NOT_SUPER_ADMIN')) return new PortalException(PortalError.notSuperAdmin);
  if (text.includes('RANGE_INVALID')) return new PortalException(PortalError.rangeInvalid);
  if (text.includes('ALREADY_REGISTERED')) return new PortalException(PortalError.alreadyRegistered);
  if (text.includes('23505') || e?.code === '23505') return new PortalException(PortalError.duplicate);
  return new PortalException(PortalError.generic, text);
}

/** Throws the mapped error when a Supabase call returned { error }. */
function check({ data, error }) {
  if (error) throw mapPortalError(error);
  return data;
}

const IMAGES = 'catalog-images';

const functionErrors = {
  ALREADY_REGISTERED: PortalError.alreadyRegistered,
  DUPLICATE: PortalError.duplicate,
  NAME_TAKEN: PortalError.nameTaken,
};

/**
 * Everything the portal reads and changes. This version talks to Supabase;
 * tests use a fake with the same methods.
 * @param {import('@supabase/supabase-js').SupabaseClient} db
 */
export function createSupabaseRepository(db) {
  const run = async (body) => {
    try {
      return await body();
    } catch (e) {
      throw mapPortalError(e);
    }
  };

  /** The server function that holds the secret key (Super Admin only). */
  async function admin(body) {
    const { data, error } = await db.functions.invoke('admin-accounts', { body });
    if (!error) return data;
    if (error.name === 'FunctionsFetchError') throw new PortalException(PortalError.noInternet);
    const details = await Promise.resolve(error.context?.json?.()).catch(() => null);
    const code = details?.code;
    if (!code) throw new PortalException(PortalError.serverFunction);
    throw new PortalException(functionErrors[code] ?? PortalError.generic, details?.message);
  }

  const inputRow = (i) => ({
    full_name: i.fullName,
    email: i.email,
    role: i.role,
    worker_type: i.role === Role.employee ? i.workerType : null,
    job_role_id: i.role === Role.employee ? i.jobRoleId : null,
    mobile_no: i.mobileNo || null,
    address: i.address || null,
    payment_pref: i.paymentMethod,
    gcash_no: i.paymentMethod === Payment.gcash ? i.gcashNo : null,
  });

  return {
    // ---------------------------------------------------------------- sign-in
    async hasSession() {
      const { data } = await db.auth.getSession();
      return data.session != null;
    },

    onPasswordRecovery(callback) {
      const { data } = db.auth.onAuthStateChange((event) => {
        if (event === 'PASSWORD_RECOVERY') callback();
      });
      return () => data.subscription.unsubscribe();
    },

    signIn: (email, password) =>
      run(async () => {
        // The server function counts the wrong tries (5, then 15 minutes).
        const { data, error } = await db.functions.invoke('portal-login', { body: { email, password } });
        if (error) {
          if (error.name === 'FunctionsFetchError') throw new PortalException(PortalError.noInternet);
          const d = await Promise.resolve(error.context?.json?.()).catch(() => null);
          if (d?.code === 'WRONG_LOGIN') throw new PortalException(PortalError.wrongLogin, null, { left: d.left });
          if (d?.code === 'LOCKED') throw new PortalException(PortalError.locked, null, { until: d.until });
          if (d?.code === 'NOT_SUPER_ADMIN') throw new PortalException(PortalError.notSuperAdmin);
          throw new PortalException(PortalError.generic, d?.code);
        }
        check(await db.auth.setSession(data));
      }),

    // ------------------------------------------ the code (authenticator app)
    /** { needed, enrolled }: must the code still be typed; is a phone connected. */
    codeState: () =>
      run(async () => {
        const level = check(await db.auth.mfa.getAuthenticatorAssuranceLevel());
        if (level.currentLevel === 'aal2') return { needed: false, enrolled: true };
        const factors = check(await db.auth.mfa.listFactors());
        return { needed: true, enrolled: factors.totp.length > 0 };
      }),

    /** First time: the QR code and the key to connect the phone. */
    startCode: () =>
      run(async () => {
        const factors = check(await db.auth.mfa.listFactors());
        for (const f of factors.all.filter((x) => x.status !== 'verified')) {
          check(await db.auth.mfa.unenroll({ factorId: f.id })); // an unfinished earlier start
        }
        const made = check(
          await db.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Super Admin', issuer: "Dina's Garments" }),
        );
        return { factorId: made.id, qr: made.totp.qr_code, secret: made.totp.secret };
      }),

    enterCode: (code, factorId) =>
      run(async () => {
        const id = factorId ?? check(await db.auth.mfa.listFactors()).totp[0]?.id;
        const { error } = await db.auth.mfa.challengeAndVerify({ factorId: id, code });
        if (error?.code === 'mfa_verification_failed') throw new PortalException(PortalError.wrongCode);
        if (error) throw error;
      }),

    /** Always ends the sign-in in this tab, also without internet. */
    async signOut() {
      const { error } = await db.auth.signOut().catch((e) => ({ error: e }));
      if (error) await db.auth.signOut({ scope: 'local' }).catch(() => {});
      Object.keys(window.sessionStorage)
        .filter((k) => k.startsWith('sb-'))
        .forEach((k) => window.sessionStorage.removeItem(k));
    },

    // `reset=1` lets the portal recognise the link when it opens (S1-07).
    sendPasswordReset: (email) =>
      run(async () =>
        check(
          await db.auth.resetPasswordForEmail(email, {
            redirectTo: `${window.location.origin}/?reset=1`,
          }),
        ),
      ),

    setNewPassword: (password) => run(async () => check(await db.auth.updateUser({ password }))),

    me: () =>
      run(async () => {
        const { data: u } = await db.auth.getUser();
        const row = check(
          await db.from('profiles').select('*, job_roles(name)').eq('id', u.user.id).single(),
        );
        return accountFromRow(row);
      }),

    // -------------------------------------------------------- sign-up requests
    requests: () =>
      run(async () => {
        const rows = check(
          await db
            .from('registration_requests')
            .select(
              'id, full_name, email, mobile_no, address, worker_type, status, decline_reason, created_at, job_roles(name)',
            )
            .in('status', ['pending', 'declined'])
            .order('created_at', { ascending: false }),
        );
        return rows.map(requestFromRow);
      }),

    /** fullName = the name approved in the Review window (names are unique). */
    approve: async (requestId, fullName) =>
      createdFrom(
        await admin({ action: 'approve_request', request_id: requestId, full_name: fullName }),
      ),

    decline: (requestId, reason) =>
      run(async () =>
        check(
          await db
            .from('registration_requests')
            .update({ status: 'declined', decline_reason: reason })
            .eq('id', requestId),
        ),
      ),

    deleteRequest: (requestId) =>
      run(async () => check(await db.from('registration_requests').delete().eq('id', requestId))),

    // ---------------------------------------------------------------- accounts
    accounts: () =>
      run(async () => {
        const [people, open] = await Promise.all([
          db.from('profiles').select('*, job_roles(name)').order('full_name'),
          db.from('payment_requests').select('employee_id').eq('status', 'awaiting'),
        ]);
        const waiting = new Set(check(open).map((r) => r.employee_id));
        return check(people).map((row) => accountFromRow(row, waiting.has(row.id)));
      }),

    jobRoles: () =>
      run(async () =>
        check(
          await db.from('job_roles').select('id, name').eq('is_active', true).order('name'),
        ),
      ),

    createAccount: async (input) =>
      createdFrom(await admin({ action: 'create_account', ...inputRow(input) })),

    updateAccount: (id, input) =>
      run(async () => {
        const row = inputRow(input);
        delete row.email; // the Gmail is the sign-in; never changed here
        row.username = input.fullName;
        check(await db.from('profiles').update(row).eq('id', id));
      }),

    setActive: (id, active) =>
      run(async () => check(await db.from('profiles').update({ is_active: active }).eq('id', id))),

    // The database checks (nothing unpaid, not the only Admin) and wipes in one step.
    deleteAccount: (id) => run(async () => check(await db.rpc('sa_delete_account', { p_id: id }))),

    // ------------------------------------------- Module 3: catalog and prices
    // Every change goes through a database function that checks the rules
    // (Super Admin only, names, price limits, start dates).
    catalog: () => run(async () => catalogFromJson(check(await db.rpc('catalog_admin_snapshot')))),

    saveStyle: (id, name) =>
      run(async () => check(await db.rpc('sa_save_style', { p_id: id ?? null, p_name: name }))),

    setStyleActive: (id, active) =>
      run(async () => check(await db.rpc('sa_set_style_active', { p_id: id, p_active: active }))),

    saveOperation: (id, styleId, name, jobRoleIds) =>
      run(async () =>
        check(
          await db.rpc('sa_save_operation', {
            p_id: id ?? null,
            p_style: styleId ?? null,
            p_name: name,
            p_job_roles: jobRoleIds,
          }),
        ),
      ),

    setOperationActive: (id, active) =>
      run(async () => check(await db.rpc('sa_set_operation_active', { p_id: id, p_active: active }))),

    /** Only after switching off; recorded output keeps it (Ken, 2026-12-26). */
    deleteStyle: (id) => run(async () => check(await db.rpc('sa_delete_style', { p_id: id }))),
    deleteOperation: (id) => run(async () => check(await db.rpc('sa_delete_operation', { p_id: id }))),

    // Images of styles and operations: private files, read with the sign-in.
    image: (path) => run(async () => check(await db.storage.from(IMAGES).download(path))),

    /** Saves the image (a JPEG Blob), or removes it (null); the old file goes. */
    setImage: (kind, id, blob) =>
      run(async () => {
        const files = db.storage.from(IMAGES);
        const path = blob ? `${id}/${crypto.randomUUID()}.jpg` : null;
        if (path) check(await files.upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' }));
        let old;
        try {
          old = check(await db.rpc('sa_set_image', { p_kind: kind, p_id: id, p_path: path }));
        } catch (e) {
          if (path) await files.remove([path]).catch(() => {});
          throw e;
        }
        // The change is saved; a file that stays behind harms nobody.
        if (old) await files.remove([old]).catch(() => {});
      }),

    /** After a style or operation was deleted. Never an error for Ken. */
    removeImages: async (paths) => {
      if (paths.length) await db.storage.from(IMAGES).remove(paths).catch(() => {});
    },

    /** Returns the date the price really starts (a first price may start earlier). */
    setPrice: (operationId, rate, from) =>
      run(async () =>
        String(check(await db.rpc('sa_set_price', { p_operation: operationId, p_rate: rate, p_from: from }))),
      ),

    cancelPrice: (rateId) =>
      run(async () => check(await db.rpc('sa_cancel_price', { p_rate_id: rateId }))),

    // ------------------------------------------------ Module 4: oversight
    // Read only (BR-9). Dates are "YYYY-MM-DD" in Manila.
    workPay: (from, to) =>
      run(async () =>
        workPayFromJson(check(await db.rpc('work_pay_snapshot', { p_from: from, p_to: to }))),
      ),

    /** One employee's output that is not paid yet, as it is now. */
    unpaid: (id) => run(async () => unpaidFromJson(check(await db.rpc('sa_unpaid', { p_employee: id })))),
    /** ...and the copies the system saved every night (30 days). */
    unpaidCopies: (id) =>
      run(async () =>
        check(await db.rpc('sa_unpaid_copies', { p_employee: id })).map((c) => ({
          id: c.id,
          savedAt: new Date(c.saved_at),
          ...unpaidFromJson(c.data),
        })),
      ),

    auditFeed: (from, to) =>
      run(async () =>
        auditFromJson(check(await db.rpc('audit_feed', { p_from: from, p_to: to, p_limit: 1000 }))),
      ),

    /** Ken's M4-10 red counts: { page: new things since it was last opened }. */
    badges: () =>
      run(async () => {
        const j = check(await db.rpc('my_badges')) ?? {};
        return Object.fromEntries(Object.entries(j).map(([k, v]) => [k, Number(v) || 0]));
      }),

    /** The page was opened: its count goes back to 0. */
    markSeen: (page) => run(async () => check(await db.rpc('mark_seen', { p_page: page }))),

    overviewWarnings: () =>
      run(async () => warningsFromJson(check(await db.rpc('overview_warnings')))),

    // ------------------------------------- Modules 5 and 6: analytics, reports
    analytics: (from, to) =>
      run(async () => analyticsFromJson(check(await db.rpc('analytics_snapshot', { p_from: from, p_to: to })))),

    /** The styles for Analytics (the same function as Dina's app uses). */
    styleTotals: (from, to) =>
      run(async () => stylesFromJson(check(await db.rpc('style_snapshot', { p_from: from, p_to: to })))),

    report: (from, to) =>
      run(async () => reportFromJson(check(await db.rpc('report_snapshot', { p_from: from, p_to: to })))),

    /** The automatic 3-weekly archives (newest first) and the next dates. */
    archives: () => run(async () => archivesFromJson(check(await db.rpc('archive_list')))),

    /** Every record, for the Download backup button (Super Admin only). */
    backup: () => run(async () => check(await db.rpc('backup_data'))),

    /** One archive's full report, as it was saved. */
    archive: (id) => run(async () => reportFromJson(check(await db.rpc('archive_get', { p_id: id })))),

    /**
     * Calls onChange whenever something the portal shows changes on the
     * server (real time; Supabase checks the Super Admin may read it).
     * Returns a function that stops listening.
     */
    listen(onChange) {
      const channel = db.channel('portal-live');
      for (const table of liveTables) {
        channel.on('postgres_changes', { event: '*', schema: 'public', table }, () => onChange());
      }
      channel.subscribe();
      return () => {
        db.removeChannel(channel);
      };
    },
  };
}
