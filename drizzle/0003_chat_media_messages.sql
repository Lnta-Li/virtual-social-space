ALTER TABLE messages ADD COLUMN media_type TEXT;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN media_url TEXT;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN media_blob_key TEXT;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN media_poster_url TEXT;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN media_poster_blob_key TEXT;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN media_desc TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN media_status TEXT NOT NULL DEFAULT 'ready';
