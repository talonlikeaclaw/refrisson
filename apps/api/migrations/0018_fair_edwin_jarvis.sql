ALTER TABLE `conversations` ADD `web_fetch_enabled` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `messages` ADD `search_enabled` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `messages` ADD `memory_enabled` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `user_settings` ADD `web_domains_json` text;