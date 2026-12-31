-- One shared code instead of passwords and invite links
ALTER TABLE household ADD COLUMN code TEXT NOT NULL DEFAULT '';
ALTER TABLE household DROP COLUMN salt;
ALTER TABLE people DROP COLUMN pass_hash;
DROP TABLE invites;
