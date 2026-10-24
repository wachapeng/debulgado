"""Controller: online orders on the POS (the list under the order ticket)."""
from flask import g, jsonify, request

from ..database import get_db
from ..models import online_model
from .auth_controller import device_required


def _state(db):
    orders = online_model.waiting(db)
    for o in orders:
        o['opened_here'] = o['opened_by'] == g.device['id']
    return {'open': online_model.is_open(db), 'orders': orders, 'late_minutes': online_model.LATE_MINUTES, 'expire_minutes': online_model.EXPIRE_MINUTES,
            'activity_age': online_model.activity_age(db), 'spam': online_model.spam_list(db),
            'order_key': online_model.order_key(db), 'session_minutes': online_model.SESSION_MINUTES,
            'spam_orders': online_model.SPAM_ORDERS, 'spam_minutes': online_model.SPAM_MINUTES}


def _refused(e):
    return jsonify(error=str(e), **e.extra), e.status


@device_required
def state():
    """Asked every few seconds by the POS: waiting orders, and whether phone orders are open."""
    return jsonify(_state(get_db()))


@device_required
def settings():
    body = request.get_json(silent=True) or {}
    db = get_db()
    if 'open' in body:
        online_model.set_open(db, bool(body['open']))
    return jsonify(_state(db))


@device_required
def open_order(order_id):
    body = request.get_json(silent=True) or {}
    try:
        order = online_model.open_on(get_db(), order_id, g.device, force=bool(body.get('force')))
        return jsonify({**order, 'opened_here': True})
    except online_model.Refused as e:
        return _refused(e)


@device_required
def release_order(order_id):
    online_model.release(get_db(), order_id, g.device)
    return jsonify(ok=True)


@device_required
def cancel_order(order_id):
    try:
        online_model.cancel(get_db(), order_id)
    except online_model.Refused as e:
        return _refused(e)
    return jsonify(ok=True)


@device_required
def new_key():
    """Make a new order QR code. Printed copies of the old one stop working (phones that scanned it keep their 30 minutes)."""
    db = get_db()
    online_model.new_order_key(db)
    return jsonify(_state(db))


@device_required
def restore_spam(customer_id):
    """It wasn't spam: put that phone's orders back in the list, and let it order again."""
    db = get_db()
    try:
        online_model.restore(db, customer_id)
    except online_model.Refused as e:
        return _refused(e)
    return jsonify(_state(db))


@device_required
def dismiss_spam(customer_id):
    db = get_db()
    online_model.dismiss(db, customer_id)
    return jsonify(_state(db))
