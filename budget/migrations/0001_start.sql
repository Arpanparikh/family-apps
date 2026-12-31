-- All money is stored in whole cents (or paise, pence...). Months are 'YYYY-MM', dates 'YYYY-MM-DD'.
CREATE TABLE household (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL,          -- goes up with every change; phones use it to see if anything is new
  salt TEXT NOT NULL
);

CREATE TABLE people (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,     -- lower case, for signing in
  pass_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
-- Only hashes of the secret tokens are stored
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people(id),
  last_seen INTEGER NOT NULL
);
CREATE TABLE invites (
  token_hash TEXT PRIMARY KEY,
  person_id TEXT REFERENCES people(id),  -- empty: for a new person. Otherwise: choose a new password
  expires_at INTEGER NOT NULL
);
CREATE TABLE tries (ip TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL);

CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  fixed INTEGER NOT NULL DEFAULT 0,  -- a bill that's about the same every month: only warn when it goes over
  archived INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL
);
-- A limit counts from its month until a newer one. item is a category id, or '_income' for expected income.
CREATE TABLE limits (
  item TEXT NOT NULL,
  month TEXT NOT NULL,
  amount INTEGER NOT NULL,
  PRIMARY KEY (item, month)
);
CREATE TABLE transactions (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('expense', 'income', 'transfer')),
  amount INTEGER NOT NULL,
  calc TEXT NOT NULL DEFAULT '',     -- what was typed, if it was a sum like 25.36+43
  category_id TEXT REFERENCES categories(id),
  date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  person_id TEXT NOT NULL REFERENCES people(id),
  created_at INTEGER NOT NULL
);
CREATE INDEX transactions_category ON transactions (category_id);
CREATE TABLE repeats (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  amount INTEGER NOT NULL,
  category_id TEXT REFERENCES categories(id),
  note TEXT NOT NULL DEFAULT '',
  day INTEGER NOT NULL,
  next_month TEXT NOT NULL,
  person_id TEXT NOT NULL REFERENCES people(id)
);

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  currency TEXT NOT NULL,
  sort INTEGER NOT NULL
);
CREATE TABLE balances (
  account_id TEXT NOT NULL REFERENCES accounts(id),
  date TEXT NOT NULL,
  amount INTEGER NOT NULL,
  PRIMARY KEY (account_id, date)
);
-- How much of a currency you get for 1 CAD, from this date until a newer rate
CREATE TABLE rates (
  currency TEXT NOT NULL,
  date TEXT NOT NULL,
  per_cad REAL NOT NULL,
  PRIMARY KEY (currency, date)
);

INSERT INTO categories (id, name, fixed, sort) VALUES
  ('c-rent', 'Rent or mortgage', 1, 1),
  ('c-groceries', 'Groceries', 0, 2),
  ('c-transport', 'Transportation', 0, 3),
  ('c-dining', 'Dining out', 0, 4),
  ('c-going-out', 'Going out', 0, 5),
  ('c-shopping', 'Shopping', 0, 6),
  ('c-household', 'Household items', 0, 7),
  ('c-electricity', 'Electricity', 1, 8),
  ('c-heating', 'Gas and heating', 1, 9),
  ('c-internet', 'Internet', 1, 10),
  ('c-mobile', 'Mobile phone', 1, 11),
  ('c-insurance', 'Insurance', 1, 12),
  ('c-health', 'Health', 0, 13),
  ('c-kids', 'Kids', 0, 14),
  ('c-misc', 'Miscellaneous', 0, 15);
