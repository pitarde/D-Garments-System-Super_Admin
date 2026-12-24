// Module 3 – Catalog and prices (Ken, 2026-12-21).
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App.jsx';
import { parsePrice, peso } from '../lib/models.js';
import { NOW, called, createFakeRepo } from './fakeRepo.js';

const noLink = { isPasswordReset: false, linkFailed: false };

async function openCatalog(options = {}) {
  const repo = createFakeRepo({ session: true, ...options });
  const user = userEvent.setup();
  render(<App repo={repo} clock={() => NOW} startupLink={noLink} initialLang={options.lang ?? 'en'} />);
  await screen.findByText('Good day, Ken');
  await user.click(screen.getAllByRole('button', { name: /Catalog/ })[0]);
  await screen.findByRole('heading', { name: 'Catalog and prices' });
  return { repo, user };
}

/** The table version of the list (wide screens); cards hold the same data. */
const table = () => document.querySelector('table.list-table');
const rowOf = (name) => within(table()).getByText(name).closest('tr');

test('Prices are read like Ken types them', () => {
  expect(parsePrice('1.08')).toBe(1.08);
  expect(parsePrice('₱1,250.50')).toBe(1250.5);
  expect(parsePrice('6')).toBe(6);
  for (const bad of ['', '0', '-1', '1.234', 'abc', '100000']) expect(parsePrice(bad)).toBeNull();
  expect(peso(0.83)).toBe('₱0.83');
});

test('Side menu uses the app icons: outlined, filled when selected', async () => {
  await openCatalog();
  const menu = document.querySelector('.side-nav');
  const items = within(menu.querySelector('.side-groups')).getAllByRole('button');
  expect(items.map((b) => b.querySelector('.side-label').textContent)).toEqual([
    'Overview',
    'Sign-up requests',
    'Accounts',
    'Catalog',
    'Work & pay',
    'Analytics',
    'Reports',
    'Audit trail',
  ]);
  for (const b of items) expect(b.querySelector('svg.icon')).not.toBeNull();
  // No old emoji / symbol icons left.
  expect(menu.textContent).not.toMatch(/[▦✓👥]/u);
  expect(within(menu).getByRole('button', { name: /^Catalog/ })).toHaveAttribute('aria-current', 'page');
});

test('Catalog overview: styles first, counts, rate pending, switched off', async () => {
  const { user } = await openCatalog();
  for (const name of ['All 3', 'Without a price 1', 'Switched off 1']) {
    expect(screen.getByRole('tab', { name })).toBeInTheDocument();
  }
  expect(within(rowOf('Polo Straight')).getByText('3 operations')).toBeInTheDocument();
  expect(within(rowOf('Polo Jack')).getByText('1 without price')).toBeInTheDocument();
  expect(within(rowOf('Polo Straight')).getByText('All priced')).toBeInTheDocument();
  expect(within(rowOf('Old Blouse')).getByText('Switched off')).toBeInTheDocument();
  await user.click(screen.getByRole('tab', { name: /Without a price/ }));
  expect([...table().querySelectorAll('tbody b')].map((b) => b.textContent)).toEqual(['Polo Jack']);
  // The same tabs inside a style; nothing left to price is good news.
  await user.click(screen.getByRole('tab', { name: /All/ }));
  await user.click(within(rowOf('Polo Straight')).getByRole('button', { name: /Open/ }));
  await user.click(await screen.findByRole('tab', { name: 'Without a price 0' }));
  expect(screen.getByText('Every operation in use has a price.')).toBeInTheDocument();
});

test('Search finds a style by one of its operations', async () => {
  const { user } = await openCatalog();
  await user.type(screen.getByLabelText('Search'), 'trim');
  expect(within(table()).getByText('Polo Straight')).toBeInTheDocument();
  expect(within(rowOf('Polo Straight')).getByText('Trim')).toBeInTheDocument(); // why it was found
  expect(within(table()).queryByText('Polo Jack')).toBeNull();
  await user.clear(screen.getByLabelText('Search'));
  await user.type(screen.getByLabelText('Search'), 'zzz');
  expect(screen.getByText('Nothing matches your search.')).toBeInTheDocument();
});

test('Add style: name rules, unique name, then it is listed', async () => {
  const { repo, user } = await openCatalog();
  await user.click(screen.getByRole('button', { name: 'Add style' }));
  const dialog = screen.getByRole('dialog', { name: 'Add style' });
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(within(dialog).getByText('Use 2 to 60 characters.')).toBeInTheDocument();
  await user.type(within(dialog).getByLabelText('Style name'), 'polo jack');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(await within(dialog).findByText('A style with this name already exists.')).toBeInTheDocument();
  await user.clear(within(dialog).getByLabelText('Style name'));
  await user.type(within(dialog).getByLabelText('Style name'), '  Blouse   Plain ');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(await screen.findByText('Blouse Plain added. Now add its operations.')).toBeInTheDocument();
  expect(called(repo, 'saveStyle').at(-1)).toEqual(['saveStyle', null, 'Blouse Plain']);
  expect(await within(table()).findByText('Blouse Plain')).toBeInTheDocument();
});

test('Style page: operations A–Z (no arrows), prices, job roles', async () => {
  const { user } = await openCatalog();
  await user.click(within(rowOf('Polo Straight')).getByRole('button', { name: /Open/ }));
  expect(await screen.findByRole('heading', { name: 'Polo Straight' })).toBeInTheDocument();
  const names = () => [...table().querySelectorAll('tbody tr td:first-child b')].map((td) => td.textContent);
  expect(names()).toEqual(['Collar Prep to Body', 'Pocket', 'Trim']);
  expect(within(rowOf('Trim')).getByText('₱0.83')).toBeInTheDocument();
  expect(within(rowOf('Trim')).getByText('All Around, Trimmer/Folder')).toBeInTheDocument();
  // Ken's M3-17 note: no up/down buttons anywhere.
  expect(screen.queryByRole('button', { name: /Move .* (up|down)/ })).toBeNull();
  await user.click(screen.getByRole('button', { name: /All styles/ }));
  expect(await screen.findByRole('heading', { name: 'Catalog and prices' })).toBeInTheDocument();
});

test('Lists are A–Z even when the server sends another order', async () => {
  const repo = createFakeRepo({ session: true });
  // Out of order on purpose; capitals must not matter.
  repo.styles.reverse();
  repo.styles[repo.styles.length - 1].operations = [
    { id: 'x1', name: 'trim', sequence: 1, active: true, jobRoleIds: ['r0'], lines: 0, rates: [] },
    { id: 'x2', name: 'Attach Sleeve', sequence: 2, active: true, jobRoleIds: ['r0'], lines: 0, rates: [] },
    { id: 'x3', name: 'button Hole', sequence: 3, active: true, jobRoleIds: ['r0'], lines: 0, rates: [] },
  ];
  const user = userEvent.setup();
  render(<App repo={repo} clock={() => NOW} startupLink={noLink} />);
  await screen.findByText('Good day, Ken');
  await user.click(screen.getAllByRole('button', { name: /Catalog/ })[0]);
  await screen.findByRole('heading', { name: 'Catalog and prices' });
  const styleNames = [...table().querySelectorAll('tbody tr td:first-child b')].map((td) => td.textContent);
  expect(styleNames).toEqual(['Old Blouse', 'Polo Jack', 'Polo Straight']);
  await user.click(within(rowOf('Polo Straight')).getByRole('button', { name: /Open/ }));
  await screen.findByRole('heading', { name: 'Polo Straight' });
  const ops = [...table().querySelectorAll('tbody tr td:first-child b')].map((td) => td.textContent);
  expect(ops).toEqual(['Attach Sleeve', 'button Hole', 'trim']);
});

test('Add operation: All Around always on, chosen job roles, optional first price', async () => {
  const { repo, user } = await openCatalog();
  await user.click(within(rowOf('Polo Jack')).getByRole('button', { name: /Open/ }));
  await user.click(await screen.findByRole('button', { name: 'Add operation' }));
  const dialog = screen.getByRole('dialog', { name: 'Add operation to Polo Jack' });
  const allAround = within(dialog).getByRole('checkbox', { name: /All Around/ });
  expect(allAround).toBeChecked();
  expect(allAround).toBeDisabled();
  await user.type(within(dialog).getByLabelText('Operation name'), 'hemming');
  await user.click(within(dialog).getByRole('checkbox', { name: 'Sewer' }));
  await user.type(within(dialog).getByLabelText('Price per piece (₱)'), '1.234');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(within(dialog).getByText(/at most 2 decimals/)).toBeInTheDocument();
  await user.clear(within(dialog).getByLabelText('Price per piece (₱)'));
  await user.type(within(dialog).getByLabelText('Price per piece (₱)'), '1.5');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(await within(dialog).findByText('This style already has an operation with this name.')).toBeInTheDocument();
  await user.clear(within(dialog).getByLabelText('Operation name'));
  await user.type(within(dialog).getByLabelText('Operation name'), 'Side Close');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(await screen.findByText('Side Close added.')).toBeInTheDocument();
  const saved = called(repo, 'saveOperation').at(-1);
  expect(saved.slice(1, 4)).toEqual([null, 's2', 'Side Close']);
  expect(saved[4].sort()).toEqual(['r0', 'r1']);
  expect(called(repo, 'setPrice').at(-1).slice(2)).toEqual([1.5, '2026-12-20']);
  expect(await within(rowOf('Side Close')).findByText('₱1.50')).toBeInTheDocument();
});

test('First price covers the work already recorded (Rate pending)', async () => {
  const { repo, user } = await openCatalog();
  await user.click(within(rowOf('Polo Jack')).getByRole('button', { name: /Open/ }));
  await screen.findByRole('heading', { name: 'Polo Jack' });
  expect(within(rowOf('Hemming')).getByText('Pending')).toBeInTheDocument();
  await user.click(within(rowOf('Hemming')).getByRole('button', { name: 'Price' }));
  const dialog = screen.getByRole('dialog', { name: 'Price – Hemming' });
  expect(within(dialog).getByText(/Also covers the 3 lines already recorded/)).toBeInTheDocument();
  expect(within(dialog).queryByText('Price history')).toBeNull(); // nothing to show yet
  await user.type(within(dialog).getByLabelText('New price per piece (₱)'), '1.5');
  await user.click(within(dialog).getByRole('button', { name: 'Save price' }));
  expect(await screen.findByText(/Price saved: ₱1.50 from Dec 10, 2026/)).toBeInTheDocument();
  expect(called(repo, 'setPrice')[0]).toEqual(['setPrice', 'o4', 1.5, '2026-12-10']);
  expect(await within(rowOf('Hemming')).findByText('₱1.50')).toBeInTheDocument();
});

test('New price: today or later; planned price can be cancelled', async () => {
  const { repo, user } = await openCatalog();
  await user.click(within(rowOf('Polo Straight')).getByRole('button', { name: /Open/ }));
  await screen.findByRole('heading', { name: 'Polo Straight' });
  await user.click(within(rowOf('Pocket')).getByRole('button', { name: 'Price' }));
  let dialog = screen.getByRole('dialog', { name: 'Price – Pocket' });
  expect(within(dialog).getByText('₱1.00 per piece')).toBeInTheDocument();
  expect(within(dialog).getByText(/keeps its old price/)).toBeInTheDocument();
  await user.click(within(dialog).getByRole('button', { name: 'Save price' }));
  expect(within(dialog).getByText(/Enter a price above 0/)).toBeInTheDocument();
  await user.type(within(dialog).getByLabelText('New price per piece (₱)'), '1.25');
  const start = within(dialog).getByLabelText('Starts on');
  await user.clear(start);
  await user.type(start, '2026-12-01');
  await user.click(within(dialog).getByRole('button', { name: 'Save price' }));
  expect(within(dialog).getByText('Choose today or a later date.')).toBeInTheDocument();
  expect(called(repo, 'setPrice')).toHaveLength(0);
  await user.clear(start);
  await user.type(start, '2027-01-04');
  await user.click(within(dialog).getByRole('button', { name: 'Save price' }));
  expect(await screen.findByText(/Price saved: ₱1.25 from Jan 4, 2027/)).toBeInTheDocument();
  // Price now stays ₱1.00; the next price shows with its date.
  expect(await within(rowOf('Pocket')).findByText('₱1.25')).toBeInTheDocument();
  expect(within(rowOf('Pocket')).getByText('₱1.00')).toBeInTheDocument();
  expect(within(rowOf('Pocket')).getByText('from Jan 4, 2027')).toBeInTheDocument();

  await user.click(within(rowOf('Pocket')).getByRole('button', { name: 'Price' }));
  dialog = screen.getByRole('dialog', { name: 'Price – Pocket' });
  await user.click(within(dialog).getByRole('button', { name: 'Cancel price' }));
  const ask = screen.getByRole('dialog', { name: 'Cancel this planned price?' });
  expect(within(ask).getByRole('button', { name: 'Cancel' })).toHaveFocus(); // safe default
  await user.click(within(ask).getByRole('button', { name: 'Cancel price' }));
  expect(await screen.findByText('Planned price cancelled.')).toBeInTheDocument();
  expect(called(repo, 'cancelPrice')).toHaveLength(1);
});

test('Switch off a style and an operation: asks first, can switch on again', async () => {
  const { repo, user } = await openCatalog();
  await user.click(within(rowOf('Polo Straight')).getByRole('button', { name: /Open/ }));
  await screen.findByRole('heading', { name: 'Polo Straight' });

  await user.click(within(rowOf('Trim')).getByRole('button', { name: 'Edit' }));
  const form = screen.getByRole('dialog', { name: 'Edit operation' });
  await user.click(within(form).getByRole('button', { name: 'Switch off' }));
  const ask = screen.getByRole('dialog', { name: 'Switch off this operation?' });
  await user.click(within(ask).getByRole('button', { name: 'Switch off' }));
  expect(await screen.findByText('Operation switched off.')).toBeInTheDocument();
  expect(called(repo, 'setOperationActive')[0]).toEqual(['setOperationActive', 'o3', false]);

  await user.click(screen.getByRole('button', { name: 'Switch off' }));
  await user.click(within(screen.getByRole('dialog', { name: 'Switch off this style?' })).getByRole('button', { name: 'Switch off' }));
  expect(await screen.findByText(/workers can't record it/)).toBeInTheDocument();
  expect(called(repo, 'setStyleActive')[0]).toEqual(['setStyleActive', 's1', false]);
  await user.click(screen.getByRole('button', { name: 'Switch on again' }));
  expect(await screen.findByText('Style switched on again.')).toBeInTheDocument();
});

test('Catalog in Filipino', async () => {
  const repo = createFakeRepo({ session: true });
  const user = userEvent.setup();
  render(<App repo={repo} clock={() => NOW} startupLink={noLink} initialLang="fil" />);
  await user.click((await screen.findAllByRole('button', { name: /Katalogo/ }))[0]);
  expect(await screen.findByRole('heading', { name: 'Katalogo at presyo' })).toBeInTheDocument();
  expect(screen.getByText('1 walang presyo', { selector: '.list-table *' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Magdagdag ng style/ })).toBeInTheDocument();
});
