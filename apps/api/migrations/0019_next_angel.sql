ALTER TABLE `messages` ADD `fetch_enabled` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `user_settings` ADD `composer_controls` text DEFAULT 'simple' NOT NULL;--> statement-breakpoint
ALTER TABLE `conversations` DROP COLUMN `web_fetch_enabled`;