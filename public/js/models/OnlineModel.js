// Model: online orders (sent by customers from their phones), as the POS sees them.
// Needs the internet; everything else on the POS keeps working offline.
//
// How often the POS checks. Every check is one request to Vercel (free plan: 1,000,000 a month and
// 4 hours of server time), so it checks often only when it matters, and only:
//   - on devices set to "Receive online orders" (Settings → This device; on by default), and
//   - while the POS is on screen.
// Then it checks every 3 seconds while a customer is choosing on their phone (their page tells the
// server) and for 90 seconds after their last tap, every 30 seconds otherwise, every 5 minutes when
// phone orders are closed, and quickly again (3, 6, then every 10 s) after a failed check, so it
// reconnects by itself. A device that doesn't receive still looks once when Online orders is opened.
import { api } from '../core/api.js';
import { emit, on } from '../core/bus.js';
import { prefs } from '../core/prefs.js';

const FAST = 3000, NORMAL = 30000, CLOSED = 300000, RETRY = [3000, 6000, 10000];
const ACTIVE_FOR = 90; // seconds after a customer's last tap that the POS keeps checking fast

export const state = { ready: false, open: true, orders: [], error: '', activityAge: null, lateMinutes: 7, expireMinutes: 20,
  spam: [], orderKey: '', sessionMinutes: 30, spamOrders: 10, spamMinutes: 30, receiving: true };
/** This device checks for online orders by itself (Settings → This device → Receive online orders). */
export const receiving = () => prefs.receiveOnline !== false;
let fetchedAt = Date.now();
/** Seconds an order has been waiting, counting on from the server's number. */
export const ageOf = o => (o.age || 0) + (Date.now() - fetchedAt) / 1000;
export const isLate = o => ageOf(o) >= state.lateMinutes * 60;
/** Seconds since the order was sent or last changed by the customer (the 20 minutes count from then). */
export const idleOf = o => (o.idle ?? o.age ?? 0) + (Date.now() - fetchedAt) / 1000;
/** Orders still in the list: nobody opened them within 20 minutes of the last change → gone (the server removes them too). */
export const live = () => state.orders.filter(o => o.opened_by || idleOf(o) < state.expireMinutes * 60);
const seen = new Set();     // orders already announced on this device
const editSeen = new Map(); // order -> the last change by its customer already announced here
const spamSeen = new Set(); // spam blocks already announced
const paidHere = new Set(); // paid on this device; hidden until the server hears about the sale
let timer = 0, busy = false, first = true, started = false, failures = 0, current = null;

const customerOrdering = () => state.open && state.activityAge != null && state.activityAge < ACTIVE_FOR;
export function nextCheckIn() {
  if (failures) return RETRY[Math.min(failures - 1, RETRY.length - 1)];
  return !state.open ? CLOSED : customerOrdering() ? FAST : NORMAL;
}

export async function refresh() {
  if (!prefs.token || busy) return;
  busy = true; current = new AbortController();
  try {
    const data = await api('online', { timeout: 8000, signal: current.signal });
    for (const id of [...paidHere]) if (!data.orders.some(o => o.id === id)) paidHere.delete(id);
    const orders = data.orders.filter(o => !paidHere.has(o.id));
    // The first look only fills the list, without a chime. A device that doesn't receive orders never chimes.
    const quiet = first || !receiving();
    const added = quiet ? [] : orders.filter(o => !seen.has(o.id));
    // A customer changed an order this device already had: announced too (a new order's own changes are not).
    const edited = quiet ? [] : orders.filter(o => o.edited_at && seen.has(o.id) && editSeen.get(o.id) !== o.edited_at);
    orders.forEach(o => { seen.add(o.id); editSeen.set(o.id, o.edited_at || ''); });
    const spam = data.spam || [], spamKey = g => g.id + '|' + g.blocked_at;
    const spamAdded = quiet ? [] : spam.filter(g => !spamSeen.has(spamKey(g)));
    spam.forEach(g => spamSeen.add(spamKey(g)));
    first = false; failures = 0;
    fetchedAt = Date.now();
    Object.assign(state, { ready: true, open: data.open, orders, error: '', activityAge: data.activity_age,
      lateMinutes: data.late_minutes || 7, expireMinutes: data.expire_minutes || 20, spam, orderKey: data.order_key || state.orderKey,
      sessionMinutes: data.session_minutes || 30, spamOrders: data.spam_orders || 10, spamMinutes: data.spam_minutes || 30 });
    emit('online', { added, spamAdded, edited });
    if (data.menu_seq) emit('server-changes', data.menu_seq); // the menu or shop changed on another device: SyncService syncs
  } catch (e) {
    failures++;
    state.error = e.status === 0 ? 'Offline: online orders show up when the internet is back.' : e.message;
    emit('online', { added: [] });
  } finally { busy = false; current = null; }
}

function schedule(ms = nextCheckIn()) {
  clearTimeout(timer);
  if (!receiving()) return; // this device doesn't check by itself
  timer = setTimeout(async () => { if (document.visibilityState === 'visible') await refresh(); schedule(); }, ms);
}
/** Check now. networkChanged: the internet is back, so a check still waiting may be stuck: drop it. */
function checkNow(networkChanged = false) {
  if (!receiving()) return;
  failures = 0;
  if (busy && networkChanged) current?.abort();
  setTimeout(async () => { await refresh(); schedule(); }, 200);
}

export function start() {
  if (started) return;
  started = true;
  state.receiving = receiving();
  if (state.receiving) refresh().then(() => schedule());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkNow(); });
  window.addEventListener('online', () => checkNow(true));
  window.addEventListener('focus', () => { if (failures) checkNow(); });
  // Settings → "Receive online orders on this device" switched: start or stop checking right away.
  on('prefs', name => {
    if (name !== 'receiveOnline' || state.receiving === receiving()) return;
    state.receiving = receiving();
    if (state.receiving) { first = true; checkNow(); } // orders already waiting fill the list without a chime
    else { clearTimeout(timer); current?.abort(); failures = 0; state.error = ''; }
    emit('online', { added: [] });
  });
}

const find = id => state.orders.find(o => o.id === id);
function drop(id) { state.orders = state.orders.filter(o => o.id !== id); emit('online', { added: [] }); }

/** Open an order in this device's ticket. force: take it over from another device. */
export async function take(id, force = false) {
  const o = await api(`online/${encodeURIComponent(id)}/open`, { method: 'POST', body: { force } });
  Object.assign(find(id) || {}, o);
  emit('online', { added: [] });
  return o;
}
/** The ticket was cleared without paying: the order goes back to the list for any device. */
export async function putBack(id) {
  const o = find(id); if (o) { o.opened_by = null; o.opened_by_name = null; emit('online', { added: [] }); }
  try { await api(`online/${encodeURIComponent(id)}/release`, { method: 'POST' }); } catch { /* offline: it frees itself when another device takes it */ }
}
export async function cancel(id) {
  await api(`online/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
  drop(id);
}
/** Paid on this device. The sale reaches the server with the next sync, which marks it paid there. */
export function markPaid(id) { paidHere.add(id); drop(id); }

/** Use whatever the server sent back after an action (list, spam, key) right away. */
function apply(data) {
  Object.assign(state, { open: data.open, spam: data.spam || [], orderKey: data.order_key || state.orderKey });
  data.spam?.forEach(g => spamSeen.add(g.id + '|' + g.blocked_at));
  emit('online', { added: [] });
}
/** It wasn't spam: that phone's orders go back in the list. */
export async function restoreSpam(id) { apply(await api(`online/spam/${encodeURIComponent(id)}/restore`, { method: 'POST' })); await refresh(); }
/** Hide a spam entry (the phone stays blocked until its time is up). */
export async function dismissSpam(id) { apply(await api(`online/spam/${encodeURIComponent(id)}/dismiss`, { method: 'POST' })); }
/** A new order QR code: printed copies of the old one stop working. */
export async function newKey() { apply(await api('online/new-key', { method: 'POST' })); return state.orderKey; }

export async function setOpen(open) {
  const data = await api('online/settings', { method: 'POST', body: { open } });
  state.open = data.open;
  emit('online', { added: [] });
  schedule();
}
