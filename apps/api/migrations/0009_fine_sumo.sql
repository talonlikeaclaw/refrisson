CREATE TABLE `user_settings` (
	`user_id` text PRIMARY KEY NOT NULL,
	`timezone` text DEFAULT 'UTC' NOT NULL,
	`notifications_enabled` integer DEFAULT false NOT NULL,
	`notify_replies` integer DEFAULT true NOT NULL,
	`notify_memory_review` integer DEFAULT true NOT NULL,
	`notify_weekly_digest` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
