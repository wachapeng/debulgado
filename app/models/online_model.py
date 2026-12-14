"""Model: online orders, the ones customers send from their own phones (the /order page).

A customer scans the order QR code in the shop, chooses items, gives a name, and taps Send order.
The order waits here until a cashier opens it on the POS and takes payment; the sale is
then saved like any other (orders table) and this row is marked paid. Until a cashier opens it
("At the cashier" on the customer's phone), the customer can still change it from their phone.

Against pranks and spam:
  - The QR code holds a secret key. Scanning it lets that phone order for 30 minutes (a "session");
    after that the page asks to scan again. The shop can change the key (old printed codes stop working).
  - A phone that sends 10 orders within 30 minutes is spam: all its unpaid orders are removed
    (status 'spam') and the phone is blocked for 24 hours. The POS shows them in their own section,
    where staff can put them back if it was a mistake.
  - One internet address can only scan and order so often, prices always come from the database,
    and the shop can cancel any order or close phone orders.
"""
import base64
import datetime
import hashlib
import json
import re
import secrets
import time
import uuid

from . import now_iso, text, to_centavos, to_pesos
from . import settings_model

MAX_LINES = 30        # different items in one order
MAX_QTY = 20          # of one item
LATE_MINUTES = 7      # after this the POS moves a waiting order to "Waiting a long time"
EXPIRE_MINUTES = 20   # after this an order nobody opened is removed (counted from when it was sent or last changed)
MAX_EDITS = 10        # times a customer can change one order from their phone
MAX_NOTE = 300        # characters in the customer's message
KEEP_DAYS = 30        # online orders older than this are deleted (the sales themselves stay)
BUSY_LIMIT = 60       # waiting orders in the last hour before new ones are refused

SESSION_MINUTES = 30      # one scan of the QR code lets the phone order for this long
MAX_WAITING = 5           # orders one phone can have waiting at the same time (paid, cancelled or removed ones don't count)
SPAM_ORDERS = 10          # this many orders from one phone...
SPAM_MINUTES = 30         # ...within this many minutes is spam: its unpaid orders are removed and the phone is blocked
BLOCK_HOURS = 24          # how long a phone stays blocked
SCANS_PER_ADDRESS = 60    # QR scans from one internet address in 10 minutes (shop Wi-Fi puts many phones behind one address)
ORDERS_PER_ADDRESS = 30   # orders from one internet address in 10 minutes
KEY_LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789'  # no 0/o, 1/l/i look-alikes

BLOCKED_TEXT = ('Too many orders were sent from this phone in a short time, so they were removed and ordering is paused '
                'on this phone. Please order at the counter.')


class Refused(Exception):
    """An order or action that can't go ahead. message is shown to the person."""

    def __init__(self, message, status=400, **extra):
        super().__init__(message)
        self.status, self.extra = status, extra


def _iso_hours_ago(hours):
    t = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=hours)
    return t.strftime('%Y-%m-%dT%H:%M:%S.000Z')


def _iso_minutes_from_now(minutes):
    t = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(minutes=minutes)
    return t.strftime('%Y-%m-%dT%H:%M:%S.000Z')


def _age_seconds(iso):
    try:
        then = datetime.datetime.strptime(iso, '%Y-%m-%dT%H:%M:%S.%fZ').replace(tzinfo=datetime.timezone.utc)
    except (TypeError, ValueError):
        return 0
    return max(0, round((datetime.datetime.now(datetime.timezone.utc) - then).total_seconds()))


_expired_check = 0.0   # when this server instance last marked old orders expired


def expire_old(db, force=False):
    """Orders left waiting 20 minutes are marked expired. One the cashier has open on a ticket stays.
    It is a write, so it runs at most once a minute per server instance (not on every POS check);
    in between, the lists and the customer's status already treat those orders as expired."""
    global _expired_check
    now = time.monotonic()
    if not force and now - _expired_check < 60:
        return
    _expired_check = now
    db.run("UPDATE online_orders SET status = 'expired', updated_at = ? WHERE status = 'waiting' AND opened_by IS NULL "
           'AND COALESCE(edited_at, created_at) < ?', now_iso(), _iso_hours_ago(EXPIRE_MINUTES / 60))


def _last_change(row):
    """When the order was sent, or last changed by the customer."""
    return row.get('edited_at') or row['created_at']


def _overdue(row):
    """Waiting over EXPIRE_MINUTES since it was sent (or last changed) and not open on any ticket:
    expired, even before the cleanup marks it."""
    return row['status'] == 'waiting' and not row.get('opened_by') and _age_seconds(_last_change(row)) >= EXPIRE_MINUTES * 60


# ---------- the QR code key and the 30-minute sessions ----------

def order_key(db):
    """The secret in the order QR code (made the first time it is needed)."""
    key = settings_model.get(db, 'order_key')
    if not key:
        key = new_order_key(db)
    return key


def new_order_key(db):
    """A new QR code: printed copies of the old one stop working."""
    key = ''.join(secrets.choice(KEY_LETTERS) for _ in range(10))
    settings_model.put(db, 'order_key', key)
    return key


def _ip_hash(ip):
    return hashlib.sha256(('debulgado-pos:' + str(ip or '?')).encode()).hexdigest()[:16]


def valid_customer_id(value):
    value = str(value or '')
    return value if re.fullmatch(r'[0-9a-f]{32}', value) else None


def start_session(db, key, customer_id, ip):
    """A phone scanned the order QR code. It may order for SESSION_MINUTES.
    customer_id: the phone's id from its cookie (a new one is made if it has none)."""
    key = str(key or '').strip().lower()
    if not re.fullmatch(r'[a-z0-9]{4,40}', key) or not secrets.compare_digest(key, order_key(db)):
        raise Refused('This QR code no longer works. Scan the QR code in the shop to order.', 403, need_scan=True)
    ip_hash = _ip_hash(ip)
    scans = db.one('SELECT COUNT(*) AS n FROM online_sessions WHERE ip_hash = ? AND created_at >= ?', ip_hash, _iso_hours_ago(1 / 6))['n']
    if scans >= SCANS_PER_ADDRESS:
        raise Refused('Too many scans from this connection. Wait a few minutes, or order at the counter.', 429)
    customer_id = valid_customer_id(customer_id) or secrets.token_hex(16)
    if is_blocked(db, customer_id):
        raise Refused(BLOCKED_TEXT, 403, blocked=True)
    db.run('DELETE FROM online_sessions WHERE expires_at < ?', _iso_hours_ago(24))
    session_id, now = secrets.token_hex(16), now_iso()
    db.run('INSERT INTO online_sessions (id, customer_id, ip_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
           session_id, customer_id, ip_hash, now, _iso_minutes_from_now(SESSION_MINUTES))
    return {'session': session_id, 'expires_in': SESSION_MINUTES * 60, 'customer_id': customer_id}


def live_session(db, session_id):
    """The session if it exists and its 30 minutes are not over, else None."""
    row = db.one('SELECT * FROM online_sessions WHERE id = ?', text(session_id, 40) or '')
    return row if row and row['expires_at'] > now_iso() else None


def _session_for_order(db, session_id):
    row = db.one('SELECT * FROM online_sessions WHERE id = ?', text(session_id, 40) or '')
    if not row:
        raise Refused('Scan the QR code in the shop to order.', 401, need_scan=True)
    if row['expires_at'] <= now_iso():
        raise Refused(f'Your {SESSION_MINUTES} minutes to order are up. Scan the QR code again to order.', 401, session_expired=True)
    return row


# ---------- spam: too many orders from one phone ----------

def _block_row(db, customer_id):
    row = db.one('SELECT * FROM online_blocks WHERE customer_id = ?', customer_id)
    return row if row and row['blocked_until'] > now_iso() else None


def is_blocked(db, customer_id):
    row = _block_row(db, customer_id)
    return bool(row) and row['status'] in ('blocked', 'dismissed')


def _is_trusted(db, customer_id):
    """Staff said this phone's orders were not spam: it isn't blocked again for a while."""
    row = _block_row(db, customer_id)
    return bool(row) and row['status'] == 'restored'


def _block(db, customer_id):
    """Remove all of the phone's unpaid orders (they move to the spam section on the POS) and block it."""
    now = now_iso()
    removed = db.execute("UPDATE online_orders SET status = 'spam', opened_by = NULL, opened_by_name = NULL, updated_at = ? "
                         "WHERE customer_id = ? AND status = 'waiting'", (now, customer_id)).rowcount
    until = _iso_minutes_from_now(BLOCK_HOURS * 60)
    if db.one('SELECT customer_id FROM online_blocks WHERE customer_id = ?', customer_id):
        db.run("UPDATE online_blocks SET order_count = ?, status = 'blocked', blocked_at = ?, blocked_until = ?, updated_at = ? WHERE customer_id = ?",
               removed, now, until, now, customer_id)
    else:
        db.run("INSERT INTO online_blocks (customer_id, order_count, status, blocked_at, blocked_until, updated_at) VALUES (?, ?, 'blocked', ?, ?, ?)",
               customer_id, removed, now, until, now)


def spam_list(db):
    """Phones blocked in the last day that staff haven't dismissed, with the orders that were removed."""
    out = []
    for b in db.all("SELECT * FROM online_blocks WHERE status = 'blocked' AND blocked_at >= ? ORDER BY blocked_at DESC", _iso_hours_ago(BLOCK_HOURS))[:20]:
        rows = db.all("SELECT * FROM online_orders WHERE customer_id = ? AND status = 'spam' AND updated_at >= ? ORDER BY created_at",
                      b['customer_id'], b['blocked_at'])
        names = list(dict.fromkeys(r['customer_name'] for r in rows))
        out.append({'id': b['customer_id'], 'label': b['customer_id'][:6].upper(), 'count': len(rows), 'names': names[:8],
                    'total': sum(to_centavos(r['total']) for r in rows), 'blocked_at': b['blocked_at'], 'blocked_until': b['blocked_until'],
                    'first_at': rows[0]['created_at'] if rows else b['blocked_at'], 'orders': [_pos_view(r) for r in rows[:40]]})
    return out


def restore(db, customer_id):
    """Not spam after all: the orders go back in the list and the phone may order again."""
    with db.transaction():
        b = db.one('SELECT * FROM online_blocks WHERE customer_id = ?' + db.for_update, text(customer_id, 40) or '')
        if not b or b['status'] not in ('blocked', 'dismissed'):
            raise Refused('That phone is not blocked any more.', 404, gone=True)
        now = now_iso()
        db.run("UPDATE online_orders SET status = 'waiting', updated_at = ? WHERE customer_id = ? AND status = 'spam' AND updated_at >= ?",
               now, b['customer_id'], b['blocked_at'])
        db.run("UPDATE online_blocks SET status = 'restored', blocked_until = ?, updated_at = ? WHERE customer_id = ?",
               _iso_minutes_from_now(BLOCK_HOURS * 60), now, b['customer_id'])


def dismiss(db, customer_id):
    """Hide a spam entry on the POS. The phone stays blocked until its time is up."""
    db.run("UPDATE online_blocks SET status = 'dismissed', updated_at = ? WHERE customer_id = ? AND status = 'blocked'",
           now_iso(), text(customer_id, 40) or '')


# ---------- settings: open / closed ----------

def is_open(db):
    return settings_model.get(db, 'online_open', '1') != '0'


def set_open(db, value):
    settings_model.put(db, 'online_open', '1' if value else '0')


_activity_saved = 0.0  # when this server instance last saved customer activity


def touch_activity(db):
    """A customer is choosing on their phone right now. The POS then checks for new orders every
    3 seconds for a while, so the order shows up almost at once (and stays light on requests the rest
    of the time). One small write, at most every 5 seconds per server instance."""
    global _activity_saved
    now = time.monotonic()
    if now - _activity_saved < 5:
        return
    _activity_saved = now
    settings_model.put(db, 'customer_activity', now_iso())


def pos_settings(db):
    """What every POS check needs besides the orders, in one query: phone orders open?,
    seconds since a customer's last tap, and the order QR key (made the first time)."""
    s = settings_model.get_many(db, 'online_open', 'customer_activity', 'order_key', 'menu_seq')
    return {'open': s.get('online_open', '1') != '0', 'activity_age': activity_age(db, s.get('customer_activity', '')),
            'order_key': s.get('order_key') or new_order_key(db), 'menu_seq': int(s.get('menu_seq') or 0)}


def hello_session(db, session_id):
    """For the customer's "someone is choosing" ping, in one query: (session still live, phone orders open)."""
    row = db.one("SELECT s.expires_at, (SELECT setting_value FROM app_settings WHERE setting_key = 'online_open') AS online_open "
                 'FROM online_sessions s WHERE s.id = ?', text(session_id, 40) or '')
    if not row or row['expires_at'] <= now_iso():
        return False, False
    return True, row['online_open'] != '0'


def activity_age(db, last=None):
    """Seconds since a customer last did something on the order page (None: not today).
    last: the saved time, when the caller already read it."""
    if last is None:
        last = settings_model.get(db, 'customer_activity')
    try:
        then = datetime.datetime.strptime(last, '%Y-%m-%dT%H:%M:%S.%fZ').replace(tzinfo=datetime.timezone.utc)
    except (TypeError, ValueError):
        return None
    age = (datetime.datetime.now(datetime.timezone.utc) - then).total_seconds()
    return round(age) if age < 86400 else None


# ---------- what the customer's phone sees ----------

def public_menu(db):
    categories = db.all('SELECT id, name, color FROM categories WHERE active = 1 ORDER BY sort_order, name')
    shown = {c['id']: i for i, c in enumerate(categories)}  # category -> its place on the menu
    products = []
    for p in db.all('SELECT id, category_id, name, price, sort_order, image IS NOT NULL AS has_image, updated_at '
                    'FROM products WHERE active = 1 ORDER BY sort_order, name'):
        if p['category_id'] not in shown:
            continue
        version = hashlib.sha1(str(p['updated_at']).encode()).hexdigest()[:10]
        products.append({'id': p['id'], 'category_id': p['category_id'], 'name': p['name'], 'price': to_centavos(p['price']),
                         'image': f"/api/public/photo/{p['id']}?v={version}" if p['has_image'] else None,
                         '_rank': (shown[p['category_id']], p['sort_order'], p['name'])})
    products.sort(key=lambda p: p.pop('_rank'))  # by category, then by place within it, like the POS
    links = {}
    for link in db.all('SELECT addon_id, category_id FROM addon_categories'):
        if link['category_id'] in shown:
            links.setdefault(link['addon_id'], []).append(link['category_id'])
    addons = [{'id': a['id'], 'name': a['name'], 'price': to_centavos(a['price']), 'category_ids': sorted(links.get(a['id'], []))}
              for a in db.all('SELECT id, name, price FROM addons WHERE active = 1 ORDER BY name')]
    shop = db.one('SELECT shop_name, shop_address FROM shop_settings WHERE id = 1') or {}
    return {'open': is_open(db), 'shop': {'name': shop.get('shop_name') or 'Coffee shop', 'address': shop.get('shop_address') or ''},
            'categories': categories, 'products': products, 'addons': [a for a in addons if a['category_ids']]}


def photo(db, product_id):
    """(content type, bytes) of a product photo, or None."""
    row = db.one('SELECT image FROM products WHERE id = ?', product_id)
    found = re.match(r'^data:(image/(?:jpeg|png|webp));base64,(.+)$', (row or {}).get('image') or '')
    if not found:
        return None
    return found.group(1), base64.b64decode(found.group(2))


def _priced_items(db, raw_items):
    """Check the customer's items against the menu and price them from the database (never trust the phone's prices)."""
    if not isinstance(raw_items, list) or not raw_items:
        raise Refused('Your order is empty. Add something first.')
    if len(raw_items) > MAX_LINES:
        raise Refused(f'That is a lot of items. Please order up to {MAX_LINES} different items at a time.')
    products = {p['id']: p for p in db.all(
        'SELECT p.id, p.name, p.price, p.category_id, c.name AS category FROM products p '
        'JOIN categories c ON c.id = p.category_id WHERE p.active = 1 AND c.active = 1')}
    addons = {a['id']: a for a in db.all('SELECT id, name, price FROM addons WHERE active = 1')}
    allowed = {(r['addon_id'], r['category_id']) for r in db.all('SELECT addon_id, category_id FROM addon_categories')}
    changed = Refused('The menu just changed. Check your order and try again.', 409, menu_changed=True)

    merged = {}
    for raw in raw_items:
        if not isinstance(raw, dict):
            raise changed
        product = products.get(text(raw.get('product_id'), 64))
        try:
            qty = int(raw.get('qty'))
        except (TypeError, ValueError):
            qty = 0
        if not product or not 1 <= qty <= MAX_QTY:
            raise changed if not product else Refused(f'Please order up to {MAX_QTY} of each item.')
        addon_ids = list(dict.fromkeys(text(a, 64) for a in (raw.get('addon_ids') or []) if a))
        chosen = []
        for aid in addon_ids:
            if aid not in addons or (aid, product['category_id']) not in allowed:
                raise changed
            chosen.append(addons[aid])
        key = (product['id'], tuple(sorted(addon_ids)))
        if key in merged:
            merged[key]['qty'] = min(MAX_QTY, merged[key]['qty'] + qty)
            continue
        merged[key] = {'product': product, 'qty': qty, 'addons': chosen}

    items = []
    for line in merged.values():
        p, price = line['product'], to_centavos(line['product']['price'])
        extras = [{'id': a['id'], 'name': a['name'], 'price': to_centavos(a['price'])} for a in line['addons']]
        unit = price + sum(a['price'] for a in extras)
        items.append({'product_id': p['id'], 'name': p['name'], 'category': p['category'], 'price': price,
                      'qty': line['qty'], 'addons': extras, 'line_total': unit * line['qty']})
    return items


def _clean_name(value):
    return re.sub(r'\s+', ' ', str(value or '')).strip()[:40]


def _clean_note(value):
    return re.sub(r'[ \t]+', ' ', re.sub(r'\n{3,}', '\n\n', str(value or '').replace('\r', ''))).strip()[:MAX_NOTE] or None


def create(db, body):
    """A customer sends an order. Returns what the customer's phone keeps (including its secret)."""
    order_id = str(body.get('id') or '')
    if not re.match(r'^[A-Za-z0-9-]{8,64}$', order_id):
        order_id = str(uuid.uuid4())
    existing = db.one('SELECT * FROM online_orders WHERE id = ?', order_id)
    if existing:  # the phone sent it again (for example after a dropped connection)
        return customer_view(existing, with_secret=True)

    session = _session_for_order(db, body.get('session'))  # scanned the QR code in the last 30 minutes
    customer_id = session['customer_id']
    if is_blocked(db, customer_id):
        raise Refused(BLOCKED_TEXT, 403, blocked=True)
    if not is_open(db):
        raise Refused('The shop is not taking phone orders right now. Please order at the counter.', 403, closed=True)
    name, note = _clean_name(body.get('name')), _clean_note(body.get('note'))
    if not name:
        raise Refused('Enter your name, so the cashier knows whose order it is.', 400, need_name=True)
    if waiting_count(db, customer_id) >= MAX_WAITING:
        raise Refused(f'You already have {MAX_WAITING} orders waiting. Pay for them at the counter before sending another.',
                      429, too_many_waiting=True, max_waiting=MAX_WAITING)
    items = _priced_items(db, body.get('items'))
    busy = db.one("SELECT COUNT(*) AS n FROM online_orders WHERE status = 'waiting' AND created_at >= ?", _iso_hours_ago(1))['n']
    if busy >= BUSY_LIMIT:
        raise Refused('The shop has a lot of orders waiting. Please order at the counter.', 429)
    from_address = db.one('SELECT COUNT(*) AS n FROM online_orders o JOIN online_sessions s ON s.id = o.session_id '
                          'WHERE s.ip_hash = ? AND o.created_at >= ?', session['ip_hash'], _iso_hours_ago(1 / 6))['n']
    if from_address >= ORDERS_PER_ADDRESS:
        raise Refused('Too many orders from this connection. Wait a few minutes or order at the counter.', 429)

    now = now_iso()
    db.run('DELETE FROM online_orders WHERE created_at < ?', _iso_hours_ago(24 * KEEP_DAYS))
    db.run('DELETE FROM online_blocks WHERE blocked_until < ?', _iso_hours_ago(24 * KEEP_DAYS))
    spam = False
    with db.transaction():
        db.run('INSERT INTO online_orders (id, secret, customer_name, note, service, items, item_count, total, status, customer_id, session_id, '
               "created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?, ?, ?, ?)",
               order_id, secrets.token_hex(16), name, note, 'take-out' if body.get('service') == 'take-out' else 'dine-in',
               json.dumps(items, ensure_ascii=False), sum(i['qty'] for i in items), to_pesos(sum(i['line_total'] for i in items)),
               customer_id, session['id'], now, now)
        recent = db.one('SELECT COUNT(*) AS n FROM online_orders WHERE customer_id = ? AND created_at >= ?',
                        customer_id, _iso_hours_ago(SPAM_MINUTES / 60))['n']
        if recent >= SPAM_ORDERS and not _is_trusted(db, customer_id):
            _block(db, customer_id)
            spam = True
    if spam:
        raise Refused(BLOCKED_TEXT, 403, blocked=True)
    touch_activity(db)  # more orders often follow (a group ordering one by one)
    return customer_view(db.one('SELECT * FROM online_orders WHERE id = ?', order_id), with_secret=True)


def waiting_count(db, customer_id):
    """Orders this phone has waiting right now (not paid, cancelled or removed, and not past 20 minutes unopened)."""
    return db.one("SELECT COUNT(*) AS n FROM online_orders WHERE customer_id = ? AND status = 'waiting' "
                  'AND (opened_by IS NOT NULL OR COALESCE(edited_at, created_at) >= ?)', customer_id, _iso_hours_ago(EXPIRE_MINUTES / 60))['n']


def _why_locked(row):
    """Why an order can no longer be changed from the phone (it isn't waiting any more)."""
    if row['status'] == 'paid':
        return 'This order is already paid, so it can’t be changed.'
    if row['status'] == 'cancelled':
        return 'The shop cancelled this order. Please ask at the counter.'
    if row['status'] == 'spam':
        return 'This order was removed. Please order at the counter.'
    return f'This order waited {EXPIRE_MINUTES} minutes and was removed. Order again or ask at the counter.'


def edit(db, order_id, body):
    """The customer changes an order from their phone. Only while it waits and no cashier has opened it:
    once it is open on a ticket ("At the cashier"), changes are made at the counter.
    body: the order's secret (key), the session from a QR scan in the last 30 minutes, and the new
    name, note, service and items (priced again here). Returns the order as the phone shows it."""
    order_id = text(order_id, 64) or ''
    session = _session_for_order(db, body.get('session'))  # still inside the shop's 30 minutes
    if is_blocked(db, session['customer_id']):
        raise Refused(BLOCKED_TEXT, 403, blocked=True)
    if not is_open(db):
        raise Refused('The shop is not taking phone orders right now, so orders can’t be changed here. Please ask at the counter.',
                      403, closed=True)
    name, note = _clean_name(body.get('name')), _clean_note(body.get('note'))
    if not name:
        raise Refused('Enter your name, so the cashier knows whose order it is.', 400, need_name=True)
    items = _priced_items(db, body.get('items'))
    with db.transaction():
        row = db.one('SELECT * FROM online_orders WHERE id = ?' + db.for_update, order_id)
        if not row or not _same_secret(body.get('key'), row['secret']):
            raise Refused('This order is no longer in the shop’s list. Please ask at the counter.', 404, gone=True)
        if row['status'] != 'waiting' or _overdue(row):
            raise Refused(_why_locked(row), 409, locked=True)
        if row['opened_by']:  # checked inside the same transaction as the change, so a cashier opening it at that moment wins
            raise Refused('The cashier already has your order open, so it can’t be changed here now. '
                          'Tell the cashier at the counter what you’d like to change.', 409, locked=True, at_counter=True)
        if int(row.get('edit_count') or 0) >= MAX_EDITS:
            raise Refused(f'This order was changed {MAX_EDITS} times already. Please ask at the counter for any more changes.',
                          429, too_many_edits=True)
        now = now_iso()
        db.run('UPDATE online_orders SET customer_name = ?, note = ?, service = ?, items = ?, item_count = ?, total = ?, '
               'edited_at = ?, edit_count = edit_count + 1, updated_at = ? WHERE id = ?',
               name, note, 'take-out' if body.get('service') == 'take-out' else 'dine-in', json.dumps(items, ensure_ascii=False),
               sum(i['qty'] for i in items), to_pesos(sum(i['line_total'] for i in items)), now, now, row['id'])
    touch_activity(db)  # the POS checks every 3 seconds for a while, so the cashier sees the change at once
    return customer_view(db.one('SELECT * FROM online_orders WHERE id = ?', order_id))


def customer_view(row, with_secret=False, receipt_no=None):
    view = {'id': row['id'], 'name': row['customer_name'], 'note': row.get('note'), 'service': row['service'], 'items': json.loads(row['items']),
            'item_count': row['item_count'], 'total': to_centavos(row['total']), 'status': row['status'],
            'at_counter': bool(row.get('opened_by')) and row['status'] == 'waiting',
            'receipt_no': receipt_no, 'created_at': row['created_at'], 'edited_at': row.get('edited_at')}
    if with_secret:
        view['secret'] = row['secret']
    return view


def _same_secret(given, saved):
    # compared as bytes, so a key with odd characters is just wrong, not an error
    return secrets.compare_digest(str(given or '').encode(), str(saved or '').encode())


def status_for_customer(db, order_id, secret):
    row = db.one('SELECT * FROM online_orders WHERE id = ?', text(order_id, 64))
    if not row or not _same_secret(secret, row['secret']):
        return None
    if _overdue(row):
        row = {**row, 'status': 'expired'}  # the phone sees it at once; the cleanup marks it in the database
        expire_old(db)
    sale = db.one('SELECT order_no FROM orders WHERE id = ?', row['order_id']) if row['order_id'] else None
    return customer_view(row, receipt_no=sale['order_no'] if sale else None)


def statuses_for_customer(db, wanted):
    """The status of several orders from one phone, in one go (the phone keeps each order's secret).
    wanted: [{'id': ..., 'key': ...}]. Orders that don't exist or whose secret is wrong come back as 'gone'."""
    pairs = [(text(w.get('id'), 64), str(w.get('key') or '')) for w in wanted if isinstance(w, dict)][:10]
    ids = [i for i, _ in pairs if i]
    rows = {r['id']: r for r in db.all(f"SELECT * FROM online_orders WHERE id IN ({', '.join('?' for _ in ids)})", *ids)} if ids else {}
    sale_ids = [r['order_id'] for r in rows.values() if r.get('order_id')]
    sales = {s['id']: s['order_no'] for s in db.all(f"SELECT id, order_no FROM orders WHERE id IN ({', '.join('?' for _ in sale_ids)})", *sale_ids)} if sale_ids else {}
    out, overdue = [], False
    for order_id, key in pairs:
        row = rows.get(order_id)
        if not row or not _same_secret(key, row['secret']):
            out.append({'id': order_id, 'status': 'gone'})
            continue
        if _overdue(row):
            row, overdue = {**row, 'status': 'expired'}, True
        out.append(customer_view(row, receipt_no=sales.get(row.get('order_id'))))
    if overdue:
        expire_old(db)
    return out


# ---------- what the POS sees and does ----------

def _pos_view(row):
    return {'id': row['id'], 'name': row['customer_name'], 'note': row.get('note'), 'service': row['service'], 'items': json.loads(row['items']),
            'item_count': row['item_count'], 'total': to_centavos(row['total']), 'status': row['status'],
            'opened_by': row['opened_by'], 'opened_by_name': row['opened_by_name'], 'created_at': row['created_at'],
            'edited_at': row.get('edited_at'), 'edits': int(row.get('edit_count') or 0),
            # seconds since it was sent, and since it was sent or last changed (when the 20 minutes start),
            # by the server's clock (devices' clocks can be off)
            'age': _age_seconds(row['created_at']), 'idle': _age_seconds(_last_change(row))}


def waiting(db):
    """Orders waiting for the cashier. Ones nobody opened within 20 minutes are left out here, so the
    list is right even between the once-a-minute cleanups."""
    expire_old(db)
    rows = db.all("SELECT * FROM online_orders WHERE status = 'waiting' "
                  'AND (opened_by IS NOT NULL OR COALESCE(edited_at, created_at) >= ?) ORDER BY created_at', _iso_hours_ago(EXPIRE_MINUTES / 60))
    return [_pos_view(r) for r in rows]


def _locked(db, order_id):
    row = db.one('SELECT * FROM online_orders WHERE id = ?' + db.for_update, text(order_id, 64))
    if not row:
        raise Refused('That online order is no longer there.', 404, gone=True)
    if row['status'] == 'paid':
        raise Refused(f"{row['customer_name']}'s order is already paid.", 409, gone=True)
    if row['status'] == 'cancelled':
        raise Refused(f"{row['customer_name']}'s order was cancelled.", 409, gone=True)
    if row['status'] == 'expired' or _overdue(row):
        raise Refused(f"{row['customer_name']}'s order waited over {EXPIRE_MINUTES} minutes and was removed.", 409, gone=True)
    if row['status'] == 'spam':
        raise Refused(f"{row['customer_name']}'s order was removed as spam (too many orders from one phone).", 409, gone=True)
    return row


def open_on(db, order_id, device, force=False):
    """A cashier opens the order in the ticket. Another device can take it over only when asked to (force)."""
    with db.transaction():
        row = _locked(db, order_id)
        if row['opened_by'] and row['opened_by'] != device['id'] and not force:
            raise Refused(f"{row['customer_name']}'s order is open on {row['opened_by_name']}.", 409,
                          opened_elsewhere=True, opened_by_name=row['opened_by_name'])
        db.run('UPDATE online_orders SET opened_by = ?, opened_by_name = ?, updated_at = ? WHERE id = ?',
               device['id'], device['name'], now_iso(), row['id'])
        row.update(opened_by=device['id'], opened_by_name=device['name'])
    return _pos_view(row)


def release(db, order_id, device):
    """The cashier put the order back (cleared the ticket without paying)."""
    db.run("UPDATE online_orders SET opened_by = NULL, opened_by_name = NULL, updated_at = ? "
           "WHERE id = ? AND opened_by = ? AND status = 'waiting'", now_iso(), text(order_id, 64), device['id'])


def cancel(db, order_id):
    with db.transaction():
        row = _locked(db, order_id)
        db.run("UPDATE online_orders SET status = 'cancelled', opened_by = NULL, opened_by_name = NULL, updated_at = ? WHERE id = ?",
               now_iso(), row['id'])


def mark_paid(db, online_order_id, order_id):
    """Called when the sale made from this online order reaches the server."""
    db.run("UPDATE online_orders SET status = 'paid', order_id = ?, opened_by = NULL, opened_by_name = NULL, updated_at = ? WHERE id = ?",
           order_id, now_iso(), text(online_order_id, 64))
