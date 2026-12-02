"""Controller: the app's pages (the View files live in the public/ folder).

On Vercel, files in public/ are served directly by Vercel. The service worker
(/sw.js) is always made here, so it can list the current app files.

These pages are the same for everyone until the next update, so Vercel's CDN keeps them for a day
(Vercel-CDN-Cache-Control) and most requests for them never start the Python function. Each new
deployment has its own CDN cache, so an update is still picked up right away, and browsers still
check every time (Cache-Control: no-cache).
"""
from flask import Response, send_from_directory

from ..service_worker import PUBLIC, render

CDN_DAY = {'Vercel-CDN-Cache-Control': 'max-age=86400'}
_service_worker = None


def _page(name):
    response = send_from_directory(PUBLIC, name)
    response.headers.update(CDN_DAY)
    return response


def index():
    return _page('index.html')


def order_page():
    """The customer's ordering page (opened from the order QR code)."""
    return _page('order.html')


def service_worker():
    global _service_worker
    if _service_worker is None:
        _service_worker = render()[0]
    return Response(_service_worker, mimetype='application/javascript', headers={'Cache-Control': 'no-cache', **CDN_DAY})
