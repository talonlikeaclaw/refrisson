ALTER TABLE `conversations` ADD `context_tokens` integer;--> statement-breakpoint
ALTER TABLE `conversations` ADD `context_window` integer;--> statement-breakpoint
ALTER TABLE `conversations` ADD `summary` text;--> statement-breakpoint
ALTER TABLE `conversations` ADD `summary_through_sequence` integer;