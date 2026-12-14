// View (customer's phone): builds the HTML of the order page. The controller handles taps.
import { esc, peso, fmtTime } from '../core/format.js';
import { ICON, productIcon } from '../core/icons.js';
import { categoryColor } from '../core/colors.js';

export const layout = () => `
  <header class="c-head">
    <img class="brand-mark" src="/icons/icon.svg" alt="" width="40" height="40">
    <div class="c-head-text"><div class="c-shop" data-shop>Coffee shop</div><div class="c-sub">Order here, then pay at the counter</div></div>
    <div class="c-timer" data-timer hidden role="timer" aria-live="off"></div>
    <button class="c-help" data-howto-open aria-label="How to order" title="How to order">?</button>
  </header>
  <main class="c-main">
    <div data-notice></div>
    <div class="c-top">
      <div data-status></div>
      <div class="c-bar">
        <div class="chips" data-cats></div>
        <div class="seg view" role="group" aria-label="Show the menu as" data-views>
          <button data-view="grid" title="Photo grid" aria-label="Photo grid">${ICON.grid}</button><button data-view="list" title="Menu list" aria-label="Menu list">${ICON.list}</button></div>
      </div>
    </div>
    <div class="products c-products" data-size="m" data-grid></div>
  </main>
  <button class="c-cart-bar hidden" data-cart-bar></button>
  <div class="sheet-back" data-sheet-back></div>
  <section class="c-sheet" data-sheet aria-label="Your order"></section>
  <section class="c-gate hidden" data-gate aria-live="polite"></section>
  <div class="pop-back" data-pop-back></div>
  <section class="c-pop" data-pop role="dialog" aria-modal="true" aria-labelledby="c-pop-title"></section>
  <div class="pop-back howto-back" data-howto-back></div>
  <section class="c-pop c-howto" data-howto role="dialog" aria-modal="true" aria-labelledby="c-howto-title"></section>`;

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

export const noticeHtml = ({ open, error }) => [
  error ? `<div class="c-notice bad">${esc(error)} <button class="link" data-retry>Try again</button></div>` : '',
  open === false ? '<div class="c-notice">The shop is not taking phone orders right now. Please order at the counter.</div>' : '',
].join('');

/** "Order status": stays at the top with the category chips and opens the pop-up with this phone's orders.
 *  The pill says how they stand. pulse: it grows and shrinks (an order waits, or a status changed since
 *  the customer last looked). orders: every order on this phone's list (none: no button). */
export function statusButtonHtml(orders, pulse) {
  if (!orders.length) return '';
  const waiting = orders.filter(o => !FINISHED.includes(o.status)).length;
  const pill = orders.length === 1 ? `${esc(orders[0].name)} · ${STATUS[statusKey(orders[0])][1]}`
    : `${orders.length} orders${waiting ? ` · ${waiting} waiting` : ''}`;
  return `<button class="c-status-btn ${pulse ? 'pulse' : ''}" data-view-sent aria-haspopup="dialog">${ICON.bell}<span class="c-status-label">Order status</span><span class="c-status-pill">${pill}</span></button>`;
}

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

/** Menu list: one panel per category with its color on top, each product on one line with its price.
 *  Tap a line to add it; − and the count appear once it is in the order. groups: [{ name, color, items }] */
export function listHtml(groups, { counts }) {
  if (!groups.length) return '<div class="empty"><b>Nothing here yet.</b>Try another category.</div>';
  return `<div class="board c-board">${groups.map(g => `<section class="board-sec" style="--cat:${g.color}" aria-label="${esc(g.name)}">
      <h3><i class="chip-dot" style="background:${g.color}"></i>${esc(g.name)}<span class="board-count">${g.items.length}</span></h3>
      ${g.items.map(p => {
        const n = counts[p.id] || 0;
        return `<div class="menu-row ${n ? 'in-cart' : ''}" role="button" tabindex="0" data-p="${esc(p.id)}" aria-label="${esc(p.name)}, ${peso(p.price)}${n ? `, ${n} in your order` : ''}">
          <span class="mr-name">${esc(p.name)}</span><span class="mr-dots" aria-hidden="true"></span><span class="mr-price">${peso(p.price)}</span>
          <span class="mr-qty">${n ? `<button data-card-dec="${esc(p.id)}" aria-label="One less ${esc(p.name)}">−</button><b>${n}</b>` : ''}<button data-card-inc="${esc(p.id)}" aria-label="One more ${esc(p.name)}">+</button></span>
        </div>`;
      }).join('')}</section>`).join('')}</div>`;
}

/** editingName: whose sent order is being changed (null for a new order). */
export const cartBarHtml = (n, sum, editingName = null) =>
  `<span>${editingName ? `${ICON.edit}Editing ${esc(editingName)}’s order` : 'View your order'} · ${n} item${n === 1 ? '' : 's'}</span><b>${peso(sum)}</b>`;

/** "Your order": a list, one compact row per item, so a small phone shows many at once. A row: the name
 *  (and the price each, when there are several) with − qty + on the right; under them its add-ons (only
 *  the ones offered for its category) with the line total on the right. The total, Dine-in / Take-out, the name and the message
 *  scroll with the list; only the button stays at the bottom.
 *  editing: the sent order being changed ({ name }), or null for a new order. */
export function sheetHtml({ lines, sum, service, name, note, addonsFor, colorOf = () => 'var(--edge)', open, full = false, maxWaiting = 5, editing = null }) {
  const items = lines.reduce((n, l) => n + l.qty, 0);
  const rows = lines.map((l, i) => {
    const options = addonsFor(l.product), label = esc(l.product.name);
    return `<div class="c-row" style="--cat:${colorOf(l.product.category_id)}">
      <div class="c-row-top"><div class="c-row-name">${label}${l.qty > 1 ? ` <span class="c-row-each">${peso(l.unit)} each</span>` : ''}</div>
        <div class="qty-pill c-row-qty"><button class="qbtn minus" data-dec="${i}" aria-label="One less ${label}">−</button><b>${l.qty}</b><button class="qbtn plus" data-inc="${i}" aria-label="One more ${label}">+</button></div></div>
      <div class="c-row-bottom"><div class="addon-toggles c-row-addons" role="group" aria-label="Add-ons for ${label}">${options.map(a => { const on = l.addons.some(x => x.id === a.id);
        return `<button data-line="${i}" data-addon="${esc(a.id)}" class="${on ? 'on' : ''}" aria-pressed="${on}">${on ? '✓' : '+'} ${esc(a.name)} ${peso(a.price)}</button>`; }).join('')}</div>
        <b class="c-row-total">${peso(l.unit * l.qty)}</b></div>
    </div>`;
  }).join('');
  const hint = editing ? (lines.length ? 'The cashier sees your changes right away.' : 'Add at least one item. To cancel the whole order, ask at the counter.')
    : open === false ? 'Phone orders are closed right now.' : 'Your order goes straight to the cashier. You pay at the counter.';
  return `
    <div class="c-sheet-head"><h2>${editing ? 'Edit your order' : 'Your order'}</h2>${items ? `<span class="c-sheet-count">${items} item${items === 1 ? '' : 's'}</span>` : ''}<button class="x" data-close-sheet aria-label="Close">×</button></div>
    ${editing ? `<p class="c-edit-note">${ICON.edit}<span>You’re changing <b>${esc(editing.name)}</b>’s order. You can change it until the cashier opens it.</span></p>` : ''}
    <div class="c-sheet-body">
      <div class="c-list">${rows || `<div class="empty">${editing ? 'No items left.' : 'Nothing yet.'} Tap a drink to add it.</div>`}</div>
      <div class="c-sum"><span>Total</span><b>${peso(sum)}</b></div>
      <div class="c-fields">
        <div class="seg wide" role="group" aria-label="Dine-in or take-out"><button data-service="dine-in" class="${service === 'dine-in' ? 'on' : ''}">Dine-in</button><button data-service="take-out" class="${service === 'take-out' ? 'on' : ''}">Take-out</button></div>
        <label class="f c-name"><span>Your name <span class="req">(required)</span></span>
          <input data-name value="${esc(name)}" maxlength="40" autocomplete="given-name" placeholder="So the cashier knows it's yours" enterkeyhint="done"></label>
        <label class="f c-note"><span>Message for the shop <span class="req">(optional)</span></span>
          <textarea data-note maxlength="300" rows="2" placeholder="e.g. less ice, extra hot, no sugar">${esc(note || '')}</textarea></label>
        <p class="error-text hidden" data-name-error>Enter your name, so the cashier knows whose order it is.</p>
      </div>
      <p class="muted small c-hint">${hint}</p>
    </div>
    <div class="c-sheet-foot">
      ${full && !editing ? `<p class="c-full" role="status">You have ${maxWaiting} orders waiting, the most one phone can have. Pay for them at the counter, then you can send another.</p>` : ''}
      ${editing ? `<div class="c-edit-actions"><button class="btn soft lg" data-cancel-edit>Cancel</button>
          <button class="btn primary lg c-pay" data-save-edit ${lines.length ? '' : 'disabled'}>${ICON.check}<span>Save changes${lines.length ? ' · ' + peso(sum) : ''}</span></button></div>`
        : `<button class="btn primary lg c-pay" data-send ${lines.length && open !== false && !full ? '' : 'disabled'}>${ICON.send}<span>Send order${lines.length ? ' · ' + peso(sum) : ''}</span></button>`}
    </div>`;
}

// ---------- after sending: one ticket per order ----------
// Each ticket carries its own status: the name and a status tag on top (tinted by status), then the
// steps, the items and the total. [look, tag on the ticket, a line for the customer where it helps]
const STATUS = {
  waiting: ['wait', 'Waiting', ''],
  at_counter: ['counter', 'At the cashier', 'The cashier has your order open. Pay at the counter. To change it now, tell the cashier.'],
  paid: ['good', 'Paid', ''],
  cancelled: ['bad', 'Cancelled', 'The shop cancelled this order. Please ask at the counter.'],
  expired: ['bad', 'Removed', 'This order waited 20 minutes, so it was removed. Order again or ask at the counter.'],
  gone: ['bad', 'Not found', 'This order is no longer in the shop’s list. Please ask at the counter.'],
  spam: ['bad', 'Removed', 'Too many orders came from this phone, so they were removed. Please order at the counter.'],
};
/** Sent → At the cashier → Paid, with the steps done so far filled in. */
const stepsHtml = n => `<ol class="c-steps" aria-label="Order status">${['Sent', 'At the cashier', 'Paid'].map((label, i) =>
  `<li class="${i < n ? 'done' : ''} ${i === n - 1 ? 'now' : ''}"><i></i><span>${label}</span></li>`).join('')}</ol>`;
const itemLine = i => `${i.qty > 1 ? i.qty + '× ' : ''}${esc(i.name)}${i.addons.length ? ` <span class="muted">+ ${i.addons.map(a => esc(a.name)).join(', ')}</span>` : ''}`;

const FINISHED = ['paid', 'cancelled', 'gone', 'expired', 'spam'];
const statusKey = o => (o.status === 'waiting' && o.at_counter ? 'at_counter' : STATUS[o.status] ? o.status : 'waiting');

/** One order as a ticket. A waiting order nobody has opened yet has Edit order at the bottom. */
function ticketHtml(o) {
  const key = statusKey(o), [look, tag, line] = STATUS[key], finished = FINISHED.includes(o.status);
  const pay = o.status === 'paid' ? `Paid${o.receipt_no ? ` · ${esc(o.receipt_no)}` : ''}` : finished ? 'Not paid' : 'To pay at the counter';
  const times = [o.created_at ? `Sent ${esc(fmtTime(o.created_at))}` : '', o.edited_at ? `Edited ${esc(fmtTime(o.edited_at))}` : ''].filter(Boolean).join(' · ');
  return `<article class="c-order c-ticket ${look} ${finished ? 'finished' : ''}" data-order="${esc(o.id)}">
    <header class="c-ticket-head">
      <div class="c-ticket-who"><div class="c-done-name">${esc(o.name)}</div>${times ? `<div class="c-ticket-time">${times}</div>` : ''}</div>
      <span class="c-state" data-status>${look === 'wait' ? '<i class="dot"></i>' : look === 'good' ? ICON.check : ''}${esc(tag)}</span>
    </header>
    <div class="c-ticket-body">
      ${look === 'bad' ? '' : stepsHtml(o.status === 'paid' ? 3 : key === 'at_counter' ? 2 : 1)}
      ${line ? `<p class="c-ticket-line">${esc(line)}</p>` : ''}
      ${key === 'waiting' ? `<div class="c-ticket-edit"><button class="btn sm" data-edit-order="${esc(o.id)}">${ICON.edit}Edit order</button>
        <span class="muted small">You can change it until the cashier opens it.</span></div>` : ''}
      <div class="c-done-items">${(o.items || []).map(i => `<div>${itemLine(i)}</div>`).join('')}
        ${o.note ? `<div class="c-done-note">“${esc(o.note)}”</div>` : ''}</div>
      <div class="c-done-total"><span>${o.service === 'take-out' ? 'Take-out' : 'Dine-in'} · ${pay}</span><b>${peso(o.total)}</b></div>
    </div>
  </article>`;
}

/** The Order status pop-up: every order this phone sent, as tickets stacked newest first. While any of
 *  them waits, the top says to pay at the counter (so a paid order can't make a waiting one look paid). */
export function statusHtml(orders, { title: asked = '' } = {}) {
  const waiting = orders.filter(x => !FINISHED.includes(x.status)).length, many = orders.length > 1;
  const o = orders.find(x => !FINISHED.includes(x.status)) || orders[0], [look] = STATUS[statusKey(o)];
  const finished = FINISHED.includes(o.status), allPaid = orders.every(x => x.status === 'paid');
  const title = o.status === 'paid' ? 'Paid!' : ['expired', 'spam'].includes(o.status) ? 'Order removed' : o.status === 'cancelled' ? 'Order cancelled'
    : finished ? 'Order not found' : waiting > 1 ? 'Orders sent!' : 'Order sent!';
  const intro = o.status === 'paid' ? (many && allPaid ? 'Your orders are being made.' : 'Your order is being made.')
    : finished ? '' : waiting > 1 ? `${waiting} orders are on the cashier's screen. Go to the counter, say the name on each order and pay.`
    : 'Your order is on the cashier\'s screen. Go to the counter, say your name and pay.';
  return `<div class="c-pop-head">
      <div class="c-done-icon ${['good', 'bad'].includes(look) ? look : ''}">${look === 'good' ? ICON.check : look === 'bad' ? '!' : ICON.bell}</div>
      <h1 id="c-pop-title">${asked && !finished ? esc(asked) : title}</h1>
      <button class="x" data-close-pop aria-label="Close">×</button>
    </div>
    <div class="c-pop-body"><div class="c-done-card">
      ${intro ? `<p>${intro}</p>` : ''}
      ${many ? `<h2 class="c-orders-head">Your orders <span>${waiting === orders.length ? `${waiting} waiting` : waiting ? `${orders.length} · ${waiting} waiting` : orders.length}</span></h2>` : ''}
      <div class="c-orders">${orders.map(ticketHtml).join('')}</div>
    </div></div>
    <div class="c-pop-foot"><button class="btn ${waiting ? 'soft' : 'primary'} lg" data-new-order>${waiting ? 'Back to the menu' : 'Start a new order'}</button></div>`;
}

// ---------- the How to order guide ----------
export const HOWTO_STEPS = 4;

/** The "How to order" guide: four short steps the customer pages through (Next, Back, the dots, or a swipe),
 *  skips, or hides for next time. Each step has a small picture of the part of the page it talks about,
 *  drawn with this shop's own first item and add-ons when the menu has loaded.
 *  sample: { product, category } from the menu, and its add-ons; hidden: "Don't show this again" is ticked. */
export function howtoHtml(step, { hidden = false, sample = {}, minutes = 30 } = {}) {
  const p = sample.product || { name: 'Iced latte', price: 7000, image: '' };
  const cat = sample.category || '';
  const extras = (sample.addons?.length ? sample.addons : [{ name: 'Extra shot', price: 3000 }, { name: 'Oat milk', price: 3500 }]).slice(0, 2);
  const lineTotal = p.price * 2 + extras[0].price * 2;
  const art = [
    `<div class="howto-art">
      <div class="howto-card"><div class="pic">${picture(p, cat)}<span class="count">2</span></div><b>${esc(p.name)}</b><span>${peso(p.price)}</span><i class="howto-tap"></i></div>
      <div class="howto-views"><span class="on">${ICON.grid}</span><span>${ICON.list}</span></div>
    </div>`,
    `<div class="howto-art">
      <div class="howto-line"><b>${esc(p.name)} <span>${peso(p.price + extras[0].price)} each</span></b><span class="howto-qty">− 2 +</span>
        <span class="howto-chips">${extras.map((a, i) => `<span class="${i ? '' : 'on'}">${i ? '+' : '✓'} ${esc(a.name)} ${peso(a.price)}</span>`).join('')}</span></div>
      <div class="howto-bar"><span>View your order · 2 items</span><b>${peso(lineTotal)}</b></div>
    </div>`,
    `<div class="howto-art">
      <div class="howto-field"><span>Your name <i>(required)</i></span><div>Ana<i class="howto-caret"></i></div></div>
      <div class="howto-send">${ICON.send}<span>Send order · ${peso(lineTotal)}</span></div>
    </div>`,
    `<div class="howto-art">
      <div class="howto-status">${ICON.bell}<span>Order status</span><i>Ana · Waiting</i></div>
      <div class="howto-steps"><span class="on">Sent</span><span>At the cashier</span><span>Paid</span></div>
      <div class="howto-edit">${ICON.edit}Edit order</div>
    </div>`,
  ];
  const steps = [
    ['Pick what you’d like', 'Tap a drink or snack to add it, and tap it again for one more. The buttons at the top switch between photos and a list, or jump to a category.'],
    ['Open “View your order”', 'The bar at the bottom shows what you picked. Tap it to add extras, change how many, and choose Dine-in or Take-out.'],
    ['Send it to the cashier', 'Type your name so the cashier knows it’s yours, add a message if you like (“less ice”), then tap Send order.'],
    ['Follow your order, then pay', 'The green Order status button at the top shows where your order is. While it says Waiting, you can still tap Edit order to change it. Then go to the counter, say your name and pay.'],
  ];
  const last = step === HOWTO_STEPS - 1, [title, text] = steps[step];
  return `
    <div class="c-howto-head"><span class="c-howto-step">How to order · ${step + 1} of ${HOWTO_STEPS}</span>
      ${last ? '' : '<button class="link c-howto-skip" data-howto-skip>Skip</button>'}</div>
    <div class="c-howto-body">
      ${art[step]}
      <h2 id="c-howto-title">${title}</h2>
      <p>${text}</p>
      ${last ? `<p class="c-howto-note">${ICON.clock}<span>You have ${minutes} minutes after scanning to order. If time runs out, scan the QR code again.</span></p>` : ''}
    </div>
    <div class="c-howto-foot">
      <div class="c-howto-dots">${steps.map((_, i) => `<button data-howto-go="${i}" class="${i === step ? 'on' : ''}" aria-label="Step ${i + 1}: ${steps[i][0]}"${i === step ? ' aria-current="step"' : ''}></button>`).join('')}</div>
      <div class="c-howto-nav">${step ? '<button class="btn soft lg" data-howto-prev>Back</button>' : ''}<button class="btn primary lg" data-howto-next>${last ? 'Start ordering' : 'Next'}</button></div>
      <label class="c-howto-hide"><input type="checkbox" data-howto-hide ${hidden ? 'checked' : ''}><span>Don’t show this when I open the page. The <b>?</b> at the top opens it again.</span></label>
    </div>`;
}
