"""Model: accounting (expenses and the end-of-day cash count).

Sales are already in the orders table. Expenses (money paid out) and cash counts are
made on the devices, saved there first (so they work offline), then uploaded with the
sync. Like the menu, the newest edit wins; a removed entry is kept with deleted = 1 so
the other devices remove it too.
"""
import datetime

from . import DATE_RE, flag, text, to_centavos, to_pesos, valid_iso

CATEGORIES = ('supplies', 'rent', 'utilities', 'salaries', 'equipment', 'other')
PAID_WITH = ('drawer', 'gcash', 'other')
MAX_AMOUNT = 1_000_000_000  # centavos (P10,000,000)


def _date(value):
    value = str(value or '')
    if not DATE_RE.match(value):
        return None
    try:
        datetime.date.fromisoformat(value)
        return value
    except ValueError:
        return None


def _centavos(value, allow_negative=False):
    try:
        c = int(round(float(value)))
    except (TypeError, ValueError):
        return None
    if abs(c) > MAX_AMOUNT or (c < 0 and not allow_negative):
        return None
    return c


def _newer(db, table, row_id, updated_at):
    """True when this edit is newer than the one saved (or nothing is saved yet)."""
    existing = db.one(f'SELECT updated_at FROM {table} WHERE id = ?', row_id)
    return existing is None or existing['updated_at'] < updated_at, existing is not None


# ---------- expenses ----------

def save_expense(db, counter, raw, device_name=None):
    if not isinstance(raw, dict):
        return False
    row_id, updated_at = text(raw.get('id'), 64), valid_iso(raw.get('updated_at'))
    day, amount, description = _date(raw.get('date')), _centavos(raw.get('amount')), text(raw.get('description'), 200)
    if not (row_id and updated_at and day and amount and description):
        return False
    newer, exists = _newer(db, 'expenses', row_id, updated_at)
    if not newer:
        return False
    category = raw.get('category') if raw.get('category') in CATEGORIES else 'other'
    paid_with = raw.get('paid_with') if raw.get('paid_with') in PAID_WITH else 'other'
    values = [day, category, description, to_pesos(amount), paid_with, text(raw.get('stock_item_id'), 64),
              text(raw.get('device') or device_name, 60), valid_iso(raw.get('created_at')) or updated_at,
              flag(raw.get('deleted') or 0), updated_at, counter.next()]
    if exists:
        db.run('UPDATE expenses SET expense_date = ?, category = ?, description = ?, amount = ?, paid_with = ?, stock_item_id = ?, '
               'device_name = ?, created_at = ?, deleted = ?, updated_at = ?, seq = ? WHERE id = ?', *values, row_id)
    else:
        db.run('INSERT INTO expenses (expense_date, category, description, amount, paid_with, stock_item_id, device_name, created_at, '
               'deleted, updated_at, seq, id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', *values, row_id)
    return True


def expenses_since(db, since, upto):
    rows = db.all('SELECT * FROM expenses WHERE seq > ? AND seq <= ? ORDER BY seq', since, upto)
    return [{'id': r['id'], 'date': r['expense_date'], 'category': r['category'], 'description': r['description'],
             'amount': to_centavos(r['amount']), 'paid_with': r['paid_with'], 'stock_item_id': r['stock_item_id'],
             'device': r['device_name'], 'created_at': r['created_at'], 'deleted': int(r['deleted']),
             'updated_at': r['updated_at'], 'seq': r['seq']} for r in rows]


# ---------- cash counts ----------

def save_cash_count(db, counter, raw, device_name=None):
    if not isinstance(raw, dict):
        return False
    row_id, updated_at, day = text(raw.get('id'), 64), valid_iso(raw.get('updated_at')), _date(raw.get('date'))
    money = {k: _centavos(raw.get(k) if raw.get(k) is not None else 0) for k in ('opening', 'cash_sales', 'cash_out')}
    money['counted'] = _centavos(raw.get('counted'))
    if not (row_id and updated_at and day) or any(v is None for v in money.values()):
        return False
    money['expected'] = money['opening'] + money['cash_sales'] - money['cash_out']  # worked out here, not taken from the device
    money['difference'] = money['counted'] - money['expected']
    newer, exists = _newer(db, 'cash_counts', row_id, updated_at)
    if not newer:
        return False
    values = [day, to_pesos(money['opening']), to_pesos(money['cash_sales']), to_pesos(money['cash_out']), to_pesos(money['expected']),
              to_pesos(money['counted']), to_pesos(money['difference']), text(raw.get('note'), 200), text(raw.get('counted_by'), 60),
              text(raw.get('device') or device_name, 60), valid_iso(raw.get('created_at')) or updated_at, flag(raw.get('deleted') or 0),
              updated_at, counter.next()]
    if exists:
        db.run('UPDATE cash_counts SET count_date = ?, opening_cash = ?, cash_sales = ?, cash_out = ?, expected = ?, counted = ?, difference = ?, '
               'note = ?, counted_by = ?, device_name = ?, created_at = ?, deleted = ?, updated_at = ?, seq = ? WHERE id = ?', *values, row_id)
    else:
        db.run('INSERT INTO cash_counts (count_date, opening_cash, cash_sales, cash_out, expected, counted, difference, note, counted_by, '
               'device_name, created_at, deleted, updated_at, seq, id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', *values, row_id)
    return True


def cash_counts_since(db, since, upto):
    rows = db.all('SELECT * FROM cash_counts WHERE seq > ? AND seq <= ? ORDER BY seq', since, upto)
    return [{'id': r['id'], 'date': r['count_date'], 'opening': to_centavos(r['opening_cash']), 'cash_sales': to_centavos(r['cash_sales']),
             'cash_out': to_centavos(r['cash_out']), 'expected': to_centavos(r['expected']), 'counted': to_centavos(r['counted']),
             'difference': to_centavos(r['difference']), 'note': r['note'], 'counted_by': r['counted_by'], 'device': r['device_name'],
             'created_at': r['created_at'], 'deleted': int(r['deleted']), 'updated_at': r['updated_at'], 'seq': r['seq']} for r in rows]
