CREATE TABLE `web_page_cache` (
	`user_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`content_hash` text NOT NULL,
	`markdown` text NOT NULL,
	`last_accessed_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `conversation_id`, `content_hash`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `web_page_cache_user_conversation_idx` ON `web_page_cache` (`user_id`,`conversation_id`,`last_accessed_at`);--> statement-breakpoint
CREATE TABLE `web_page_urls` (
	`user_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`requested_url` text NOT NULL,
	`final_url` text NOT NULL,
	`title` text NOT NULL,
	`content_hash` text NOT NULL,
	`fetched_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `conversation_id`, `requested_url`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `web_page_urls_user_conversation_idx` ON `web_page_urls` (`user_id`,`conversation_id`,`fetched_at`);--> statement-breakpoint
ALTER TABLE `message_sources` ADD `content_hash` text;--> statement-breakpoint
ALTER TABLE `message_sources` ADD `excerpt_hash` text;