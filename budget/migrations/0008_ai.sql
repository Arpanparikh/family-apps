-- How often AI was used today. Only the last day is kept.
CREATE TABLE ai_use (id INTEGER PRIMARY KEY CHECK (id = 1), day TEXT NOT NULL, n INTEGER NOT NULL);
