ALTER TABLE characters ADD COLUMN next_moment_at INTEGER;
--> statement-breakpoint
ALTER TABLE characters ADD COLUMN moment_lock_token TEXT;
--> statement-breakpoint
ALTER TABLE characters ADD COLUMN moment_lock_at INTEGER;
--> statement-breakpoint
ALTER TABLE moments ADD COLUMN source TEXT NOT NULL DEFAULT 'initial';
--> statement-breakpoint
ALTER TABLE moments ADD COLUMN is_read INTEGER NOT NULL DEFAULT 1;
