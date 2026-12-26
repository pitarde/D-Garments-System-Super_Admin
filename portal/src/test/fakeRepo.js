import { PortalError, PortalException, Role, catalogFromJson } from '../lib/models.js';
import { auditFromJson, unpaidFromJson, warningsFromJson, workPayFromJson } from '../lib/oversight.js';
import { analyticsFromJson, archivesFromJson, reportFromJson, stylesFromJson } from '../lib/insights.js';

export const NOW = new Date(2026, 11, 20, 9);
const daysAgo = (n) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);

/** Stand-in for Supabase (same methods as createSupabaseRepository). */
export function createFakeRepo(overrides = {}) {
  const ken = {
    id: 'k', fullName: 'Ken Pitarde', email: 'ken@example.com', role: Role.superAdmin,
    workerType: null, jobRoleId: null, jobRoleName: null, mobileNo: null, address: null,
    paymentMethod: 'cash', gcashNo: null, isActive: true, lastSeenAt: null,
  };
  const repo = {
    session: false,
    calls: [],
    approvedName: null,
    takenNames: new Set(['ken pitarde']),
    deleteRefused: PortalError.unpaidOutput,
    emailSent: true,
    me: async () => repo.meAccount,
    meAccount: ken,
    people: [
      ken,
      { ...ken, id: 'm', fullName: 'Maria Reyes', email: 'maria@gmail.com', role: Role.employee,
        workerType: 'inside', jobRoleId: 'r1', jobRoleName: 'Sewer', lastSeenAt: daysAgo(1) },
      { ...ken, id: 'j', fullName: 'Joel Lim', email: 'joel@gmail.com', role: Role.employee,
        workerType: 'outside', jobRoleId: 'r2', jobRoleName: 'Trimmer/Folder', lastSeenAt: daysAgo(20) },
      { ...ken, id: 'd', fullName: 'Dina', email: 'dina@gmail.com', role: Role.admin, isActive: false },
    ],
    reqs: [
      { id: 'q1', fullName: 'Ana Santos', email: 'ana@gmail.com', mobileNo: '0917 000 0000',
        address: 'Sample address', workerType: 'inside', jobRoleName: 'Sewer', declined: false,
        declineReason: null, createdAt: NOW },
      { id: 'q2', fullName: 'Ben Cruz', email: 'ben@gmail.com', mobileNo: '0917 000 0001',
        address: 'Sample address', workerType: 'outside', jobRoleName: 'Trimmer/Folder', declined: true,
        declineReason: 'Wrong job role', createdAt: NOW },
    ],
    hasSession: async () => repo.session,
    onPasswordRecovery: () => () => {},
    signIn: async (email, password) => {
      repo.calls.push(['signIn', email]);
      if (password !== 'Correct-Password1!') throw new PortalException(PortalError.wrongLogin);
      repo.session = true;
    },
    // The code of the authenticator app: tests set repo.code.
    code: { needed: false, enrolled: true },
    codeState: async () => repo.code,
    startCode: async () => ({ factorId: 'f1', qr: 'data:image/svg+xml;utf8,<svg/>', secret: 'ABCD1234' }),
    enterCode: async (code, factorId) => {
      repo.calls.push(['enterCode', code, factorId]);
      if (code !== '123456') throw new PortalException(PortalError.wrongCode);
      repo.code = { needed: false, enrolled: true };
    },
    signOut: async () => {
      repo.session = false;
      repo.calls.push(['signOut']);
    },
    sendPasswordReset: async (email) => repo.calls.push(['reset', email]),
    setNewPassword: async (password) => {
      repo.calls.push(['newPassword', password]);
      repo.session = true;
    },
    requests: async () => repo.reqs,
    approve: async (id, fullName) => {
      if (repo.takenNames.has(fullName.toLowerCase())) throw new PortalException(PortalError.nameTaken);
      repo.calls.push(['approve', id, fullName]);
      repo.approvedName = fullName;
      return { emailSent: repo.emailSent };
    },
    decline: async (id, reason) => repo.calls.push(['decline', id, reason]),
    deleteRequest: async (id) => repo.calls.push(['deleteRequest', id]),
    accounts: async () => repo.people,
    jobRoles: async () => [
      { id: 'r1', name: 'Sewer' },
      { id: 'r2', name: 'Trimmer/Folder' },
    ],
    createAccount: async (input) => {
      repo.calls.push(['create', input]);
      return { emailSent: repo.emailSent };
    },
    updateAccount: async (id, input) => repo.calls.push(['update', id, input]),
    setActive: async (id, active) => repo.calls.push(['setActive', id, active]),
    deleteAccount: async (id) => {
      if (repo.deleteRefused) throw new PortalException(repo.deleteRefused);
      repo.calls.push(['delete', id]);
    },
    // ------------------------------------------------ Module 3 (catalog)
    today: '2026-12-20',
    roles: [
      { id: 'r0', name: 'All Around', getsAll: true },
      { id: 'r1', name: 'Sewer', getsAll: false },
      { id: 'r2', name: 'Trimmer/Folder', getsAll: false },
    ],
    styles: [
      {
        id: 's1', name: 'Polo Straight', active: true,
        operations: [
          { id: 'o1', name: 'Collar Prep to Body', sequence: 1, active: true, jobRoleIds: ['r0', 'r1'], lines: 5,
            rates: [{ id: 'p1', rate: 6, from: '2026-12-01', setAt: null, setBy: null }] },
          { id: 'o2', name: 'Pocket', sequence: 2, active: true, jobRoleIds: ['r0', 'r1'], lines: 0,
            rates: [{ id: 'p2', rate: 1, from: '2026-12-01', setAt: null, setBy: null }] },
          { id: 'o3', name: 'Trim', sequence: 3, active: true, jobRoleIds: ['r0', 'r2'], lines: 0,
            rates: [{ id: 'p3', rate: 0.83, from: '2026-12-01', setAt: null, setBy: null }] },
        ],
      },
      {
        id: 's2', name: 'Polo Jack', active: true,
        operations: [
          { id: 'o4', name: 'Hemming', sequence: 1, active: true, jobRoleIds: ['r0', 'r1'], lines: 3, rates: [] },
        ],
      },
      { id: 's3', name: 'Old Blouse', active: false, operations: [] },
    ],
    nextId: 100,
    catalog: async () => {
      const t = repo.today;
      const rateOn = (o) => o.rates.filter((r) => r.from <= t).sort((a, b) => (a.from < b.from ? 1 : -1))[0]?.rate ?? null;
      return catalogFromJson({
        today: t,
        job_roles: repo.roles.map((r) => ({ id: r.id, name: r.name, gets_all: r.getsAll })),
        styles: repo.styles.map((st) => ({
          id: st.id, name: st.name, active: st.active, image: st.image,
          operations: [...st.operations].sort((a, b) => a.sequence - b.sequence).map((o) => ({
            id: o.id, name: o.name, sequence: o.sequence, active: o.active, image: o.image, job_role_ids: o.jobRoleIds,
            lines: o.lines, rate: rateOn(o),
            rates: [...o.rates].sort((a, b) => (a.from < b.from ? 1 : -1))
              .map((r) => ({ id: r.id, rate: r.rate, from: r.from, set_at: null, set_by: r.setBy })),
          })),
        })),
      });
    },
    saveStyle: async (id, name) => {
      const clean = name.trim().replace(/\s+/g, ' ');
      if (clean.length < 2) throw new PortalException(PortalError.catalogNameInvalid);
      if (repo.styles.some((st) => st.id !== id && st.name.toLowerCase() === clean.toLowerCase())) {
        throw new PortalException(PortalError.catalogNameTaken);
      }
      repo.calls.push(['saveStyle', id, clean]);
      if (id) repo.styles.find((st) => st.id === id).name = clean;
      else repo.styles.push({ id: `s${repo.nextId++}`, name: clean, active: true, operations: [] });
    },
    setStyleActive: async (id, active) => {
      repo.calls.push(['setStyleActive', id, active]);
      repo.styles.find((st) => st.id === id).active = active;
    },
    /** Images: path -> Blob. */
    files: {},
    image: async (path) => {
      if (!repo.files[path]) throw new PortalException(PortalError.noInternet);
      return repo.files[path];
    },
    setImage: async (kind, id, blob) => {
      repo.calls.push(['setImage', kind, id, blob]);
      const item = kind === 'style'
        ? repo.styles.find((st) => st.id === id)
        : repo.styles.flatMap((st) => st.operations).find((o) => o.id === id);
      item.image = blob ? `${id}/${repo.nextId++}.jpg` : null;
      if (blob) repo.files[item.image] = blob;
    },
    removeImages: async (paths) => repo.calls.push(['removeImages', paths]),
    deleteStyle: async (id) => {
      repo.calls.push(['deleteStyle', id]);
      repo.styles = repo.styles.filter((st) => st.id !== id);
    },
    deleteOperation: async (id) => {
      repo.calls.push(['deleteOperation', id]);
      for (const st of repo.styles) st.operations = st.operations.filter((o) => o.id !== id);
    },
    saveOperation: async (id, styleId, name, jobRoleIds) => {
      const clean = name.trim().replace(/\s+/g, ' ');
      const st = id ? repo.styles.find((x) => x.operations.some((o) => o.id === id)) : repo.styles.find((x) => x.id === styleId);
      if (st.operations.some((o) => o.id !== id && o.name.toLowerCase() === clean.toLowerCase())) {
        throw new PortalException(PortalError.catalogNameTaken);
      }
      const roles = [...new Set([...repo.roles.filter((r) => r.getsAll).map((r) => r.id), ...jobRoleIds])];
      repo.calls.push(['saveOperation', id, styleId, clean, roles]);
      if (id) {
        Object.assign(st.operations.find((o) => o.id === id), { name: clean, jobRoleIds: roles });
        return id;
      }
      const newId = `o${repo.nextId++}`;
      st.operations.push({ id: newId, name: clean, sequence: st.operations.length + 1,
        active: true, jobRoleIds: roles, lines: 0, rates: [] });
      return newId;
    },
    setOperationActive: async (id, active) => {
      repo.calls.push(['setOperationActive', id, active]);
      repo.styles.flatMap((st) => st.operations).find((o) => o.id === id).active = active;
    },
    setPrice: async (operationId, rate, from) => {
      if (from < repo.today) throw new PortalException(PortalError.priceDatePast);
      const o = repo.styles.flatMap((st) => st.operations).find((x) => x.id === operationId);
      // First price: also covers the work recorded before (pretend 2026-12-10).
      const start = o.rates.length === 0 && o.lines > 0 ? '2026-12-10' : from;
      o.rates = o.rates.filter((r) => r.from !== start);
      o.rates.push({ id: `p${repo.nextId++}`, rate, from: start, setAt: null, setBy: 'Ken Pitarde' });
      repo.calls.push(['setPrice', operationId, rate, start]);
      return start;
    },
    cancelPrice: async (rateId) => {
      repo.calls.push(['cancelPrice', rateId]);
      for (const o of repo.styles.flatMap((st) => st.operations)) o.rates = o.rates.filter((r) => r.id !== rateId);
    },
    // ------------------------------------------------ Module 4 (oversight)
    // NOW = Sun 2026-12-20 9:00; week Mon 14 – Sun 20.
    liveListeners: [],
    listen: (cb) => {
      repo.liveListeners.push(cb);
      return () => {
        repo.liveListeners = repo.liveListeners.filter((x) => x !== cb);
      };
    },
    /** Tests: pretend the server sent a change (real time). */
    pushLive: () => repo.liveListeners.forEach((cb) => cb()),
    wpEmployees: [
      { id: 'm', name: 'Maria Reyes', worker_type: 'inside', job_role: 'Sewer', active: true },
      { id: 'j', name: 'Joel Lim', worker_type: 'outside', job_role: 'Trimmer/Folder', active: true },
    ],
    wpDays: [
      { id: 'd1', employee_id: 'm', work_date: '2026-12-19', session_no: 1, status: 'awaiting',
        time_in: '2026-12-19T00:05:00Z', time_out: '2026-12-19T09:00:00Z', request_id: 'q1',
        saved_offline: true, auto_timed_out: false,
        lines: [
          { id: 'l1', style: 'Polo Straight', operation: 'Pocket', pieces: 30, rate: 1, original_pieces: 32 },
          { id: 'l2', style: 'Polo Jack', operation: 'Hemming', pieces: 10, rate: null },
        ] },
      { id: 'd2', employee_id: 'j', work_date: '2026-12-18', session_no: 1, status: 'recorded',
        time_in: '2026-12-18T01:00:00Z', time_out: '2026-12-18T16:00:00Z', request_id: null,
        saved_offline: false, auto_timed_out: true,
        zero_reason: 'Forgot to time out (auto time out at 12:00 AM)', lines: [] },
      { id: 'd3', employee_id: 'm', work_date: '2026-12-15', session_no: 1, status: 'paid',
        time_in: '2026-12-15T00:00:00Z', time_out: '2026-12-15T09:00:00Z', request_id: 'q2',
        saved_offline: false, auto_timed_out: false,
        lines: [{ id: 'l3', style: 'Polo Straight', operation: 'Collar Prep to Body', pieces: 10, rate: 6 }] },
    ],
    wpRequests: [
      { id: 'q1', employee_id: 'm', requested_at: '2026-12-15T09:30:00Z', status: 'awaiting',
        reviewer: 'Dina', total: 30, unpriced: 1, day_ids: ['d1'] },
      { id: 'q2', employee_id: 'm', requested_at: '2026-12-15T10:00:00Z', status: 'paid',
        reviewer: 'Dina', paid_at: '2026-12-16T02:00:00Z', method: 'gcash', note: 'ref 12',
        paid_amount: 62, previous_amount: 60, adjusted_by: 'Dina', adjusted_at: '2026-12-17T02:00:00Z',
        total: 62, unpriced: 0, day_ids: ['d3'] },
    ],
    workPay: async (from, to) => {
      repo.calls.push(['workPay', from, to]);
      if (from && to && to < from) throw new PortalException(PortalError.rangeInvalid);
      return workPayFromJson({
        today: '2026-12-20', from, to,
        employees: repo.wpEmployees,
        days: repo.wpDays.filter((d) => d.work_date >= from && d.work_date <= to || d.request_id),
        requests: repo.wpRequests,
        warnings: { offline_days: 1, forgot_time_out: 1, waiting_long: 1, rate_pending: 1 },
      });
    },
    // Unpaid output per employee and the nightly copies (Ken, 2026-12-26).
    unpaid: async (id) => {
      repo.calls.push(['unpaid', id]);
      if (repo.broken) throw new PortalException(PortalError.generic);
      return repo.unpaidOf(id);
    },
    unpaidOf: (id) =>
      unpaidFromJson({
        made_at: '2026-12-20T01:00:00Z', name: repo.wpEmployees.find((e) => e.id === id)?.name, method: 'gcash',
        gcash_no: '09171234567', days: repo.wpDays.filter((d) => d.employee_id === id && d.status !== 'paid'),
      }),
    unpaidCopies: async (id) => [{ id: 'c1', savedAt: new Date('2026-12-19T16:10:00Z'), ...repo.unpaidOf(id) }],
    // Red counts (Ken's M4-10): per page, cleared by markSeen.
    badgeCounts: { overview: 0, requests: 2, accounts: 1, catalog: 4, workpay: 3, audit: 5 },
    badges: async () => ({ ...repo.badgeCounts }),
    markSeen: async (page) => {
      repo.calls.push(['markSeen', page]);
      repo.badgeCounts[page] = 0;
    },
    overviewWarnings: async () =>
      warningsFromJson({ offline_days: 1, forgot_time_out: 1, waiting_long: 1, rate_pending: 1,
        from: '2026-12-14', to: '2026-12-20' }),
    auditItems: [
      { id: 'a1', at: '2026-12-19T03:00:00Z', kind: 'output', action: 'edited', actor: 'Dina',
        actor_role: 'admin', subject: 'Maria Reyes', work_date: '2026-12-19',
        old: { label: 'Polo Straight · Pocket', pieces: 32 }, new: { label: 'Polo Straight · Pocket', pieces: 30 }, changes: {} },
      { id: 'a2', at: '2026-12-18T03:00:00Z', kind: 'price', table: 'operation_rates', action: 'insert',
        actor: 'Ken Pitarde', actor_role: 'super_admin', subject: 'Polo Straight · Pocket',
        changes: { rate: { old: null, new: 1.25 }, effective_from: { old: null, new: '2026-12-18' } } },
      { id: 'a3', at: '2026-12-17T02:00:00Z', kind: 'payment', table: 'payment_requests', action: 'update',
        actor: 'Dina', actor_role: 'admin', subject: 'Maria Reyes',
        changes: { paid_amount: { old: 60, new: 62 }, previous_amount: { old: null, new: 60 } } },
      { id: 'a4', at: '2026-12-16T02:00:00Z', kind: 'account', table: 'profiles', action: 'update',
        actor: 'Ken Pitarde', actor_role: 'super_admin', subject: 'Joel Lim',
        changes: { job_role_id: { old: 'r1', new: 'r2' }, sequence: { old: 1, new: 2 } } },
      { id: 'a5', at: '2026-12-15T02:00:00Z', kind: 'catalog', table: 'operations', action: 'update',
        actor: 'Ken Pitarde', actor_role: 'super_admin', subject: 'Polo Straight · Trim',
        changes: { sequence: { old: 3, new: 4 } } },
    ],
    auditFeed: async (from, to) => {
      repo.calls.push(['auditFeed', from, to]);
      return auditFromJson({ from, to, items: repo.auditItems });
    },
    // ------------------------------------ Modules 5 and 6 (analytics, reports)
    analyticsJson: {
      today: '2026-12-20', from: '2026-12-14', to: '2026-12-20',
      now: { pieces: 300, amount: 240, worker_days: 6, workers: 2, zero_days: 1, unpriced: 1 },
      previous: { from: '2026-12-07', to: '2026-12-13', pieces: 250, amount: 200, worker_days: 4, workers: 2 },
      series: ['14', '15', '16', '17', '18', '19', '20'].map((d, i) => ({
        date: `2026-12-${d}`, pieces: 40 + i, amount: i === 6 ? 0 : 40 })),
      employees: [
        { id: 'm', name: 'Maria Reyes', job_role: 'Sewer', days: 4, zero_days: 0, pieces: 200, amount: 160,
          unpriced: 0, per_day: 40, usual: 50, change_pct: -20, low: true },
        { id: 'j', name: 'Joel Lim', job_role: 'Trimmer/Folder', days: 2, zero_days: 1, pieces: 100, amount: 80,
          unpriced: 1, per_day: 40, usual: 38, change_pct: null, low: null },
      ],
      operations: [
        { id: 'o1', style: 'Polo Straight', operation: 'Pocket', pieces: 200, amount: 200, workers: 1, unpriced: 0, previous: 150 },
        { id: 'o3', style: 'Polo Straight', operation: 'Trim', pieces: 60, amount: 40, workers: 1, unpriced: 0, previous: 100, behind: true },
        { id: 'o4', style: 'Polo Jack', operation: 'Hemming', pieces: 40, amount: 0, workers: 1, unpriced: 1, previous: 0 },
      ],
      forecast: { enough: true, weeks: 2, from: '2026-12-21', to: '2026-12-27', pieces: 260, amount: 210,
        history: [{ from: '2026-11-30', pieces: 270, amount: 220 }, { from: '2026-12-07', pieces: 250, amount: 200 }] },
      suggestions: [
        { code: 'price_missing', style: 'Polo Jack', operation: 'Hemming', count: 1 },
        { code: 'low_output', name: 'Maria Reyes', percent: 20, zero_days: 0 },
        { code: 'operation_behind', style: 'Polo Straight', operation: 'Trim', pieces: 60, middle: 130 },
      ],
      unpaid_now: 90, paid: 62,
      oversight: { auto_time_outs: 1, zero_days: 1, corrections: 3, requests_paid: 1, days_to_pay: 0.7, adjusted: 1 },
    },
    analytics: async (from, to) => {
      repo.calls.push(['analytics', from, to]);
      return analyticsFromJson({ ...repo.analyticsJson, from, to });
    },
    styleRows: [
      { style: 'Blouse', pieces: 0, amount: 0, workers: 0, unpriced: 0, idle: ['Hem', 'Sew Collar'] },
      { style: 'Polo Jack', pieces: 40, amount: 0, workers: 1, unpriced: 1, idle: [] },
      { style: 'Polo Straight', pieces: 260, amount: 240, workers: 2, unpriced: 0, idle: ['Collar Prep to Body'] },
    ],
    styleTotals: async (from, to) => {
      repo.calls.push(['styleTotals', from, to]);
      return stylesFromJson(repo.styleRows);
    },
    reportJson: {
      made_at: '2026-12-20T01:00:00Z',
      summary: { workers: 2, worker_days: 3, pieces: 140, amount: 70, unpriced: 1, paid: 62, payments: 1 },
      employees: [{ name: 'Maria Reyes', job_role: 'Sewer', worker_type: 'inside', days: 2, pieces: 40, amount: 70, unpriced: 1, paid: 62 }],
      operations: [
        { style: 'Polo Straight', operation: 'Pocket', pieces: 30, amount: 30, workers: 1, unpriced: 0 },
        { style: 'Polo Jack', operation: 'Hemming', pieces: 10, amount: 0, workers: 1, unpriced: 1 },
      ],
      lines: [
        { date: '2026-12-19', employee: 'Maria Reyes', style: 'Polo Straight', operation: 'Pocket', pieces: 30, rate: 1, amount: 30, status: 'awaiting' },
        { date: '2026-12-19', employee: 'Maria Reyes', style: 'Polo Jack', operation: 'Hemming', pieces: 10, rate: null, amount: null, status: 'awaiting' },
      ],
      days: [{ date: '2026-12-18', employee: 'Joel Peña', time_in: '2026-12-18T01:00:00Z', time_out: '2026-12-18T16:00:00Z',
        status: 'recorded', auto_timed_out: true, zero_reason: 'Forgot to time out (auto time out at 12:00 AM)' }],
      payments: [{ employee: 'Maria Reyes', requested_at: '2026-12-15T10:00:00Z', paid_at: '2026-12-16T02:00:00Z',
        amount: 62, method: 'gcash', note: 'ref 12', reviewer: 'Dina', previous_amount: 60, adjusted_by: 'Dina' }],
    },
    report: async (from, to) => {
      repo.calls.push(['report', from, to]);
      return reportFromJson({ ...repo.reportJson, from, to });
    },
    archives: async () =>
      archivesFromJson({ next_from: '2026-12-14', next_to: '2027-01-03', archives: [
        { id: 'ar1', from: '2026-11-23', to: '2026-12-13', created_at: '2026-12-13T16:20:00Z',
          summary: { pieces: 900, amount: 810.5, paid: 700 } }] }),
    backup: async () => {
      repo.calls.push(['backup']);
      return { app: 'd-garments', version: 1, tables: {} };
    },
    archive: async (id) => {
      repo.calls.push(['archive', id]);
      return reportFromJson({ ...repo.reportJson, from: '2026-11-23', to: '2026-12-13' });
    },
    ...overrides,
  };
  return repo;
}

export const called = (repo, name) => repo.calls.filter((c) => c[0] === name);
