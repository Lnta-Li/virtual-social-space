ALTER TABLE comments ADD COLUMN reply_to_comment_id INTEGER;
--> statement-breakpoint
ALTER TABLE comments ADD COLUMN reply_due_at INTEGER;
--> statement-breakpoint
ALTER TABLE comments ADD COLUMN reply_status TEXT NOT NULL DEFAULT 'none';
--> statement-breakpoint
ALTER TABLE comments ADD COLUMN is_read INTEGER NOT NULL DEFAULT 1;
