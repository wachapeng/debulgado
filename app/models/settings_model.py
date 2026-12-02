"""Model: app_settings table (shop password hash, sync change counter)."""


def get(db, key, default=''):
    row = db.one('SELECT setting_value AS v FROM app_settings WHERE setting_key = ?', key)
    return row['v'] if row else default


def get_many(db, *keys):
    """Several settings in one query: {key: value} (keys that aren't saved yet are left out)."""
    marks = ', '.join('?' for _ in keys)
    return {r['k']: r['v'] for r in db.all(f'SELECT setting_key AS k, setting_value AS v FROM app_settings WHERE setting_key IN ({marks})', *keys)}


def put(db, key, value):
    """Save one setting in a single statement (added if missing, else updated)."""
    db.upsert_setting(key, value)


def current_seq(db):
    return int(get(db, 'seq', '0') or 0)


class ChangeCounter:
    """Hands out change numbers (seq) during one transaction.

    Every saved row gets the next number. A device that last synced at number N
    downloads only rows with seq > N. The counter row stays locked until the
    transaction ends, so two uploads can never get the same numbers.
    """

    def __init__(self, db):
        self.db = db
        row = db.one("SELECT setting_value AS v FROM app_settings WHERE setting_key = 'seq'" + db.for_update)
        if row is None:
            db.run("INSERT INTO app_settings (setting_key, setting_value) VALUES ('seq', '0')")
            row = {'v': '0'}
        self.value = int(row['v'] or 0)
        self.changed = False

    def next(self):
        self.value += 1
        self.changed = True
        return self.value

    def save(self):
        if self.changed:
            self.db.run("UPDATE app_settings SET setting_value = ? WHERE setting_key = 'seq'", str(self.value))
