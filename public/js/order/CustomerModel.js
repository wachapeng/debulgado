// Model (on the customer's phone): the menu, the cart, the name, and the orders once they are sent.
// Kept in the phone's storage, so a reload or a closed tab loses nothing.
// A sent order can still be changed from the phone while it waits and no cashier has opened it:
// the change is made on a copy (the "draft") and sent with Save changes.
// Ordering needs a "session": scanning the shop's QR code opens the page with its key, and the
// shop then allows this phone to order for 30 minutes. After that, the customer scans again.
import { uuid } from '../core/format.js';
import { categoryColor } from '../core/colors.js';

const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } };

// An order is finished once it is paid, cancelled or removed; until then it is "waiting".
export const FINISHED = ['paid', 'cancelled', 'gone', 'expired', 'spam'];
export const isWaiting = o => !FINISHED.includes(o.status);
/** Where an order stands: waiting, at_counter (a cashier has it open), paid, cancelled, expired, gone or spam. */
export const statusOf = o => (o.status === 'waiting' && o.at_counter ? 'at_counter' : o.status || 'waiting');
/** The customer can still change it: it waits and no cashier has opened it yet. */
export const canEdit = o => !!o && o.status === 'waiting' && !o.at_counter;
const KEEP_FINISHED = 12 * 3600 * 1000; // a finished order drops off the phone's list after 12 hours

/** The orders this phone sent, newest first. (A page from an older version kept only one: 'order:sent'.) */
function loadOrders() {
  const list = read('order:orders', null) || (read('order:sent', null) ? [read('order:sent', null)] : []);
  return list.filter(o => o && o.id && (isWaiting(o) || Date.now() - (o.sent_at || 0) < KEEP_FINISHED));
}

export const state = {
  menu: read('order:menu', null),                       // { open, shop, categories, products, addons }
  cart: read('order:cart', { lines: [], service: 'dine-in', attempt: '' }),
  name: read('order:name', ''),                         // remembered for next time
  note: '',                                             // message for this order (not remembered)
  orders: loadOrders(),                                 // every order sent from this phone (with its status), newest first
  session: read('order:session', null),                 // { id, deadline } from the last QR scan: may order until deadline
  draft: read('order:draft', null),                     // a sent order being changed: { order_id, lines, service, name, note }
};
if (state.draft && !canEdit(state.orders.find(o => o.id === state.draft.order_id))) state.draft = null;
export function save() {
  write('order:cart', state.cart); write('order:name', state.name); write('order:orders', state.orders); write('order:draft', state.draft);
  try { localStorage.removeItem('order:sent'); } catch { /* private mode */ }
}
/** Orders still waiting for the cashier. */
export const waiting = () => state.orders.filter(isWaiting);
/** How many orders one phone may have waiting at the same time (the shop's server says; 5). */
export const maxWaiting = () => state.session?.maxWaiting || 5;

export class ShopError extends Error {
  constructor(message, status, data = {}) { super(message); this.status = status; this.data = data; }
}

async function call(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch('/api/public/' + path, {
      method, cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ShopError("Couldn't reach the shop. Check your internet connection and try again.", 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ShopError(data.error || 'Something went wrong. Please try again.', res.status, data);
  return data;
}

// ---------- the 30 minutes after scanning the QR code ----------
/** Milliseconds left to order (0: scan the QR code again). */
export const sessionLeft = () => (state.session ? Math.max(0, state.session.deadline - Date.now()) : 0);

/** The page was opened from the QR code: ask the shop for 30 minutes of ordering. */
export async function startSession(key) {
  const data = await call('session', { method: 'POST', body: { key } });
  // Counted on this phone's own clock from now, so a phone set to the wrong time still gets its 30 minutes.
  state.session = { id: data.session, deadline: Date.now() + data.expires_in * 1000, minutes: data.minutes, maxWaiting: data.max_waiting };
  write('order:session', state.session);
  return state.session;
}
/** The shop says the time is up (or the phone is blocked). */
export function endSession() {
  if (!state.session) return;
  state.session = { ...state.session, deadline: 0 };
  write('order:session', state.session);
}

/** Tell the shop someone is choosing right now, so the POS checks for orders every 3 seconds.
 *  Sent at most every 20 seconds. Never slows the page down. */
let lastHello = 0;
export function hello(soon = false) {
  const now = Date.now();
  if (now - lastHello < (soon ? 3000 : 20000) || state.menu?.open === false || !sessionLeft()) return;
  lastHello = now;
  fetch('/api/public/hello', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ session: state.session.id }) }).catch(() => {});
}

// ---------- menu ----------
export async function loadMenu() {
  state.menu = await call('menu');
  write('order:menu', state.menu);
  return state.menu;
}
export const product = id => state.menu?.products.find(p => p.id === id);
export const categoryName = id => state.menu?.categories.find(c => c.id === id)?.name || '';
export const colorOf = id => { const list = state.menu?.categories || [], i = list.findIndex(c => c.id === id); return categoryColor(list[i], i); };
export const addonsFor = p => (state.menu?.addons || []).filter(a => a.category_ids.includes(p.category_id));

// ---------- cart ----------
// Taps on the menu and in "Your order" change the basket: the cart, or the draft while an order is being changed.
const keyOf = (pid, ids) => pid + '|' + [...ids].sort().join(',');
const basket = () => state.draft || state.cart;
/** The sent order being changed (null when building a new order). */
export const editing = () => state.draft;

/** Basket lines with their menu details (items no longer on the menu drop out). */
export function lines() {
  return basket().lines.map(l => {
    const p = product(l.product_id);
    if (!p) return null;
    const allowed = addonsFor(p);
    const addons = l.addon_ids.map(id => allowed.find(a => a.id === id)).filter(Boolean);
    return { ...l, product: p, addons, unit: p.price + addons.reduce((s, a) => s + a.price, 0) };
  }).filter(Boolean);
}
export const total = ls => ls.reduce((s, l) => s + l.unit * l.qty, 0);
export const count = ls => ls.reduce((s, l) => s + l.qty, 0);
export function counts() { const c = {}; for (const l of basket().lines) c[l.product_id] = (c[l.product_id] || 0) + l.qty; return c; }

function changed() { if (!state.draft) state.cart.attempt = ''; save(); }
export function add(pid) {
  const b = basket(), key = keyOf(pid, []);
  const found = b.lines.find(l => l.key === key);
  if (found) found.qty = Math.min(20, found.qty + 1); else b.lines.push({ key, product_id: pid, qty: 1, addon_ids: [] });
  changed();
}
export function inc(i) { const l = basket().lines[i]; if (l) l.qty = Math.min(20, l.qty + 1); changed(); }
export function dec(i) {
  const b = basket(), l = b.lines[i]; if (!l) return;
  if (l.qty > 1) l.qty--; else b.lines.splice(i, 1);
  changed();
}
/** One less of a product from its card (the most recently added line). */
export function decProduct(pid) {
  const b = basket();
  for (let i = b.lines.length - 1; i >= 0; i--) if (b.lines[i].product_id === pid) return dec(i);
}
export function toggleAddon(i, aid) {
  const b = basket(), l = b.lines[i]; if (!l) return;
  l.addon_ids = l.addon_ids.includes(aid) ? l.addon_ids.filter(x => x !== aid) : [...l.addon_ids, aid];
  l.key = keyOf(l.product_id, l.addon_ids);
  const dup = b.lines.findIndex((x, j) => j !== i && x.key === l.key);
  if (dup >= 0) { b.lines[dup].qty = Math.min(20, b.lines[dup].qty + l.qty); b.lines.splice(i, 1); }
  changed();
}
export function setService(s) { basket().service = s === 'take-out' ? 'take-out' : 'dine-in'; changed(); }
export const service = () => basket().service;
/** The name and message shown in "Your order": the draft's while an order is being changed. */
export const nameNow = () => (state.draft ? state.draft.name : state.name);
export const noteNow = () => (state.draft ? state.draft.note : state.note);
export function setNote(n) { if (state.draft) { state.draft.note = String(n).slice(0, 300); save(); } else state.note = String(n).slice(0, 300); }
export function setName(n) { if (state.draft) state.draft.name = String(n).slice(0, 40); else state.name = String(n).slice(0, 40); save(); }

// ---------- sending ----------
/** Send the order straight to the POS. */
export async function send() {
  const ls = lines();
  if (!ls.length) throw new ShopError('Your order is empty.', 400);
  if (!state.name.trim()) throw new ShopError('Enter your name first.', 400, { need_name: true });
  state.cart.attempt ||= uuid(); // the same id if it is sent again, so it is never doubled
  save();
  const order = await call('orders', { method: 'POST', body: {
    id: state.cart.attempt, session: state.session?.id, name: state.name.trim(), note: state.note.trim() || undefined, service: state.cart.service,
    items: ls.map(l => ({ product_id: l.product_id, qty: l.qty, addon_ids: l.addon_ids })),
  } });
  // sent_at (this phone's clock): the status checks slow down after 2 minutes. Earlier orders stay in the list.
  state.orders = [{ ...order, sent_at: Date.now(), seen: statusOf(order) }, ...state.orders.filter(o => o.id !== order.id)].slice(0, 12);
  state.note = '';
  state.cart = { lines: [], service: state.cart.service, attempt: '' };
  save();
  return order;
}

// ---------- changing a sent order ----------
/** Copy a waiting order into the draft, to change it. Returns the names of items no longer on the menu (left out). */
export function startEdit(id) {
  const o = state.orders.find(x => x.id === id);
  if (!canEdit(o)) return null;
  const draft = { order_id: o.id, lines: [], service: o.service === 'take-out' ? 'take-out' : 'dine-in', name: o.name || state.name, note: o.note || '' };
  const missing = [];
  for (const item of o.items || []) {
    const p = product(item.product_id);
    if (!p) { missing.push(item.name); continue; }
    const ids = (item.addons || []).map(a => a.id).filter(aid => addonsFor(p).some(a => a.id === aid));
    const key = keyOf(p.id, ids), found = draft.lines.find(l => l.key === key);
    if (found) found.qty = Math.min(20, found.qty + item.qty); else draft.lines.push({ key, product_id: p.id, qty: Math.min(20, item.qty), addon_ids: ids });
  }
  state.draft = draft;
  save();
  return { order: o, missing };
}
/** Stop changing it: the order stays as it was sent. */
export function cancelEdit() { state.draft = null; save(); }
/** Send the changes. The shop refuses if a cashier opened the order meanwhile (data.at_counter). */
export async function saveEdit() {
  const d = state.draft;
  const o = d && state.orders.find(x => x.id === d.order_id);
  if (!o) { cancelEdit(); throw new ShopError('That order is no longer on this phone.', 404, { gone: true }); }
  const ls = lines();
  if (!ls.length) throw new ShopError('Your order is empty. Add something, or ask at the counter to cancel it.', 400, { empty: true });
  if (!d.name.trim()) throw new ShopError('Enter your name first.', 400, { need_name: true });
  const fresh = await call(`orders/${encodeURIComponent(o.id)}/edit`, { method: 'POST', body: {
    key: o.secret, session: state.session?.id, name: d.name.trim(), note: d.note.trim() || undefined, service: d.service,
    items: ls.map(l => ({ product_id: l.product_id, qty: l.qty, addon_ids: l.addon_ids })),
  } });
  state.orders = state.orders.map(x => (x.id === o.id ? { ...x, ...fresh, seen: statusOf(fresh) } : x));
  state.draft = null;
  save();
  return fresh;
}

// ---------- seen by the customer ----------
// The Order status button pulses while an order waits, or when a status changed since the customer last looked.
/** The customer is looking at their orders now. */
export function markSeen() { state.orders = state.orders.map(o => ({ ...o, seen: statusOf(o) })); save(); }
/** Orders whose status changed since the customer last looked. */
export const unseen = () => state.orders.filter(o => o.seen && o.seen !== statusOf(o));

/** Ask the shop about every waiting order at once (one request, however many there are). */
export async function refreshOrders() {
  const list = waiting();
  if (!list.length) return state.orders;
  const data = await call('orders/status', { method: 'POST', body: { orders: list.map(o => ({ id: o.id, key: o.secret })) } });
  const news = new Map((data.orders || []).map(o => [o.id, o]));
  state.orders = state.orders.map(o => (news.has(o.id) ? { ...o, ...news.get(o.id) } : o));
  save();
  return state.orders;
}
/** The customer has seen how their finished orders ended: take them off the list. */
export function forgetFinished() { state.orders = waiting(); save(); }

// ---------- the How to order guide ----------
// It opens each time the page is opened or a QR code is scanned, unless the customer ticked
// "Don't show this again" on this phone. The ? beside the timer always opens it.
export const howtoHidden = () => read('order:howto:hidden', false) === true;
export function setHowtoHidden(hidden) { write('order:howto:hidden', !!hidden); }
