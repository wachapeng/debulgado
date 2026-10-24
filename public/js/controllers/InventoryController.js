// Controller: the Inventory screen. Add items by scanning their barcode, update stock
// (received, counted, wasted), and find an item by scanning it.
import * as View from '../views/InventoryView.js';
import * as Stock from '../models/InventoryModel.js';
import * as Menu from '../models/MenuModel.js';
import * as Accounts from '../models/AccountingModel.js';
import { on } from '../core/bus.js';
import { api } from '../core/api.js';
import { screenState } from '../core/prefs.js';
import { modal, askPin, toast, confirmBox, formValues, chime, ICON } from '../core/ui.js';
import { prefs } from '../core/prefs.js';
import { scanBarcode, listenForScanner, cleanCode } from '../core/barcode.js';
import { esc, toCentavos, localDate, peso } from '../core/format.js';

const st = screenState('inventory', { q: '', show: '' });
let root, visible = false;
const num = v => { const n = Number(String(v ?? '').replace(/,/g, '')); return Number.isFinite(n) ? n : NaN; };

export function mount(el) {
  root = el;
  el.innerHTML = View.layout(st);
  el.querySelector('[data-q]').addEventListener('input', e => { st.q = e.target.value; st.save(); render(); });
  el.querySelector('[data-show]').addEventListener('change', e => { st.show = e.target.value; st.save(); render(); });
  el.querySelector('[data-add]').addEventListener('click', () => addByScan());
  el.querySelector('[data-scan]').addEventListener('click', () => findByScan());
  el.querySelector('[data-list]').addEventListener('click', e => {
    const ed = e.target.closest('[data-edit]'); if (ed) return editItem(Stock.item(ed.dataset.edit));
    const u = e.target.closest('[data-update]'); if (u) return updateStock(Stock.item(u.dataset.update));
  });
  listenForScanner(code => onScanned(code), () => visible); // a USB scanner on this screen
  on('inventory', render);
  on('menu', render);
  render();
}
export function show() { visible = true; render(); }
export function hide() { visible = false; }

/** Products and add-ons that use an item (for the "Used in" column). */
function usedIn(itemId) {
  return [...Menu.products(), ...Menu.addons()].filter(p => (p.recipe || []).some(l => l.item_id === itemId)).map(p => p.name);
}

function render() {
  if (!root) return;
  const all = Stock.items();
  const q = st.q.trim().toLowerCase();
  const rows = all.map(item => ({ item, qty: Stock.quantity(item), level: Stock.level(item) }))
    .filter(r => (st.show === 'hidden' ? !r.item.active : r.item.active) && (st.show !== 'low' || r.level !== 'ok')
      && (!q || r.item.name.toLowerCase().includes(q) || (r.item.barcode || '').includes(q)));
  const active = all.filter(i => i.active);
  const priced = active.filter(i => i.cost != null);
  root.querySelector('[data-summary]').innerHTML = View.summaryHtml({ count: active.length,
    low: active.filter(i => Stock.level(i) === 'low').length, out: active.filter(i => Stock.level(i) === 'out').length,
    value: priced.length ? Math.round(priced.reduce((s, i) => s + Math.max(0, Stock.quantity(i)) * i.cost, 0)) : null });
  root.querySelector('[data-list]').innerHTML = View.listHtml(rows, { usedIn });
}

// ---------- scanning ----------
/** Scanning an item that is already in the inventory adds one (one pack, if it is bought in packs). */
async function onScanned(code) {
  const found = Stock.byBarcode(code);
  if (found) return quickAdd(found);
  if (await confirmBox('New barcode', `<b>${esc(code)}</b> isn't in the inventory yet. Add it as a new item?`, 'Add item')) editItem({ barcode: code });
}
async function findByScan() {
  const code = await scanBarcode({ title: 'Scan an item to add one', hint: 'An item already in the inventory gets one more (one pack). A new barcode can be added as an item.' });
  if (code) onScanned(code);
}
async function quickAdd(item) {
  const amount = Stock.scanAmount(item), pack = Stock.packOf(item);
  const m = await Stock.move(item.id, amount, 'receive', 'scanned');
  addedNotice(item, pack ? `+1 ${pack.name} (${View.fmtQty(amount)} ${item.unit})` : `+${View.fmtQty(amount)} ${item.unit}`, m);
}

/** A big notice at the top: what was added, the new stock, Undo and "Other amount". */
let noticeTimer = 0;
function addedNotice(item, what, m) {
  document.querySelector('.added-notice')?.remove();
  clearTimeout(noticeTimer);
  const el = document.createElement('div');
  el.className = 'added-notice';
  el.setAttribute('role', 'status');
  el.innerHTML = `<div class="an-icon">${ICON.check}</div>
    <div class="an-text"><b>Added to ${esc(item.name)}</b><span>${esc(what)} · now ${esc(View.fmtQty(Stock.quantity(item)))} ${esc(item.unit)}</span></div>
    <button class="btn sm" data-undo>Undo</button><button class="btn sm" data-other>Other amount</button>`;
  const close = () => { clearTimeout(noticeTimer); el.remove(); };
  el.querySelector('[data-undo]').addEventListener('click', async () => {
    close(); await Stock.move(item.id, -m.change, 'receive', 'undo scan'); toast(`Undone: ${item.name} is back to ${View.fmtQty(Stock.quantity(item))} ${item.unit}`);
  });
  el.querySelector('[data-other]').addEventListener('click', async () => { close(); await Stock.move(item.id, -m.change, 'receive', 'undo scan'); updateStock(item, 'receive'); });
  document.body.append(el);
  if (prefs.sound) chime();
  navigator.vibrate?.(60);
  noticeTimer = setTimeout(close, 7000);
}
/** "Add item" starts by scanning the item's barcode. */
async function addByScan() {
  if (!(await askPin('change the inventory'))) return;
  const code = await scanBarcode({ title: "Scan the new item's barcode",
    extra: '<button class="link small" data-result="">This item has no barcode</button>' });
  if (code === null) return;
  const found = code && Stock.byBarcode(code);
  if (found) return quickAdd(found); // already in the inventory: one more
  editItem({ barcode: code || '', noBarcode: !code });
}

// ---------- item form ----------
async function editItem(row) {
  if (!(await askPin('change the inventory'))) return;
  const isNew = !row.id;
  modal({ title: isNew ? 'Add stock item' : `Edit ${row.name}`, body: View.itemForm(row, isNew), onOpen: el => {
    const code = el.querySelector('[name=barcode]'), none = el.querySelector('[name=no_barcode]');
    if (row.noBarcode) none.checked = true;
    const sync = () => { code.disabled = none.checked; if (none.checked) code.value = ''; };
    none.addEventListener('change', sync); sync();
    el.querySelector('[data-scan-field]').addEventListener('click', async () => {
      const c = await scanBarcode({ title: 'Scan the barcode' });
      if (c) { none.checked = false; sync(); code.value = c; }
    });
    code.addEventListener('keydown', e => { if (e.key === 'Enter') e.preventDefault(); }); // a USB scanner presses Enter after the code
    el.querySelector('[name=unit]').addEventListener('change', e => { el.querySelector('[data-unit-label]').textContent = e.target.value; });
    setTimeout(() => (isNew && !code.value && !none.checked ? code : el.querySelector('[name=name]')).focus(), 60);
  }, actions: [{ label: 'Cancel' }, { label: isNew ? 'Add item' : 'Save item', cls: 'primary', onClick: async el => {
    const f = formValues(el);
    const name = String(f.name || '').trim(), barcode = f.no_barcode ? '' : cleanCode(f.barcode);
    if (!barcode && !f.no_barcode) throw new Error('Scan the barcode, or tick “This item has no barcode”.');
    if (!name) throw new Error('Give the item a name.');
    const other = barcode && Stock.byBarcode(barcode);
    if (other && other.id !== row.id) throw new Error(`That barcode belongs to ${other.name}.`);
    const low = f.low_level === '' ? 0 : num(f.low_level), start = isNew && f.start !== '' ? num(f.start) : 0;
    if (!(low >= 0)) throw new Error('Enter a number for the warning level.');
    if (Number.isNaN(start)) throw new Error('Enter a number for the starting stock.');
    if (f.cost !== '' && !(num(f.cost) >= 0)) throw new Error('Enter a number for the cost, or leave it empty.');
    const packSize = String(f.pack_size).trim() === '' ? null : num(f.pack_size);
    if (packSize !== null && !(packSize > 0)) throw new Error('Enter how much one pack holds (more than 0), or leave it empty.');
    const { noBarcode, ...base } = row;
    const saved = await Stock.save({ ...base, name, barcode: barcode || null, unit: f.unit, low_level: low,
      cost: f.cost === '' ? null : toCentavos(f.cost), active: f.active ? 1 : 0,
      pack_name: packSize ? (String(f.pack_name).trim() || 'pack') : null, pack_size: packSize });
    if (start) await Stock.move(saved.id, start, 'start');
    toast(`${name} saved`, 'good');
  } }] });
}

// ---------- update stock ----------
function updateStock(item, mode = 'receive') {
  if (!item) return;
  let inPack = !!Stock.packOf(item);
  const factor = () => (m.querySelector('[name=in]')?.value === 'pack' ? Stock.packOf(item).size : 1);
  const m = modal({ title: item.name, size: 'narrow', body: '<div data-body></div>', actions: [
    { label: 'Edit item', onClick: () => { setTimeout(() => editItem(item), 0); } },
    { label: 'Cancel' },
    { label: 'Save', cls: 'primary', onClick: async el => {
      const raw = num(el.querySelector('[name=qty]').value), note = el.querySelector('[name=note]').value.trim();
      if (el.querySelector('[name=qty]').value.trim() === '' || Number.isNaN(raw) || raw < 0) throw new Error('Enter how many.');
      const paidText = mode === 'receive' ? el.querySelector('[name=paid]')?.value.trim() || '' : '';
      const paid = paidText ? toCentavos(paidText) : 0;
      if (paidText && !(paid > 0)) throw new Error('Enter how much was paid, or leave it empty.');
      const q = raw * factor();
      const now = Stock.quantity(item);
      const change = mode === 'receive' ? q : mode === 'waste' ? -q : q - now;
      await Stock.move(item.id, change, mode, note);
      if (paid) { // the delivery's cost goes to Accounting as an expense
        const pack = factor() > 1 ? Stock.packOf(item) : null;
        await Accounts.saveExpense({ date: localDate(), category: 'supplies', amount: paid, paid_with: el.querySelector('[name=paid_with]').value,
          description: `${item.name}: ${pack ? `${View.fmtQty(raw)} ${pack.name}${raw === 1 ? '' : 's'}` : `${View.fmtQty(q)} ${item.unit}`}${note ? ` (${note})` : ''}`.slice(0, 200),
          stock_item_id: item.id });
      }
      toast(`${item.name}: ${View.fmtQty(Stock.quantity(item))} ${item.unit} in stock${paid ? ` · ${peso(paid)} added to expenses` : ''}`, 'good');
    } }] });
  const draw = () => {
    m.querySelector('[data-body]').innerHTML = View.updateHtml(item, Stock.quantity(item), mode, inPack);
    m.querySelector('[name=in]')?.addEventListener('change', e => { inPack = e.target.value === 'pack'; preview(); });
    const input = m.querySelector('[name=qty]');
    input.addEventListener('input', preview);
    m.querySelectorAll('[name=qty], [name=paid]').forEach(i => i.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); m.querySelector('.modal-foot .primary').click(); } }));
    loadHistory();
    setTimeout(() => input.focus(), 40);
  };
  function preview() {
    const q = num(m.querySelector('[name=qty]').value) * factor(), now = Stock.quantity(item);
    const after = Number.isNaN(q) || m.querySelector('[name=qty]').value === '' ? null : mode === 'receive' ? now + q : mode === 'waste' ? now - q : q;
    m.querySelector('[data-preview]').textContent = after == null ? '' : `After saving: ${View.fmtQty(after)} ${item.unit}${mode === 'count' ? ` (${after - now >= 0 ? '+' : ''}${View.fmtQty(after - now)})` : ''}`;
  }
  async function loadHistory() {
    const box = m.querySelector('[data-history-body]');
    // This device's changes not uploaded yet come first, then the shop's history from the server.
    const mine = Stock.pendingMoves().filter(x => x.item_id === item.id).reverse().map(x => ({ ...x, pending: true }));
    box.innerHTML = View.historyHtml(mine, item.unit) + (mine.length ? '<p class="muted small">Loading the rest…</p>' : '');
    try { box.innerHTML = View.historyHtml([...mine, ...(await api(`stock/${encodeURIComponent(item.id)}/history`)).moves], item.unit); }
    catch (e) { box.innerHTML = View.historyHtml(mine, item.unit) + `<p class="muted small">${e.status === 0 ? 'The rest needs the internet.' : esc(e.message)}</p>`; }
  }
  m.addEventListener('click', e => { const b = e.target.closest('[data-mode]'); if (b) { mode = b.dataset.mode; draw(); } });
  draw();
}
