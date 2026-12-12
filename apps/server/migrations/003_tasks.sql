CREATE TABLE tasks (
  id TEXT PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES agents(id), requester_id TEXT REFERENCES agents(id),
  convo_id TEXT REFERENCES convos(id), parent_id TEXT REFERENCES tasks(id), origin_run_id TEXT REFERENCES runs(id),
  schedule_id TEXT, occurrence TEXT, title TEXT NOT NULL, request TEXT NOT NULL, source TEXT NOT NULL,
  status TEXT NOT NULL, result TEXT, public_result TEXT, reason TEXT, depends_on TEXT REFERENCES tasks(id),
  attempts INTEGER NOT NULL DEFAULT 0, available_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (schedule_id, occurrence)
);
CREATE INDEX tasks_ready ON tasks (status, available_at);
CREATE TABLE schedules (
  id TEXT PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES agents(id), config TEXT NOT NULL,
  next_at TEXT, enabled INTEGER NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE approvals (
  id TEXT PRIMARY KEY, agent_id TEXT REFERENCES agents(id), account_id TEXT NOT NULL, action TEXT NOT NULL,
  run_id TEXT REFERENCES runs(id), convo_id TEXT REFERENCES convos(id), task_id TEXT REFERENCES tasks(id),
  status TEXT NOT NULL, result TEXT, created_at TEXT NOT NULL, decided_at TEXT, continued INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX approvals_status ON approvals (status, continued);
CREATE TABLE notifications (
  id TEXT PRIMARY KEY, agent_id TEXT REFERENCES agents(id), kind TEXT NOT NULL, target_id TEXT NOT NULL,
  title TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0, visible_at TEXT NOT NULL, created_at TEXT NOT NULL
);
