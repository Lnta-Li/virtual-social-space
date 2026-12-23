ALTER TABLE characters ADD COLUMN next_proactive_at integer;
--> statement-breakpoint
ALTER TABLE settings ADD COLUMN last_proactive_at integer;
--> statement-breakpoint
UPDATE settings SET proactive = 2;
