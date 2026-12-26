// Deleting in the Catalog, the day table and the unpaid output per employee
// (Ken, 2026-12-26).
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App.jsx';
import { format } from '../i18n/index.jsx';
import en from '../i18n/en.json';
import { excelSheets } from '../lib/reportFiles.js';
import { unpaidSections } from '../pages/UnpaidDialog.jsx';
import { NOW, called, createFakeRepo } from './fakeRepo.js';

async function openPage(name) {
  const repo = createFakeRepo({ session: true });
  const user = userEvent.setup();
  render(<App repo={repo} clock={() => NOW} startupLink={{ isPasswordReset: false, linkFailed: false }} />);
  await screen.findByText('Good day, Ken');
  await user.click(screen.getAllByRole('button', { name })[0]);
  return { repo, user };
}
const table = () => document.querySelector('table.list-table');

describe('Catalog: what can be added can be deleted', () => {
  test('a style nobody used: one question, then it is gone', async () => {
    const { repo, user } = await openPage(/^Catalog/);
    await user.click(await within(await screen.findByRole('table')).findByRole('button', { name: 'Delete: Old Blouse' }));
    const ask = screen.getByRole('dialog', { name: 'Delete Old Blouse?' });
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(called(repo, 'deleteStyle')).toHaveLength(0);
    await user.click(document.querySelector('.card-with-bin [aria-label="Delete: Old Blouse"]'));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(within(table()).queryByText('Old Blouse')).toBeNull());
    expect(called(repo, 'deleteStyle')).toEqual([['deleteStyle', 's3']]);
  });

  test('while someone is recording it is not deleted, and the portal says when', async () => {
    const { repo, user } = await openPage(/^Catalog/);
    repo.deleteStyle = async () => {
      throw { message: 'SOMEONE_RECORDING', code: 'P0001' };
    };
    await user.click(await within(await screen.findByRole('table')).findByRole('button', { name: 'Delete: Old Blouse' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText(/still recording output. Delete it when everyone has timed out/)).toBeInTheDocument();
    expect(within(table()).getByText('Old Blouse')).toBeInTheDocument();
  });

  test('an operation: unused goes at once, a used one is switched off first', async () => {
    const { repo, user } = await openPage(/^Catalog/);
    await user.click(await screen.findByRole('button', { name: 'Open: Polo Straight' }));
    await user.click(within(table()).getByRole('button', { name: 'Delete: Pocket' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Delete Pocket?' })).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(within(table()).queryByText('Pocket')).toBeNull());

    const used = 'Delete: Collar Prep to Body';
    await user.click(within(table()).getByRole('button', { name: used }));
    const first = screen.getByRole('dialog', { name: 'Switch off Collar Prep to Body first?' });
    await user.click(within(first).getByRole('button', { name: 'Switch off' }));
    expect(await within(table()).findByText('Switched off')).toBeInTheDocument();
    expect(called(repo, 'deleteOperation')).toEqual([['deleteOperation', 'o2']]);
    await user.click(within(table()).getByRole('button', { name: used }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(within(table()).queryByText('Collar Prep to Body')).toBeNull());
  });

  test('deleting the opened style goes back to the list', async () => {
    const { repo, user } = await openPage(/^Catalog/);
    await user.click(await screen.findByRole('button', { name: 'Open: Old Blouse' }));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('heading', { name: 'Catalog and prices' })).toBeInTheDocument();
    expect(called(repo, 'deleteStyle')).toHaveLength(1);
  });
});

describe('Unpaid output of one employee', () => {
  test('from Work & pay: every day as the table of the app, and the saved copies', async () => {
    const { user } = await openPage(/^Work & pay/);
    await user.click(await screen.findByRole('button', { name: 'View: Maria Reyes' }));
    await user.click(screen.getByRole('button', { name: 'Unpaid output' }));
    const dialog = screen.getByRole('dialog', { name: 'Unpaid output – Maria Reyes' });
    const day = await within(dialog).findByRole('table');
    expect(within(day).getAllByRole('columnheader').map((x) => x.textContent)).toEqual(['Operation', 'Pieces', 'Rate', 'Amount']);
    const row = within(day).getByText('Pocket').closest('tr');
    expect([...row.cells].slice(1).map((c) => c.textContent)).toEqual(['30', '₱1.00', '₱30.00']);
    expect(day.querySelector('tfoot').textContent).toBe('Total40₱30.00');
    expect(within(day).queryByText('₱0.00')).toBeNull(); // Hemming has no price: Pending
    expect(within(dialog).getByRole('button', { name: /^Excel of/ })).toBeEnabled();
  });

  test('the records are broken: a saved copy can still be downloaded', async () => {
    const names = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click() {
      names.push(this.download);
    });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const { repo, user } = await openPage(/^Accounts/);
    repo.broken = true;
    await user.click((await screen.findAllByRole('button', { name: /Maria Reyes/ }))[0]);
    await user.click(await screen.findByRole('button', { name: 'Unpaid output' }));
    const dialog = screen.getByRole('dialog', { name: 'Unpaid output – Maria Reyes' });
    expect(await within(dialog).findByText(/can't be read now/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Download Excel' })).toBeDisabled();
    await user.click(await within(dialog).findByRole('button', { name: /^Excel of/ }));
    await waitFor(() => expect(names).toEqual(['Unpaid-Maria-Reyes-2026-12-20.xlsx']), { timeout: 4000 });
    click.mockRestore();
  });

  test('the Excel has every line, real numbers and the total', () => {
    const u = createFakeRepo().unpaidOf('m');
    const t = (k, p) => format(en[k], p);
    const [lines, days] = unpaidSections(t, { time: () => '8:00 AM' }, u);
    expect(lines.rows).toEqual([
      ['2026-12-19', 'Polo Straight', 'Pocket', 30, 1, 30, 'Awaiting Dina'],
      ['2026-12-19', 'Polo Jack', 'Hemming', 10, 'Pending', 'Pending', 'Awaiting Dina'],
      ['Total', '', '', 40, '', 30, ''],
    ]);
    expect(days.rows).toHaveLength(1);
    expect(excelSheets({ title: 'x', subtitle: 'y', sections: [lines, days] })).toHaveLength(2);
  });
});
