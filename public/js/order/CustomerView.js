// View (customer's phone): builds the HTML of the order page. The controller handles taps.
import { esc, peso } from '../core/format.js';
import { ICON, productIcon } from '../core/icons.js';
import { categoryColor } from '../core/colors.js';

export const layout = () => `
  <header class="c-head">
    <img class="brand-mark" src="/icons/icon.svg" alt="" width="40" height="40">
    <div class="c-head-text"><div class="c-shop" data-shop>Coffee shop</div><div class="c-sub">Order here, then pay at the counter</div></div>
    <div class="c-timer" data-timer hidden role="timer" aria-live="off"></div>
  </header>
  <main class="c-main">
    <div data-notice></div>
    <div class="chips" data-cats></div>
    <div class="products c-products" data-size="m" data-grid></div>
  </main>
  <button class="c-cart-bar hidden" data-cart-bar></button>
  <div class="sheet-back" data-sheet-back></div>
  <section class="c-sheet" data-sheet aria-label="Your order"></section>
  <section class="c-done hidden" data-done aria-live="polite"></section>
  <section class="c-gate hidden" data-gate aria-live="polite"></section>`;

/** "24 min left" (seconds in the last minute). */
export function timerHtml(ms) {
  const s = Math.ceil(ms / 1000);
  return `${ICON.clock}<span>${s > 60 ? `${Math.ceil(s / 60)} min left` : `${s}s left`}</span>`;
}

const GATES = {
  scan: ['qr', 'Scan to order', 'Scan the QR code on your table or at the counter with your phone’s camera.'],
  invalid: ['bad', 'This QR code no longer works', 'The shop has a new QR code. Scan the one on your table or at the counter.'],
  expired: ['clock', 'Time’s up', 'Ordering is open for {min} minutes after you scan. Scan the QR code again to keep ordering.'],
  blocked: ['bad', 'Ordering is paused on this phone', ''],
  error: ['bad', 'Couldn’t start ordering', ''],
};
/** A full screen that stops ordering: scan first, time is up, or blocked. */
export function gateHtml(kind, { text = '', minutes = 30, cartCount = 0, waiting = 0, canRetry = false } = {}) {
  const [icon, title, body] = GATES[kind] || GATES.scan;
  return `<div class="c-gate-card">
    <div class="c-gate-icon ${icon === 'bad' ? 'bad' : ''}">${icon === 'bad' ? '!' : ICON[icon]}</div>
    <h1>${esc(title)}</h1>
    <p>${esc(text || body.replace('{min}', minutes))}</p>
    ${kind === 'scan' ? `<p class="muted small">Each scan lets you order for ${minutes} minutes.</p>` : ''}
    ${(kind === 'scan' || kind === 'expired') && cartCount ? `<p class="muted small">Your ${cartCount} item${cartCount === 1 ? ' is' : 's are'} kept for when you scan.</p>` : ''}
    ${canRetry ? '<button class="btn primary lg" data-retry-scan>Try again</button>' : ''}
    ${waiting ? `<button class="btn ${canRetry ? 'soft' : 'primary'} lg" data-gate-status>${waiting === 1 ? 'See your order’s status' : `See your ${waiting} orders`}</button>` : ''}
  </div>`;
}

/** waiting: this phone's orders still with the cashier (all of them, not only the newest). */
export const noticeHtml = ({ open, error, waiting = [] }) => [
  error ? `<div class="c-notice bad">${esc(error)} <button class="link" data-retry>Try again</button></div>` : '',
  open === false ? '<div class="c-notice">The shop is not taking phone orders right now. Please order at the counter.</div>' : '',
  waiting.length === 1 ? `<button class="c-notice good" data-view-sent>Your order for <b>${esc(waiting[0].name)}</b> is with the cashier. <u>See its status</u></button>` : '',
  waiting.length > 1 ? `<button class="c-notice good" data-view-sent>You have <b>${waiting.length} orders</b> with the cashier (${waiting.map(o => esc(o.name)).join(', ')}). <u>See them</u></button>` : '',
].join('');

export function categoriesHtml(categories, active) {
  return [{ id: 'all', name: 'All' }, ...categories].map((c, i) =>
    `<button class="chip ${active === c.id ? 'on' : ''}" data-cat="${esc(c.id)}">${c.id === 'all' ? '' : `<i class="chip-dot" style="background:${categoryColor(c, i - 1)}"></i>`}${esc(c.name)}</button>`).join('');
}

const picture = (p, category) => p.image ? `<img src="${esc(p.image)}" alt="" loading="lazy" decoding="async">` : productIcon(category);

export function gridHtml(products, { counts, categoryName, colorOf, headings }) {
  if (!products.length) return '<div class="empty" style="grid-column:1/-1"><b>Nothing here yet.</b>Try another category.</div>';
  let last = null;
  return products.map(p => {
    const n = counts[p.id] || 0;
    const head = headings && p.category_id !== last ? `<h2 class="c-cat-head" style="--cat:${colorOf(p.category_id)}">${esc(categoryName(p.category_id))}</h2>` : '';
    last = p.category_id;
    return `${head}<div class="prod ${n ? 'in-cart' : ''} ${p.image ? 'has-photo' : ''}" style="--cat:${colorOf(p.category_id)}" role="button" tabindex="0" data-p="${esc(p.id)}" aria-label="${esc(p.name)}, ${peso(p.price)}${n ? `, ${n} in your order` : ''}">
      <div class="pic">${picture(p, categoryName(p.category_id))}<span class="count" aria-hidden="true">${n}</span></div>
      <div class="name">${esc(p.name)}</div>
      <div class="price-row"><span class="price">${peso(p.price)}</span>
        <span class="card-qty"><button data-card-dec="${esc(p.id)}" aria-label="One less ${esc(p.name)}">−</button><button data-card-inc="${esc(p.id)}" aria-label="One more ${esc(p.name)}">+</button></span></div>
    </div>`;
  }).join('');
}

export const cartBarHtml = (n, sum) => `<span>View your order · ${n} item${n === 1 ? '' : 's'}</span><b>${peso(sum)}</b>`;

export function sheetHtml({ lines, sum, service, name, note, addonsFor, open, full = false, maxWaiting = 5 }) {
  return `
    <div class="c-sheet-head"><h2>Your order</h2><button class="x" data-close-sheet aria-label="Close">×</button></div>
    <div class="lines">${lines.length ? lines.map((l, i) => {
      const options = addonsFor(l.product);
      return `<div class="line"><div class="line-main">
        <div class="line-top"><span class="line-name">${esc(l.product.name)}</span><b class="line-price">${peso(l.unit * l.qty)}</b></div>
        <div class="line-sub">${peso(l.unit)} each</div>
        <div class="line-ctl"><div class="qty-pill"><button class="qbtn minus" data-dec="${i}" aria-label="One less ${esc(l.product.name)}">−</button><b>${l.qty}</b><button class="qbtn plus" data-inc="${i}" aria-label="One more ${esc(l.product.name)}">+</button></div></div>
        ${options.length ? `<div class="addon-toggles">${options.map(a => { const on = l.addons.some(x => x.id === a.id);
          return `<button data-line="${i}" data-addon="${esc(a.id)}" class="${on ? 'on' : ''}" aria-pressed="${on}">${on ? '✓' : '+'} ${esc(a.name)} ${peso(a.price)}</button>`; }).join('')}</div>` : ''}
      </div></div>`; }).join('') : '<div class="empty">Nothing yet. Tap a drink to add it.</div>'}</div>
    <div class="c-sheet-foot">
      <div class="seg wide" role="group" aria-label="Dine-in or take-out"><button data-service="dine-in" class="${service === 'dine-in' ? 'on' : ''}">Dine-in</button><button data-service="take-out" class="${service === 'take-out' ? 'on' : ''}">Take-out</button></div>
      <label class="f c-name"><span>Your name <span class="req">(required)</span></span>
        <input data-name value="${esc(name)}" maxlength="40" autocomplete="given-name" placeholder="So the cashier knows it's yours" enterkeyhint="done"></label>
      <label class="f c-note"><span>Message for the shop <span class="req">(optional)</span></span>
        <textarea data-note maxlength="300" rows="2" placeholder="e.g. less ice, extra hot, no sugar">${esc(note || '')}</textarea></label>
      <p class="error-text hidden" data-name-error>Enter your name, so the cashier knows whose order it is.</p>
      <div class="totals"><div class="grand"><span>Total</span><span>${peso(sum)}</span></div></div>
      <button class="btn primary lg c-pay" data-send ${lines.length && open !== false && !full ? '' : 'disabled'}>${ICON.send}<span>Send order${lines.length ? ' · ' + peso(sum) : ''}</span></button>
      ${full ? `<p class="c-full" role="status">You have ${maxWaiting} orders waiting, the most one phone can have. Pay for them at the counter, then you can send another.</p>`
        : `<p class="muted small c-hint">${open === false ? 'Phone orders are closed right now.' : 'Your order goes straight to the cashier. You pay at the counter.'}</p>`}
    </div>`;
}

const STATUS = {
  waiting: ['wait', 'Sent. Waiting for the cashier'],
  at_counter: ['wait', 'The cashier is getting your order ready to pay'],
  paid: ['good', 'Paid. Thank you!'],
  cancelled: ['bad', 'The shop cancelled this order. Please ask at the counter.'],
  expired: ['bad', 'This order waited 20 minutes without being paid, so it was removed. Please order again or ask at the counter.'],
  gone: ['bad', 'This order is no longer in the shop’s list. Please ask at the counter.'],
  spam: ['bad', 'Too many orders came from this phone, so they were removed. Please order at the counter.'],
};
/** Sent → At the cashier → Paid, with the steps done so far filled in. */
const stepsHtml = n => `<ol class="c-steps" aria-label="Order status">${['Sent', 'At the cashier', 'Paid'].map((label, i) =>
  `<li class="${i < n ? 'done' : ''} ${i === n - 1 ? 'now' : ''}"><i></i><span>${label}</span></li>`).join('')}</ol>`;
const itemLine = i => `${i.qty > 1 ? i.qty + '× ' : ''}${esc(i.name)}${i.addons.length ? ` <span class="muted">+ ${i.addons.map(a => esc(a.name)).join(', ')}</span>` : ''}`;

const FINISHED = ['paid', 'cancelled', 'gone', 'expired', 'spam'];
const statusKey = o => (o.status === 'waiting' && o.at_counter ? 'at_counter' : STATUS[o.status] ? o.status : 'waiting');

/** One order on the status screen: whose it is, how far it got, what is in it. */
function orderHtml(o) {
  const key = statusKey(o), [kind, label] = STATUS[key];
  return `<section class="c-order ${FINISHED.includes(o.status) ? 'finished' : ''}" data-order="${esc(o.id)}">
    <div class="c-done-name">${esc(o.name)}</div>
    ${['cancelled', 'gone', 'expired', 'spam'].includes(o.status) ? '' : stepsHtml(o.status === 'paid' ? 3 : key === 'at_counter' ? 2 : 1)}
    <div class="c-status ${kind}" data-status>${kind === 'wait' ? '<i class="dot"></i>' : ''}${esc(label)}</div>
    <div class="c-done-items">${(o.items || []).map(i => `<div>${itemLine(i)}</div>`).join('')}
      ${o.note ? `<div class="c-done-note">“${esc(o.note)}”</div>` : ''}
      <div class="c-done-total"><span>${o.service === 'take-out' ? 'Take-out' : 'Dine-in'} · ${o.status === 'paid' ? `Paid${o.receipt_no ? ` · ${esc(o.receipt_no)}` : ''}` : FINISHED.includes(o.status) ? 'Not paid' : 'To pay at the counter'}</span><b>${peso(o.total)}</b></div></div>
  </section>`;
}

/** The status screen. orders: every order this phone sent, newest first. While any of them waits, the top
 *  says to pay at the counter (so a paid order can't make a waiting one look paid); after that it is about the newest. */
export function doneHtml(orders) {
  const waitingList = orders.filter(x => !FINISHED.includes(x.status)), waiting = waitingList.length, many = orders.length > 1;
  const o = waitingList[0] || orders[0], key = statusKey(o), [kind] = STATUS[key];
  const finished = FINISHED.includes(o.status), allPaid = orders.every(x => x.status === 'paid');
  return `<div class="c-done-card">
    <div class="c-done-icon ${kind}">${kind === 'good' ? ICON.check : kind === 'bad' ? '!' : ICON.bell}</div>
    <h1>${o.status === 'paid' ? 'Paid!' : ['expired', 'spam'].includes(o.status) ? 'Order removed' : o.status === 'cancelled' ? 'Order cancelled' : finished ? 'Order not found' : waiting > 1 ? 'Orders sent!' : 'Order sent!'}</h1>
    ${o.status === 'paid' ? `<p>${many && allPaid ? 'Your orders are being made.' : `Your order is being made${o.receipt_no ? `. Receipt <b>${esc(o.receipt_no)}</b>` : ''}.`}</p>`
      : finished ? '' : `<p>${waiting > 1 ? `${waiting} orders are` : 'Your order is'} on the cashier's screen. Go to the counter, say ${waiting > 1 ? 'the name on each order' : 'your name'} and pay:</p>`}
    ${many ? `<h2 class="c-orders-head">Your orders <span>${waiting === orders.length ? `${waiting} waiting` : waiting ? `${orders.length} · ${waiting} waiting` : orders.length}</span></h2>` : ''}
    <div class="c-orders ${orders.length > 1 ? 'many' : ''}">${orders.map(orderHtml).join('')}</div>
    <button class="btn ${waiting ? 'soft' : 'primary'} lg" data-new-order>${waiting ? 'Back to the menu' : 'Start a new order'}</button>
  </div>`;
}
