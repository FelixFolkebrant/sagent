CREATE TABLE agents (
  id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, config TEXT NOT NULL,
  enabled INTEGER NOT NULL, account_id TEXT, created_at TEXT NOT NULL
);
CREATE TABLE convos (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, agent_id TEXT NOT NULL REFERENCES agents(id),
  settled INTEGER NOT NULL DEFAULT 0, snoozed_until TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE convo_members (
  convo_id TEXT NOT NULL REFERENCES convos(id), agent_id TEXT NOT NULL REFERENCES agents(id),
  PRIMARY KEY (convo_id, agent_id)
);
CREATE TABLE messages (
  id TEXT PRIMARY KEY, convo_id TEXT NOT NULL REFERENCES convos(id), agent_id TEXT REFERENCES agents(id),
  run_id TEXT, parts TEXT NOT NULL, search_text TEXT NOT NULL DEFAULT '', status TEXT NOT NULL,
  sensitive INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE INDEX messages_convo ON messages (convo_id, created_at);
CREATE VIRTUAL TABLE convo_search USING fts5(title, content, convo_id UNINDEXED, entry UNINDEXED, tokenize='unicode61');
CREATE TRIGGER convo_insert AFTER INSERT ON convos BEGIN
  INSERT INTO convo_search (title, content, convo_id, entry) VALUES (NEW.title, '', NEW.id, NEW.id);
END;
CREATE TRIGGER convo_rename AFTER UPDATE OF title ON convos BEGIN
  DELETE FROM convo_search WHERE entry = OLD.id;
  INSERT INTO convo_search (title, content, convo_id, entry) VALUES (NEW.title, '', NEW.id, NEW.id);
END;
CREATE TRIGGER message_insert AFTER INSERT ON messages WHEN NEW.search_text <> '' BEGIN
  INSERT INTO convo_search (title, content, convo_id, entry) VALUES ('', NEW.search_text, NEW.convo_id, NEW.id);
END;
CREATE TRIGGER message_index AFTER UPDATE OF search_text ON messages
WHEN OLD.search_text <> NEW.search_text BEGIN
  DELETE FROM convo_search WHERE entry = OLD.id;
  INSERT INTO convo_search (title, content, convo_id, entry)
    SELECT '', NEW.search_text, NEW.convo_id, NEW.id WHERE NEW.search_text <> '';
END;
CREATE TABLE turns (
  id TEXT PRIMARY KEY, convo_id TEXT NOT NULL REFERENCES convos(id), user_message_id TEXT REFERENCES messages(id),
  agent_ids TEXT NOT NULL, next_index INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL,
  prompt TEXT, trigger TEXT NOT NULL DEFAULT 'message', created_at TEXT NOT NULL
);
CREATE INDEX turns_pending ON turns (status, convo_id, created_at);
CREATE TABLE runs (
  id TEXT PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES agents(id), convo_id TEXT REFERENCES convos(id),
  turn_id TEXT REFERENCES turns(id), task_id TEXT, message_id TEXT REFERENCES messages(id),
  trigger TEXT NOT NULL, previous_id TEXT REFERENCES runs(id), status TEXT NOT NULL, reason TEXT,
  started_at TEXT NOT NULL, ended_at TEXT, input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0, cost REAL NOT NULL DEFAULT 0, steps INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX runs_by_convo ON runs (convo_id, status);
CREATE TABLE tool_calls (
  run_id TEXT NOT NULL REFERENCES runs(id), id TEXT NOT NULL, tool TEXT NOT NULL,
  status TEXT NOT NULL, result TEXT, created_at TEXT NOT NULL, PRIMARY KEY (run_id, id)
);
CREATE TABLE attachments (
  id TEXT PRIMARY KEY, convo_id TEXT NOT NULL REFERENCES convos(id), name TEXT NOT NULL,
  mime TEXT NOT NULL, size INTEGER NOT NULL, agent_ids TEXT NOT NULL DEFAULT '[]', message_id TEXT REFERENCES messages(id)
);
CREATE TABLE playback (
  device TEXT NOT NULL, message_id TEXT NOT NULL REFERENCES messages(id), played_through INTEGER NOT NULL,
  PRIMARY KEY (device, message_id)
);
