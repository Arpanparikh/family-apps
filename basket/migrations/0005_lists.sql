-- Saved lists, like "Weekly basics": [{ id, name, items, updatedAt }]
ALTER TABLE family ADD COLUMN lists TEXT NOT NULL DEFAULT '[]';
