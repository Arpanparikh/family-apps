-- One family per database. Items and purchases are stored as JSON, one row each.
CREATE TABLE family (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL,            -- goes up with every change; phones use it to see if anything is new
  code TEXT NOT NULL,
  stores TEXT NOT NULL DEFAULT '[]',
  settings TEXT NOT NULL DEFAULT '{}',
  aliases TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE items (id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE trips (id TEXT PRIMARY KEY, data TEXT NOT NULL);

-- Only hashes of the secret tokens are stored
CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  label TEXT NOT NULL,
  last_seen INTEGER NOT NULL
);
CREATE TABLE invites (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
CREATE TABLE tries (ip TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL);
