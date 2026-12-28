CREATE TABLE `activity_events` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`conversation_id` text,
	`kind` text NOT NULL,
	`action` text NOT NULL,
	`status` text NOT NULL,
	`summary` text NOT NULL,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `activity_events_user_created_idx` ON `activity_events` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `activity_events_conversation_created_idx` ON `activity_events` (`conversation_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `workspace_accounts` (
	`account_id` text PRIMARY KEY NOT NULL,
	`uid` integer NOT NULL,
	`gid` integer NOT NULL,
	`project_id` integer NOT NULL,
	`state` text DEFAULT 'active' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`retired_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workspace_accounts_uid_idx` ON `workspace_accounts` (`uid`);--> statement-breakpoint
CREATE UNIQUE INDEX `workspace_accounts_gid_idx` ON `workspace_accounts` (`gid`);--> statement-breakpoint
CREATE UNIQUE INDEX `workspace_accounts_project_idx` ON `workspace_accounts` (`project_id`);--> statement-breakpoint
CREATE TABLE `workspace_approvals` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`conversation_id` text,
	`assistant_message_id` text,
	`kind` text NOT NULL,
	`action` text NOT NULL,
	`targets_json` text DEFAULT '[]' NOT NULL,
	`digest` text NOT NULL,
	`summary` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `workspace_approvals_user_status_idx` ON `workspace_approvals` (`user_id`,`status`,`expires_at`);--> statement-breakpoint
CREATE INDEX `workspace_approvals_conversation_idx` ON `workspace_approvals` (`conversation_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `workspace_grants` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`assistant_message_id` text NOT NULL,
	`mode` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`max_operations` integer NOT NULL,
	`max_bytes` integer NOT NULL,
	`operations_used` integer DEFAULT 0 NOT NULL,
	`bytes_used` integer DEFAULT 0 NOT NULL,
	`created_paths_json` text DEFAULT '[]' NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workspace_grants_turn_idx` ON `workspace_grants` (`user_id`,`conversation_id`,`assistant_message_id`);--> statement-breakpoint
CREATE INDEX `workspace_grants_expires_idx` ON `workspace_grants` (`expires_at`);--> statement-breakpoint
CREATE TABLE `workspace_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`reason` text NOT NULL,
	`file_count` integer DEFAULT 0 NOT NULL,
	`bytes` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `workspace_snapshots_user_created_idx` ON `workspace_snapshots` (`user_id`,`created_at`);
