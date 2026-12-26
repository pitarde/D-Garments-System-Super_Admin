import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App.jsx';
import { PortalError, PortalException, nameDeleted } from '../lib/models.js';
import { parseStartupLink } from '../lib/startupLink.js';
import { NOW, called, createFakeRepo } from './fakeRepo.js';

const noLink = { isPasswordReset: false, linkFailed: false };

function renderPortal({ repo = createFakeRepo(), link = noLink, lang = 'en' } = {}) {
  const user = userEvent.setup();
  render(<App repo={repo} clock={() => NOW} startupLink={link} initialLang={lang} />);
  return { repo, user };
}

async function signedIn(options = {}) {
  const repo = createFakeRepo({ session: true, ...options });
  const r = renderPortal({ repo });
  await screen.findByText('Good day, Ken');
  return r;
}

const openTab = async (user, label) => {
  const [first] = screen.getAllByRole('button', { name: new RegExp(label) });
  await user.click(first);
};

// ------------------------------------------------------------------ sign-in

test('Login: empty fields, wrong password, then the right one opens the portal', async () => {
  const { user } = renderPortal();
  await screen.findByText('Sign in to your portal');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(screen.getByText('Enter your email address.')).toBeInTheDocument();
  expect(screen.getByText('Enter your password.')).toBeInTheDocument();

  await user.type(screen.getByLabelText('Email address'), 'ken@example.com');
  await user.type(screen.getByLabelText('Password'), 'wrong');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByText('Wrong email or password.')).toBeInTheDocument();

  await user.clear(screen.getByLabelText('Password'));
  await user.type(screen.getByLabelText('Password'), 'Correct-Password1!');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByText('Good day, Ken')).toBeInTheDocument();
});

test('Only the Super Admin may use the portal', async () => {
  const repo = createFakeRepo();
  repo.meAccount = { ...repo.people[1] }; // an employee
  const { user } = renderPortal({ repo });
  await user.type(await screen.findByLabelText('Email address'), 'maria@gmail.com');
  await user.type(screen.getByLabelText('Password'), 'Correct-Password1!');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByText('This account is not the Super Admin account.')).toBeInTheDocument();
  expect(called(repo, 'signOut')).toHaveLength(1);
});

test('Show / Hide the password', async () => {
  const { user } = renderPortal();
  const box = await screen.findByLabelText('Password');
  expect(box).toHaveAttribute('type', 'password');
  await user.click(screen.getByRole('button', { name: 'Show' }));
  expect(box).toHaveAttribute('type', 'text');
});

test('Forgot password: neutral message, button says the link was sent, back to sign in', async () => {
  const { repo, user } = renderPortal();
  await user.click(await screen.findByRole('button', { name: 'Forgot password?' }));
  expect(await screen.findByRole('heading', { name: 'Reset your password' })).toBeInTheDocument();
  // The sign-in form slides away first (0.3 s).
  await waitFor(() => expect(document.querySelector('.auth-leave')).toBeNull());
  expect(screen.getByRole('heading', { name: 'Reset your password' })).toHaveFocus();
  await user.type(screen.getByLabelText('Email address'), 'ken@example.com');
  await user.click(screen.getByRole('button', { name: 'Send reset link' }));
  expect(await screen.findByText(/If an eligible account matches this email/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Link request sent' })).toBeDisabled();
  expect(called(repo, 'reset')[0][1]).toBe('ken@example.com');
  await user.click(screen.getByRole('button', { name: /Back to sign in/ }));
  expect(await screen.findByText('Sign in to your portal')).toBeInTheDocument();
});

test('Sign in <-> Forgot password slide: from the right, then back from the left', async () => {
  const { user } = renderPortal();
  await user.type(await screen.findByLabelText('Email address'), 'ken@example.com');
  await user.type(screen.getByLabelText('Password'), 'typed');
  await user.click(await screen.findByRole('button', { name: 'Forgot password?' }));
  const entering = screen.getByRole('heading', { name: 'Reset your password' }).closest('.auth-view');
  expect(entering).toHaveClass('auth-enter', 'from-right');
  // The old form is pushed out the other way, with what was typed still in it.
  const old = document.querySelector('.auth-leave');
  expect(old).toHaveClass('to-left');
  expect(old).toHaveAttribute('inert');
  expect(old.querySelector('input[type="password"]')).toHaveValue('typed');
  expect(screen.getByLabelText('Email address', { selector: '.auth-enter input' })).toHaveValue('ken@example.com');
  await user.click(screen.getByRole('button', { name: /Back to sign in/ }));
  const back = (await screen.findAllByText('Sign in to your portal'))
    .map((el) => el.closest('.auth-view'))
    .find((v) => !v.classList.contains('auth-leave'));
  expect(back).toHaveClass('auth-enter', 'from-left');
});

test('The slide is solid: its styles never fade (Ken, 2026-12-24)', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync('src/styles.css', 'utf8').replace(/\r/g, '');
  for (const name of ['from-right', 'from-left', 'to-left', 'to-right']) {
    const rule = css.match(new RegExp(`@keyframes ${name} \\{[\\s\\S]*?\\n\\}`))[0];
    expect(rule).toMatch(/translateX\(-?100%\)/);
    expect(rule).not.toMatch(/opacity/);
  }
});

test('The compressed styles (online) keep the time of every animation', async () => {
  // Netlify, 2026-12-26: a time without a name became "animation: none".
  const { readFileSync } = await import('node:fs');
  const { transform } = await import('lightningcss');
  const source = readFileSync('src/styles.css');
  const built = transform({ filename: 'styles.css', code: source, minify: true }).code.toString();
  for (const [rule, name] of [
    ['.auth-enter.from-right', 'from-right'],
    ['.auth-enter.from-left', 'from-left'],
    ['.auth-leave.to-left', 'to-left'],
    ['.auth-leave.to-right', 'to-right'],
  ]) {
    const body = built.split(`${rule}{`)[1].split('}')[0];
    expect(body).toContain(name);
    expect(body).toMatch(/\.36s/);
  }
  // Never a time in one place and the name in another.
  expect(source.toString()).not.toMatch(/animation-name:/);
});

test('Opening the reset email link shows "Set a new password"; the rule is enforced', async () => {
  const repo = createFakeRepo({ session: true });
  const { user } = renderPortal({ repo, link: { isPasswordReset: true, linkFailed: false } });
  expect(await screen.findByRole('heading', { name: 'Set a new password' })).toBeInTheDocument();
  await user.type(screen.getByLabelText('New password'), 'short');
  await user.type(screen.getByLabelText('Type the new password again'), 'short');
  await user.click(screen.getByRole('button', { name: 'Save new password' }));
  expect(screen.getByText('The password does not meet all the rules.')).toBeInTheDocument();

  await user.clear(screen.getByLabelText('New password'));
  await user.type(screen.getByLabelText('New password'), 'Strong-Pass#2026');
  await user.clear(screen.getByLabelText('Type the new password again'));
  await user.type(screen.getByLabelText('Type the new password again'), 'Strong-Pass#2026');
  await user.click(screen.getByRole('button', { name: 'Save new password' }));
  expect(await screen.findByText('Good day, Ken')).toBeInTheDocument();
  expect(called(repo, 'newPassword')[0][1]).toBe('Strong-Pass#2026');
});

test('A used or expired reset link explains itself on the sign-in page', async () => {
  renderPortal({ link: { isPasswordReset: true, linkFailed: true } });
  expect(await screen.findByText(/reset link was already used or has expired/)).toBeInTheDocument();
});

test('Reset links are recognised in every form Supabase sends back', () => {
  expect(parseStartupLink('http://localhost:5500/?reset=1&code=abc').isPasswordReset).toBe(true);
  expect(
    parseStartupLink('http://localhost:5500/?reset=1#access_token=x&refresh_token=y&type=recovery')
      .isPasswordReset,
  ).toBe(true);
  expect(
    parseStartupLink(
      'http://localhost:5500/?reset=1#error=access_denied&error_code=otp_expired&error_description=x',
    ).linkFailed,
  ).toBe(true);
  const normal = parseStartupLink('http://localhost:5500/');
  expect(normal.isPasswordReset || normal.linkFailed).toBe(false);
});

test('Language switch: English <-> Filipino', async () => {
  const { user } = renderPortal();
  await user.click(await screen.findByRole('button', { name: /^Language/ }));
  expect(await screen.findByText('Mag-sign in sa portal')).toBeInTheDocument();
});

// ---------------------------------------------------------- sign-up requests

test('Approve tells how the person signs in and that the email was sent', async () => {
  const { repo, user } = await signedIn();
  await openTab(user, 'Sign-up requests');
  const table = await screen.findByRole('table');
  expect(within(table).getByText('Ana Santos')).toBeInTheDocument();
  expect(within(table).queryByText('Ben Cruz')).toBeNull(); // in the Declined tab
  await user.click(within(table).getByRole('button', { name: 'Review' }));
  await user.click(screen.getByRole('button', { name: 'Approve and register' }));
  const dialog = await screen.findByRole('dialog', { name: 'Account created' });
  expect(within(dialog).getByText(/signs in with Google using ana@gmail.com/)).toBeInTheDocument();
  expect(within(dialog).getByText(/An email was sent/)).toBeInTheDocument();
  expect(repo.approvedName).toBe('Ana Santos');
  await user.click(within(dialog).getByRole('button', { name: 'Done' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

test('Names stay unique: a taken name shows under the name; edit it and approve', async () => {
  const { repo, user } = await signedIn({ takenNames: new Set(['ana santos']) });
  await openTab(user, 'Sign-up requests');
  await user.click(within(await screen.findByRole('table')).getByRole('button', { name: 'Review' }));
  await user.click(screen.getByRole('button', { name: 'Approve and register' }));
  expect(await screen.findByText(/Another account already has exactly this name/)).toBeInTheDocument();
  const name = screen.getByLabelText('Name');
  await user.clear(name);
  await user.type(name, 'Ana  L.  Santos ');
  await user.click(screen.getByRole('button', { name: 'Approve and register' }));
  await screen.findByRole('dialog', { name: 'Account created' });
  expect(repo.approvedName).toBe('Ana L. Santos'); // spaces tidied
});

test('Requests: the tabs count, Declined shows the reason, a search can be cleared', async () => {
  const { user } = await signedIn();
  await openTab(user, 'Sign-up requests');
  const table = await screen.findByRole('table');
  expect(screen.getByRole('tab', { name: 'Pending 1' })).toHaveAttribute('aria-selected', 'true');
  const ana = within(table).getByText('Ana Santos').closest('tr');
  expect(within(ana).getByText('ana@gmail.com')).toBeInTheDocument();
  expect(within(ana).getByText('Today')).toHaveAttribute('title', 'Dec 20, 2026');
  await user.type(screen.getByLabelText('Search'), 'nobody');
  expect(screen.getByText('Nothing matches your search.')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Clear search' }));
  expect(within(screen.getByRole('table')).getByText('Ana Santos')).toBeInTheDocument();
  await user.click(screen.getByRole('tab', { name: 'Declined 1' }));
  expect(within(screen.getByRole('table')).getByText('Wrong job role')).toBeInTheDocument();
});

test('A window keeps the focus: the page behind is locked until the last one closes', async () => {
  const { user } = await signedIn();
  const page = document.documentElement;
  await openTab(user, 'Sign-up requests');
  const review = within(await screen.findByRole('table')).getByRole('button', { name: 'Review' });
  const behind = review.closest('[inert]') ?? document.querySelector('.shell').parentElement;
  expect(page.style.overflow).toBe('');
  await user.click(review);
  expect(page.style.overflow).toBe('hidden');
  expect(behind).toHaveAttribute('inert');
  await user.click(screen.getByRole('button', { name: 'Decline' })); // a second window on top
  const first = screen.getByText('Review sign-up request').closest('[inert]');
  expect(first).not.toBeNull();
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(page.style.overflow).toBe('hidden'); // the first one is still open
  expect(first).not.toHaveAttribute('inert');
  await user.click(screen.getByRole('button', { name: 'Close' }));
  expect(page.style.overflow).toBe('');
  expect(behind).not.toHaveAttribute('inert');
  await waitFor(() => expect(review).toHaveFocus());
});

test('Decline needs a reason', async () => {
  const { repo, user } = await signedIn();
  await openTab(user, 'Sign-up requests');
  await user.click(within(await screen.findByRole('table')).getByRole('button', { name: 'Review' }));
  await user.click(screen.getByRole('button', { name: 'Decline' }));
  await user.click(await screen.findByRole('button', { name: 'Decline request' }));
  expect(screen.getByText('Enter a reason.')).toBeInTheDocument();
  await user.type(screen.getByLabelText('Reason for declining'), 'Wrong job role');
  await user.click(screen.getByRole('button', { name: 'Decline request' }));
  await waitFor(() => expect(called(repo, 'decline')).toHaveLength(1));
  expect(called(repo, 'decline')[0]).toEqual(['decline', 'q1', 'Wrong job role']);
});

test('A declined request can be deleted after confirming', async () => {
  const { repo, user } = await signedIn();
  await openTab(user, 'Sign-up requests');
  await user.click(await screen.findByRole('tab', { name: /Declined/ }));
  await user.click(within(screen.getByRole('table')).getByRole('button', { name: 'Review' }));
  expect(screen.getByText('Reason: Wrong job role')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Delete request' }));
  const confirm = await screen.findByRole('dialog', { name: 'Delete this declined request?' });
  await user.click(within(confirm).getByRole('button', { name: 'Delete request' }));
  await waitFor(() => expect(called(repo, 'deleteRequest')).toEqual([['deleteRequest', 'q2']]));
});

// ------------------------------------------------------------------ accounts

test('Accounts: Employees and Admins have their own table; 15-day flag and filters', async () => {
  const { user } = await signedIn();
  await openTab(user, 'Accounts');
  const table = await screen.findByRole('table', { name: 'Employees' });
  const joel = within(table).getByText('Joel Lim').closest('tr');
  expect(within(joel).getByText('Logged out · 15+ days')).toBeInTheDocument();
  expect(within(joel).getByText('20 days ago')).toBeInTheDocument();
  expect(within(table).getByRole('columnheader', { name: 'Work' })).toBeInTheDocument();
  expect(within(table).queryByText('Dina')).toBeNull();
  const admins = screen.getByRole('table', { name: 'Admins' });
  expect(within(admins).getByText('Dina')).toBeInTheDocument();
  expect(within(admins).queryByText('Maria Reyes')).toBeNull();
  expect(within(admins).queryByRole('columnheader', { name: 'Work' })).toBeNull();
  // Everybody once, without the Super Admin.
  for (const name of ['All 3', 'In use 1', 'Unused 15+ days 1', 'Deactivated 1']) {
    expect(screen.getByRole('tab', { name })).toBeInTheDocument();
  }
  expect(screen.queryByRole('table', { name: 'Admins' }).textContent).not.toContain('Ken Pitarde');

  await user.click(screen.getByRole('tab', { name: /Unused/ }));
  expect(within(screen.getByRole('table')).getByText('Joel Lim')).toBeInTheDocument();
  expect(screen.getByText('No Admins here.')).toBeInTheDocument();

  await user.click(screen.getByRole('tab', { name: /All/ }));
  await user.selectOptions(screen.getByLabelText('Worker type'), 'inside'); // the Admins stay
  expect(within(screen.getByRole('table', { name: 'Employees' })).queryByText('Joel Lim')).toBeNull();
  expect(within(screen.getByRole('table', { name: 'Admins' })).getByText('Dina')).toBeInTheDocument();
  await user.click(screen.getByRole('tab', { name: /Unused/ }));
  await user.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(within(screen.getByRole('table')).getByText('Joel Lim')).toBeInTheDocument();
});

/** Opens the account and answers "Delete" twice; returns the text of the question. */
async function deleteFrom(user, table, name) {
  await openTab(user, 'Accounts');
  const row = within(await screen.findByRole('table', { name: table })).getByText(name).closest('tr');
  await user.click(within(row).getByRole('button', { name: 'Edit' }));
  await user.click(screen.getByRole('button', { name: 'Delete account' }));
  const confirm = await screen.findByRole('dialog', { name: `Delete ${name}?` });
  const text = confirm.textContent;
  await user.click(within(confirm).getByRole('button', { name: 'Delete account' }));
  return text;
}

test('Delete is refused while output is unpaid; Deactivate instead', async () => {
  const { repo, user } = await signedIn();
  await deleteFrom(user, 'Employees', 'Maria Reyes');
  const refused = await screen.findByRole('dialog', { name: "This account can't be deleted" });
  expect(within(refused).getByText(/output that is not paid yet/)).toBeInTheDocument();
  await user.click(within(refused).getByRole('button', { name: 'Deactivate instead' }));
  await waitFor(() => expect(called(repo, 'setActive')).toEqual([['setActive', 'm', false]]));
});

test('Everything paid: the question says what is erased, then the account is deleted', async () => {
  const { repo, user } = await signedIn({ deleteRefused: null });
  expect(await deleteFrom(user, 'Employees', 'Maria Reyes')).toMatch(/cannot be undone.*already paid stay/);
  await waitFor(() => expect(called(repo, 'delete')).toEqual([['delete', 'm']]));
  expect(await screen.findByText('Account deleted.')).toBeInTheDocument();
});

test('The only active Admin cannot be deleted, and Deactivate is not offered', async () => {
  const { user } = await signedIn({ deleteRefused: PortalError.lastAdmin });
  await deleteFrom(user, 'Admins', 'Dina');
  const refused = await screen.findByRole('dialog', { name: "This account can't be deleted" });
  expect(within(refused).getByText(/only active Admin/)).toBeInTheDocument();
  expect(within(refused).queryByRole('button', { name: 'Deactivate instead' })).toBeNull();
});

test('Reports in Filipino call a deleted person "Binurang tao"', () => {
  const at = new Date(0);
  const t = (key) => ({ deletedPerson: 'Binurang tao' })[key];
  expect(nameDeleted({ at, list: [{ name: 'Deleted person', amount: 5 }] }, t)).toEqual({
    at,
    list: [{ name: 'Binurang tao', amount: 5 }],
  });
});

test('Create an Admin: employee-only fields are hidden; no password is shown', async () => {
  const { repo, user } = await signedIn();
  await openTab(user, 'Accounts');
  await user.click(await screen.findByRole('button', { name: /Add account/ }));
  const dialog = screen.getByRole('dialog', { name: 'Create account' });
  await user.click(within(dialog).getByRole('button', { name: 'Next' })); // needs a name and a Gmail
  expect(within(dialog).getByText('Step 1 of 2 ·', { exact: false })).toBeInTheDocument();
  expect(within(dialog).getAllByText('Please fill this in.')).toHaveLength(2);
  await user.type(within(dialog).getByLabelText('Full name'), 'Dina Santos');
  await user.type(within(dialog).getByLabelText('Gmail address'), 'Dina.S@gmail.com');
  await user.click(within(dialog).getByRole('button', { name: 'Next' }));
  expect(within(dialog).getByLabelText('Job role')).toBeInTheDocument();
  await user.click(within(dialog).getByRole('radio', { name: 'GCash' })); // no number typed
  await user.click(within(dialog).getByRole('radio', { name: 'Admin' }));
  expect(within(dialog).queryByRole('radio', { name: 'Inside' })).toBeNull();
  expect(within(dialog).queryByRole('radio', { name: 'GCash' })).toBeNull(); // not paid here
  await user.click(within(dialog).getByRole('button', { name: 'Back' })); // keeps what was typed
  expect(within(dialog).getByLabelText('Full name')).toHaveValue('Dina Santos');
  await user.click(within(dialog).getByRole('button', { name: 'Next' }));
  expect(within(dialog).queryByLabelText('Job role')).toBeNull();
  await user.click(within(dialog).getByRole('button', { name: 'Create account' }));
  const once = await screen.findByRole('dialog', { name: 'Account created' });
  expect(within(once).getByText(/using dina.s@gmail.com/)).toBeInTheDocument();
  const input = called(repo, 'create')[0][1];
  expect(input.email).toBe('dina.s@gmail.com');
  expect(input.role).toBe('admin');
  expect(input.paymentMethod).toBe('cash');
  expect(input.gcashNo).toBeNull();
});

test('A waiting payment request locks the role and job role, nothing else', async () => {
  const { repo, user } = await signedIn();
  repo.people.find((p) => p.fullName === 'Maria Reyes').requestWaiting = true;
  await openTab(user, 'Accounts');
  const table = await screen.findByRole('table', { name: 'Employees' });
  await user.click(within(within(table).getByText('Maria Reyes').closest('tr')).getByRole('button', { name: 'Edit' }));
  expect(screen.getByText(/payment request waiting/)).toBeInTheDocument();
  expect(screen.getByRole('radio', { name: 'Admin' })).toBeDisabled();
  expect(screen.getByLabelText('Job role')).toBeDisabled();
  expect(screen.getByRole('radio', { name: 'Outside' })).toBeEnabled();
  await user.type(screen.getByLabelText(/Address/), ' 5');
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(called(repo, 'update')).toHaveLength(1));
  expect(called(repo, 'update')[0][2]).toMatchObject({ role: 'employee', jobRoleId: 'r1' });
  // Someone without a waiting request is not locked.
  await user.click(within(within(screen.getByRole('table', { name: 'Employees' })).getByText('Joel Lim').closest('tr')).getByRole('button', { name: 'Edit' }));
  expect(screen.queryByText(/payment request waiting/)).toBeNull();
  expect(screen.getByLabelText('Job role')).toBeEnabled();
});

test('A request sent while the window is open: the refusal is explained', async () => {
  const { user } = await signedIn({
    updateAccount: async () => {
      throw new PortalException(PortalError.requestWaiting);
    },
  });
  await openTab(user, 'Accounts');
  const table = await screen.findByRole('table', { name: 'Employees' });
  await user.click(within(within(table).getByText('Maria Reyes').closest('tr')).getByRole('button', { name: 'Edit' }));
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(await screen.findByText(/payment request waiting/)).toBeInTheDocument();
});

test('Editing an Admin shows no payment method and keeps what was saved', async () => {
  const { repo, user } = await signedIn();
  Object.assign(repo.people.find((p) => p.fullName === 'Dina'), { paymentMethod: 'gcash', gcashNo: '0917 000 1111' });
  await openTab(user, 'Accounts');
  const dina = within(await screen.findByRole('table', { name: 'Admins' })).getByText('Dina').closest('tr');
  await user.click(within(dina).getByRole('button', { name: 'Edit' }));
  expect(screen.queryByRole('radio', { name: 'GCash' })).toBeNull();
  expect(screen.queryByLabelText('GCash number')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(called(repo, 'update')).toHaveLength(1));
  expect(called(repo, 'update')[0][2]).toMatchObject({ paymentMethod: 'gcash', gcashNo: '0917 000 1111' });
});

test('Create an employee: a taken name goes back to step 1, where the name is', async () => {
  const { user } = await signedIn({
    createAccount: async () => {
      throw new PortalException(PortalError.nameTaken);
    },
  });
  await openTab(user, 'Accounts');
  await user.click(await screen.findByRole('button', { name: /Add account/ }));
  const dialog = screen.getByRole('dialog', { name: 'Create account' });
  await user.type(within(dialog).getByLabelText('Full name'), 'Maria Reyes');
  await user.type(within(dialog).getByLabelText('Gmail address'), 'maria2@gmail.com');
  await user.click(within(dialog).getByRole('button', { name: 'Next' }));
  await user.click(within(dialog).getByRole('button', { name: 'Create account' })); // work is missing
  expect(within(dialog).getAllByText('Please fill this in.')).toHaveLength(2);
  await user.click(within(dialog).getByRole('radio', { name: 'Inside' }));
  await user.selectOptions(within(dialog).getByLabelText('Job role'), 'Sewer');
  await user.click(within(dialog).getByRole('button', { name: 'Create account' }));
  expect(await within(dialog).findByText(/Another account already has exactly this name/)).toBeInTheDocument();
  expect(within(dialog).getByLabelText('Full name')).toHaveValue('Maria Reyes');
});

test('An account has no generated password any more; a failed email says so', async () => {
  const { user } = await signedIn({ emailSent: false });
  await openTab(user, 'Accounts');
  const maria = within(await screen.findByRole('table', { name: 'Employees' })).getByText('Maria Reyes').closest('tr');
  await user.click(within(maria).getByRole('button', { name: 'Edit' }));
  expect(screen.getByRole('button', { name: 'Deactivate' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /password/i })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Close' }));
  await openTab(user, 'Sign-up requests');
  await user.click(within(await screen.findByRole('table')).getByRole('button', { name: 'Review' }));
  await user.click(screen.getByRole('button', { name: 'Approve and register' }));
  const dialog = await screen.findByRole('dialog', { name: 'Account created' });
  expect(within(dialog).getByText(/could not be sent/)).toBeInTheDocument();
});

test('Text boxes stop at their limit (search 60) and show the counter at the limit', async () => {
  const { user } = await signedIn();
  await openTab(user, 'Accounts');
  const search = await screen.findByLabelText('Search');
  await user.type(search, 'x'.repeat(100));
  expect(search.value).toHaveLength(60);
  expect(screen.getByText('60/60')).toBeInTheDocument();
});

test('Log out asks first, then shows the sign-in page', async () => {
  const { user } = await signedIn();
  await user.click(screen.getByRole('button', { name: 'Log out' }));
  const confirm = await screen.findByRole('dialog', { name: 'Log out of the portal?' });
  await user.click(within(confirm).getByRole('button', { name: 'Log out' }));
  expect(await screen.findByText('Sign in to your portal')).toBeInTheDocument();
});
