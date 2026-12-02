// Controller: the customer's order page (opened from the order QR code on their own phone).
// Pick items, enter a name, tap Send order: the order appears on the POS, and this page shows its status.
// Scanning the QR code opens this page with the shop's key (/order?k=...). The key is swapped for
// 30 minutes of ordering; after that a "Time's up, scan again" screen covers the page.
import * as M from './CustomerModel.js';
import * as V from './CustomerView.js';

const root = document.getElementById('app');
const $ = sel => root.querySelector(sel);
const ui = { cat: 'all', error: '', showingMenu: false, gate: null, gateText: '', viewingStatus: false };
let sending = false, pollTimer = 0, scanKey = '';
// Photo grid or menu list, remembered on this phone.
let view = (() => { try { return localStorage.getItem('order:view') === 'list' ? 'list' : 'grid'; } catch { return 'grid'; } })();

function toast(message, kind = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = message;
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), kind === 'bad' ? 4500 : 2800);
}

// ---------- rendering ----------
function render() {
  const menu = M.state.menu;
  renderViews();
  if (menu) {
    $('[data-shop]').textContent = menu.shop.name;
    document.title = `Order · ${menu.shop.name}`;
  }
  $('[data-notice]').innerHTML = V.noticeHtml({ open: menu?.open, error: ui.error, waiting: M.waiting() });
  if (!menu) { $('[data-grid]').innerHTML = ui.error ? '' : '<div class="empty" style="grid-column:1/-1">Loading the menu…</div>'; return; }
  if (ui.cat !== 'all' && !menu.categories.some(c => c.id === ui.cat)) ui.cat = 'all';
  $('[data-cats]').innerHTML = V.categoriesHtml(menu.categories, ui.cat);
  renderGrid();
  renderCart();
  renderDone();
}
function renderViews() {
  root.querySelectorAll('[data-view]').forEach(b => { const on = b.dataset.view === view; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
}
function renderGrid() {
  const menu = M.state.menu, grid = $('[data-grid]');
  const list = menu.products.filter(p => ui.cat === 'all' || p.category_id === ui.cat);
  grid.dataset.view = view;
  if (view === 'list') {
    const cats = menu.categories.filter(c => ui.cat === 'all' || c.id === ui.cat);
    const groups = [...cats.map(c => ({ name: c.name, color: M.colorOf(c.id), items: list.filter(p => p.category_id === c.id) })),
      { name: 'Other', color: 'var(--muted)', items: list.filter(p => !menu.categories.some(c => c.id === p.category_id)) }].filter(g => g.items.length);
    grid.innerHTML = V.listHtml(groups, { counts: M.counts() });
    return;
  }
  grid.innerHTML = V.gridHtml(list, { counts: M.counts(), categoryName: M.categoryName, colorOf: M.colorOf, headings: ui.cat === 'all' });
}
function renderCounts() {
  if (view === 'list') return renderGrid(); // the list shows − and the count only on lines in the order
  const c = M.counts();
  root.querySelectorAll('.prod[data-p]').forEach(el => { const n = c[el.dataset.p] || 0; el.classList.toggle('in-cart', !!n); el.querySelector('.count').textContent = n; });
}
function renderCart() {
  const ls = M.lines(), n = M.count(ls), sum = M.total(ls);
  const bar = $('[data-cart-bar]');
  bar.classList.toggle('hidden', !n);
  bar.innerHTML = V.cartBarHtml(n, sum);
  const sheet = $('[data-sheet]');
  const focused = document.activeElement?.matches?.('[data-name]') ? '[data-name]' : document.activeElement?.matches?.('[data-note]') ? '[data-note]' : null;
  sheet.innerHTML = V.sheetHtml({ lines: ls, sum, service: M.state.cart.service, name: M.state.name, note: M.state.note, addonsFor: M.addonsFor,
    colorOf: M.colorOf, open: M.state.menu?.open, full: isFull(), maxWaiting: M.maxWaiting() });
  if (focused) { const i = sheet.querySelector(focused); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
}
/** This phone already has the most orders waiting that it may have (5): Send is off until one is paid. */
const isFull = () => M.waiting().length >= M.maxWaiting();
/** Nothing scrolls behind a sheet or a full screen. */
const lockScroll = () => document.body.classList.toggle('no-scroll',
  ['[data-sheet].open', '[data-done]:not(.hidden)', '[data-gate]:not(.hidden)'].some(sel => $(sel)));
function openSheet(open) {
  if (open) M.hello();
  $('[data-sheet]').classList.toggle('open', open);
  $('[data-sheet-back]').classList.toggle('open', open);
  lockScroll();
}
/** The status screen: every order this phone sent (newest first), until the customer has seen how they ended. */
function renderDone() {
  const show = M.state.orders.length > 0 && !ui.showingMenu;
  $('[data-done]').classList.toggle('hidden', !show);
  if (show) $('[data-done]').innerHTML = V.doneHtml(M.state.orders);
  $('[data-notice]').innerHTML = V.noticeHtml({ open: M.state.menu?.open, error: ui.error, waiting: M.waiting() });
  lockScroll();
  schedulePoll();
}

// ---------- the 30 minutes after scanning ----------
function renderGate() {
  const show = !!ui.gate && !ui.viewingStatus;
  $('[data-gate]').classList.toggle('hidden', !show);
  if (show) $('[data-gate]').innerHTML = V.gateHtml(ui.gate, { text: ui.gateText, minutes: M.state.session?.minutes || 30,
    cartCount: M.count(M.lines()), waiting: M.waiting().length, canRetry: ui.gate === 'error' && !!scanKey });
  tick();
  lockScroll();
}
/** Cover the page: scan first, time is up, blocked, or the scan didn't go through. */
function setGate(kind, text = '') {
  Object.assign(ui, { gate: kind, gateText: text, viewingStatus: false });
  openSheet(false);
  renderGate();
}
/** Swap the QR code's key for 30 minutes of ordering. */
async function scan() {
  try {
    await M.startSession(scanKey);
    scanKey = '';
    Object.assign(ui, { gate: null, gateText: '' });
    renderGate();
    M.hello(true);
  } catch (e) {
    const d = e.data || {};
    if (d.blocked) setGate('blocked', e.message);
    else if (d.need_scan) setGate('invalid');
    else setGate('error', e.message); // offline, or too many scans: "Try again"
  }
}
/** The countdown at the top. When it reaches 0, ordering stops until the next scan. */
function tick() {
  const left = M.sessionLeft(), el = $('[data-timer]');
  el.hidden = !left || !!ui.gate;
  if (left) { el.innerHTML = V.timerHtml(left); el.classList.toggle('warn', left < 5 * 60000); }
  else if (!ui.gate && M.state.session) setGate('expired');
}
function commit() { renderCounts(); renderCart(); M.hello(); }

// ---------- the menu ----------
async function loadMenu() {
  try { await M.loadMenu(); ui.error = ''; } catch (e) { ui.error = M.state.menu ? '' : e.message; if (M.state.menu) toast(e.message, 'bad'); }
  render();
}

// ---------- sending the order ----------
async function sendOrder() {
  const input = $('[data-name]');
  M.setName(input.value);
  if (!M.state.name.trim()) {
    $('[data-name-error]').classList.remove('hidden');
    input.classList.add('invalid');
    input.focus();
    return;
  }
  if (sending) return;
  sending = true;
  const btn = $('[data-send]');
  btn.disabled = true; btn.querySelector('span').textContent = 'Sending…';
  try {
    await M.send();
    openSheet(false);
    ui.showingMenu = false;
    renderGrid(); renderCart(); renderDone();
    navigator.vibrate?.(80);
  } catch (e) {
    const d = e.data || {};
    if (d.session_expired || d.need_scan) { M.endSession(); setGate('expired'); }
    else if (d.blocked) { M.endSession(); setGate('blocked', e.message); M.refreshOrders().then(renderDone, () => {}); }
    else if (d.too_many_waiting) { toast(e.message, 'bad'); M.refreshOrders().then(() => { renderDone(); renderCart(); }, () => {}); }
    else toast(e.message, 'bad');
    if (d.closed || d.menu_changed) await loadMenu();
    renderCart();
  } finally { sending = false; }
}

// ---------- after sending: follow the order ----------
// Checks every 10 seconds while the order waits, then every 15 seconds after the first 2 minutes,
// only while the page is on screen (each check is one request to the shop's server).
// All of the phone's waiting orders are asked about in the same request.
const POLL_FIRST = 10000, POLL_LATER = 15000, SLOWER_AFTER = 2 * 60000;
function schedulePoll() {
  clearTimeout(pollTimer);
  const list = M.waiting();
  if (!list.length) return;
  const newest = Math.max(...list.map(o => o.sent_at || 0));
  const waited = newest ? Date.now() - newest : 0;
  pollTimer = setTimeout(() => { if (document.visibilityState === 'visible') checkOrders(); else schedulePoll(); },
    waited < SLOWER_AFTER ? POLL_FIRST : POLL_LATER);
}
async function checkOrders() {
  const wasFull = isFull();
  try { await M.refreshOrders(); } catch { /* try again next time */ }
  renderDone(); // schedules the next check
  if (isFull() !== wasFull) renderCart(); // an order was paid: Send works again
}

// ---------- taps ----------
function bind() {
  $('[data-cats]').addEventListener('click', e => { const c = e.target.closest('[data-cat]'); if (c) { ui.cat = c.dataset.cat; render(); window.scrollTo({ top: 0 }); } });
  $('[data-views]').addEventListener('click', e => {
    const b = e.target.closest('[data-view]'); if (!b || b.dataset.view === view) return;
    view = b.dataset.view;
    try { localStorage.setItem('order:view', view); } catch { /* private mode */ }
    renderViews(); if (M.state.menu) renderGrid();
  });
  const grid = $('[data-grid]');
  grid.addEventListener('click', e => {
    const dec = e.target.closest('[data-card-dec]'); if (dec) { M.decProduct(dec.dataset.cardDec); return commit(); }
    const inc = e.target.closest('[data-card-inc]'); if (inc) { M.add(inc.dataset.cardInc); return commit(); }
    const p = e.target.closest('[data-p]'); if (p) { M.add(p.dataset.p); commit(); }
  });
  grid.addEventListener('keydown', e => { const p = e.target.closest('[data-p]'); if (p && (e.key === 'Enter' || e.key === ' ') && e.target === p) { e.preventDefault(); M.add(p.dataset.p); commit(); } });
  $('[data-cart-bar]').addEventListener('click', () => openSheet(true));
  $('[data-sheet-back]').addEventListener('click', () => openSheet(false));
  $('[data-notice]').addEventListener('click', e => {
    if (e.target.closest('[data-retry]')) loadMenu();
    if (e.target.closest('[data-view-sent]')) { ui.showingMenu = false; renderDone(); }
  });

  const sheet = $('[data-sheet]');
  sheet.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const d = b.dataset;
    if (d.closeSheet !== undefined) return openSheet(false);
    if (d.inc) { M.inc(Number(d.inc)); return commit(); }
    if (d.dec) { M.dec(Number(d.dec)); commit(); if (!M.lines().length) openSheet(false); return; }
    if (d.addon) { M.toggleAddon(Number(d.line), d.addon); return commit(); }
    if (d.service) { M.setService(d.service); return renderCart(); }
    if (d.send !== undefined) return sendOrder();
  });
  sheet.addEventListener('input', e => {
    if (e.target.matches('[data-note]')) M.setNote(e.target.value);
    if (e.target.matches('[data-name]')) {
      M.setName(e.target.value); M.hello();
      if (e.target.value.trim()) { e.target.classList.remove('invalid'); $('[data-name-error]').classList.add('hidden'); }
    }
  });
  sheet.addEventListener('keydown', e => { if (e.target.matches('[data-name]') && e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });

  $('[data-done]').addEventListener('click', e => {
    if (!e.target.closest('[data-new-order]')) return;
    // Finished orders have been seen: they leave the list. Waiting ones stay (the notice on the menu leads back to them).
    ui.showingMenu = M.waiting().length > 0;
    M.forgetFinished();
    ui.viewingStatus = false;
    renderDone(); renderGate(); renderCart(); window.scrollTo({ top: 0 });
  });
  $('[data-gate]').addEventListener('click', e => {
    if (e.target.closest('[data-retry-scan]')) return scan();
    if (e.target.closest('[data-gate-status]')) { Object.assign(ui, { viewingStatus: true, showingMenu: false }); renderGate(); renderDone(); }
  });

  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    openSheet(false);
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (M.waiting().length) checkOrders(); else schedulePoll(); } });
}

// ---------- start ----------
root.innerHTML = V.layout();
bind();
render();
const opened = new URLSearchParams(location.search).get('k');
if (opened) {
  scanKey = opened;
  history.replaceState(null, '', location.pathname); // the key isn't left in the address bar (or in a shared link)
  scan();
} else if (!M.sessionLeft()) setGate(M.state.session ? 'expired' : 'scan');
setInterval(tick, 1000);
tick();
loadMenu().then(() => { if (M.state.cart.lines.length) M.hello(); });
if (M.waiting().length) checkOrders(); // how the orders stand now
