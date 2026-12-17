CREATE TABLE `message_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`scope` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`request_hash` text NOT NULL,
	`user_message_id` text,
	`assistant_message_id` text,
	`status` text DEFAULT 'streaming' NOT NULL,
	`error_message` text,
	`response_content` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`assistant_message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `message_requests_user_scope_key_idx` ON `message_requests` (`user_id`,`scope`,`idempotency_key`);--> statement-breakpoint
CREATE INDEX `message_requests_conversation_idx` ON `message_requests` (`conversation_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `messages` ADD `sequence` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `messages_conversation_sequence_idx` ON `messages` (`conversation_id`,`sequence`);