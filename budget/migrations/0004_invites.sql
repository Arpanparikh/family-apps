-- Invite links. Only a hash of the link's secret is stored.
CREATE TABLE invites (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
