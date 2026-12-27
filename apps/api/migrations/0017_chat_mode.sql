UPDATE `conversations` SET `mode` = 'chat' WHERE `mode` = 'ask';--> statement-breakpoint
UPDATE `messages` SET `mode` = 'chat' WHERE `mode` = 'ask';
