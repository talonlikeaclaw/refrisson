ALTER TABLE `conversations` ADD `mode` text DEFAULT 'act' NOT NULL;--> statement-breakpoint
ALTER TABLE `messages` ADD `thinking_level` text;--> statement-breakpoint
ALTER TABLE `user_settings` ADD `role_models_json` text;