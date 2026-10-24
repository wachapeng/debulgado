// CSV files (open in Excel or Google Sheets).
// Names typed on customers' phones end up in these files, so a cell that starts like a spreadsheet
// formula (= + - @) is written as plain text and can never run as a formula.

const looksLikeFormula = s => /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s);
const cell = v => {
  let s = String(v ?? '');
  if (typeof v === 'string' && looksLikeFormula(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Centavos to "1234.50" (empty when there is no amount). */
export const money = c => (c == null ? '' : (c / 100).toFixed(2));

export function csvText(head, rows) {
  return '﻿' + [head, ...rows].map(r => r.map(cell).join(',')).join('\r\n');
}

export function downloadCsv(fileName, head, rows) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csvText(head, rows)], { type: 'text/csv;charset=utf-8' }));
  a.download = fileName;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
