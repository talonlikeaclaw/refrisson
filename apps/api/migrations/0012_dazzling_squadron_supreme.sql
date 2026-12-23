ALTER TABLE `memory_proposals` ADD `action` text DEFAULT 'create' NOT NULL;--> statement-breakpoint
ALTER TABLE `memory_proposals` ADD `target_memory_id` text;--> statement-breakpoint
ALTER TABLE `memory_proposals` ADD `previous_text` text;--> statement-breakpoint
ALTER TABLE `note_proposals` ADD `action` text DEFAULT 'create' NOT NULL;--> statement-breakpoint
ALTER TABLE `note_proposals` ADD `target_note_id` text;--> statement-breakpoint
ALTER TABLE `note_proposals` ADD `target_title` text;--> statement-breakpoint
ALTER TABLE `user_settings` ADD `thinking_level` text;