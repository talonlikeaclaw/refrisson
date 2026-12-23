ALTER TABLE `conversations` ADD `provider` text;--> statement-breakpoint
ALTER TABLE `conversations` ADD `model` text;--> statement-breakpoint
ALTER TABLE `user_settings` ADD `default_provider` text;--> statement-breakpoint
ALTER TABLE `user_settings` ADD `default_model` text;