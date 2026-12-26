CREATE TABLE `memory_conflict_dismissals` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`left_memory_id` text NOT NULL,
	`right_memory_id` text NOT NULL,
	`fingerprint` text NOT NULL,
	`reason` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `memory_conflict_dismissals_user_pair_idx` ON `memory_conflict_dismissals` (`user_id`,`left_memory_id`,`right_memory_id`);--> statement-breakpoint
ALTER TABLE `memory_proposals` ADD `secondary_memory_id` text;