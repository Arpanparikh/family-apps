-- Phones only get what changed since the version they have, and older months when someone looks at them.
ALTER TABLE transactions ADD COLUMN ver INTEGER NOT NULL DEFAULT 0;
CREATE INDEX transactions_ver ON transactions (ver);
CREATE INDEX transactions_date ON transactions (date);
CREATE TABLE removed (id TEXT PRIMARY KEY, ver INTEGER NOT NULL); -- deleted transactions
CREATE INDEX removed_ver ON removed (ver);

-- The sums of each month, so nobody has to read all transactions. item is a category, a goal, or empty.
-- The app fills this the first time, and changes it together with the transactions.
CREATE TABLE totals (
  month TEXT NOT NULL,
  kind TEXT NOT NULL,
  item TEXT NOT NULL,
  amount INTEGER NOT NULL,
  n INTEGER NOT NULL,                -- how many transactions
  ver INTEGER NOT NULL,
  PRIMARY KEY (month, kind, item)
);
CREATE INDEX totals_ver ON totals (ver);
-- When the rest was last changed. budget: people, categories, limits, repeats, goals. worth: accounts, balances, rates.
CREATE TABLE parts (name TEXT PRIMARY KEY, ver INTEGER NOT NULL);
INSERT INTO parts (name, ver) VALUES ('budget', 0), ('worth', 0);

-- Repeats can also be every week, every 2 weeks or every year. Those use next_date.
ALTER TABLE repeats ADD COLUMN every TEXT NOT NULL DEFAULT 'month';
ALTER TABLE repeats ADD COLUMN next_date TEXT NOT NULL DEFAULT '';
