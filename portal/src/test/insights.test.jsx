// Modules 5 and 6 – analytics, reports and the 3-weekly archive (Ken, 2026-12-22).
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App.jsx';
import en from '../i18n/en.json';
import fil from '../i18n/fil.json';
import { format } from '../i18n/index.jsx';
import { changeDrivers, chartBars, niceMax, reportFromJson } from '../lib/insights.js';
import { excelSheets, reportPdf, reportSections } from '../lib/reportFiles.js';
import { NOW, called, createFakeRepo } from './fakeRepo.js';

async function openPage(name, options = {}) {
  const repo = createFakeRepo({ session: true, ...options });
  const user = userEvent.setup();
  render(<App repo={repo} clock={() => NOW} startupLink={{ isPasswordReset: false, linkFailed: false }} />);
  await screen.findByText('Good day, Ken');
  await user.click(within(document.querySelector('.side-nav')).getByRole('button', { name }));
  await screen.findByRole('heading', { level: 1, name });
  return { repo, user };
}
const t = (key, p) => format(en[key] ?? `?${key}`, p);
const f = { iso: (d) => (d ? d.toISOString().slice(0, 10) : ''), time: () => '9:00 AM' };

test('English and Filipino have the same texts and placeholders', () => {
  expect(Object.keys(fil).sort()).toEqual(Object.keys(en).sort());
  const holes = (s) => [...new Set([...s.matchAll(/\{(\w+)[,}]/g)].map((m) => m[1]))].sort();
  for (const k of Object.keys(en).filter((x) => /^(an|rep)[A-Z]|^anDo_/.test(x))) {
    expect([k, holes(fil[k])]).toEqual([k, holes(en[k])]);
  }
});

test('Why it changed: the two parts add up to the whole change', () => {
  const d = changeDrivers({ amount: 240, workerDays: 6 }, { amount: 200, workerDays: 4 });
  expect(d).toEqual({ total: 40, days: 100, perDay: -60 });
  expect(changeDrivers({ amount: 240, workerDays: 6 }, { amount: 0, workerDays: 0 })).toBeNull();
});

test('Chart: a bar per day, a bar per week over 31 days; a round axis', () => {
  const days = (n) => Array.from({ length: n }, (_, i) => ({
    date: new Date(Date.UTC(2026, 10, 2 + i)).toISOString().slice(0, 10), pieces: 1, amount: 2 }));
  expect(chartBars(days(31)).bars).toHaveLength(31);
  const w = chartBars(days(35));
  expect(w).toMatchObject({ weekly: true });
  expect(w.bars).toHaveLength(5);
  expect(w.bars[0]).toEqual({ date: '2026-11-02', pieces: 7, amount: 14 });
  expect([0, 7, 210, 251, 1000].map(niceMax)).toEqual([1, 10, 250, 500, 1000]);
});

test('Analytics: numbers against the period before, prediction, suggestions, low mark, checks', async () => {
  const { repo, user } = await openPage('Analytics');
  await waitFor(() => expect(called(repo, 'analytics')[0]).toEqual(['analytics', '2026-12-14', '2026-12-20']));
  expect(await within(document.querySelector('.kpis')).findAllByText('20%')).toHaveLength(2); // value and pieces
  expect(screen.getByText(/Before = Mon, Dec 7 – Sun, Dec 13/)).toBeInTheDocument();
  expect(screen.getByText('+₱40.00')).toBeInTheDocument(); // why it changed
  expect(screen.getByText('About ₱210.00')).toBeInTheDocument();
  expect(screen.getByText(/20% below their usual per day/)).toBeInTheDocument();
  expect(within(document.querySelector('table.list-table')).getByText('Low')).toBeInTheDocument();
  expect(screen.getByText('Lines changed by Dina').nextSibling).toHaveTextContent('3');
  await user.click(screen.getByRole('button', { name: 'Show as table' }));
  expect(screen.getByRole('button', { name: 'Show as chart' })).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('Period'), 'lastWeek');
  await waitFor(() => expect(called(repo, 'analytics').at(-1)).toEqual(['analytics', '2026-12-07', '2026-12-13']));
  await user.click(screen.getByRole('button', { name: /^Open: Set the price of Polo Jack/ }));
  expect(document.querySelector('.side-item-on')).toHaveTextContent('Catalog');
});

test('Analytics: choose a style to see its operations, with and without output (Ken)', async () => {
  const { repo, user } = await openPage('Analytics');
  const part = await screen.findByRole('region', { name: 'Output per operation' });
  const choose = await within(part).findByLabelText('Choose a style');
  await waitFor(() => expect(called(repo, 'styleTotals')[0]).toEqual(['styleTotals', '2026-12-14', '2026-12-20']));
  const names = () => [...part.querySelectorAll('.op-bars .item-name b')].map((b) => b.textContent);
  // Starts on the style with the most pieces.
  expect(choose).toHaveValue('Polo Straight');
  expect([...choose.options].map((o) => o.value)).toEqual(['Blouse', 'Polo Jack', 'Polo Straight']);
  expect(names()).toEqual(['Pocket', 'Trim']);
  expect(within(part).getByText('Behind')).toBeInTheDocument();
  expect(within(part).getByText('Collar Prep to Body').closest('.idle')).not.toBeNull();
  await user.selectOptions(choose, 'Polo Jack');
  expect(names()).toEqual(['Hemming']);
  expect(within(part).getAllByText(/Pending/).length).toBeGreaterThan(0); // no price: never ₱0.00
  expect(within(part).queryByText(/₱0.00/)).toBeNull();
  expect(part.querySelector('.idle')).toBeNull();
  await user.selectOptions(choose, 'Blouse');
  expect(names()).toEqual([]);
  expect(within(part).getByText('Sew Collar')).toBeInTheDocument();
});

test('Analytics: "not enough data yet" below 2 full weeks', async () => {
  const json = createFakeRepo().analyticsJson;
  await openPage('Analytics', { analyticsJson: { ...json, suggestions: [],
    forecast: { enough: false, weeks: 1, from: '2026-12-21', to: '2026-12-27' } } });
  expect(await screen.findByText(/Not enough data yet/)).toBeInTheDocument();
  expect(screen.getByText('Nothing needs action right now.')).toBeInTheDocument();
});

test('Report tables: same content for PDF and Excel; a missing price is never shown as 0', () => {
  const r = reportFromJson({ ...createFakeRepo().reportJson, from: '2026-12-14', to: '2026-12-20' });
  const s = reportSections(t, f, r);
  expect(s.map((x) => x.title)).toEqual(['Summary', 'Employees', 'Operations', 'Payments', 'Output lines', 'Work days (detail)']);
  for (const x of s) for (const row of x.rows) expect(row).toHaveLength(x.columns.length);
  expect(JSON.stringify(s)).not.toContain('?');
  expect(s[2].rows[1][4]).toBe('Pending');
  expect(s[4].rows[1].slice(5, 7)).toEqual(['Pending', '']);
  expect(s[3].rows[0][6]).toBe('ref 12 · Adjusted by Dina, was PHP 60.00');
  const sheets = excelSheets({ title: 'T', subtitle: 'S', sections: s });
  expect(sheets).toHaveLength(6);
  expect(sheets.every((x) => x.sheet.length <= 31)).toBe(true);
  expect(sheets[1].data[1][5]).toEqual({ value: 70, format: '#,##0.00' }); // a real number
});

test('The PDF is made', async () => {
  const r = reportFromJson({ ...createFakeRepo().reportJson, from: '2026-12-14', to: '2026-12-20', payments: [] });
  const blob = await reportPdf({ title: 'T', subtitle: 'S', sections: reportSections(t, f, r), pageLabel: (a, b) => `${a}/${b}`, emptyText: 'none' });
  expect(blob.type).toBe('application/pdf');
  expect(blob.size).toBeGreaterThan(3000);
});

test('Reports: download a period, and an automatic archive with its own dates', async () => {
  const names = [];
  URL.createObjectURL = () => 'blob:x';
  URL.revokeObjectURL = () => {};
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function save() {
    names.push(this.download);
  });
  const { repo, user } = await openPage('Reports');
  await user.click(await screen.findByRole('button', { name: 'Download PDF' }));
  await waitFor(() => expect(names).toEqual(['Dinas-Garments-Report-2026-12-14-to-2026-12-20.pdf']));
  expect(await screen.findByText('Mon, Dec 14 – Sun, Jan 3 · saved on Mon, Jan 4')).toBeInTheDocument();
  expect(screen.getByText('Day 7 of 21')).toBeInTheDocument();
  const inFile = screen.getByRole('region', { name: 'In this report' });
  expect(within(inFile).getByText('Output lines').nextSibling).toHaveTextContent('2');
  await waitFor(() => expect(screen.getAllByRole('button', { name: /^PDF of/ })[0]).toBeEnabled());
  await user.click(screen.getAllByRole('button', { name: /^PDF of/ })[0]);
  await waitFor(() => expect(names[1]).toBe('Dinas-Garments-Archive-2026-11-23-to-2026-12-13.pdf'));
  expect(called(repo, 'archive')).toEqual([['archive', 'ar1']]);
  click.mockRestore();
});

test('Reports: Download backup saves one file and remembers the day', async () => {
  localStorage.clear();
  const names = [];
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click() {
    names.push(this.download);
  });
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  const user = userEvent.setup();
  const repo = createFakeRepo({ session: true });
  render(<App repo={repo} clock={() => NOW} startupLink={{ isPasswordReset: false, linkFailed: false }} />);
  await user.click(await screen.findByRole('button', { name: 'Reports' }));
  expect(await screen.findByText('No backup yet')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Download backup' }));
  expect(await screen.findByText(/^Last: /)).toBeInTheDocument();
  expect(names).toEqual(['Dinas-Garments-Backup-2026-12-20.json']);
  expect(called(repo, 'backup')).toHaveLength(1);
  click.mockRestore();
});
