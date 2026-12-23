ALTER TABLE settings ADD COLUMN manual_affection INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE characters ADD COLUMN affection REAL;
--> statement-breakpoint
ALTER TABLE characters ADD COLUMN relationship TEXT NOT NULL DEFAULT 'stranger';
--> statement-breakpoint
ALTER TABLE characters ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE characters ADD COLUMN blocked_at INTEGER;
--> statement-breakpoint
ALTER TABLE applications ADD COLUMN kind TEXT NOT NULL DEFAULT 'card';
--> statement-breakpoint
ALTER TABLE applications ADD COLUMN message TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE applications ADD COLUMN affection_reset REAL;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN rejected INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE characters ADD COLUMN reply_due_at INTEGER;
--> statement-breakpoint
ALTER TABLE characters ADD COLUMN reply_away_reason TEXT;
--> statement-breakpoint
ALTER TABLE characters ADD COLUMN reply_handled_up_to INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE characters ADD COLUMN pending_plan_json TEXT;
--> statement-breakpoint
ALTER TABLE applications ADD COLUMN generating_at INTEGER;
