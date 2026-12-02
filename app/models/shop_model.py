"""Model: shop_settings table (one row: name, address, receipt footer, senior/PWD rate, manager PIN,
and the cashier names offered under "Cashier on duty" on the POS)."""
import json
from decimal import Decimal

from . import text, valid_iso

MAX_CASHIERS = 30   # names in the list
CASHIER_NAME = 40   # characters per name


def clean_cashiers(raw):
    """The cashier list as saved: trimmed names, no blanks or repeats (ignoring capitals), at most MAX_CASHIERS."""
    names, seen = [], set()
    for value in raw if isinstance(raw, list) else []:
        name = ' '.join(str(value or '').split())[:CASHIER_NAME]
        if name and name.lower() not in seen:
            seen.add(name.lower())
            names.append(name)
    return names[:MAX_CASHIERS]


def _cashiers_from_db(value):
    try:
        return clean_cashiers(json.loads(value or '[]'))
    except (TypeError, ValueError):
        return []


def save(db, counter, raw):
    if not isinstance(raw, dict) or not isinstance(raw.get('data'), dict):
        return False
    updated_at = valid_iso(raw.get('updated_at'))
    if not updated_at:
        return False
    existing = db.one('SELECT updated_at, cashiers FROM shop_settings WHERE id = 1')
    if existing and existing['updated_at'] >= updated_at:
        return False
    data = raw['data']
    try:
        rate = min(max(float(data.get('senior_pwd_rate', 20)), 0), 100)
    except (TypeError, ValueError):
        rate = 20.0
    pin = text(data.get('manager_pin'), 8, '')
    # A device still on an older version sends no list: keep the one already saved.
    cashiers = clean_cashiers(data['cashiers']) if 'cashiers' in data else _cashiers_from_db((existing or {}).get('cashiers'))
    values = [text(data.get('shop_name'), 120, "Debulgado's Coffee Shop"), text(data.get('shop_address'), 200, ''),
              text(data.get('receipt_footer'), 200, ''), f'{rate:.2f}', pin if pin.isdigit() else '',
              json.dumps(cashiers, ensure_ascii=False), updated_at, counter.next()]
    if existing:
        db.run('UPDATE shop_settings SET shop_name = ?, shop_address = ?, receipt_footer = ?, senior_pwd_rate = ?, manager_pin = ?, '
               'cashiers = ?, updated_at = ?, seq = ? WHERE id = 1', *values)
    else:
        db.run('INSERT INTO shop_settings (shop_name, shop_address, receipt_footer, senior_pwd_rate, manager_pin, cashiers, updated_at, seq, id) '
               'VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)', *values)
    return True


def changes_since(db, since, upto):
    r = db.one('SELECT * FROM shop_settings WHERE id = 1 AND seq > ? AND seq <= ?', since, upto)
    if not r:
        return None
    rate = Decimal(str(r['senior_pwd_rate']))
    return {'updated_at': r['updated_at'], 'data': {
        'shop_name': r['shop_name'], 'shop_address': r['shop_address'], 'receipt_footer': r['receipt_footer'],
        'senior_pwd_rate': int(rate) if rate == rate.to_integral_value() else float(rate), 'manager_pin': r['manager_pin'],
        'cashiers': _cashiers_from_db(r.get('cashiers'))}}
