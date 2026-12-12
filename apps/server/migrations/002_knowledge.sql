CREATE TABLE documents (
  id TEXT PRIMARY KEY, repo TEXT NOT NULL, path TEXT NOT NULL, title TEXT NOT NULL, revision TEXT NOT NULL,
  updated_at TEXT NOT NULL, tags TEXT NOT NULL, skill INTEGER NOT NULL, archived INTEGER NOT NULL, description TEXT,
  present INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX documents_path ON documents (repo, path) WHERE present = 1;
CREATE VIRTUAL TABLE knowledge_search USING fts5(id UNINDEXED, path, title, body, tokenize='unicode61');
CREATE TABLE document_convos (
  document_id TEXT NOT NULL REFERENCES documents(id), convo_id TEXT NOT NULL REFERENCES convos(id),
  PRIMARY KEY (document_id, convo_id)
);
CREATE TABLE document_links (
  source_id TEXT NOT NULL REFERENCES documents(id), target TEXT NOT NULL, PRIMARY KEY (source_id, target)
);
