// Controller: online orders on the POS. The list window (open an order in the ticket, cancel it,
// open or close phone ordering), the order QR code window, and the alert when a new order comes in.
import * as View from '../views/OnlineView.js';
import * as Online from '../models/OnlineModel.js';
import * as Shop from '../models/ShopModel.js';
import { on } from '../core/bus.js';
import { prefs } from '../core/prefs.js';
import { modal, confirmBox, toast, fail, chime, askPin, imagesReady } from '../core/ui.js';
import { qrSvg } from '../core/qr.js';
import { esc, peso } from '../core/format.js';

/** Starts checking for online orders and announces new ones on any screen. */
export function start() {
  on('online', ({ added, spamAdded, edited } = {}) => {
    if (spamAdded?.length) {
      const n = spamAdded.reduce((t, g) => t + g.count, 0);
      toast(`Spam blocked: ${n} orders from one phone were removed. See Online orders.`, 'bad');
    }
    if (edited?.length && !added?.length) { // a customer changed an order on their phone (before anyone opened it)
      const o = edited[edited.length - 1];
      toast(edited.length === 1 ? `${o.name} changed their online order · now ${peso(o.total)}` : `${edited.length} online orders were changed by their customers`, 'good');
      if (prefs.sound) chime();
      document.querySelectorAll('[data-online-bar]').forEach(b => { b.classList.remove('ring'); void b.offsetWidth; b.classList.add('ring'); });
    }
    if (!added?.length) return;
    const o = added[added.length - 1];
    toast(added.length === 1 ? `New online order: ${o.name} · ${peso(o.total)}` : `${added.length} new online orders`, 'good');
    if (prefs.sound) { chime(); setTimeout(chime, 450); }
    navigator.vibrate?.([80, 60, 80]);
    document.querySelectorAll('[data-online-bar]').forEach(b => { b.classList.remove('ring'); void b.offsetWidth; b.classList.add('ring'); });
  });
  Online.start();
}

/**
 * The list of waiting online orders.
 * load(order): puts the order on the ticket (resolves true when it did).
 * currentId(): the online order on the ticket now. onCancelled(id): an order was cancelled.
 */
export function openList({ load, currentId, onCancelled }) {
  const m = modal({ title: 'Online orders', size: 'online', autofocus: false, body: '<div data-online-list></div>', actions: [{ label: 'Close', cls: 'primary' }] });
  let lateOpen = false, spamOpen = true, shape = '';
  const draw = () => {
    const box = m.querySelector('[data-online-list]');
    const opened = [...box.querySelectorAll('[data-note].open')].map(n => n.closest('.online-card')?.querySelector('[data-take]')?.dataset.take);
    const spamOrdersOpen = [...box.querySelectorAll('.sc-orders[open]')].map(d => d.closest('.spam-card')?.querySelector('[data-spam-restore]')?.dataset.spamRestore);
    box.innerHTML = View.listHtml(Online.state, currentId(), lateOpen, spamOpen);
    spamOrdersOpen.forEach(id => box.querySelector(`[data-spam-restore="${CSS.escape(id || '')}"]`)?.closest('.spam-card')?.querySelector('.sc-orders')?.setAttribute('open', ''));
    opened.forEach(id => {
      const n = box.querySelector(`[data-take="${CSS.escape(id || '')}"]`)?.closest('.online-card')?.querySelector('[data-note]');
      if (n) { n.classList.add('open'); n.querySelector('[data-more]').textContent = 'Show less'; }
    });
    // "Show more" only where the message really is cut off
    box.querySelectorAll('[data-note].long:not(.open)').forEach(n => {
      const p = n.querySelector('p');
      if (p.scrollHeight <= p.clientHeight + 2) { n.classList.remove('long'); n.querySelector('[data-more]')?.remove(); }
    });
    shape = layoutKey();
  };
  // Which orders are where: when one moves to "waiting over 7 min" (or is removed), redraw.
  const layoutKey = () => Online.live().map(o => o.id + (Online.isLate(o) ? 'L' : '')).join(',') + '|' + Online.state.spam.map(g => g.id + g.count).join(',');
  draw();
  const off = on('online', draw);
  const tick = setInterval(() => { // the timers count every second
    if (layoutKey() !== shape) return draw();
    for (const o of Online.live()) {
      const el = m.querySelector(`[data-timer="${CSS.escape(o.id)}"]`);
      if (el) el.outerHTML = View.timerHtml(o, Online.state);
    }
  }, 1000);
  // A device that doesn't receive online orders looks now, and every 30 seconds while this window is open.
  const look = Online.receiving() ? 0 : setInterval(() => { if (document.visibilityState === 'visible') Online.refresh(); }, 30000);
  m.onClose = () => { off(); clearInterval(tick); clearInterval(look); };
  Online.refresh();
  m.addEventListener('toggle', e => {
    if (e.target.matches?.('[data-late]')) lateOpen = e.target.open;
    if (e.target.matches?.('[data-spam]')) spamOpen = e.target.open;
  }, true);

  m.addEventListener('click', async e => {
    const more = e.target.closest('[data-more]');
    if (more) { const n = more.closest('[data-note]'); n.classList.toggle('open'); more.textContent = n.classList.contains('open') ? 'Show less' : 'Show more'; return; }
    const take = e.target.closest('[data-take]');
    if (take) {
      const o = Online.state.orders.find(x => x.id === take.dataset.take);
      if (!o) return;
      take.disabled = true;
      try { if (await load(o)) m.close(); } catch (err) { fail(err); Online.refresh(); } finally { take.disabled = false; }
      return;
    }
    const cancel = e.target.closest('[data-cancel-online]');
    if (cancel) {
      const o = Online.state.orders.find(x => x.id === cancel.dataset.cancelOnline);
      if (!o) return;
      if (!(await confirmBox(`Cancel ${esc(o.name)}'s order?`, `It leaves this list, and ${esc(o.name)}'s phone shows that the order was cancelled.`, 'Cancel order', 'danger solid'))) return;
      try { await Online.cancel(o.id); onCancelled?.(o.id); toast(`${o.name}'s order cancelled`); } catch (err) { fail(err); Online.refresh(); }
      return;
    }
    const restore = e.target.closest('[data-spam-restore]');
    if (restore) {
      const g = Online.state.spam.find(x => x.id === restore.dataset.spamRestore);
      if (!g) return;
      if (!(await confirmBox('Not spam?', `The ${g.count} order${g.count === 1 ? '' : 's'} from phone ${esc(g.label)} go back in the list, and that phone can order again.`, 'Put the orders back'))) return;
      try { await Online.restoreSpam(g.id); toast(`${g.count} orders are back in the list`, 'good'); } catch (err) { fail(err); Online.refresh(); }
      return;
    }
    const dismiss = e.target.closest('[data-spam-dismiss]');
    if (dismiss) {
      try { await Online.dismissSpam(dismiss.dataset.spamDismiss); toast('Hidden. That phone stays blocked for a day.'); } catch (err) { fail(err); }
      return;
    }
    if (e.target.closest('[data-qr]')) openQrCodes();
  });
  m.addEventListener('change', async e => {
    if (!e.target.matches('[data-open-toggle]')) return;
    const want = e.target.checked;
    try { await Online.setOpen(want); toast(want ? 'Phone orders are open' : 'Phone orders are closed', want ? 'good' : ''); }
    catch (err) { e.target.checked = !want; fail(err); }
  });
}

// ---------- the order QR code ----------
/** The QR code holds the shop's secret key: /order?k=KEY. Scanning it lets a phone order for 30 minutes. */
async function qrParts() {
  if (!Online.state.orderKey) await Online.refresh();
  if (!Online.state.orderKey) throw new Error('The order QR code needs the internet. Try again when this device is online.');
  const orderUrl = `${location.origin}/order?k=${encodeURIComponent(Online.state.orderKey)}`;
  return { orderUrl, minutes: Online.state.sessionMinutes, orderSvg: await qrSvg(orderUrl, { label: 'Order QR code' }) };
}

export async function openQrCodes() {
  let parts;
  try { parts = await qrParts(); } catch (e) { return fail(e); }
  const m = modal({ title: 'Order QR code', size: 'qr', autofocus: false, body: View.qrCodesHtml(parts), actions: [
    { label: 'New QR code', onClick: async () => {
      if (!(await askPin('make a new order QR code'))) return true;
      if (!(await confirmBox('Make a new QR code?', 'The QR codes printed now stop working. Phones that already scanned keep their time. Print the new code and replace the old ones.', 'Make a new code', 'danger solid'))) return true;
      await Online.newKey();
      parts = await qrParts();
      m.querySelector('.modal-body').innerHTML = View.qrCodesHtml(parts);
      toast('New QR code ready. Print it and replace the old ones.', 'good');
      return true;
    } },
    { label: 'Print', onClick: () => { print(parts); return true; } },
    { label: 'Close', cls: 'primary' },
  ] });
}

async function print(parts) {
  document.getElementById('print-area').innerHTML = View.qrPrintHtml({ ...parts, shop: Shop.get().shop_name });
  await imagesReady(document.getElementById('print-area')); // the logo, so it is on the paper
  if (window.AndroidApp?.print) window.AndroidApp.print(); // Android app: the phone's print screen
  else window.print();
}
