// Module 4 – Super Admin oversight (Ken, 2026-12-21) and Ken's Tab 3 notes
// on it: grouped side bar (M4-01), one row per employee (M4-03), 10 rows +
// "See all" (M4-06), no "Saved offline" (M4-07), red counts (M4-10).
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App.jsx';
import { mondayOf, periodRange } from '../lib/oversight.js';
import { NOW, called, createFakeRepo } from './fakeRepo.js';

const noLink = { isPasswordReset: false, linkFailed: false };

async function signedIn(options = {}) {
  const repo = createFakeRepo({ session: true, ...options });
  const user = userEvent.setup();
  render(<App repo={repo} clock={() => NOW} startupLink={noLink} initialLang={options.lang ?? 'en'} />);
  await screen.findByText('Good day, Ken');
  return { repo, user };
}
const nav = () => document.querySelector('.side-nav');
const menu = (name) => within(nav()).getByRole('button', { name: new RegExp(`^${name}`) });
const table = () => document.querySelector('table.list-table');
const feed = () => document.querySelector('.feed');

test('Periods: Monday–Sunday weeks, this month, last 30 days', () => {
  expect(mondayOf('2026-12-20')).toBe('2026-12-14');
  expect(periodRange('thisWeek', '2026-12-20')).toEqual(['2026-12-14', '2026-12-20']);
  expect(periodRange('lastWeek', '2026-12-20')).toEqual(['2026-12-07', '2026-12-13']);
  expect(periodRange('thisMonth', '2026-12-20')).toEqual(['2026-12-01', '2026-12-20']);
  expect(periodRange('last30', '2026-12-20')).toEqual(['2026-11-21', '2026-12-20']);
});

test('M4-01: one side bar with group titles, a ☰ button for narrow windows, no bottom menu', async () => {
  const { user } = await signedIn();
  expect(document.querySelector('.bottom-nav')).toBeNull();
  const titles = [...nav().querySelectorAll('.side-group-title')].map((x) => x.textContent);
  expect(titles).toEqual(['People', 'Production', 'Records']);
  const button = screen.getByRole('button', { name: 'Open menu' });
  expect(button).toHaveAttribute('aria-expanded', 'false');
  await user.click(button);
  expect(nav()).toHaveClass('side-nav-open');
  expect(button).toHaveAttribute('aria-expanded', 'true');
  await user.click(menu('Catalog')); // choosing a page closes the menu
  expect(nav()).not.toHaveClass('side-nav-open');
});

test('M4-10: red counts on the menu; opening a page clears its count', async () => {
  const { repo, user } = await signedIn();
  await waitFor(() => expect(called(repo, 'markSeen')[0]).toEqual(['markSeen', 'overview']));
  expect(await within(menu('Work & pay')).findByText('3')).toHaveClass('count-badge');
  // Ken (2026-12-22): Catalog and Audit trail never show a count.
  expect(menu('Audit trail').querySelector('.count-badge')).toBeNull();
  expect(menu('Catalog').querySelector('.count-badge')).toBeNull();
  expect(within(menu('Accounts')).getByText('1')).toHaveClass('count-badge');
  expect(menu('Sign-up requests')).toHaveAccessibleName('Sign-up requests (2 new)');
  await user.click(menu('Work & pay'));
  await screen.findByRole('heading', { name: 'Work & pay' });
  expect(within(menu('Work & pay')).queryByText('3')).toBeNull();
  expect(called(repo, 'markSeen').at(-1)).toEqual(['markSeen', 'workpay']);
  await user.click(menu('Audit trail'));
  await screen.findByRole('heading', { name: 'Audit trail' });
  expect(called(repo, 'markSeen').at(-1)).toEqual(['markSeen', 'workpay']); // nothing to mark
});

test('Overview: "Needs attention" (no Saved offline) opens Work & pay already filtered', async () => {
  const { user } = await signedIn();
  const section = (await screen.findByRole('heading', { name: /Needs attention/ })).closest('section');
  expect(within(section).queryByText('Saved offline')).toBeNull();
  expect(within(section).getAllByRole('button')).toHaveLength(4); // sign-ups first
  await user.click(within(section).getByText('Forgot to time out').closest('button'));
  expect(await screen.findByRole('heading', { name: 'Work & pay' })).toBeInTheDocument();
  expect(await screen.findByRole('tab', { name: 'Forgot to time out 1' })).toHaveAttribute('aria-selected', 'true');
  expect(within(table()).getByText('Joel Lim')).toBeInTheDocument();
  expect(within(table()).queryByText('Maria Reyes')).toBeNull();
});

test('Overview: this week in numbers, accounts, top employees; what waits opens its page', async () => {
  const { repo, user } = await signedIn();
  await waitFor(() => expect(called(repo, 'analytics')[0]).toEqual(['analytics', '2026-12-14', '2026-12-20']));
  const week = document.querySelector('.kpis');
  expect(await within(week).findByText('₱240.00')).toBeInTheDocument();
  expect(within(week).getAllByText('20%')).toHaveLength(2);
  expect(within(week).getByText('₱62.00 paid this week')).toBeInTheDocument();
  // Every account once: in use, unused for 15+ days, deactivated.
  const accounts = screen.getByRole('heading', { name: 'Accounts' }).closest('section');
  expect([...accounts.querySelectorAll('dd')].map((x) => x.textContent)).toEqual(['1', '1', '1']);
  const people = screen.getByRole('heading', { name: 'Top employees this week' }).closest('section');
  expect(within(people).getByText('Maria Reyes')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Review requests' }));
  expect(await screen.findByRole('heading', { name: 'Sign-up requests' })).toBeInTheDocument();
});

test('Overview: nothing waiting = All clear, and no Review requests button; no price = never ₱0.00', async () => {
  const repo = createFakeRepo({
    session: true,
    reqs: [],
    overviewWarnings: async () => ({ forgotTimeOut: 0, waitingLong: 0, ratePending: 0 }),
  });
  repo.analyticsJson.employees[1].amount = 0;
  render(<App repo={repo} clock={() => NOW} startupLink={{}} initialLang="en" />);
  expect(await screen.findByText('All clear')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Review requests' })).toBeNull();
  const joel = (await screen.findByText('Joel Lim')).closest('li');
  expect(within(joel).getByText('Pending')).toBeInTheDocument();
});

test('Overview: a failed load says so and can be tried again', async () => {
  const repo = createFakeRepo({ session: true });
  const works = repo.analytics;
  repo.analytics = async () => {
    throw new Error('Failed to fetch');
  };
  const user = userEvent.setup();
  render(<App repo={repo} clock={() => NOW} startupLink={{}} initialLang="en" />);
  const again = await screen.findByRole('button', { name: 'Try again' });
  repo.analytics = works;
  await user.click(again);
  expect(await screen.findByText('₱240.00')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
});

test('M4-03: Work & pay lists one row per employee; clicking opens their days and payments', async () => {
  const { repo, user } = await signedIn();
  await user.click(menu('Work & pay'));
  await screen.findByRole('heading', { name: 'Work & pay' });
  await waitFor(() => expect(called(repo, 'workPay')[0]).toEqual(['workPay', '2026-12-14', '2026-12-20']));
  expect(screen.queryByText('Saved offline')).toBeNull(); // M4-07
  expect(table().querySelectorAll('tbody tr')).toHaveLength(2); // Joel and Maria, once each
  const maria = within(table()).getByText('Maria Reyes').closest('tr');
  expect(within(maria).getByText('₱30.00', { selector: 'b' })).toBeInTheDocument(); // waiting
  expect(within(maria).getByText('Waiting > 3 days')).toBeInTheDocument();
  await user.click(within(maria).getByRole('button', { name: 'View: Maria Reyes' }));
  expect(await screen.findByRole('heading', { name: 'Maria Reyes' })).toBeInTheDocument();
  expect(screen.getByText('Inside · Sewer · Mon, Dec 14 – Sun, Dec 20')).toBeInTheDocument();
  expect(within(table()).queryByText('Joel Lim')).toBeNull();
  await user.click(within(table()).getByRole('button', { name: 'View: Sat, Dec 19' }));
  const dialog = screen.getByRole('dialog', { name: 'Maria Reyes · Sat, Dec 19' });
  expect(within(dialog).getByText('Changed 32 to 30')).toBeInTheDocument();
  // One size; the total stays, only the list scrolls (Ken, 2026-12-24).
  expect(dialog).toHaveClass('dialog-fixed');
  const scrolls = dialog.querySelector('.dialog-body');
  expect(scrolls).toContainElement(within(dialog).getByText('Pocket'));
  expect(scrolls).not.toContainElement(dialog.querySelector('.price-box'));
  expect(within(dialog).queryByText(/Saved offline/)).toBeNull();
  expect(within(dialog).getByText('Pending')).toBeInTheDocument(); // Hemming has no price: never ₱0.00
  expect(within(dialog).getAllByRole('button')).toHaveLength(1); // read only: just the X
  await user.click(within(dialog).getByRole('button', { name: 'Close' }));

  await user.click(screen.getByRole('tab', { name: /Requests & payments/ }));
  await user.selectOptions(screen.getByLabelText('Status'), 'waiting');
  expect(table().querySelectorAll('tbody tr')).toHaveLength(1);
  await user.selectOptions(screen.getByLabelText('Status'), 'all');
  const reqRows = table().querySelectorAll('tbody tr');
  expect(reqRows).toHaveLength(2);
  expect(within(reqRows[0]).getByText('Waiting > 3 days')).toBeInTheDocument();
  await user.click(within(reqRows[1]).getAllByRole('button')[0]);
  const req = screen.getByRole('dialog', { name: 'Payment request – Maria Reyes' });
  expect(within(req).getByText(/₱60.00 → ₱62.00 by Dina/)).toBeInTheDocument();
  expect(within(req).getByText('Tue, Dec 15')).toBeInTheDocument();
  await user.click(within(req).getByRole('button', { name: 'Close' }));
  await user.click(screen.getByRole('button', { name: /All employees/ }));
  expect(await screen.findByRole('heading', { name: 'Work & pay' })).toBeInTheDocument();
});

test('M4-06: lists show 10 rows, then "See all" opens the full list in a scrollable box', async () => {
  const repo = createFakeRepo({ session: true });
  repo.auditItems = Array.from({ length: 23 }, (_, i) => ({
    id: `x${i}`,
    at: new Date(Date.UTC(2026, 11, 19, 12, 59 - i)).toISOString(),
    kind: 'price',
    table: 'operation_rates',
    action: 'insert',
    actor: 'Ken Pitarde',
    actor_role: 'super_admin',
    subject: `Polo Straight · Op ${i}`,
    changes: { rate: { old: null, new: 1 }, effective_from: { old: null, new: '2026-12-19' } },
  }));
  const user = userEvent.setup();
  render(<App repo={repo} clock={() => NOW} startupLink={noLink} />);
  await screen.findByText('Good day, Ken');
  await user.click(menu('Audit trail'));
  await screen.findByRole('heading', { name: 'Audit trail' });
  expect(document.querySelectorAll('.feed-row')).toHaveLength(10);
  expect(screen.getByText('Showing 10 of 23')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'See all (23)' }));
  expect(document.querySelectorAll('.feed-row')).toHaveLength(23);
  expect(document.querySelector('.list-host')).toHaveClass('list-scroll');
  await user.click(screen.getByRole('button', { name: 'Show fewer' }));
  expect(document.querySelectorAll('.feed-row')).toHaveLength(10);
  // Changing a filter starts again at 10.
  await user.click(screen.getByRole('button', { name: 'See all (23)' }));
  await user.selectOptions(screen.getByLabelText('Kind'), 'price');
  expect(document.querySelectorAll('.feed-row')).toHaveLength(10);
});

test('Audit trail: plain sentences, filters, before/after details', async () => {
  const { repo, user } = await signedIn();
  await user.click(menu('Audit trail'));
  await screen.findByRole('heading', { name: 'Audit trail' });
  await waitFor(() => expect(called(repo, 'auditFeed')[0]).toEqual(['auditFeed', '2026-11-21', '2026-12-20']));
  expect(
    within(feed()).getByText('Changed Polo Straight · Pocket: 32 to 30 pieces (work of Sat, Dec 19)'),
  ).toBeInTheDocument();
  expect(within(feed()).getByText('Price ₱1.25 from Fri, Dec 18')).toBeInTheDocument();
  expect(within(feed()).queryByText('Polo Straight · Trim')).toBeNull();
  expect(screen.getByText('4 changes')).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('Kind'), 'account');
  await user.click(within(feed()).getByRole('button', { name: /Joel Lim/ }));
  const dialog = screen.getByRole('dialog', { name: 'Account' });
  expect(within(dialog).getByText('Sewer')).toBeInTheDocument();
  expect(within(dialog).getByText('Trimmer/Folder')).toBeInTheDocument();
  await user.click(within(dialog).getByRole('button', { name: 'Close' }));
  // Grouped by day; filters that hide everything can be cleared.
  expect(within(feed()).getByRole('heading', { name: 'Wed, Dec 16' })).toBeInTheDocument();
  await user.type(screen.getByLabelText('Search'), 'nobody');
  await user.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(screen.getByText('4 changes')).toBeInTheDocument();
});

test('Real time: a change on the server reloads the open page', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const { repo, user } = await signedIn();
    await user.click(menu('Work & pay'));
    await screen.findByRole('heading', { name: 'Work & pay' });
    const before = called(repo, 'workPay').length;
    repo.wpDays = repo.wpDays.filter((d) => d.id !== 'd2'); // Joel's only day is gone
    act(() => repo.pushLive());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(called(repo, 'workPay').length).toBe(before + 1);
    expect(within(table()).queryByText('Joel Lim')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

test('Oversight pages in Filipino', async () => {
  const repo = createFakeRepo({ session: true });
  const user = userEvent.setup();
  render(<App repo={repo} clock={() => NOW} startupLink={noLink} initialLang="fil" />);
  await screen.findByRole('heading', { name: /Kailangang tingnan/ });
  expect(within(nav()).getByText('Mga tao')).toBeInTheDocument();
  await user.click(menu('Trabaho at bayad'));
  expect(await screen.findByRole('heading', { name: 'Trabaho at bayad' })).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Mga empleyado' })).toBeInTheDocument();
});
