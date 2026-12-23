ALTER TABLE messages ADD COLUMN deliver_at INTEGER;
--> statement-breakpoint
ALTER TABLE characters ADD COLUMN reply_lock_token TEXT;
--> statement-breakpoint
ALTER TABLE characters ADD COLUMN reply_lock_at INTEGER;
