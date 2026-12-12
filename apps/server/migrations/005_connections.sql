CREATE TABLE connection (
  id TEXT PRIMARY KEY, label TEXT NOT NULL, scopes TEXT NOT NULL
);
CREATE TABLE sync_state (
  account_id TEXT NOT NULL, service TEXT NOT NULL, resource TEXT NOT NULL, cursor TEXT, updated_at TEXT, error TEXT,
  PRIMARY KEY (account_id, service, resource)
);
CREATE TABLE calendars (
  account_id TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, selected INTEGER NOT NULL, writable INTEGER NOT NULL,
  PRIMARY KEY (account_id, id)
);
CREATE TABLE calendar_events (
  account_id TEXT NOT NULL, calendar_id TEXT NOT NULL, id TEXT NOT NULL, start TEXT NOT NULL,
  end TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (account_id, calendar_id, id)
);
CREATE TABLE mail (
  account_id TEXT NOT NULL, id TEXT NOT NULL, received_at TEXT NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY (account_id, id)
);
CREATE TABLE fixture_writes (id TEXT PRIMARY KEY, action TEXT NOT NULL, result TEXT NOT NULL);
