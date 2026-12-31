-- The version in which a purchase was last changed, so a phone only gets what it doesn't have yet
ALTER TABLE trips ADD COLUMN ver INTEGER NOT NULL DEFAULT 0;
CREATE INDEX trips_ver ON trips (ver);
CREATE TABLE removed (id TEXT PRIMARY KEY, ver INTEGER NOT NULL); -- deleted purchases
CREATE INDEX removed_ver ON removed (ver);

-- Notifications: one row per device that turned them on. It counts as long as the device is joined.
CREATE TABLE push (
  device_id TEXT PRIMARY KEY,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  settings TEXT NOT NULL,
  timezone TEXT NOT NULL,
  hour INTEGER NOT NULL,               -- when to remind of things running low
  low_day TEXT NOT NULL,               -- the last day that was looked at
  low_told TEXT NOT NULL DEFAULT '{}'  -- what it was reminded of: item -> when that was last bought
);
-- What to notify about. It waits a moment, so ten added items become one message.
CREATE TABLE news (ref TEXT PRIMARY KEY, kind TEXT NOT NULL, device_id TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL);
ALTER TABLE family ADD COLUMN push_keys TEXT NOT NULL DEFAULT '';
ALTER TABLE family ADD COLUMN address TEXT NOT NULL DEFAULT '';
