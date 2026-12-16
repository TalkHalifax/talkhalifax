-- When a notice's source says the work or event is scheduled to start and end: ISO 8601 UTC, NULL when it doesn't say.
ALTER TABLE stories ADD COLUMN starts_at TEXT;
ALTER TABLE stories ADD COLUMN ends_at TEXT;
