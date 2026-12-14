// Controller: menu management.
import * as View from '../views/MenuView.js';
import * as Menu from '../models/MenuModel.js';
import { on } from '../core/bus.js';
import { screenState } from '../core/prefs.js';
import { modal, askPin, toast, fail, formValues, confirmBox } from '../core/ui.js';
import { loadImage } from '../core/photo.js';
import { openCropper } from './PhotoCropper.js';
import { PALETTE } from '../core/colors.js';
import * as Stock from '../models/InventoryModel.js';
import { recipeHtml, newRecipeRow } from '../views/InventoryView.js';
import { scanBarcode } from '../core/barcode.js';
import { toCentavos, esc } from '../core/format.js';

const st = screenState('menu', { tab: 'products' });
let root;

export function mount(el) {
  root = el;
  el.innerHTML = View.layout(st.tab);
  el.querySelector('[data-tabs]').addEventListener('click', e => {
    const t = e.target.dataset.tab; if (!t) return;
    st.tab = t; st.save();
    el.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
    render();
  });
  el.querySelector('[data-add]').addEventListener('click', () => edit(null));
  el.querySelector('[data-body]').addEventListener('click', e => {
    const j = e.target.closest('[data-jump-to]'); if (j) return jumpTo(j.dataset.jumpTo);
    const d = e.target.closest('[data-delete]'); if (d) return deleteRow(st.tab, d.dataset.delete);
    const r = e.target.closest('[data-edit]'); if (r) edit(r.dataset.edit);
  });
  // While scrolling, the chip of the category on screen lights up.
  let ticking = false;
  scroller().addEventListener('scroll', () => {
    if (ticking || Date.now() < jumpingUntil) return; // during a jump the chosen chip stays lit
    ticking = true; requestAnimationFrame(() => { ticking = false; markCurrent(); });
  }, { passive: true });
  on('menu', render);
  render();
}

// ---------- quick access to a category (Products tab) ----------
const scroller = () => root.closest('.screen') || root;
const motion = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
let jumpingUntil = 0;
function jumpTo(id) {
  const panel = root.querySelector(`[data-cat-panel="${CSS.escape(id)}"]`); if (!panel) return;
  const bar = root.querySelector('[data-jump]');
  const top = panel.getBoundingClientRect().top - scroller().getBoundingClientRect().top + scroller().scrollTop - (bar ? bar.offsetHeight + 12 : 12);
  jumpingUntil = Date.now() + 700;
  scroller().scrollTo({ top, behavior: motion() });
  markCurrent(id);
}
function markCurrent(forced) {
  const bar = root.querySelector('[data-jump]'); if (!bar) return;
  let current = forced;
  if (!current && scroller().clientHeight) { // a hidden screen has no positions: it is worked out again in show()
    const box = scroller().getBoundingClientRect(), line = box.top + bar.offsetHeight + (box.height - bar.offsetHeight) * 0.3; // the category filling the upper third
    for (const p of root.querySelectorAll('[data-cat-panel]')) if (p.getBoundingClientRect().top <= line) current = p.dataset.catPanel;
  }
  current ||= root.querySelector('[data-cat-panel]')?.dataset.catPanel;
  bar.querySelectorAll('[data-jump-to]').forEach(b => {
    const on = b.dataset.jumpTo === current;
    b.classList.toggle('on', on); b.setAttribute('aria-current', on ? 'true' : 'false');
    // On a phone the chips scroll sideways: keep the lit one in view.
    if (on && bar.scrollWidth > bar.clientWidth && (b.offsetLeft < bar.scrollLeft || b.offsetLeft + b.offsetWidth > bar.scrollLeft + bar.clientWidth))
      bar.scrollTo({ left: b.offsetLeft - (bar.clientWidth - b.offsetWidth) / 2, behavior: motion() });
  });
}
export function show() { if (st.tab === 'products') markCurrent(); }
export function hide() {}

function render() {
  root.querySelector('[data-add]').textContent = View.addLabel(st.tab);
  const body = root.querySelector('[data-body]');
  if (st.tab === 'products') { body.innerHTML = View.productsHtml(Menu.categories(), Menu.products(), Menu.colorOf); markCurrent(); }
  if (st.tab === 'addons') body.innerHTML = View.addonsHtml(Menu.addons(), Menu.categoryName);
  if (st.tab === 'categories') body.innerHTML = View.categoriesHtml(Menu.categories(), Menu.products(), Menu.colorOf);
}

// ---------- delete (with a confirmation; it reaches every device and stays deleted) ----------
const NOUN = { products: 'product', addons: 'add-on', categories: 'category' };
async function confirmDelete(table, row) {
  const keep = { products: 'On sale in the POS', addons: 'On sale in the POS', categories: 'Show on the POS' }[table];
  const inside = table === 'categories' ? Menu.products().filter(p => p.category_id === row.id) : [];
  const title = table === 'categories' ? `Delete the category ${row.name}${inside.length ? ` and its ${inside.length} product${inside.length === 1 ? '' : 's'}` : ''}?`
    : `Delete ${table === 'addons' ? 'the add-on ' : ''}${row.name}?`;
  const list = inside.length ? `<p class="del-list">${inside.slice(0, 8).map(p => esc(p.name)).join(', ')}${inside.length > 8 ? `, and ${inside.length - 8} more` : ''}</p>` : '';
  const text = `${list}<p>${table === 'categories' ? (inside.length ? 'They come' : 'It comes') : 'It comes'} off the menu on every device and on the customers' order page. Past sales keep ${inside.length ? 'their names' : 'its name'} in History and Statistics.</p>
    <p><b>This can't be undone.</b> To take it off the menu only for now, untick “${keep}” instead.</p>`;
  return confirmBox(title, text, `Delete ${NOUN[table]}`, 'danger solid');
}
async function deleteRow(table, id, { pinDone = false } = {}) {
  const row = Menu.find(table, id); if (!row) return false;
  if (!pinDone && !(await askPin('change the menu'))) return false;
  if (!(await confirmDelete(table, row))) return false;
  const products = await Menu.remove(table, id);
  toast(`${row.name}${products.length ? ` and ${products.length} product${products.length === 1 ? '' : 's'}` : ''} deleted`, 'good');
  return true;
}

/** The fields that differ between the row as the form opened it and as it is being saved. */
function comparable(f, v) {
  if (f === 'category_ids') return [...(v || [])].sort();
  if (f === 'recipe') return [...(v || [])].map(l => [l.item_id, Number(l.qty)]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return v ?? null;
}
const changedFields = (table, before, after) => Menu.FIELDS[table].filter(f => JSON.stringify(comparable(f, before[f])) !== JSON.stringify(comparable(f, after[f])));

async function edit(id) {
  if (!(await askPin('change the menu'))) return;
  const table = st.tab;
  const row = id ? Menu[table]().find(r => r.id === id) : {};
  if (!row) return;
  const cats = Menu.categories();
  const noun = { products: 'product', addons: 'add-on', categories: 'category' }[table];
  if (table === 'products' && !cats.length) return toast('Add a category first.', 'bad');
  const stockItems = Stock.items({ activeOnly: true });
  const recipe = table === 'categories' ? '' : recipeHtml(row.recipe || [], stockItems, table === 'products' ? 'one serving' : 'one add-on');
  const body = (table === 'products' ? View.productForm(row, cats) : table === 'addons' ? View.addonForm(row, cats) : View.categoryForm(row, id ? Menu.colorOf(id) : PALETTE[Menu.categories().length % PALETTE.length].hex))
    .replace(/<\/div>$/, recipe + '</div>');
  const photo = { image: row.image || null };
  const del = id ? [{ label: `Delete ${noun}`, cls: 'danger push-left', onClick: async () => !(await deleteRow(table, id, { pinDone: true })) }] : [];
  modal({ title: id ? `Edit ${row.name}` : `Add ${noun}`, body, onOpen: el => { if (table === 'products') bindPhoto(el, photo); if (recipe) bindRecipe(el, stockItems); },
    actions: [...del, { label: 'Cancel' }, { label: `Save ${noun}`, cls: 'primary', onClick: async el => {
      const f = formValues(el);
      const name = String(f.name || '').trim();
      if (!name) throw new Error('Give it a name.');
      let saved;
      if (table === 'products') {
        if (String(f.price).trim() === '' || toCentavos(f.price) < 0) throw new Error('Enter a price.');
        if (photo.busy) throw new Error('The photo is still loading. Try again in a moment.');
        saved = { ...row, name, category_id: f.category_id, price: toCentavos(f.price), sort: Number(f.sort) || (row.sort ?? 99), active: f.active ? 1 : 0, image: photo.image };
      } else if (table === 'addons') {
        if (String(f.price).trim() === '') throw new Error('Enter a price.');
        saved = { ...row, name, price: toCentavos(f.price), active: f.active ? 1 : 0, category_ids: [...el.querySelectorAll('[data-cat]:checked')].map(x => x.dataset.cat) };
        // An add-on offered for no category shows nowhere (not on the POS, not on customers' phones).
        if (!saved.category_ids.length) throw new Error('Tick at least one category under “Offer it for”. An add-on only shows under items in those categories.');
      } else saved = { ...row, name, sort: Number(f.sort) || (row.sort ?? 99), active: f.active ? 1 : 0, color: el.querySelector('[name=color]:checked')?.value || null };
      if (recipe) saved.recipe = readRecipe(el);
      delete saved.dirty; delete saved.fields;
      if (!id) { await Menu.save(table, saved); return void toast(`${name} added`, 'good'); }
      // Only what was changed in this window is saved, on top of the row as it is now: if another
      // device changed something else meanwhile (and it synced here), that change stays.
      const changed = changedFields(table, row, saved);
      if (!changed.length) return void toast('Nothing changed', 'good');
      const latest = Menu.find(table, id);
      if (!latest) throw new Error(`${row.name} was deleted on another device.`);
      await Menu.save(table, { ...latest, ...Object.fromEntries(changed.map(f => [f, saved[f]])) }, changed);
      toast(`${name} saved`, 'good');
    } }] });
}

/** The photo part of the product form: upload (button or drag-and-drop), place it in the square, adjust, remove. */
function bindPhoto(el, photo) {
  const file = el.querySelector('[data-photo-file]'), preview = el.querySelector('[data-photo-preview]');
  const category = el.querySelector('[name=category_id]');
  const show = () => {
    preview.innerHTML = View.photoPreview(photo.image, Menu.categoryName(category.value));
    el.querySelector('[data-photo-pick]').textContent = photo.image ? 'Change photo' : 'Upload photo';
    el.querySelector('[data-photo-adjust]').hidden = !photo.image;
    el.querySelector('[data-photo-remove]').hidden = !photo.image;
  };
  async function place(source) {
    if (!source) return;
    photo.busy = true; preview.classList.add('busy');
    try {
      const img = await loadImage(source);
      const placed = await openCropper(img);
      if (placed) { photo.image = placed; show(); }
    } catch (e) { fail(e); } finally { photo.busy = false; preview.classList.remove('busy'); }
  }
  el.querySelector('[data-photo-pick]').addEventListener('click', () => file.click());
  el.querySelector('[data-photo-adjust]').addEventListener('click', () => place(photo.image));
  el.querySelector('[data-photo-remove]').addEventListener('click', () => { photo.image = null; show(); });
  file.addEventListener('change', () => { const f = file.files[0]; file.value = ''; place(f); });
  preview.addEventListener('click', () => (photo.image ? place(photo.image) : file.click()));
  preview.addEventListener('dragover', e => { e.preventDefault(); preview.classList.add('drop'); });
  preview.addEventListener('dragleave', () => preview.classList.remove('drop'));
  preview.addEventListener('drop', e => { e.preventDefault(); preview.classList.remove('drop'); place(e.dataTransfer.files[0]); });
  category.addEventListener('change', () => { if (!photo.image) show(); }); // the drawn icon follows the category
}

/** The ingredient list in the product / add-on form: add (pick or scan), change, remove. */
function bindRecipe(el, items) {
  const rows = el.querySelector('[data-recipe-rows]');
  if (!rows) return;
  const add = itemId => { rows.insertAdjacentHTML('beforeend', newRecipeRow(items, itemId)); rows.lastElementChild.querySelector('[data-r-qty]').focus(); };
  el.querySelector('[data-r-add]')?.addEventListener('click', () => add());
  el.querySelector('[data-r-scan]')?.addEventListener('click', async () => {
    const code = await scanBarcode({ title: 'Scan an ingredient' });
    if (!code) return;
    const found = Stock.byBarcode(code);
    if (!found) return toast(`No stock item has the barcode ${code}. Add it in Inventory first.`, 'bad');
    const row = [...rows.querySelectorAll('[data-recipe-row]')].find(r => r.querySelector('[data-r-item]').value === found.id);
    if (row) row.querySelector('[data-r-qty]').focus(); else add(found.id);
  });
  rows.addEventListener('click', e => { if (e.target.closest('[data-r-remove]')) e.target.closest('[data-recipe-row]').remove(); });
  rows.addEventListener('change', e => {
    if (!e.target.matches('[data-r-item]')) return;
    e.target.closest('[data-recipe-row]').querySelector('[data-r-unit]').textContent = e.target.selectedOptions[0]?.dataset.unit || '';
  });
}
function readRecipe(el) {
  const lines = [], seen = new Set();
  for (const r of el.querySelectorAll('[data-recipe-row]')) {
    const itemId = r.querySelector('[data-r-item]').value, raw = r.querySelector('[data-r-qty]').value.trim(), qty = Number(raw.replace(/,/g, ''));
    const name = r.querySelector('[data-r-item]').selectedOptions[0]?.textContent;
    if (!raw || !(qty > 0)) throw new Error(`Enter how much ${name} is used (more than 0), or remove that line.`);
    if (seen.has(itemId)) throw new Error(`${name} is listed twice.`);
    seen.add(itemId); lines.push({ item_id: itemId, qty });
  }
  return lines;
}
