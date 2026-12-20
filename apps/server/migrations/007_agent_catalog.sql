CREATE TABLE agent_catalog_preferences (
  kind TEXT PRIMARY KEY CHECK (kind IN ('voice', 'model')),
  default_id TEXT,
  options TEXT NOT NULL
);
