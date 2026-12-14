"""Controller: the customer's side (the /order page on the customer's own phone).

No sign-in here. What protects the shop: the order QR code holds a secret key, and each
scan lets the phone order for 30 minutes only; a phone that sends 10 orders in 30 minutes
is blocked as spam; a name is required; prices always come from the database; each
connection can only scan and order so often; the shop can cancel any order, change the
QR code, and close phone orders from the POS. A customer can change their own order (with its
secret) until a cashier opens it on the POS.
"""
import time

from flask import Response, jsonify, request

from ..database import get_db
from ..models import online_model

_recent = {}  # (kind, internet address) -> times of recent requests
PHONE_COOKIE = 'dbg_phone'  # a random id for the phone, so its orders can be counted (not readable by the page)


def _ip():
    forwarded = request.headers.get('X-Forwarded-For', '').split(',')[0].strip()
    return request.headers.get('X-Real-IP') or forwarded or request.remote_addr or '?'


def _slow_down(limit=30, window=600, kind='order'):
    """Shop Wi-Fi puts many customers behind one address, so the limits are generous."""
    now, key = time.time(), (kind, _ip())
    times = [t for t in _recent.get(key, []) if now - t < window]
    times.append(now)
    _recent[key] = times
    if len(_recent) > 5000:
        _recent.clear()
    return len(times) > limit


def menu():
    response = jsonify(online_model.public_menu(get_db()))
    response.headers['Cache-Control'] = 'public, max-age=0, s-maxage=10'  # Vercel's network keeps it 10 seconds
    return response


def photo(product_id):
    found = online_model.photo(get_db(), product_id)
    if not found:
        return jsonify(error='No photo.'), 404
    content_type, data = found
    # The address changes whenever the product changes (?v=...), so it can be kept for a long time.
    return Response(data, mimetype=content_type, headers={'Cache-Control': 'public, max-age=604800, s-maxage=604800, immutable'})


def _https():
    return request.is_secure or request.headers.get('X-Forwarded-Proto', '').split(',')[0].strip() == 'https'


def start_session():
    """The phone opened the page from the order QR code (/order?k=KEY): it may order for 30 minutes."""
    if _slow_down(limit=120, kind='scan'):
        return jsonify(error='Too many scans from this connection. Wait a few minutes, or order at the counter.'), 429
    body = request.get_json(silent=True) or {}
    try:
        found = online_model.start_session(get_db(), body.get('key'), request.cookies.get(PHONE_COOKIE), _ip())
    except online_model.Refused as e:
        response = jsonify(error=str(e), **e.extra)
        response.status_code = e.status
    else:
        response = jsonify(session=found['session'], expires_in=found['expires_in'], minutes=online_model.SESSION_MINUTES,
                           max_waiting=online_model.MAX_WAITING)
        response.set_cookie(PHONE_COOKIE, found['customer_id'], max_age=365 * 86400, path='/api/public',
                            httponly=True, samesite='Lax', secure=_https())
    response.headers['Cache-Control'] = 'no-store'
    return response


def hello():
    """The customer's page says "someone is choosing right now" (at most every 20 seconds per phone).
    Only counts for a phone that scanned the QR code in the last 30 minutes.
    One query (session + open), then one small write at most every 5 seconds."""
    if _slow_down(limit=300, kind='hello'):
        return jsonify(ok=False), 429
    body = request.get_json(silent=True) or {}
    db = get_db()
    live, open_now = online_model.hello_session(db, body.get('session'))
    if not live:
        return jsonify(ok=False, need_scan=True)
    if open_now:
        online_model.touch_activity(db)
    return jsonify(ok=True)


def create_order():
    if _slow_down():
        return jsonify(error='Too many orders from this connection. Wait a few minutes or order at the counter.'), 429
    body = request.get_json(silent=True) or {}
    db = get_db()
    try:
        order = online_model.create(db, body)
    except online_model.Refused as e:
        return jsonify(error=str(e), **e.extra), e.status
    return jsonify(order)


def edit_order(order_id):
    """The customer changes an order from their phone, before a cashier opens it."""
    if _slow_down(limit=60, kind='edit'):
        return jsonify(error='Too many changes from this connection. Wait a few minutes or ask at the counter.'), 429
    body = request.get_json(silent=True) or {}
    try:
        order = online_model.edit(get_db(), order_id, body)
    except online_model.Refused as e:
        return jsonify(error=str(e), **e.extra), e.status
    response = jsonify(order)
    response.headers['Cache-Control'] = 'no-store'
    return response


def order_statuses():
    """The customer's page follows all of its orders with this one request: [{id, key}] -> their statuses."""
    body = request.get_json(silent=True) or {}
    wanted = body.get('orders') if isinstance(body.get('orders'), list) else []
    response = jsonify(orders=online_model.statuses_for_customer(get_db(), wanted))
    response.headers['Cache-Control'] = 'no-store'
    return response


def order_status(order_id):
    found = online_model.status_for_customer(get_db(), order_id, request.args.get('key'))
    if not found:
        return jsonify(error='Order not found.'), 404
    response = jsonify(found)
    response.headers['Cache-Control'] = 'no-store'
    return response
