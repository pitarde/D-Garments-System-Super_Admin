import { PortalError, PortalException, Role } from '../lib/models.js';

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
    ...overrides,
  };
  return repo;
}

export const called = (repo, name) => repo.calls.filter((c) => c[0] === name);
