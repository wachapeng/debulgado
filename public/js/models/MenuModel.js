// Model: categories, products and add-ons, kept in memory and on the device.
// - A deleted row stays as a "tombstone" (deleted: 1) until every device has heard of it; the lists
//   below leave it out. A delete always wins and never comes back (see app/models/menu_model.py).
// - An edit remembers which fields it changed (fields), and only those are sent, so a device that
//   still shows old data never undoes what another device changed in a different field.
import { getAll, put } from '../core/db.js';
import { emit } from '../core/bus.js';
import { nowIso, uuid } from '../core/format.js';
import { defaultMenu } from './defaultMenu.js';
import { categoryColor } from '../core/colors.js';

export const TABLES = ['categories', 'products', 'addons'];
/** The fields a person can change on each kind of row (the same names the server takes). */
export const FIELDS = {
  categories: ['name', 'sort', 'active', 'color'],
  products: ['category_id', 'name', 'price', 'sort', 'active', 'image', 'recipe'],
  addons: ['name', 'price', 'active', 'category_ids', 'recipe'],
};
const cache = { categories: [], products: [], addons: [] };
const bySort = (a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.name.localeCompare(b.name);
const live = r => !r.deleted;

export async function load() {
  for (const t of TABLES) cache[t] = await getAll(t);
  if (!cache.categories.length) { // first run on this device: start from the printed menu
    const m = defaultMenu();
    for (const t of TABLES) { cache[t] = m[t].map(r => ({ ...r, dirty: 0 })); await put(t, ...cache[t]); }
  }
  sortAll();
}
function sortAll() { cache.categories.sort(bySort); cache.products.sort(bySort); cache.addons.sort((a, b) => a.name.localeCompare(b.name)); }

export function categories({ activeOnly = false } = {}) { return cache.categories.filter(c => live(c) && (!activeOnly || c.active)); }
/** Products in menu order: by category, then by position within the category. */
export function products({ activeOnly = false } = {}) {
  const cats = categories({ activeOnly });
  const rank = new Map(cats.map((c, i) => [c.id, i]));
  const gone = new Set(cache.categories.filter(c => c.deleted).map(c => c.id));
  return cache.products
    .filter(p => live(p) && !gone.has(p.category_id) && (!activeOnly || (p.active && rank.has(p.category_id))))
    .sort((a, b) => (rank.get(a.category_id) ?? 999) - (rank.get(b.category_id) ?? 999) || bySort(a, b));
}
export function addons({ activeOnly = false } = {}) { return cache.addons.filter(a => live(a) && (!activeOnly || a.active)); }
export const categoryName = id => cache.categories.find(c => c.id === id && live(c))?.name || '';
/** Edge color for a category's cards (its chosen color, or an automatic one by its place in the menu). */
export const colorOf = id => { const i = cache.categories.findIndex(c => c.id === id); return categoryColor(cache.categories[i], i); };
export const product = id => cache.products.find(p => p.id === id && live(p));
/** A row as it is on this device now (undefined once deleted). */
export const find = (table, id) => cache[table].find(r => r.id === id && live(r));
export const addonsFor = p => addons({ activeOnly: true }).filter(a => a.category_ids.includes(p.category_id));

/** Save a new row (changed: null), or an edit of an existing one (changed: the fields that changed). */
export async function save(table, row, changed = null) {
  const list = cache[table], i = row.id ? list.findIndex(r => r.id === row.id) : -1;
  const old = i >= 0 ? list[i] : null;
  if (old?.deleted) throw new Error(`${old.name || 'This'} was deleted on another device.`);
  let fields = null; // null: send the whole row (a new one, or one already waiting to go up whole)
  if (old && changed) fields = !old.dirty ? [...changed] : Array.isArray(old.fields) ? [...new Set([...old.fields, ...changed])] : null;
  const saved = { ...(old || {}), ...row, id: row.id || `${table[0]}-${uuid()}`, updated_at: nowIso(), dirty: 1, fields };
  if (i >= 0) list[i] = saved; else list.push(saved);
  await put(table, saved); sortAll();
  emit('menu'); emit('local-change');
  return saved;
}

/** Delete a row on every device. A category takes its products with it (returned). */
export async function remove(table, id) {
  const row = cache[table].find(r => r.id === id);
  if (!row || row.deleted) return [];
  const now = nowIso(), touched = { categories: [], products: [], addons: [] };
  const bury = (t, r) => { Object.assign(r, { deleted: 1, active: 0, updated_at: now, dirty: 1, fields: null }); if (t === 'products') r.image = null; touched[t].push(r); };
  bury(table, row);
  if (table === 'categories') cache.products.filter(p => p.category_id === id && live(p)).forEach(p => bury('products', p));
  for (const t of TABLES) if (touched[t].length) await put(t, ...touched[t]);
  emit('menu'); emit('local-change');
  return table === 'categories' ? touched.products : []; // the products that went with a category
}

// ---- sync ----
export const pending = table => cache[table].filter(r => r.dirty).map(({ dirty, fields, ...r }) => (Array.isArray(fields) ? { ...r, fields } : r));
export async function markUploaded(table, sent) {
  const done = [];
  for (const s of sent) { const r = cache[table].find(x => x.id === s.id); if (r && r.updated_at === s.updated_at) { r.dirty = 0; delete r.fields; done.push(r); } }
  await put(table, ...done);
}
export async function merge(table, incoming) {
  const changed = { categories: [], products: [], addons: [] };
  for (const r of incoming || []) {
    const list = cache[table], i = list.findIndex(x => x.id === r.id), mine = i >= 0 ? list[i] : null;
    let row;
    if (r.deleted) { // deleted on another device: gone here too, whatever this device had
      row = { ...(mine || {}), ...r, active: 0, deleted: 1, dirty: 0 };
      delete row.fields;
      if (table === 'categories') {
        for (const p of cache.products) if (p.category_id === r.id && live(p)) { Object.assign(p, { deleted: 1, active: 0, image: null, dirty: 0 }); delete p.fields; changed.products.push(p); }
      }
    } else if (mine?.dirty && mine.deleted) {
      continue; // our delete goes up on the next sync, and wins
    } else if (mine?.dirty && Array.isArray(mine.fields)) {
      // An edit of ours that hasn't gone up yet: take the other device's changes, keep ours on top.
      row = { ...r, active: r.active ? 1 : 0, dirty: 1, fields: mine.fields, updated_at: mine.updated_at };
      for (const f of mine.fields) row[f] = mine[f];
    } else if (mine?.dirty && mine.updated_at > r.updated_at) {
      continue; // a whole row of ours, newer: ours wins
    } else {
      row = { ...r, active: r.active ? 1 : 0, dirty: 0 };
    }
    delete row.seq;
    if (i >= 0) list[i] = row; else list.push(row);
    changed[table].push(row);
  }
  let any = false;
  for (const t of TABLES) if (changed[t].length) { await put(t, ...changed[t]); any = true; }
  if (any) { sortAll(); emit('menu'); }
}
export async function markAllForUpload() {
  for (const t of TABLES) { cache[t].forEach(r => { r.dirty = 1; delete r.fields; }); await put(t, ...cache[t]); }
}
