"""Model: categories, products, add-ons.

How two devices editing the menu stay in step:
- An edit carries the list of fields that were changed on the device ("fields"). Only those are
  written, so a device that still shows old data never puts back what another device changed in a
  different field. When two devices change the same field, the change that arrives last is kept.
  A row sent without "fields" (a brand-new row, or a device signing in again and re-sending its
  copy) is saved whole, and only when it is newer than what the server has.
- A delete is kept as a "tombstone" row (deleted = 1, off the menu) so every device learns about it.
  A delete always wins, and a deleted row never comes back: an edit to it from a device that has
  not heard about the delete yet is ignored, and that device drops the row on its next sync.
  Deleting a category deletes its products too.
"""
import re

from . import flag, stock_model, text, to_centavos, to_pesos, valid_iso

MENU_TABLES = ['categories', 'products', 'addons']
MAX_IMAGE = 200_000  # characters; the app shrinks photos to well under this

# The fields a device may send, and the column each one is saved in (recipes and add-on
# categories live in their own tables).
FIELDS = {
    'categories': {'name': 'name', 'sort': 'sort_order', 'active': 'active', 'color': 'color'},
    'products': {'category_id': 'category_id', 'name': 'name', 'price': 'price', 'sort': 'sort_order',
                 'active': 'active', 'image': 'image', 'recipe': None},
    'addons': {'name': 'name', 'price': 'price', 'active': 'active', 'category_ids': None, 'recipe': None},
}


def clean_image(value):
    """A product photo is a small JPEG/PNG/WebP data URL. Anything else is dropped."""
    if not isinstance(value, str) or len(value) > MAX_IMAGE:
        return None
    if not re.match(r'^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$', value):
        return None
    return value


def _clean_color(value):
    return value if isinstance(value, str) and re.match(r'^#[0-9A-Fa-f]{6}$', value) else None


def _live_category(db, category_id):
    return bool(category_id) and db.one('SELECT id FROM categories WHERE id = ? AND deleted = 0', category_id) is not None


def _value(table, field, raw):
    """The cleaned value of one field, as stored in its column."""
    v = raw.get(field)
    if field == 'name':
        return text(v, 120)
    if field == 'sort':
        try:
            return int(v or 0)
        except (TypeError, ValueError):
            return 0
    if field == 'active':
        return flag(v)
    if field == 'price':
        return to_pesos(max(0, v or 0))
    if field == 'color':
        return _clean_color(v)
    if field == 'image':
        return clean_image(v)
    if field == 'category_id':
        return text(v, 64)
    raise KeyError(field)


def save(db, counter, table, raw):
    """Save one row sent by a device. Returns True if anything was saved."""
    if table not in MENU_TABLES or not isinstance(raw, dict):
        return False
    row_id, updated_at = text(raw.get('id'), 64), valid_iso(raw.get('updated_at'))
    if not (row_id and updated_at):
        return False
    existing = db.one(f'SELECT updated_at, deleted FROM {table} WHERE id = ?', row_id)
    if existing and int(existing['deleted'] or 0):
        return False  # deleted for good: the device drops it on its next sync
    if flag(raw.get('deleted')):
        return _delete(db, counter, table, row_id, updated_at, existing) if existing else False

    fields = raw.get('fields')
    if existing and isinstance(fields, list):  # an edit of some fields
        wanted = [f for f in FIELDS[table] if f in fields]
        if not wanted:
            return False
        stamp = max(existing['updated_at'], updated_at)
    elif existing and existing['updated_at'] >= updated_at:
        return False  # a whole row, but not newer than ours
    else:  # a new row, or a whole row that is newer
        wanted, stamp = list(FIELDS[table]), updated_at

    if 'name' in wanted and not text(raw.get('name'), 120):
        return False
    if 'category_id' in wanted and not _live_category(db, text(raw.get('category_id'), 64)):
        return False  # its category is unknown here or was deleted; the device learns on its next sync
    columns = [(FIELDS[table][f], _value(table, f, raw)) for f in wanted if FIELDS[table][f]]
    seq = counter.next()
    if existing:
        sets = ', '.join(f'{c} = ?' for c, _ in columns)
        db.run(f'UPDATE {table} SET {sets + ", " if sets else ""}updated_at = ?, seq = ? WHERE id = ?',
               *[v for _, v in columns], stamp, seq, row_id)
    else:
        names = ', '.join(c for c, _ in columns)
        marks = ', '.join('?' for _ in columns)
        db.run(f'INSERT INTO {table} ({names}, updated_at, seq, id) VALUES ({marks}, ?, ?, ?)', *[v for _, v in columns], stamp, seq, row_id)
    if 'recipe' in wanted:
        stock_model.save_recipe(db, row_id, raw.get('recipe'))
    if 'category_ids' in wanted:
        db.run('DELETE FROM addon_categories WHERE addon_id = ?', row_id)
        for category_id in {text(c, 64) for c in (raw.get('category_ids') or []) if c}:
            if _live_category(db, category_id):
                db.run('INSERT INTO addon_categories (addon_id, category_id) VALUES (?, ?)', row_id, category_id)
    return True


def _delete(db, counter, table, row_id, updated_at, existing):
    """Turn a row into a tombstone (and, for a category, its products too)."""
    stamp = max(existing['updated_at'], updated_at)
    image = ', image = NULL' if table == 'products' else ''
    db.run(f'UPDATE {table} SET deleted = 1, active = 0{image}, updated_at = ?, seq = ? WHERE id = ?', stamp, counter.next(), row_id)
    if table in ('products', 'addons'):
        db.run('DELETE FROM recipe_lines WHERE owner_id = ?', row_id)
    if table == 'addons':
        db.run('DELETE FROM addon_categories WHERE addon_id = ?', row_id)
    if table == 'categories':
        db.run('DELETE FROM addon_categories WHERE category_id = ?', row_id)
        for p in db.all('SELECT id FROM products WHERE category_id = ? AND deleted = 0', row_id):
            db.run('UPDATE products SET deleted = 1, active = 0, image = NULL, updated_at = ?, seq = ? WHERE id = ?', stamp, counter.next(), p['id'])
            db.run('DELETE FROM recipe_lines WHERE owner_id = ?', p['id'])
    return True


def changes_since(db, table, since, upto):
    """Rows changed after a device's last sync, in the shape the app uses (deleted rows say so)."""
    if table == 'categories':
        rows = db.all('SELECT id, name, sort_order, active, color, deleted, updated_at, seq FROM categories WHERE seq > ? AND seq <= ? ORDER BY seq', since, upto)
        return [{'id': r['id'], 'name': r['name'], 'sort': r['sort_order'], 'active': int(r['active']), 'color': r['color'] or None,
                 'deleted': int(r['deleted'] or 0), 'updated_at': r['updated_at'], 'seq': r['seq']} for r in rows]
    if table == 'products':
        rows = db.all('SELECT id, category_id, name, price, sort_order, active, image, deleted, updated_at, seq FROM products WHERE seq > ? AND seq <= ? ORDER BY seq', since, upto)
        recipes = stock_model.recipes_for(db, [r['id'] for r in rows])
        return [{'id': r['id'], 'category_id': r['category_id'], 'name': r['name'], 'price': to_centavos(r['price']), 'sort': r['sort_order'],
                 'active': int(r['active']), 'image': r['image'] or None, 'recipe': recipes[r['id']], 'deleted': int(r['deleted'] or 0),
                 'updated_at': r['updated_at'], 'seq': r['seq']} for r in rows]
    rows = db.all('SELECT id, name, price, active, deleted, updated_at, seq FROM addons WHERE seq > ? AND seq <= ? ORDER BY seq', since, upto)
    links = {}
    for link in db.all('SELECT addon_id, category_id FROM addon_categories'):
        links.setdefault(link['addon_id'], []).append(link['category_id'])
    recipes = stock_model.recipes_for(db, [r['id'] for r in rows])
    return [{'id': r['id'], 'name': r['name'], 'price': to_centavos(r['price']), 'active': int(r['active']),
             'category_ids': sorted(links.get(r['id'], [])), 'recipe': recipes[r['id']], 'deleted': int(r['deleted'] or 0),
             'updated_at': r['updated_at'], 'seq': r['seq']} for r in rows]
