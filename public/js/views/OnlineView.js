// View: online orders on the POS (the bar under the order ticket, the list, the QR codes).
import { esc, peso, fmtTime } from '../core/format.js';
import { ageOf, idleOf, isLate, live } from '../models/OnlineModel.js';
import { ICON } from '../core/ui.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** currentId: the online order on this device's ticket (not counted as waiting). */
export function barHtml(s, currentId) {
  if (s.receiving === false) { // Settings → This device: not checking, so it never looks like an empty list
    return `<span class="ob-icon">${ICON.bell}</span>
    <span class="ob-text"><b>Online orders</b><span>Not receiving orders on this device</span></span>
    <span class="ob-go" aria-hidden="true">›</span>`;
  }
  const all = live().filter(o => o.id !== currentId), list = all.filter(o => !isLate(o)), n = list.length, late = all.length - n;
  const names = list.slice(0, 3).map(o => esc(o.name)).join(', ') + (n > 3 ? ` +${n - 3} more` : '');
  const lateText = late ? `${late} waiting over ${s.lateMinutes} min` : '';
  const sub = n ? names + (late ? ` · ${lateText}` : '') : late ? lateText : s.error && !s.ready ? 'Offline' : s.open ? 'None waiting' : 'Closed: not taking phone orders';
  const spam = s.spam?.length ? ` · <em class="ob-spam">${s.spam.length} blocked as spam</em>` : '';
  return `<span class="ob-icon">${ICON.bell}</span>
    <span class="ob-text"><b>Online orders</b><span>${sub}${spam}</span></span>
    ${n ? `<span class="ob-count" aria-label="${plural(n, 'order')} waiting">${n}</span>` : '<span class="ob-go" aria-hidden="true">›</span>'}`;
}

const itemsHtml = items => items.map(i => `<div>${i.qty > 1 ? `<b>${i.qty}×</b> ` : ''}${esc(i.name)}${i.addons.length ? ` <span class="muted">+ ${i.addons.map(a => esc(a.name)).join(', ')}</span>` : ''}</div>`).join('');

/** "4:05" */
export const clock = sec => { sec = Math.max(0, Math.floor(sec)); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; };
export function timerHtml(o, s) {
  const age = ageOf(o), left = s.expireMinutes * 60 - idleOf(o); // removed 20 minutes after it was sent or last changed
  return isLate(o) && !o.opened_by ? `<span class="oc-timer late" data-timer="${esc(o.id)}">Waiting ${clock(age)} · removed in ${Math.max(1, Math.ceil(left / 60))} min</span>`
    : `<span class="oc-timer ${age >= (s.lateMinutes - 2) * 60 ? 'warn' : ''}" data-timer="${esc(o.id)}">Waiting ${clock(age)}</span>`;
}

const noteHtml = note => {
  if (!note) return '';
  const long = note.length > 90 || note.split('\n').length > 2;
  return `<div class="oc-note ${long ? 'long' : ''}" data-note><span class="oc-note-label">Message</span><p>${esc(note)}</p>${long ? '<button class="link small" data-more>Show more</button>' : ''}</div>`;
};

const card = (o, s, currentId) => {
  const here = o.id === currentId, elsewhere = o.opened_by && !o.opened_here;
  return `<div class="online-card ${here ? 'current' : ''} ${isLate(o) ? 'late' : ''}">
    <div class="oc-top"><span class="oc-name">${esc(o.name)}</span><b class="oc-total">${peso(o.total)}</b></div>
    <div class="muted small oc-meta">${timerHtml(o, s)} · ${o.service === 'take-out' ? 'Take-out' : 'Dine-in'} · ${plural(o.item_count, 'item')}
      ${here ? ' · <b class="oc-flag">On the ticket</b>' : elsewhere ? ` · <b class="oc-flag warn">Open on ${esc(o.opened_by_name)}</b>` : ''}
      ${o.edited_at ? ` · <b class="oc-flag edited" title="The customer changed this order on their phone">Edited ${esc(fmtTime(o.edited_at))}</b>` : ''}</div>
    <div class="oc-items">${itemsHtml(o.items)}</div>
    ${noteHtml(o.note)}
    <div class="oc-actions"><button class="btn sm danger" data-cancel-online="${esc(o.id)}">Cancel order</button>
      <span class="spacer"></span>
      <button class="btn sm ${here ? '' : 'primary'}" data-take="${esc(o.id)}">${here ? 'Show ticket' : 'Open in ticket'}</button></div>
  </div>`;
};

const spamCard = g => `<div class="spam-card">
    <div class="sc-top"><span class="sc-title">${ICON.shield}Phone ${esc(g.label)}</span><span class="badge bad">Blocked</span></div>
    <div class="muted small">${g.count} order${g.count === 1 ? '' : 's'} removed (${peso(g.total)}) · sent ${fmtTime(g.first_at) === fmtTime(g.blocked_at) ? `at ${esc(fmtTime(g.blocked_at))}` : `${esc(fmtTime(g.first_at))}–${esc(fmtTime(g.blocked_at))}`} · blocked until ${esc(fmtTime(g.blocked_until))} tomorrow</div>
    <div class="sc-names small">Names used: ${g.names.map(n => `<b>${esc(n)}</b>`).join(', ') || '–'}</div>
    ${g.orders.length ? `<details class="sc-orders"><summary>Show the orders</summary><ul>${g.orders.map(o => `<li><span>${esc(fmtTime(o.created_at))}</span>
      <span><b>${esc(o.name)}</b> · ${o.items.map(i => `${i.qty > 1 ? i.qty + '× ' : ''}${esc(i.name)}`).join(', ')}${o.note ? ` · “${esc(o.note)}”` : ''}</span><span>${peso(o.total)}</span></li>`).join('')}</ul></details>` : ''}
    <div class="oc-actions"><button class="btn sm" data-spam-dismiss="${esc(g.id)}">Hide</button><span class="spacer"></span>
      <button class="btn sm" data-spam-restore="${esc(g.id)}">Not spam: put the orders back</button></div>
  </div>`;

/** Phones blocked for sending too many orders, in their own section. */
export function spamHtml(s, open = true) {
  if (!s.spam?.length) return '';
  const n = s.spam.reduce((t, g) => t + g.count, 0);
  return `<details class="spam-orders" data-spam ${open ? 'open' : ''}><summary>${ICON.shield}Blocked as spam (${s.spam.length} phone${s.spam.length === 1 ? '' : 's'}, ${n} order${n === 1 ? '' : 's'})
      <span class="muted small">· ${s.spamOrders} orders from one phone within ${s.spamMinutes} minutes</span></summary>
    <p class="muted small">These orders were removed by themselves and the phone can't order for a day. If it was a real customer, put the orders back.</p>
    <div class="spam-list">${s.spam.map(spamCard).join('')}</div></details>`;
}

/** lateOpen: whether the "waiting over 7 min" section is expanded. */
export function listHtml(s, currentId, lateOpen = false, spamOpen = true) {
  const tools = `<div class="online-tools">
    <label class="check"><input type="checkbox" data-open-toggle ${s.open ? 'checked' : ''}> Taking phone orders</label>
    <button class="btn sm" data-qr>${ICON.qr} Order QR code</button></div>`;
  const error = s.error ? `<p class="status-line bad">${esc(s.error)}</p>` : '';
  const all = live(), fresh = all.filter(o => !isLate(o) || o.id === currentId), late = all.filter(o => isLate(o) && o.id !== currentId);
  const empty = `<div class="empty"><b>No new online orders.</b>${s.open
    ? 'Customers scan the order QR, choose on their phone and tap Send order. Their order shows up here.'
    : 'Phone orders are closed. Tick “Taking phone orders” to open them.'}</div>`;
  return tools + error + (fresh.length ? `<div class="online-list">${fresh.map(o => card(o, s, currentId)).join('')}</div>` : empty)
    + (late.length ? `<details class="late-orders" data-late ${lateOpen ? 'open' : ''}><summary>Waiting over ${s.lateMinutes} minutes (${late.length})
      <span class="muted small">· removed after ${s.expireMinutes} minutes</span></summary>
      <div class="online-list">${late.map(o => card(o, s, currentId)).join('')}</div></details>` : '')
    + spamHtml(s, spamOpen);
}

export const ticketChipHtml = (name, note) => `<div class="online-chip">${ICON.user}<span>Online order for <b>${esc(name)}</b></span>
  <span class="spacer"></span><button class="link small" data-put-back>Put back</button>
  ${note ? `<div class="online-chip-note">“${esc(note)}”</div>` : ''}</div>`;

export function qrCodesHtml({ orderSvg, orderUrl, minutes = 30 }) {
  return `<div class="qr-card single"><p class="muted small">Put it on tables, the counter or the menu board inside the shop. Customers scan it with their phone camera, choose, and send the order to this POS.
      Each scan lets a phone order for ${minutes} minutes.</p>
    <div class="qr-box">${orderSvg}</div><div class="qr-url">${esc(orderUrl.replace(/^https?:\/\//, ''))}</div>
    <p class="muted small qr-new-hint">If a photo of the code is shared outside the shop, make a new code: the old printed ones stop working.</p></div>`;
}

export const qrPrintHtml = ({ orderSvg, shop, minutes = 30 }) => `<div class="qr-print">
  <section><img class="qp-logo" src="icons/logo.png" alt="${esc(shop)}"><h1>Scan to order</h1><div class="qp-qr">${orderSvg}</div>
    <p>Choose on your phone, tap Send order, then pay at the counter. Each scan lets you order for ${minutes} minutes.</p></section>
</div>`;
