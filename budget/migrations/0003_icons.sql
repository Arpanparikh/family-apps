ALTER TABLE categories ADD COLUMN icon TEXT NOT NULL DEFAULT 'other';
UPDATE categories SET icon = substr(id, 3) WHERE id IN ('c-rent', 'c-groceries', 'c-dining', 'c-shopping', 'c-household', 'c-internet', 'c-insurance', 'c-health', 'c-kids');
UPDATE categories SET icon = 'transport' WHERE id = 'c-transport';
UPDATE categories SET icon = 'fun' WHERE id = 'c-going-out';
UPDATE categories SET icon = 'power' WHERE id = 'c-electricity';
UPDATE categories SET icon = 'heat' WHERE id = 'c-heating';
UPDATE categories SET icon = 'phone' WHERE id = 'c-mobile';
