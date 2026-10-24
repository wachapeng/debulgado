// Controller: the Accounting screen. Worked out on this device from the synced orders, expenses
// and cash counts, so it works offline too. Add or edit expenses, count the cash drawer, download CSV.
import * as View from '../views/AccountingView.js';
import * as Accounts from '../models/AccountingModel.js';
import * as Orders from '../models/OrderModel.js';
import { on } from '../core/bus.js';
import { screenState } from '../core/prefs.js';
import { resolveRange, bindRange } from '../views/components/rangePicker.js';
import { modal, askPin, toast, confirmBox, formValues } from '../core/ui.js';
import { localDate, toCentavos, peso, esc, fmtDate } from '../core/format.js';
import { downloadCsv, money } from '../core/csv.js';

const st = screenState('accounting', { preset: 'today', from: '', to: '' });
let root, visible = false, stale = true, data = null;
const count = v => Math.max(0, Math.floor(Number(String(v ?? '').replace(/,/g, '')) || 0));

export function mount(el) {
  root = el;
  resolveRange(st);
  el.innerHTML = View.layout(st);
  bindRange(el.querySelector('[data-range]'), st, load);
  el.addEventListener('click', e => {
    if (e.target.closest('[data-add-expense]')) return editExpense({});
    if (e.target.closest('[data-count]')) return countCash();
    if (e.target.closest('[data-export]')) return exportCsv();
    const ex = e.target.closest('[data-expense]'); if (ex) return editExpense(Accounts.expense(ex.dataset.expense));
    const rc = e.target.closest('[data-remove-count]'); if (rc) return removeCount(rc.dataset.removeCount);
  });
  const refresh = () => { if (visible) load(); else stale = true; };
  on('orders', refresh);
  on('accounting', refresh);
  on('sync', s => { if (s.phase === 'ok') refresh(); });
}

export function show() {
  visible = true;
  const before = st.from + st.to;
  resolveRange(st); // "Today" moves forward after midnight
  if (before !== st.from + st.to) { root.querySelector('[data-k=from]').value = st.from; root.querySelector('[data-k=to]').value = st.to; stale = true; }
  if (stale) load();
}
export function hide() { visible = false; }

/** The cash drawer of one day: starting cash + cash sales − expenses paid from the drawer. */
async function drawerOf(date, opening) {
  const day = Accounts.summarize(await Orders.inRange(date, date), date, date).rows.find(r => r.date === date) || { cash: 0, drawerOut: 0, cashReceipts: 0 };
  return { ...Accounts.drawer(day, opening), receipts: day.cashReceipts };
}

async function load() {
  stale = false;
  const body = root.querySelector('[data-body]');
  data = Accounts.summarize(await Orders.inRange(st.from, st.to), st.from, st.to);
  let box = null;
  if (st.from === st.to) { // one day: show the cash drawer for it
    const counted = Accounts.countFor(st.from);
    box = { ...(await drawerOf(st.from, counted ? counted.opening : Accounts.lastOpening())), count: counted };
  }
  const scroll = root.scrollTop;
  body.innerHTML = View.bodyHtml(data, box);
  root.scrollTop = scroll;
}

// ---------- expenses ----------
async function editExpense(row) {
  if (!row) return;
  const isNew = !row.id;
  if (!isNew && !(await askPin('change an expense'))) return;
  const today = localDate();
  let paidWith = row.paid_with || 'drawer';
  const save = async el => {
    const f = formValues(el);
    const amount = toCentavos(f.amount), description = String(f.description || '').trim();
    if (!(amount > 0)) throw new Error('Enter how much was paid.');
    if (!description) throw new Error('Say what it was for, for example “10 L fresh milk”.');
    if (!f.date || f.date > today) throw new Error('Pick the day it was paid (not a future day).');
    await Accounts.saveExpense({ ...row, date: f.date, category: f.category, description, amount, paid_with: paidWith });
    toast(isNew ? `Expense added: ${peso(amount)}` : 'Expense saved', 'good');
  };
  modal({ title: isNew ? 'Add expense' : 'Edit expense', body: View.expenseForm(row, today), onOpen: el => {
    const hint = () => { el.querySelector('[data-paid-hint]').textContent = View.PAID_HINT[paidWith]; };
    el.querySelector('.seg').addEventListener('click', e => {
      const b = e.target.closest('[data-paid-with]'); if (!b) return;
      paidWith = b.dataset.paidWith;
      el.querySelectorAll('[data-paid-with]').forEach(x => x.classList.toggle('on', x === b));
      hint();
    });
    hint();
    el.querySelectorAll('[name=amount], [name=description]').forEach(i => i.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); el.querySelector('.modal-foot .primary').click(); }
    }));
  }, actions: [
    ...(isNew ? [] : [{ label: 'Delete', cls: 'danger', onClick: async () => {
      if (!(await confirmBox('Delete this expense?', `<b>${esc(row.description)}</b> · ${peso(row.amount)} on ${esc(fmtDate(row.date))} will be removed from the accounts on every device.`, 'Delete', 'danger solid'))) return true;
      await Accounts.removeExpense(row.id);
      toast('Expense deleted');
    } }]),
    { label: 'Cancel' },
    { label: isNew ? 'Add expense' : 'Save', cls: 'primary', onClick: save },
  ] });
}

// ---------- end-of-day cash count ----------
async function countCash() {
  const today = localDate();
  let box = await drawerOf(today, Accounts.lastOpening());
  const m = modal({ title: 'Count the cash', size: 'count', autofocus: false, body: View.countForm({ today, opening: box.opening }), actions: [
    { label: 'Cancel' },
    { label: 'Save count', cls: 'primary', onClick: async () => {
      const typed = [...m.querySelectorAll('[data-bill], [data-coins]')].some(i => i.value.trim() !== '');
      if (!typed) throw new Error('Enter how many of each bill (and the coins) are in the drawer.');
      const date = $('[name=date]').value;
      if (!date || date > today) throw new Error('Pick the day you are counting (not a future day).');
      const counted = countedNow(), note = $('[name=note]').value.trim();
      await Accounts.saveCount({ date, opening: box.opening, cash_sales: box.cashSales, cash_out: box.cashOut, counted, note: note || null });
      const d = counted - box.expected;
      toast(d === 0 ? 'Cash count saved: the drawer matches' : `Cash count saved: ${d < 0 ? 'short' : 'over'} by ${peso(Math.abs(d))}`, d === 0 ? 'good' : d < 0 ? 'bad' : '');
    } }] });
  const $ = s => m.querySelector(s);
  const countedNow = () => Accounts.BILLS.reduce((s, b) => s + b * count($(`[data-bill="${b}"]`).value), 0) + Math.max(0, toCentavos($('[data-coins]').value));
  const draw = () => {
    box = { ...box, ...Accounts.drawer({ cash: box.cashSales, drawerOut: box.cashOut }, Math.max(0, toCentavos($('[name=opening]').value))) };
    for (const b of Accounts.BILLS) $(`[data-line="${b}"]`).textContent = peso(b * count($(`[data-bill="${b}"]`).value));
    $('[data-line="coins"]').textContent = peso(Math.max(0, toCentavos($('[data-coins]').value)));
    const counted = countedNow();
    $('[data-counted]').textContent = peso(counted);
    $('[data-expected]').textContent = peso(box.expected);
    $('[data-expected-how]').textContent = View.expectedHow(box);
    $('[data-result]').innerHTML = View.resultHtml(counted, box.expected);
  };
  m.addEventListener('input', e => { if (!e.target.matches('[name=date], [name=note]')) draw(); });
  $('[name=date]').addEventListener('change', async e => {
    const date = e.target.value || today;
    box = await drawerOf(date, Math.max(0, toCentavos($('[name=opening]').value)));
    draw();
  });
  m.querySelectorAll('.denom input').forEach((input, i, all) => input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); (all[i + 1] || $('[name=note]')).focus(); } // Enter moves down the list
  }));
  draw();
  setTimeout(() => $(`[data-bill="${Accounts.BILLS[0]}"]`).focus(), 60);
}

async function removeCount(id) {
  if (!(await askPin('remove a cash count'))) return;
  if (!(await confirmBox('Remove this cash count?', 'It is removed on every device. You can count the cash again.', 'Remove', 'danger solid'))) return;
  await Accounts.removeCount(id);
  toast('Cash count removed');
}

// ---------- CSV ----------
function exportCsv() {
  if (!data) return;
  const m = modal({ title: 'Download CSV', size: 'narrow', autofocus: false, body: View.exportHtml(data), actions: [{ label: 'Close' }] });
  m.addEventListener('click', async e => {
    const b = e.target.closest('[data-csv]'); if (!b) return;
    if (b.dataset.csv === 'days') downloadDays(); else await downloadEntries();
    m.close();
  });
}

function downloadDays() {
  const head = ['Date', 'Receipts', 'Gross sales', 'Discounts', 'Net sales', 'Cash sales', 'GCash sales', 'Voided receipts', 'Expenses',
    'Expenses paid from the drawer', 'Profit', 'Starting cash', 'Expected cash', 'Counted cash', 'Over / short', 'Counted by', 'Count note'];
  const rows = [...data.rows].reverse().map(r => [r.date, r.receipts, money(r.gross), money(r.discounts), money(r.sales), money(r.cash), money(r.gcash),
    r.voids, money(r.expenses), money(r.drawerOut), money(r.profit), r.count ? money(r.count.opening) : '', r.count ? money(r.drawer.expected) : '',
    r.count ? money(r.count.counted) : '', r.count ? money(r.difference) : '', r.count?.counted_by || '', r.count?.note || '']);
  const t = data.totals;
  rows.push(['Total', t.receipts, money(t.gross), money(t.discounts), money(t.sales), money(t.cash), money(t.gcash), t.voids, money(t.expenses),
    money(t.drawerOut), money(t.profit), '', '', '', t.countedDays ? money(t.difference) : '', '', '']);
  downloadCsv(`accounting_by_day_${data.from}_to_${data.to}.csv`, head, rows);
  toast(`Downloaded ${data.rows.length} day${data.rows.length === 1 ? '' : 's'}`, 'good');
}

const itemsText = o => o.items.map(i => `${i.qty}x ${i.name}${i.addons.length ? ' (+' + i.addons.map(a => a.name).join(', +') + ')' : ''}`).join('; ');

async function downloadEntries() {
  const sales = (await Orders.inRange(data.from, data.to)).filter(o => o.status === 'paid');
  const entries = [
    ...sales.map(o => ({ key: o.date + ' ' + o.created_at.slice(11), row: [o.date, o.created_at.slice(11, 16), 'Sale', o.number,
      itemsText(o) + (o.customer_name ? ` (for ${o.customer_name})` : ''), 'Sales', o.payment_method === 'gcash' ? 'GCash' : 'Cash', money(o.total), '', o.device || ''] })),
    ...data.expenses.map(e => ({ key: e.date + ' 99', row: [e.date, '', 'Expense', '', e.description, Accounts.CATEGORIES[e.category] || 'Other',
      Accounts.PAID_WITH[e.paid_with] || 'Other', '', money(e.amount), e.device || ''] })),
  ].sort((a, b) => a.key.localeCompare(b.key));
  const moneyIn = sales.reduce((s, o) => s + o.total, 0), moneyOut = data.expenses.reduce((s, e) => s + e.amount, 0);
  const rows = [...entries.map(x => x.row), ['Total', '', '', '', '', '', '', money(moneyIn), money(moneyOut), ''],
    ['Profit (money in - money out)', '', '', '', '', '', '', money(moneyIn - moneyOut), '', '']];
  downloadCsv(`accounting_entries_${data.from}_to_${data.to}.csv`, ['Date', 'Time', 'Type', 'Receipt', 'Description', 'Category', 'Paid with',
    'Money in', 'Money out', 'Device'], rows);
  toast(`Downloaded ${sales.length} sales and ${data.expenses.length} expenses`, 'good');
}
