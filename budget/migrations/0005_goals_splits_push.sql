-- Savings goals. Money set aside is a transfer with a goal_id.
CREATE TABLE goals (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'savings',
  target INTEGER NOT NULL,
  start INTEGER NOT NULL DEFAULT 0,  -- what was already saved when the goal was made
  due TEXT,                          -- month, or empty for no date
  sort INTEGER NOT NULL
);
ALTER TABLE transactions ADD COLUMN goal_id TEXT REFERENCES goals(id);
ALTER TABLE repeats ADD COLUMN goal_id TEXT REFERENCES goals(id);
CREATE INDEX transactions_goal ON transactions (goal_id);

-- The parts of one receipt have the same split_id
ALTER TABLE transactions ADD COLUMN split_id TEXT NOT NULL DEFAULT '';
CREATE INDEX transactions_split ON transactions (split_id);

-- Notifications: one row per device that turned them on. It counts as long as the device is signed in.
CREATE TABLE push (
  token_hash TEXT PRIMARY KEY,       -- the device's session
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  settings TEXT NOT NULL,
  timezone TEXT NOT NULL,
  morning TEXT NOT NULL,             -- the last day the morning messages were sent
  evening TEXT NOT NULL
);
-- Which limits were already warned about. level 1: 80%, 2: over
CREATE TABLE alerts (item TEXT NOT NULL, month TEXT NOT NULL, level INTEGER NOT NULL, PRIMARY KEY (item, month));
ALTER TABLE household ADD COLUMN push_keys TEXT NOT NULL DEFAULT '';
ALTER TABLE household ADD COLUMN address TEXT NOT NULL DEFAULT '';
