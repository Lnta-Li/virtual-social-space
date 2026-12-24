CREATE TABLE `shared_memories` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`character_id` integer NOT NULL,
	`content` text NOT NULL,
	`source` text DEFAULT '手动' NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `shared_memories_character_created_idx` ON `shared_memories` (`character_id`, `created_at`);
