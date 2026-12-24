// Portal protection (Ken, 2026-12-24): log-out after 15 minutes without an
// action, one address only, 5 tries, and the code of the authenticator app.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { App } from '../App.jsx';
import { PortalError, PortalException } from '../lib/models.js';
import { createSupabaseRepository } from '../lib/repository.js';
import { NOW, called, createFakeRepo } from './fakeRepo.js';

const noLink = { isPasswordReset: false, linkFailed: false };
const MIN = 60 * 1000;

function open(repo, props = {}) {
  render(<App repo={repo} clock={() => NOW} startupLink={noLink} {...props} />);
}

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.useRealTimers());

describe('15 minutes without an action', () => {
  async function start() {
    vi.useFakeTimers();
    const repo = createFakeRepo({ session: true });
    open(repo);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(screen.getByText('Good day, Ken')).toBeInTheDocument();
    return repo;
  }
  const pass = (ms) => act(() => vi.advanceTimersByTimeAsync(ms));

  test('warns in the last minute, then logs out and says why', async () => {
    const repo = await start();
    await pass(13.5 * MIN);
    expect(screen.queryByText('Are you still there?')).toBeNull();
    await pass(MIN);
    expect(screen.getByText('Are you still there?')).toBeInTheDocument();
    await pass(MIN);
    expect(screen.queryByText('Good day, Ken')).toBeNull();
    expect(screen.getByText('You were logged out after 15 minutes without activity.')).toBeInTheDocument();
    expect(called(repo, 'signOut')).toHaveLength(1);
  });

  test('any movement starts the 15 minutes again', async () => {
    await start();
    for (let i = 0; i < 4; i++) {
      await pass(10 * MIN);
      fireEvent.pointerMove(window);
    }
    expect(screen.getByText('Good day, Ken')).toBeInTheDocument();
    await pass(14.5 * MIN);
    fireEvent.click(screen.getByRole('button', { name: 'Stay signed in' }));
    await pass(10 * MIN);
    expect(screen.getByText('Good day, Ken')).toBeInTheDocument();
  });

  test('a computer that slept: the first movement logs out, it does not continue', async () => {
    await start();
    vi.setSystemTime(Date.now() + 60 * MIN);
    fireEvent.pointerMove(window);
    await pass(10);
    expect(screen.queryByText('Good day, Ken')).toBeNull();
  });

  test('an open window with data closes too', async () => {
    await start();
    fireEvent.click(screen.getByRole('button', { name: /^Accounts/ }));
    await pass(1000);
    fireEvent.click(screen.getAllByText('Maria Reyes')[0]);
    await pass(500);
    await pass(16 * MIN);
    expect(screen.queryByText(/Maria Reyes/)).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});

test('Refreshed after 15 minutes: signed out before anything is read', async () => {
  sessionStorage.setItem('portal-last-action', String(Date.now() - 16 * MIN));
  const repo = createFakeRepo({ session: true });
  repo.me = vi.fn(repo.me);
  open(repo);
  expect(await screen.findByText(/logged out after 15 minutes/)).toBeInTheDocument();
  expect(repo.me).not.toHaveBeenCalled();
});

test.each(['/accounts', '/anything/else', '/index.html/x', '/%61dmin'])('The link %s shows "Page not found", also when signed in', async (path) => {
  const repo = createFakeRepo({ session: true });
  repo.hasSession = vi.fn(repo.hasSession);
  open(repo, { path });
  expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Go to sign in' })).toHaveAttribute('href', '/');
  expect(repo.hasSession).not.toHaveBeenCalled();
});

test('Netlify: other links answer 404 and the protection headers are there', () => {
  expect(readFileSync('public/_redirects', 'utf8')).toMatch(/^\/\*\s+\/index\.html\s+404$/m);
  const headers = readFileSync('public/_headers', 'utf8');
  for (const h of ["default-src 'none'", "script-src 'self';", "frame-ancestors 'none'", 'Strict-Transport-Security', 'nosniff', 'no-store']) {
    expect(headers).toContain(h);
  }
});

describe('Sign in', () => {
  async function signIn(user, password = 'Correct-Password1!') {
    await user.type(await screen.findByLabelText('Email address'), 'ken@example.com');
    await user.type(screen.getByLabelText('Password'), password);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
  }

  test('tells the tries left, then that it is locked', async () => {
    const user = userEvent.setup();
    const repo = createFakeRepo();
    const answers = [
      new PortalException(PortalError.wrongLogin, null, { left: 1 }),
      new PortalException(PortalError.locked, null, { until: new Date(2026, 11, 20, 9, 15).toISOString() }),
    ];
    repo.signIn = async () => {
      throw answers.shift();
    };
    open(repo);
    await signIn(user, 'wrong');
    expect(await screen.findByText('Wrong email or password. 1 try left.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText(/locked until 9:15/)).toBeInTheDocument();
  });

  test('asks for the code; a wrong one is refused', async () => {
    const user = userEvent.setup();
    const repo = createFakeRepo();
    repo.code = { needed: true, enrolled: true };
    repo.me = vi.fn(repo.me);
    open(repo);
    await signIn(user);
    const box = await screen.findByLabelText('6-digit code');
    expect(repo.me).not.toHaveBeenCalled();
    await user.type(box, '12');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByText('Type the 6 digits.')).toBeInTheDocument();
    await user.clear(box);
    await user.type(box, '999 999');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(/Wrong code/)).toBeInTheDocument();
    await user.type(box, '123456');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Good day, Ken')).toBeInTheDocument();
  });

  test('the first time it connects the phone with a QR code', async () => {
    const user = userEvent.setup();
    const repo = createFakeRepo();
    repo.code = { needed: true, enrolled: false };
    open(repo);
    await signIn(user);
    expect(await screen.findByAltText('QR code for the authenticator app')).toBeInTheDocument();
    expect(screen.getByText('ABCD1234')).toBeInTheDocument();
    await user.type(screen.getByLabelText('6-digit code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Good day, Ken')).toBeInTheDocument();
    expect(called(repo, 'enterCode')[0]).toEqual(['enterCode', '123456', 'f1']);
  });

  test('the reset link asks for the code before a new password', async () => {
    const user = userEvent.setup();
    const repo = createFakeRepo({ session: true });
    repo.code = { needed: true, enrolled: true };
    open(repo, { startupLink: { isPasswordReset: true, linkFailed: false } });
    await user.type(await screen.findByLabelText('6-digit code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('heading', { name: 'Set a new password' })).toBeInTheDocument();
  });
});

describe('With a pretend Supabase', () => {
  const answer = (status, body) => ({
    data: null,
    error: { name: 'FunctionsHttpError', context: { status, json: async () => body } },
  });

  test.each([
    [401, { code: 'WRONG_LOGIN', left: 3 }, 'wrongLogin', { left: 3 }],
    [423, { code: 'LOCKED', until: 'x' }, 'locked', { until: 'x' }],
    [403, { code: 'NOT_SUPER_ADMIN' }, 'notSuperAdmin', undefined],
    [500, { code: 'SERVER_ERROR' }, 'generic', undefined],
  ])('portal-login %i', async (status, body, error, info) => {
    const setSession = vi.fn();
    const repo = createSupabaseRepository({ functions: { invoke: async () => answer(status, body) }, auth: { setSession } });
    const e = await repo.signIn('a@b.c', 'x').catch((x) => x);
    expect(e.error).toBe(error);
    expect(e.info).toEqual(info);
    expect(setSession).not.toHaveBeenCalled();
  });

  test('Log out ends the sign-in in this tab, also without internet', async () => {
    sessionStorage.setItem('sb-x-auth-token', 'secret');
    const repo = createSupabaseRepository({
      auth: { signOut: vi.fn(async () => ({ error: new Error('Failed to fetch') })) },
    });
    await repo.signOut();
    await waitFor(() => expect(sessionStorage.getItem('sb-x-auth-token')).toBeNull());
  });
});
