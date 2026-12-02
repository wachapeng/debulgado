// Model: accounting. Money in = sales (from the orders). Money out = expenses entered here.
// Also the end-of-day cash count: what is in the drawer compared with what should be there.
// Expenses and counts are saved on the device first (so they work offline) and synced like
// orders; the newest edit wins, and a removed entry is kept as "deleted" so other devices remove it too.
import { getAll, put } from '../core/db.js';
import { emit } from '../core/bus.js';
import { nowIso, uuid } from '../core/format.js';
import { prefs } from '../core/prefs.js';

export const CATEGORIES = {
  supplies: 'Ingredients & supplies',
  rent: 'Rent',
  utilities: 'Electricity, water & internet',
  salaries: 'Salaries & wages',
  equipment: 'Equipment & repairs',
  other: 'Other',
};
export const CATEGORY_SHORT = { supplies: 'Ingredients', rent: 'Rent', utilities: 'Utilities', salaries: 'Salaries', equipment: 'Equipment', other: 'Other' };
export const PAID_WITH = { drawer: 'Cash from the drawer', gcash: 'Online payment', other: 'Other (bank, owner)' };
export const PAID_SHORT = { drawer: 'Drawer cash', gcash: 'Online', other: 'Other' };
export const BILLS = [100000, 50000, 20000, 10000, 5000, 2000]; // ₱1000 … ₱20 bills, in centavos

const cache = { expenses: [], counts: [] };

export async function load() {
  cache.expenses = await getAll('expenses');
  cache.counts = await getAll('cash_counts');
}

const live = list => list.filter(r => !r.deleted);
const inRange = (list, from, to) => live(list).filter(r => r.date >= from && r.date <= to);
const newestFirst = (a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at);

export const expenses = (from, to) => inRange(cache.expenses, from, to).sort(newestFirst);
export const expense = id => cache.expenses.find(e => e.id === id);
export const counts = (from, to) => inRange(cache.counts, from, to).sort(newestFirst);
/** The latest cash count of a day (a recount replaces the earlier one). */
export const countFor = date => counts(date, date)[0] || null;
/** Starting cash used in the last count, offered again for the next one. */
export const lastOpening = () => [...live(cache.counts)].sort((a, b) => b.created_at.localeCompare(a.created_at))[0]?.opening || 0;

async function store(list, storeName, row) {
  const i = list.findIndex(r => r.id === row.id);
  if (i >= 0) list[i] = row; else list.push(row);
  await put(storeName, row);
  emit('accounting'); emit('local-change');
  return row;
}

/** row: { id?, date, category, description, amount (centavos), paid_with, stock_item_id? } */
export function saveExpense(row) {
  return store(cache.expenses, 'expenses', { stock_item_id: null, deleted: 0, created_at: nowIso(), device: prefs.deviceName,
    ...row, id: row.id || uuid(), updated_at: nowIso(), dirty: 1 });
}
export function removeExpense(id) { const e = expense(id); return e ? saveExpense({ ...e, deleted: 1 }) : null; }

/** row: { date, opening, cash_sales, cash_out, counted, note } (centavos). */
export function saveCount(row) {
  const expected = row.opening + row.cash_sales - row.cash_out;
  return store(cache.counts, 'cash_counts', { deleted: 0, created_at: nowIso(), device: prefs.deviceName, counted_by: prefs.cashier || null,
    ...row, expected, difference: row.counted - expected, id: row.id || uuid(), updated_at: nowIso(), dirty: 1 });
}
export function removeCount(id) {
  const c = cache.counts.find(x => x.id === id);
  return c ? store(cache.counts, 'cash_counts', { ...c, deleted: 1, updated_at: nowIso(), dirty: 1 }) : null;
}

// ---------- the numbers ----------
const emptyDay = date => ({ date, receipts: 0, cashReceipts: 0, gross: 0, discounts: 0, sales: 0, cash: 0, gcash: 0, voids: 0, expenses: 0, drawerOut: 0 });

/** What should be in the drawer for a day: starting cash + cash sales − expenses paid from the drawer. */
export function drawer(day, opening) {
  const expected = opening + day.cash - day.drawerOut;
  return { opening, cashSales: day.cash, cashOut: day.drawerOut, expected };
}

/** Money in and out between from and to (inclusive). orders: every order of those dates (paid and voided). */
export function summarize(orders, from, to) {
  const days = new Map();
  const day = d => { if (!days.has(d)) days.set(d, emptyDay(d)); return days.get(d); };
  for (const o of orders) {
    const r = day(o.date);
    if (o.status !== 'paid') { r.voids++; continue; }
    r.receipts++; r.gross += o.subtotal; r.discounts += o.discount; r.sales += o.total;
    if (o.payment_method === 'gcash') r.gcash += o.total; else { r.cash += o.total; r.cashReceipts++; }
  }
  const exps = expenses(from, to);
  for (const e of exps) { const r = day(e.date); r.expenses += e.amount; if (e.paid_with === 'drawer') r.drawerOut += e.amount; }
  const cashCounts = counts(from, to);
  for (const c of cashCounts) day(c.date);

  const rows = [...days.values()].sort((a, b) => b.date.localeCompare(a.date)).map(r => {
    const count = countFor(r.date);
    const box = count ? drawer(r, count.opening) : null;
    return { ...r, profit: r.sales - r.expenses, count, drawer: box, difference: count ? count.counted - box.expected : null };
  });
  const sum = key => rows.reduce((s, r) => s + (r[key] || 0), 0);
  const counted = rows.filter(r => r.count);
  const byCategory = Object.keys(CATEGORIES).map(k => ({ key: k, label: CATEGORIES[k], short: CATEGORY_SHORT[k], amount: exps.filter(e => e.category === k).reduce((s, e) => s + e.amount, 0),
    entries: exps.filter(e => e.category === k).length })).filter(c => c.amount).sort((a, b) => b.amount - a.amount);
  const totals = { receipts: sum('receipts'), gross: sum('gross'), discounts: sum('discounts'), sales: sum('sales'), cash: sum('cash'), gcash: sum('gcash'),
    voids: sum('voids'), expenses: sum('expenses'), drawerOut: sum('drawerOut'), entries: exps.length,
    countedDays: counted.length, salesDays: rows.filter(r => r.receipts).length, difference: counted.reduce((s, r) => s + r.difference, 0) };
  totals.profit = totals.sales - totals.expenses;
  return { from, to, rows, totals, byCategory, expenses: exps, counts: cashCounts };
}

// ---------- sync ----------
const strip = ({ dirty, ...r }) => r;
export const pendingExpenses = () => cache.expenses.filter(r => r.dirty).map(strip);
export const pendingCounts = () => cache.counts.filter(r => r.dirty).map(strip);

async function markSent(list, storeName, sent) {
  const done = [];
  for (const s of sent || []) { const r = list.find(x => x.id === s.id); if (r && r.updated_at === s.updated_at) { r.dirty = 0; done.push(r); } }
  await put(storeName, ...done);
}
export async function markUploaded(sentExpenses, sentCounts) {
  await markSent(cache.expenses, 'expenses', sentExpenses);
  await markSent(cache.counts, 'cash_counts', sentCounts);
}

async function mergeInto(list, storeName, incoming) {
  const saved = [];
  for (const r of incoming || []) {
    const i = list.findIndex(x => x.id === r.id);
    if (i >= 0 && list[i].dirty && list[i].updated_at > r.updated_at) continue; // our newer edit wins
    const { seq, ...row } = r;
    const clean = { ...row, dirty: 0 };
    if (i >= 0) list[i] = clean; else list.push(clean);
    saved.push(clean);
  }
  await put(storeName, ...saved);
  return saved.length;
}
export async function merge(incomingExpenses, incomingCounts) {
  const n = await mergeInto(cache.expenses, 'expenses', incomingExpenses) + await mergeInto(cache.counts, 'cash_counts', incomingCounts);
  if (n) emit('accounting');
}
export async function markAllForUpload() {
  cache.expenses.forEach(r => { r.dirty = 1; }); cache.counts.forEach(r => { r.dirty = 1; });
  await put('expenses', ...cache.expenses); await put('cash_counts', ...cache.counts);
}
