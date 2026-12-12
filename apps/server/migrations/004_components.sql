CREATE TABLE todos (
  id TEXT PRIMARY KEY, agent_id TEXT REFERENCES agents(id), title TEXT NOT NULL, done INTEGER NOT NULL,
  due_at TEXT, project TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE reminders (id TEXT PRIMARY KEY, title TEXT NOT NULL, due_at TEXT NOT NULL, fired INTEGER NOT NULL DEFAULT 0);
CREATE TABLE artifacts (
  id TEXT PRIMARY KEY, agent_id TEXT REFERENCES agents(id), type TEXT NOT NULL, version INTEGER NOT NULL,
  revision INTEGER NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE artifact_revisions (
  artifact_id TEXT NOT NULL REFERENCES artifacts(id), revision INTEGER NOT NULL, data TEXT NOT NULL,
  created_at TEXT NOT NULL, PRIMARY KEY (artifact_id, revision)
);
CREATE TABLE live_views (
  id TEXT PRIMARY KEY, service TEXT NOT NULL, account_id TEXT NOT NULL, resource_id TEXT NOT NULL,
  UNIQUE (service, account_id, resource_id)
);
CREATE TABLE pins (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, kind TEXT NOT NULL, target_id TEXT NOT NULL,
  UNIQUE (scope, kind, target_id)
);
