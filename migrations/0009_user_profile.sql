PRAGMA foreign_keys = ON;

CREATE TABLE user_profile (
  user_id TEXT PRIMARY KEY REFERENCES identities(user_id),
  preferred_name TEXT CHECK(preferred_name IS NULL OR (length(preferred_name) BETWEEN 1 AND 40)),
  name_asked INTEGER NOT NULL DEFAULT 0 CHECK(name_asked IN (0,1)),
  awaiting_name INTEGER NOT NULL DEFAULT 0 CHECK(awaiting_name IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
