import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App.jsx';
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
  await user.click(await screen.findByRole('button', { name: 'Forgot password?' }));
  const entering = screen.getByRole('heading', { name: 'Reset your password' }).closest('.auth-view');
  expect(entering).toHaveClass('auth-enter', 'from-right');
  await user.click(screen.getByRole('button', { name: /Back to sign in/ }));
  const back = (await screen.findAllByText('Sign in to your portal'))
    .map((el) => el.closest('.auth-view'))
    .find((v) => !v.classList.contains('auth-leave'));
  expect(back).toHaveClass('auth-enter', 'from-left');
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
  await user.click(await screen.findByRole('button', { name: 'Language' }));
  expect(await screen.findByText('Mag-sign in sa portal')).toBeInTheDocument();
});

// ---------------------------------------------------------- sign-up requests

test('Approve shows the temporary password once, with Copy and the email status', async () => {
  const { repo, user } = await signedIn();
  await openTab(user, 'Sign-up requests');
  const table = await screen.findByRole('table');
  expect(within(table).getByText('Ana Santos')).toBeInTheDocument();
  expect(within(table).queryByText('Ben Cruz')).toBeNull(); // in the Declined tab
  await user.click(within(table).getByRole('button', { name: 'Review' }));
  await user.click(screen.getByRole('button', { name: 'Approve and register' }));
  const dialog = await screen.findByRole('dialog', { name: 'Account created' });
  expect(within(dialog).getByTestId('temporary-password')).toHaveTextContent('Temp-Pass2345');
  expect(within(dialog).getByRole('button', { name: 'Copy' })).toBeInTheDocument();
  expect(within(dialog).getByText(/also emailed to ana@gmail.com/)).toBeInTheDocument();
  expect(repo.approvedName).toBe('Ana Santos');
  await user.click(within(dialog).getByRole('button', { name: 'Done' }));
  await waitFor(() => expect(screen.queryByText('Temp-Pass2345')).toBeNull());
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

test('Accounts: 15-day flag and filters', async () => {
  const { user } = await signedIn();
  await openTab(user, 'Accounts');
  const table = await screen.findByRole('table');
  const joel = within(table).getByText('Joel Lim').closest('tr');
  expect(within(joel).getByText('Logged out · 15+ days')).toBeInTheDocument();
  expect(within(joel).getByText('20 days ago')).toBeInTheDocument();

  await user.selectOptions(screen.getByLabelText('Status'), 'flagged');
  expect(within(screen.getByRole('table')).getByText('Joel Lim')).toBeInTheDocument();
  expect(within(screen.getByRole('table')).queryByText('Maria Reyes')).toBeNull();

  await user.selectOptions(screen.getByLabelText('Status'), 'all');
  await user.selectOptions(screen.getByLabelText('Role'), 'admin');
  expect(within(screen.getByRole('table')).getByText('Dina')).toBeInTheDocument();
  expect(within(screen.getByRole('table')).queryByText('Joel Lim')).toBeNull();
});

test('Delete is refused for an account with history; Deactivate instead', async () => {
  const { repo, user } = await signedIn();
  await openTab(user, 'Accounts');
  const maria = within(await screen.findByRole('table')).getByText('Maria Reyes').closest('tr');
  await user.click(within(maria).getByRole('button', { name: 'Edit' }));
  await user.click(screen.getByRole('button', { name: 'Delete account' }));
  const confirm = await screen.findByRole('dialog', { name: 'Delete this account?' });
  await user.click(within(confirm).getByRole('button', { name: 'Delete account' }));
  const refused = await screen.findByRole('dialog', { name: "This account can't be deleted" });
  await user.click(within(refused).getByRole('button', { name: 'Deactivate instead' }));
  await waitFor(() => expect(called(repo, 'setActive')).toEqual([['setActive', 'm', false]]));
});

test('Create an Admin: employee-only fields are hidden; the password is shown once', async () => {
  const { repo, user } = await signedIn();
  await openTab(user, 'Accounts');
  await user.click(await screen.findByRole('button', { name: /Add account/ }));
  const dialog = screen.getByRole('dialog', { name: 'Create account' });
  await user.type(within(dialog).getByLabelText('Full name (username)'), 'Dina Santos');
  await user.type(within(dialog).getByLabelText('Gmail address'), 'Dina.S@gmail.com');
  await user.selectOptions(within(dialog).getByLabelText('Role'), 'admin');
  expect(within(dialog).getByText('Worker type and job role are for employees only.')).toBeInTheDocument();
  expect(within(dialog).queryByLabelText('Job role')).toBeNull();
  await user.click(within(dialog).getByRole('button', { name: 'Create account' }));
  const once = await screen.findByRole('dialog', { name: 'Account created' });
  expect(within(once).getByTestId('temporary-password')).toHaveTextContent('Temp-Pass2345');
  const input = called(repo, 'create')[0][1];
  expect(input.email).toBe('dina.s@gmail.com');
  expect(input.role).toBe('admin');
});

test('Generate new password: asks first, then shows it once (email failed note)', async () => {
  const { repo, user } = await signedIn({ resetEmailSent: false });
  await openTab(user, 'Accounts');
  const maria = within(await screen.findByRole('table')).getByText('Maria Reyes').closest('tr');
  await user.click(within(maria).getByRole('button', { name: 'Edit' }));
  await user.click(screen.getByRole('button', { name: 'Generate new password' }));
  const confirm = await screen.findByRole('dialog', { name: 'Generate a new password?' });
  expect(within(confirm).getByText(/current password stops working right away/)).toBeInTheDocument();
  await user.click(within(confirm).getByRole('button', { name: 'Generate new password' }));
  const once = await screen.findByRole('dialog', { name: 'New password made' });
  expect(within(once).getByTestId('temporary-password')).toHaveTextContent('New-Pass6789?');
  expect(within(once).getByText(/could not be sent/)).toBeInTheDocument();
  expect(called(repo, 'resetPassword')).toEqual([['resetPassword', 'm']]);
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
