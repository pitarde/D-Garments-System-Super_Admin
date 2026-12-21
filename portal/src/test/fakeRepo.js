import { PortalError, PortalException, Role, catalogFromJson } from '../lib/models.js';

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
    deleteHasHistory: true,
    resetEmailSent: true,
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
      return { password: 'Temp-Pass2345', emailSent: true };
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
      return { password: 'Temp-Pass2345', emailSent: true };
    },
    resetPassword: async (id) => {
      repo.calls.push(['resetPassword', id]);
      return { password: 'New-Pass6789?', emailSent: repo.resetEmailSent };
    },
    updateAccount: async (id, input) => repo.calls.push(['update', id, input]),
    setActive: async (id, active) => repo.calls.push(['setActive', id, active]),
    deleteAccount: async (id) => {
      if (repo.deleteHasHistory) throw new PortalException(PortalError.hasHistory);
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
          id: st.id, name: st.name, active: st.active,
          operations: [...st.operations].sort((a, b) => a.sequence - b.sequence).map((o) => ({
            id: o.id, name: o.name, sequence: o.sequence, active: o.active, job_role_ids: o.jobRoleIds,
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
    ...overrides,
  };
  return repo;
}

export const called = (repo, name) => repo.calls.filter((c) => c[0] === name);
