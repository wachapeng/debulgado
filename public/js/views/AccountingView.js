// View: the Accounting screen (money in and out), the expense window, the cash count window
// and the CSV choice. The controller handles the taps.
// Layout: header band with the two actions, the date range with Export CSV, four cards
// (sales received, recorded expenses, operating balance, cash drawer), a short note,
// the daily summary, recent expenses, then cash counts and expenses by kind.
import { esc, peso, fmtDate, fmtDay, fmtTime, isNative } from '../core/format.js';
import { ICON, field } from '../core/ui.js';
import { rangeSelectHtml } from './components/rangePicker.js';
import { barList } from './components/charts.js';
import { CATEGORIES, PAID_SHORT, BILLS } from '../models/AccountingModel.js';

export const layout = st => `
  <div class="page-head band">
    <div><h1>Accounting</h1><p>Review sales, expenses and cash movement for the shop.</p></div>
    <div class="row">
      <button class="btn" data-count>${ICON.cash} Count the cash</button>
      <button class="btn primary" data-add-expense>${ICON.plus} Add expense</button></div></div>
  <div class="acc-range" data-range>${rangeSelectHtml(st)}
    ${isNative() ? '' : `<button class="btn" data-export>${ICON.download} Export CSV</button>`}</div>
  <div data-body></div>`;

/** "Exact", "Short ₱50" or "Over ₱20" (or "Last count: exact" with a prefix). */
export function diffHtml(d, prefix = '') {
  if (d == null) return '<span class="muted small">Not counted</span>';
  const word = d === 0 ? 'exact' : d < 0 ? `short ${peso(-d)}` : `over ${peso(d)}`;
  return `<span class="badge ${d === 0 ? 'good' : d < 0 ? 'bad' : 'warn'}">${prefix ? prefix + word : word[0].toUpperCase() + word.slice(1)}</span>`;
}
const range = d => `${esc(fmtDate(d.from))}${d.from !== d.to ? ' – ' + esc(fmtDate(d.to)) : ''}`;
const entries = n => `${n} entr${n === 1 ? 'y' : 'ies'}`;

/** box: the cash drawer to show ({ expected, count, … }); for one day it is that day, for longer ranges the latest count. */
function kpisHtml(d, box) {
  const t = d.totals;
  let drawer;
  if (box?.count) {
    drawer = `<div class="kpi"><span class="label">Cash drawer</span><span class="value">${peso(box.count.counted)}</span>
      <span class="sub">${diffHtml(box.count.counted - box.expected, 'Last count: ')} <span class="muted">expected ${peso(box.expected)}</span></span></div>`;
  } else if (box) {
    drawer = `<div class="kpi"><span class="label">Cash drawer</span><span class="value">${peso(box.expected)}</span>
      <span class="sub"><span class="badge">Not counted yet</span> <span class="muted">expected now</span></span></div>`;
  } else {
    drawer = `<div class="kpi"><span class="label">Cash drawer</span><span class="value">–</span><span class="sub">No cash count for these dates</span></div>`;
  }
  return `<div class="kpis acc-kpis">
    <div class="kpi"><span class="label">Sales received</span><span class="value">${peso(t.sales)}</span>
      <span class="sub"><span class="badge cash">Cash ${peso(t.cash)}</span> <span class="badge gcash">Online ${peso(t.gcash)}</span></span></div>
    <div class="kpi"><span class="label">Recorded expenses</span><span class="value">${peso(t.expenses)}</span>
      <span class="sub">${t.entries ? `${entries(t.entries)}${t.drawerOut ? ` · ${peso(t.drawerOut)} from the drawer` : ''}` : 'Expenses entered in the system'}</span></div>
    <div class="kpi profit ${t.profit < 0 ? 'loss' : ''}"><span class="label">Operating balance estimate</span><span class="value">${peso(t.profit)}</span>
      <span class="sub">Sales minus recorded expenses</span></div>
    ${drawer}</div>`;
}

const note = `<p class="acc-note">This is a simple estimate: sales minus the expenses recorded here. It is not a full profit-and-loss statement.
  Ingredients only count when you record what you paid for them (Add expense, or “Paid for it” when stock arrives in Inventory).</p>`;

function daysHtml(d) {
  const t = d.totals;
  return `<div class="panel acc-days"><div class="panel-head"><div><h2>Daily summary</h2><p class="muted small">Compare recorded sales and expenses by day.</p></div></div>
    ${d.rows.length ? `<div class="table-wrap"><table class="acc-table">
      <thead><tr><th>Date</th><th class="num">Paid orders</th><th class="num">Sales</th><th class="num">Cash</th><th class="num">Online</th><th class="num">Expenses</th><th class="num">Balance est.</th><th>Cash count</th></tr></thead>
      <tbody>${d.rows.map(r => `<tr>
        <td><b>${esc(fmtDay(r.date))}</b>${r.voids ? `<div class="muted small">${r.voids} voided</div>` : ''}</td>
        <td class="num">${r.receipts}</td><td class="num">${peso(r.sales)}</td><td class="num">${peso(r.cash)}</td><td class="num">${peso(r.gcash)}</td>
        <td class="num">${r.expenses ? '−' + peso(r.expenses) : peso(0)}</td>
        <td class="num"><b class="${r.profit < 0 ? 'bad-text' : 'good-text'}">${peso(r.profit)}</b></td>
        <td>${diffHtml(r.difference)}</td></tr>`).join('')}</tbody>
      ${d.rows.length > 1 ? `<tfoot><tr><td>Total</td><td class="num">${t.receipts}</td><td class="num">${peso(t.sales)}</td><td class="num">${peso(t.cash)}</td>
        <td class="num">${peso(t.gcash)}</td><td class="num">${t.expenses ? '−' + peso(t.expenses) : peso(0)}</td>
        <td class="num"><span class="${t.profit < 0 ? 'bad-text' : 'good-text'}">${peso(t.profit)}</span></td>
        <td>${t.countedDays ? diffHtml(t.difference) : ''}</td></tr></tfoot>` : ''}
    </table></div>`
    : `<div class="empty"><b>No sales or expenses from ${range(d)}.</b>Pick other dates, or add an expense.</div>`}</div>`;
}

function expensesHtml(d) {
  const list = d.expenses;
  return `<div class="panel acc-expenses"><div class="panel-head"><div><h2>Recent expenses</h2><p class="muted small">Expenses recorded by the shop. Tap one to change it.</p></div>
      <div class="row"><button class="btn sm" data-add-expense>${ICON.plus} Add</button>${isNative() || !list.length ? '' : `<button class="btn sm" data-export-expenses>${ICON.download} Export</button>`}</div></div>
    ${list.length ? `<div class="exp-list">${list.map(e => `<button class="exp-row" data-expense="${esc(e.id)}">
      <span class="exp-date">${esc(fmtDate(e.date).replace(/, \d{4}$/, ''))}</span>
      <span class="exp-main"><b>${esc(e.description)}</b><span class="muted small">${esc(CATEGORIES[e.category] || 'Other')} · ${esc(PAID_SHORT[e.paid_with] || 'Other')}${e.stock_item_id ? ' · from Inventory' : ''}${e.dirty ? ' · <span class="badge warn">not uploaded yet</span>' : ''}</span></span>
      <span class="exp-amt">−${peso(e.amount)}</span></button>`).join('')}</div>`
      : `<div class="empty"><b>No expenses for these dates.</b>Add one whenever the shop pays for something: ingredients, rent, electricity, salaries…</div>`}</div>`;
}

function categoriesHtml(d) {
  return `<div class="panel"><div class="panel-head"><div><h2>Expenses by kind</h2><p class="muted small">Where the money went.</p></div></div>
    ${d.byCategory.length ? barList(d.byCategory.map(c => ({ label: c.short, value: c.amount, text: peso(c.amount), sub: entries(c.entries) })))
      : '<p class="muted small" style="margin:0">Nothing recorded for these dates.</p>'}</div>`;
}

function countsHtml(d) {
  return `<div class="panel"><div class="panel-head"><div><h2>Cash counts</h2><p class="muted small">The drawer at closing, compared with what should be there.</p></div>
      <button class="btn sm" data-count>${ICON.cash} Count</button></div>
    ${d.counts.length ? `<div class="count-list">${d.counts.map(c => {
      const row = d.rows.find(r => r.date === c.date);
      const expected = row ? c.opening + row.cash - row.drawerOut : c.expected; // with every sale synced so far
      return `<div class="count-row">
        <div class="cr-when"><b>${esc(fmtDay(c.date))}</b><span class="muted small">${esc(fmtTime(c.created_at))}${c.counted_by ? ' · ' + esc(c.counted_by) : ''}${c.device ? ' · ' + esc(c.device) : ''}</span>
          ${c.note ? `<span class="small cr-note">“${esc(c.note)}”</span>` : ''}</div>
        <div class="num"><span class="muted small">Expected</span>${peso(expected)}</div>
        <div class="num"><span class="muted small">Counted</span>${peso(c.counted)}</div>
        <div class="cr-diff">${diffHtml(c.counted - expected)}</div>
        <button class="x" data-remove-count="${esc(c.id)}" aria-label="Remove this count" title="Remove this count">×</button></div>`;
    }).join('')}</div>`
      : '<p class="muted small" style="margin:0">No cash counts for these dates. At closing, count the cash in the drawer: the POS shows if it is short or over.</p>'}</div>`;
}

export function bodyHtml(d, box) {
  return `${kpisHtml(d, box)}${note}${daysHtml(d)}${expensesHtml(d)}
    <div class="acc-grid">${countsHtml(d)}${categoriesHtml(d)}</div>`;
}

// ---------- the expense window ----------
export const expenseForm = (e, today) => `<div class="stack">
  <div class="grid2">${field('Amount (₱)', `<input name="amount" inputmode="decimal" autocomplete="off" value="${e.amount ? e.amount / 100 : ''}" placeholder="0.00" data-autofocus>`)}
    ${field('Date paid', `<input name="date" type="date" value="${esc(e.date || today)}" max="${today}">`)}</div>
  ${field('What for', `<select name="category">${Object.entries(CATEGORIES).map(([k, v]) => `<option value="${k}" ${k === (e.category || 'supplies') ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`)}
  ${field('Description', `<input name="description" maxlength="200" value="${esc(e.description || '')}" placeholder="e.g. 10 L fresh milk from the supplier">`)}
  <div class="f"><span>Paid with</span><div class="seg wide" role="group" aria-label="Paid with">${Object.entries(PAID_SHORT).map(([k, v]) =>
    `<button type="button" data-paid-with="${k}" class="${k === (e.paid_with || 'drawer') ? 'on' : ''}">${esc(v)}</button>`).join('')}</div></div>
  <p class="muted small paid-hint" data-paid-hint></p></div>`;

export const PAID_HINT = {
  drawer: 'Taken from the cash drawer: the cash count expects that much less.',
  gcash: 'Paid online (GCash, Maya, bank transfer…). The cash drawer is not affected.',
  other: 'Paid another way (bank, or the owner’s own money). The cash drawer is not affected.',
};

// ---------- the cash count window ----------
export const countForm = ({ today, opening, note: text = '' }) => `<div class="stack count-form">
  <div class="grid2">${field('Day', `<input name="date" type="date" value="${today}" max="${today}">`)}
    ${field('Starting cash (change fund)', `<input name="opening" inputmode="decimal" autocomplete="off" value="${opening ? opening / 100 : ''}" placeholder="0">`)}</div>
  <div class="denoms" role="group" aria-label="Cash in the drawer">
    <div class="denoms-head muted small">Count what is in the drawer now</div>
    ${BILLS.map(b => `<label class="denom"><span>${peso(b)} ×</span><input data-bill="${b}" inputmode="numeric" autocomplete="off" placeholder="0" aria-label="Number of ${peso(b)} bills"><b data-line="${b}">${peso(0)}</b></label>`).join('')}
    <label class="denom coins"><span>Coins (total ₱)</span><input data-coins inputmode="decimal" autocomplete="off" placeholder="0" aria-label="Coins, total in pesos"><b data-line="coins">${peso(0)}</b></label>
  </div>
  <div class="count-sum">
    <div><span>Counted</span><b data-counted>${peso(0)}</b></div>
    <div><span>Expected</span><b data-expected>…</b></div>
    <div class="count-result" data-result></div>
  </div>
  <p class="muted small" style="margin:0" data-expected-how></p>
  ${field('Note (optional)', `<input name="note" maxlength="200" value="${esc(text)}" placeholder="e.g. ₱50 short: change given twice">`)}</div>`;

export const expectedHow = b => `Expected = starting cash ${peso(b.opening)} + cash sales ${peso(b.cashSales)}${b.receipts != null ? ` (${b.receipts} cash receipt${b.receipts === 1 ? '' : 's'})` : ''} − expenses paid from the drawer ${peso(b.cashOut)}. Sales on other devices count once they have synced.`;

export function resultHtml(counted, expected) {
  const d = counted - expected;
  if (!counted) return '<span class="muted small">Enter the bills and coins in the drawer.</span>';
  if (d === 0) return '<span class="badge good big">Exact. The drawer matches.</span>';
  return d < 0 ? `<span class="badge bad big">Short by ${peso(-d)}</span>` : `<span class="badge warn big">Over by ${peso(d)}</span>`;
}

// ---------- download ----------
export const exportHtml = d => `<p class="muted" style="margin-top:0">For ${range(d)}. Opens in Excel or Google Sheets.</p>
  <div class="export-choices">
    <button class="choice" data-csv="days"><b>Daily summary</b><span>One row per day: sales, cash, online payments, expenses, balance and the cash count.</span></button>
    <button class="choice" data-csv="entries"><b>Every sale and expense</b><span>One row per receipt and per expense, with money in and money out.</span></button>
    <button class="choice" data-csv="expenses"><b>Expenses only</b><span>Each expense with its kind, how it was paid and the device.</span></button>
  </div>`;
