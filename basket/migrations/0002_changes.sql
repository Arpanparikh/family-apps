-- Changes that were already handled, with their outcome. A phone that lost its connection
-- sends a change again, and it must not count twice.
CREATE TABLE changes (id TEXT PRIMARY KEY, result TEXT NOT NULL, at INTEGER NOT NULL);
