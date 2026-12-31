-- Every note that was used, with its category and last amount, for suggestions while typing.
-- Filled by the app the first time, and changed together with the transactions.
CREATE TABLE notes (
  key TEXT NOT NULL,                 -- the note in lower case
  kind TEXT NOT NULL,
  item TEXT NOT NULL,                -- a category, a goal, or empty
  note TEXT NOT NULL,
  amount INTEGER NOT NULL,           -- of the last time
  last TEXT NOT NULL,
  n INTEGER NOT NULL,                -- how many transactions
  ver INTEGER NOT NULL,
  PRIMARY KEY (key, kind, item)
);
CREATE INDEX notes_ver ON notes (ver);
CREATE INDEX notes_last ON notes (last);
