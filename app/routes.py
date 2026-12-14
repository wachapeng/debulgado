"""Routes: which web address goes to which controller."""
from .controllers import (auth_controller, backup_controller, online_controller, page_controller, public_controller,
                          stock_controller, sync_controller)

ROUTES = [
    # address                        method   controller
    ('/',                            'GET',   page_controller.index),
    ('/sw.js',                       'GET',   page_controller.service_worker),
    ('/api/status',                  'GET',   auth_controller.status),
    ('/api/setup',                   'POST',  auth_controller.setup),
    ('/api/login',                   'POST',  auth_controller.login),
    ('/api/logout',                  'POST',  auth_controller.logout),
    ('/api/password',                'POST',  auth_controller.change_password),
    ('/api/sync',                    'POST',  sync_controller.sync),
    ('/api/backup/database.sql',     'GET',   backup_controller.download),
    ('/api/stock/<item_id>/history', 'GET',   stock_controller.history),
    # online orders on the POS (signed-in devices only)
    ('/api/online',                  'GET',   online_controller.state),
    ('/api/online/settings',         'POST',  online_controller.settings),
    ('/api/online/<order_id>/open',  'POST',  online_controller.open_order),
    ('/api/online/<order_id>/release', 'POST', online_controller.release_order),
    ('/api/online/<order_id>/cancel', 'POST', online_controller.cancel_order),
    ('/api/online/new-key',          'POST',  online_controller.new_key),
    ('/api/online/spam/<customer_id>/restore', 'POST', online_controller.restore_spam),
    ('/api/online/spam/<customer_id>/dismiss', 'POST', online_controller.dismiss_spam),
    # the customer's phone (no sign-in)
    ('/order',                       'GET',   page_controller.order_page),
    ('/api/public/menu',             'GET',   public_controller.menu),
    ('/api/public/photo/<product_id>', 'GET', public_controller.photo),
    ('/api/public/session',          'POST',  public_controller.start_session),
    ('/api/public/hello',            'POST',  public_controller.hello),
    ('/api/public/orders',           'POST',  public_controller.create_order),
    ('/api/public/orders/status',    'POST',  public_controller.order_statuses),
    ('/api/public/orders/<order_id>', 'GET',  public_controller.order_status),
    ('/api/public/orders/<order_id>/edit', 'POST', public_controller.edit_order),
]


def register(app):
    for path, method, view in ROUTES:
        app.add_url_rule(path, endpoint=f'{view.__module__.rsplit(".", 1)[-1]}.{view.__name__}', view_func=view, methods=[method])
