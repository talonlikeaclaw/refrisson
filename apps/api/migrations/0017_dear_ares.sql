DROP INDEX `memory_proposals_user_status_idx`;--> statement-breakpoint
DROP INDEX `memory_proposals_conversation_idx`;--> statement-breakpoint
CREATE INDEX `memory_proposals_chat_source_idx` ON `memory_proposals` (`conversation_id`,`user_id`,`status`,`source_message_id`);--> statement-breakpoint
CREATE INDEX `memory_proposals_user_status_idx` ON `memory_proposals` (`user_id`,`status`,"created_at" DESC,`id`);--> statement-breakpoint
CREATE INDEX `memory_proposals_conversation_idx` ON `memory_proposals` (`conversation_id`,`user_id`,`status`,"created_at" DESC,`id`);--> statement-breakpoint
DROP INDEX `note_proposals_user_status_idx`;--> statement-breakpoint
DROP INDEX `note_proposals_conversation_idx`;--> statement-breakpoint
CREATE INDEX `note_proposals_chat_source_idx` ON `note_proposals` (`conversation_id`,`user_id`,`status`,`source_message_id`);--> statement-breakpoint
CREATE INDEX `note_proposals_user_status_idx` ON `note_proposals` (`user_id`,`status`,"created_at" DESC,`id`);--> statement-breakpoint
CREATE INDEX `note_proposals_conversation_idx` ON `note_proposals` (`conversation_id`,`user_id`,`status`,"created_at" DESC,`id`);