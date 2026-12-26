/**
 * Module 6 – the PDF and Excel files. `reportSections` turns a report into
 * plain tables once; both files are made from the same tables, in the
 * portal's language. The two libraries (jsPDF and write-excel-file, both
 * free, MIT) load only when a file is made.
 */

import { nameDeleted } from './models.js';

const money = (n) => Number(n).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = (n) => Number(n).toLocaleString('en-PH');

/** [{ title, columns: [{ label, type: 'text'|'int'|'money', width }], rows }] */
export function reportSections(t, f, report) {
  const r = nameDeleted(report, t);
  const text = (label, width = 18) => ({ label, type: 'text', width });
  const int = (label) => ({ label, type: 'int', width: 11 });
  const php = (label) => ({ label: `${label} (PHP)`, type: 'money', width: 16 });
  const place = (v) => (v === 'outside' ? t('workerOutside') : v === 'inside' ? t('workerInside') : '');
  const pending = t('ratePending');
  const s = r.summary;
  return [
    {
      title: t('repSummary'),
      columns: [text(t('repItem'), 34), text(t('repValue'), 20)],
      rows: [
        [t('repEmployees'), whole(s.workers)],
        [t('anWorkDays'), whole(s.workerDays)],
        [t('colPieces'), whole(s.pieces)],
        [`${t('anWorkValue')} (PHP)`, money(s.amount)],
        [`${t('colPaid')} (PHP)`, money(s.paid)],
        [t('repPayments'), whole(s.payments)],
        ...(s.unpriced ? [[t('repUnpriced'), whole(s.unpriced)]] : []),
      ],
    },
    {
      title: t('repEmployees'),
      columns: [text(t('colEmployee'), 26), text(t('colJobRole')), text(t('colWorkerType'), 12), int(t('colDays')),
        int(t('colPieces')), php(t('anWorkValue')), php(t('colPaid'))],
      rows: r.employees.map((e) => [e.name, e.job_role ?? '', place(e.worker_type), e.days, e.pieces, e.amount, e.paid]),
    },
    {
      title: t('repOperations'),
      columns: [text(t('colStyle')), text(t('colOperation'), 26), int(t('repEmployees')), int(t('colPieces')), php(t('anWorkValue'))],
      rows: r.operations.map((o) => [o.style, o.operation, o.workers, o.pieces, o.unpriced && !o.amount ? pending : o.amount]),
    },
    {
      title: t('repPayments'),
      columns: [text(t('repPaidOn'), 13), text(t('colEmployee'), 26), php(t('colAmount')), text(t('repMethod'), 10),
        text(t('repRequestedOn'), 13), text(t('repPaidBy')), text(t('colNotes'), 30)],
      rows: r.payments.map((p) => [f.iso(p.paid_at), p.employee, p.amount, p.method === 'gcash' ? 'GCash' : 'Cash',
        f.iso(p.requested_at), p.reviewer ?? '',
        [p.note, p.adjusted_by && t('repAdjusted', { name: p.adjusted_by, amount: money(p.previous_amount ?? 0) })]
          .filter(Boolean).join(' · ')]),
    },
    {
      title: t('repLines'),
      columns: [text(t('colDate'), 13), text(t('colEmployee'), 26), text(t('colStyle')), text(t('colOperation'), 26),
        int(t('colPieces')), php(t('colRate')), php(t('colAmount')), text(t('colStatus'), 14)],
      rows: r.lines.map((l) => [l.date, l.employee, l.style, l.operation, l.pieces, l.rate ?? pending, l.amount ?? '',
        t(`dayStatus_${l.status}`)]),
    },
    {
      title: t('repDays'),
      columns: [text(t('colDate'), 13), text(t('colEmployee'), 26), text(t('repTimeIn'), 11), text(t('repTimeOut'), 11),
        text(t('colStatus'), 14), text(t('colNotes'), 44)],
      rows: r.days.map((d) => [d.date, d.employee, d.time_in ? f.time(d.time_in) : '', d.time_out ? f.time(d.time_out) : '',
        t(`dayStatus_${d.status}`),
        [d.auto_timed_out && t('flagAutoTimeOut'), d.zero_reason].filter(Boolean).join(' · ')]),
    },
  ];
}

export const reportFileName = (r, kind, ext) => `Dinas-Garments-${kind}-${r.from}-to-${r.to}.${ext}`;

/** The PDF's built-in letters have no ₱ and no fancy dashes or spaces. */
const pdfText = (v) =>
  String(v)
    .replace(/₱/g, 'PHP ')
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/[^\n\x20-\x7e\u00a1-\u00ff]/g, '?');

export async function reportPdf({ title, subtitle, sections, pageLabel, emptyText }) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const left = 36;
  doc.setFontSize(17).setTextColor('#123b5d').setFont('helvetica', 'bold');
  doc.text(pdfText(title), left, 44);
  doc.setFontSize(10).setTextColor('#526575').setFont('helvetica', 'normal');
  doc.text(pdfText(subtitle), left, 61);
  let y = 86;
  for (const s of sections) {
    // A heading never stays alone at the bottom of a page.
    if (y > doc.internal.pageSize.getHeight() - 100) {
      doc.addPage();
      y = 48;
    }
    doc.setFontSize(12).setTextColor('#123b5d').setFont('helvetica', 'bold');
    doc.text(pdfText(s.title), left, y);
    autoTable(doc, {
      startY: y + 8,
      margin: { left, right: left, top: 36, bottom: 40 },
      head: [s.columns.map((c) => pdfText(c.label))],
      body: s.rows.length
        ? s.rows.map((row) =>
            row.map((v, i) => pdfText(typeof v === 'number' ? (s.columns[i].type === 'money' ? money(v) : whole(v)) : (v ?? ''))),
          )
        : [[{ content: pdfText(emptyText), colSpan: s.columns.length }]],
      styles: { fontSize: 8.5, cellPadding: { top: 4, bottom: 4, left: 7, right: 7 }, textColor: '#172b3a', lineColor: '#d8e1e8' },
      headStyles: { fillColor: '#123b5d', textColor: '#ffffff' },
      alternateRowStyles: { fillColor: '#f5f7fa' },
      columnStyles: Object.fromEntries(
        s.columns.map((c, i) => [i, { halign: c.type === 'text' ? 'left' : 'right' }]),
      ),
      didParseCell: (d) => {
        if (d.section === 'head' && s.columns[d.column.index]?.type !== 'text') d.cell.styles.halign = 'right';
      },
    });
    y = doc.lastAutoTable.finalY + 30;
  }
  const pages = doc.getNumberOfPages();
  doc.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor('#526575');
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.text(pdfText(pageLabel(i, pages)), doc.internal.pageSize.getWidth() - left, doc.internal.pageSize.getHeight() - 20, {
      align: 'right',
    });
  }
  return doc.output('blob');
}

/** One sheet per table; numbers stay numbers so Excel can add them up. */
export function excelSheets({ title, subtitle, sections }) {
  const head = (value) => ({ value, fontWeight: 'bold', textColor: '#ffffff', backgroundColor: '#123b5d' });
  return sections.map((s, i) => ({
    sheet: s.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31),
    data: [
      ...(i === 0 ? [[{ value: title, fontWeight: 'bold', fontSize: 14 }], [{ value: subtitle }], [null]] : []),
      s.columns.map((c) => head(c.label)),
      ...s.rows.map((row) =>
        row.map((v, k) => {
          if (typeof v === 'number') return { value: v, format: s.columns[k].type === 'money' ? '#,##0.00' : '#,##0' };
          return v ? { value: String(v), type: String } : null;
        }),
      ),
    ],
    columns: s.columns.map((c) => ({ width: c.width })),
    ...(i === 0 ? {} : { stickyRowsCount: 1 }),
  }));
}

export async function reportExcel(report) {
  const { default: writeExcelFile } = await import('write-excel-file/browser');
  return writeExcelFile(excelSheets(report)).toBlob();
}

/** Hands the file to the browser's downloads. */
export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
