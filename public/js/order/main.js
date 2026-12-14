// Controller: the customer's order page (opened from the order QR code on their own phone).
// Pick items, enter a name, tap Send order: the order appears on the POS, and the Order status pop-up
// shows how it stands. Until a cashier opens it, Edit order on its ticket lets the customer change it.
// A short "How to order" guide opens each time the page opens or a QR code is scanned (unless hidden).
// Scanning the QR code opens this page with the shop's key (/order?k=...). The key is swapped for
// 30 minutes of ordering; after that a "Time's up, scan again" screen covers the page.
import * as M from './CustomerModel.js';
import * as V from './CustomerView.js';

const root = document.getElementById('app');
const $ = sel => root.querySelector(sel);
const ui = { cat: 'all', error: '', gate: null, gateText: '', pop: false, popTitle: '', howto: -1 }; // howto: the guide's step, -1 = closed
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
  renderNotice();
  if (!menu) { $('[data-grid]').innerHTML = ui.error ? '' : '<div class="empty" style="grid-column:1/-1">Loading the menu…</div>'; return; }
  if (ui.cat !== 'all' && !menu.categories.some(c => c.id === ui.cat)) ui.cat = 'all';
  $('[data-cats]').innerHTML = V.categoriesHtml(menu.categories, ui.cat);
  renderGrid();
  renderCart();
  renderStatus();
  if (ui.howto >= 0) renderHowto(); // the menu came in: its pictures use this shop's first item
}
/** The notices at the top, and the Order status button (it pulses while an order waits, or after a status changed). */
function renderNotice() {
  $('[data-notice]').innerHTML = V.noticeHtml({ open: M.state.menu?.open, error: ui.error });
  $('[data-status]').innerHTML = V.statusButtonHtml(M.state.orders, M.waiting().length > 0 || M.unseen().length > 0);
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
  const ls = M.lines(), n = M.count(ls), sum = M.total(ls), draft = M.editing();
  const bar = $('[data-cart-bar]');
  bar.classList.toggle('hidden', !n && !draft); // while changing an order, the bar stays (it leads back to Save or Cancel)
  bar.classList.toggle('editing', !!draft);
  bar.classList.toggle('pulse', !!(n || draft)); // grows and shrinks like Order status, so it isn't missed
  bar.innerHTML = V.cartBarHtml(n, sum, draft ? editedName(draft) : null);
  const sheet = $('[data-sheet]');
  const focused = document.activeElement?.matches?.('[data-name]') ? '[data-name]' : document.activeElement?.matches?.('[data-note]') ? '[data-note]' : null;
  const scrolled = sheet.querySelector('.c-sheet-body')?.scrollTop || 0; // a tap on + or an add-on keeps the list where it was
  sheet.innerHTML = V.sheetHtml({ lines: ls, sum, service: M.service(), name: M.nameNow(), note: M.noteNow(), addonsFor: M.addonsFor,
    colorOf: M.colorOf, open: M.state.menu?.open, full: isFull(), maxWaiting: M.maxWaiting(), editing: draft ? { name: editedName(draft) } : null });
  sheet.querySelector('.c-sheet-body').scrollTop = scrolled;
  if (focused) { const i = sheet.querySelector(focused); i.focus({ preventScroll: true }); i.setSelectionRange(i.value.length, i.value.length); }
}
/** The name on the order being changed, as it was sent. */
const editedName = d => M.state.orders.find(o => o.id === d.order_id)?.name || d.name;
/** This phone already has the most orders waiting that it may have (5): Send is off until one is paid. */
const isFull = () => M.waiting().length >= M.maxWaiting();
/** Nothing scrolls behind a sheet, a pop-up or a full screen. */
const lockScroll = () => document.body.classList.toggle('no-scroll',
  ['[data-sheet].open', '[data-pop].open', '[data-howto].open', '[data-gate]:not(.hidden)'].some(sel => $(sel)));
function openSheet(open) {
  if (open) M.hello();
  $('[data-sheet]').classList.toggle('open', open);
  $('[data-sheet-back]').classList.toggle('open', open);
  lockScroll();
}
/** The Order status button, and the pop-up when it is open: every order this phone sent (newest first),
 *  until the customer has seen how they ended. */
function renderStatus() {
  if (ui.pop && !M.state.orders.length) return openPop(false);
  if (ui.pop) {
    const pop = $('[data-pop]'), scrolled = pop.querySelector('.c-pop-body')?.scrollTop || 0;
    pop.innerHTML = V.statusHtml(M.state.orders, { title: ui.popTitle });
    pop.querySelector('.c-pop-body').scrollTop = scrolled;
    M.markSeen(); // looking at them now
  }
  renderNotice();
  lockScroll();
  schedulePoll();
}
/** Open or close the Order status pop-up. Closing it: finished orders have been seen, so they leave the list.
 *  title: a heading for this time only (after a change: "Order updated!"). */
function openPop(open, title = '') {
  if (open && !M.state.orders.length) return;
  const was = ui.pop;
  ui.pop = open;
  if (open && !was) ui.popTitle = title;
  if (!open) ui.popTitle = '';
  $('[data-pop]').classList.toggle('open', open);
  $('[data-pop-back]').classList.toggle('open', open);
  if (!open && was) M.forgetFinished();
  renderStatus();
  if (open && !was) $('[data-pop] [data-new-order]')?.focus({ preventScroll: true });
}

// ---------- the How to order guide ----------
/** The shop's own first item and its add-ons, so the guide's pictures look like this menu. */
function howtoSample() {
  const p = M.state.menu?.products?.[0];
  return p ? { product: p, category: M.categoryName(p.category_id), addons: M.addonsFor(p) } : {};
}
function renderHowto() {
  const el = $('[data-howto]'), open = ui.howto >= 0;
  el.classList.toggle('open', open);
  $('[data-howto-back]').classList.toggle('open', open);
  if (open) el.innerHTML = V.howtoHtml(ui.howto, { hidden: M.howtoHidden(), sample: howtoSample(), minutes: M.state.session?.minutes || 30 });
  lockScroll();
}
/** Open the guide at a step (Next, Back, a dot, a swipe), or close it with -1 (Skip, Start ordering, ×, Esc). */
function showHowto(step) {
  const was = ui.howto;
  ui.howto = Math.max(-1, Math.min(V.HOWTO_STEPS - 1, step));
  renderHowto();
  if (ui.howto >= 0) $('[data-howto] [data-howto-next]')?.focus({ preventScroll: true });
  else if (was >= 0) $('[data-howto-open]')?.focus({ preventScroll: true });
}
/** On opening the page or scanning: the guide, unless the customer hid it or a cover is showing. */
function maybeHowto() { if (!M.howtoHidden() && !ui.gate && ui.howto < 0) showHowto(0); }

// ---------- the 30 minutes after scanning ----------
function renderGate() {
  const show = !!ui.gate; // the Order status pop-up can open on top of it
  $('[data-gate]').classList.toggle('hidden', !show);
  if (show) $('[data-gate]').innerHTML = V.gateHtml(ui.gate, { text: ui.gateText, minutes: M.state.session?.minutes || 30,
    cartCount: M.count(M.lines()), waiting: M.waiting().length, canRetry: ui.gate === 'error' && !!scanKey });
  tick();
  lockScroll();
}
/** Cover the page: scan first, time is up, blocked, or the scan didn't go through. */
function setGate(kind, text = '') {
  Object.assign(ui, { gate: kind, gateText: text });
  openSheet(false);
  openPop(false);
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
    maybeHowto();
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
    renderGrid(); renderCart(); openPop(true);
    navigator.vibrate?.(80);
  } catch (e) {
    const d = e.data || {};
    if (d.session_expired || d.need_scan) { M.endSession(); setGate('expired'); }
    else if (d.blocked) { M.endSession(); setGate('blocked', e.message); M.refreshOrders().then(renderStatus, () => {}); }
    else if (d.too_many_waiting) { toast(e.message, 'bad'); M.refreshOrders().then(() => { renderStatus(); renderCart(); }, () => {}); }
    else toast(e.message, 'bad');
    if (d.closed || d.menu_changed) await loadMenu();
    renderCart();
  } finally { sending = false; }
}

// ---------- changing a sent order ----------
// Only while it waits and no cashier has opened it. The shop checks again when the change arrives:
// if a cashier opened it meanwhile, the change is refused and the order stays as the cashier sees it.
function startEdit(id) {
  if (!M.sessionLeft()) return setGate('expired');
  if (M.state.menu?.open === false) return toast('The shop is not taking phone orders right now, so orders can’t be changed here. Please ask at the counter.', 'bad');
  if (M.editing()?.order_id !== id) {
    const started = M.startEdit(id);
    if (!started) { toast('This order can no longer be changed here. Please ask at the counter.', 'bad'); return renderStatus(); }
    if (started.missing.length) toast(`No longer on the menu, so left out: ${started.missing.join(', ')}`, 'bad');
  }
  openPop(false);
  renderGrid(); renderCart();
  openSheet(true);
}
async function saveEdit() {
  const input = $('[data-name]');
  M.setName(input.value);
  if (!M.nameNow().trim()) {
    $('[data-name-error]').classList.remove('hidden');
    input.classList.add('invalid');
    input.focus();
    return;
  }
  if (sending) return;
  sending = true;
  const btn = $('[data-save-edit]');
  btn.disabled = true; btn.querySelector('span').textContent = 'Saving…';
  try {
    await M.saveEdit();
    openSheet(false);
    renderGrid(); renderCart(); openPop(true, 'Order updated!'); // its ticket says Edited, with the time
    navigator.vibrate?.(60);
  } catch (e) {
    const d = e.data || {};
    if (d.session_expired || d.need_scan) { M.endSession(); setGate('expired'); } // the changes are kept: scan, then Save again
    else if (d.blocked) { M.cancelEdit(); M.endSession(); setGate('blocked', e.message); }
    else if (d.locked || d.gone) {
      M.cancelEdit(); openSheet(false); toast(e.message, 'bad');
      try { await M.refreshOrders(); } catch { /* shown as it was */ }
      renderGrid(); renderCart(); openPop(true);
    } else toast(e.message, 'bad');
    if (d.closed || d.menu_changed) await loadMenu();
    renderCart();
  } finally { sending = false; }
}
function cancelEdit() {
  M.cancelEdit();
  openSheet(false);
  renderGrid(); renderCart();
  toast('Your order stays as it was.');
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
const CHANGED = {
  at_counter: [o => `${o.name}: the cashier has your order. Pay at the counter.`, 'good'],
  paid: [o => `${o.name}: paid. Thank you!`, 'good'],
  cancelled: [o => `${o.name}’s order was cancelled. Please ask at the counter.`, 'bad'],
  expired: [o => `${o.name}’s order waited 20 minutes, so it was removed.`, 'bad'],
  spam: [o => `${o.name}’s order was removed.`, 'bad'],
  gone: [o => `${o.name}’s order is no longer in the shop’s list.`, 'bad'],
};
async function checkOrders() {
  const wasFull = isFull(), before = new Map(M.state.orders.map(o => [o.id, M.statusOf(o)]));
  try { await M.refreshOrders(); } catch { /* try again next time */ }
  const draft = M.editing(), edited = draft && M.state.orders.find(o => o.id === draft.order_id);
  if (draft && !M.canEdit(edited)) { // a cashier opened it (or it ended) while it was being changed here
    M.cancelEdit(); openSheet(false); renderGrid(); renderCart();
    toast(edited?.status === 'waiting' ? `The cashier opened ${edited.name}’s order, so it can’t be changed here now. Tell the cashier at the counter.`
      : 'That order can no longer be changed here.', 'bad');
    openPop(true);
  } else if (!ui.pop) {
    for (const o of M.state.orders) {
      const was = before.get(o.id), now = M.statusOf(o), say = CHANGED[now];
      if (was && was !== now && say) toast(say[0](o), say[1]);
    }
  }
  renderStatus(); // schedules the next check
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
  $('[data-notice]').addEventListener('click', e => { if (e.target.closest('[data-retry]')) loadMenu(); });
  $('[data-status]').addEventListener('click', e => {
    if (e.target.closest('[data-view-sent]')) { openPop(true); if (M.waiting().length) checkOrders(); }
  });

  const sheet = $('[data-sheet]');
  sheet.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const d = b.dataset;
    if (d.closeSheet !== undefined) return openSheet(false);
    if (d.inc) { M.inc(Number(d.inc)); return commit(); }
    if (d.dec) { M.dec(Number(d.dec)); commit(); if (!M.lines().length && !M.editing()) openSheet(false); return; }
    if (d.addon) { M.toggleAddon(Number(d.line), d.addon); return commit(); }
    if (d.service) { M.setService(d.service); return renderCart(); }
    if (d.send !== undefined) return sendOrder();
    if (d.saveEdit !== undefined) return saveEdit();
    if (d.cancelEdit !== undefined) return cancelEdit();
  });
  sheet.addEventListener('input', e => {
    if (e.target.matches('[data-note]')) M.setNote(e.target.value);
    if (e.target.matches('[data-name]')) {
      M.setName(e.target.value); M.hello();
      if (e.target.value.trim()) { e.target.classList.remove('invalid'); $('[data-name-error]').classList.add('hidden'); }
    }
  });
  sheet.addEventListener('keydown', e => { if (e.target.matches('[data-name]') && e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });

  // The pop-up: Back to the menu (or ×, or a tap beside it) closes it; finished orders then leave the list.
  $('[data-pop]').addEventListener('click', e => {
    const edit = e.target.closest('[data-edit-order]');
    if (edit) return startEdit(edit.dataset.editOrder);
    if (e.target.closest('[data-new-order], [data-close-pop]')) { openPop(false); renderCart(); }
  });
  $('[data-pop-back]').addEventListener('click', () => openPop(false));

  // The guide: Next / Back / a dot / a swipe move through it; Skip, Start ordering or a tap beside it closes it.
  $('[data-howto-open]').addEventListener('click', () => showHowto(0));
  $('[data-howto-back]').addEventListener('click', () => showHowto(-1));
  const guide = $('[data-howto]');
  guide.addEventListener('click', e => {
    if (e.target.closest('[data-howto-skip]')) return showHowto(-1);
    if (e.target.closest('[data-howto-next]')) return showHowto(ui.howto >= V.HOWTO_STEPS - 1 ? -1 : ui.howto + 1);
    if (e.target.closest('[data-howto-prev]')) return showHowto(ui.howto - 1);
    const dot = e.target.closest('[data-howto-go]');
    if (dot) showHowto(Number(dot.dataset.howtoGo));
  });
  guide.addEventListener('change', e => { if (e.target.matches('[data-howto-hide]')) M.setHowtoHidden(e.target.checked); });
  let swipeX = null;
  guide.addEventListener('pointerdown', e => { swipeX = e.target.closest('.c-howto-body') ? e.clientX : null; });
  guide.addEventListener('pointerup', e => {
    if (swipeX === null) return;
    const dx = e.clientX - swipeX;
    swipeX = null;
    if (Math.abs(dx) < 50) return;
    if (dx < 0 && ui.howto < V.HOWTO_STEPS - 1) showHowto(ui.howto + 1);
    if (dx > 0 && ui.howto > 0) showHowto(ui.howto - 1);
  });
  $('[data-gate]').addEventListener('click', e => {
    if (e.target.closest('[data-retry-scan]')) return scan();
    if (e.target.closest('[data-gate-status]')) openPop(true);
  });

  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (ui.howto >= 0) return showHowto(-1);
    if (ui.pop) return openPop(false);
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
else maybeHowto(); // opened again within the 30 minutes (a reload, a tab brought back)
setInterval(tick, 1000);
tick();
loadMenu().then(() => { if (M.state.cart.lines.length) M.hello(); });
if (M.waiting().length) checkOrders(); // how the orders stand now
