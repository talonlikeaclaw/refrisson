ALTER TABLE `conversations` DROP COLUMN `auto_approve_proposals`;--> statement-breakpoint
ALTER TABLE `conversations` ADD COLUMN `auto_approve_proposals` integer;--> statement-breakpoint
ALTER TABLE `user_settings` ADD `auto_approve_proposals` integer DEFAULT false NOT NULL;
