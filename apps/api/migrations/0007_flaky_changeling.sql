CREATE TABLE `note_contradictions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`space_id` text,
	`left_note_id` text NOT NULL,
	`right_note_id` text NOT NULL,
	`fingerprint` text NOT NULL,
	`summary` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`resolved_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `note_contradictions_user_pair_idx` ON `note_contradictions` (`user_id`,`left_note_id`,`right_note_id`);--> statement-breakpoint
CREATE INDEX `note_contradictions_user_status_idx` ON `note_contradictions` (`user_id`,`status`);--> statement-breakpoint
CREATE TABLE `note_inbox` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`space_id` text,
	`title` text NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`tags_json` text DEFAULT '[]' NOT NULL,
	`source_url` text,
	`epistemic` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `note_inbox_user_created_idx` ON `note_inbox` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `note_inbox_space_created_idx` ON `note_inbox` (`space_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `notes` ADD `status` text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE `notes` ADD `review_by` integer;--> statement-breakpoint
CREATE INDEX `notes_user_status_idx` ON `notes` (`user_id`,`status`);