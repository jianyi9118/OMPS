<?php
// 记事本 and 下发事项 become one page, 工作事项 (design §10.7, v0.52). An item is written for oneself first
// (status draft) and is then reported up to the superior or sent down to staff (direction). Notes move into
// `issues` with everything they had (submission, reading, comment); their bell messages are pointed at the new
// items, so old links still open the right record. Then `notes` and its menu item go.
return array('up' => array(
    "ALTER TABLE `issues`
        MODIFY `body` MEDIUMTEXT NULL,
        MODIFY `status` ENUM('draft','active','withdrawn') NOT NULL DEFAULT 'draft',
        ADD COLUMN `direction` ENUM('up','down') NULL AFTER `sender_id`,
        ADD COLUMN `plan_id` BIGINT UNSIGNED NULL AFTER `body`,
        ADD COLUMN `source_id` BIGINT UNSIGNED NULL AFTER `plan_id`,
        ADD COLUMN `sent_at` DATETIME NULL AFTER `overdue_told`,
        ADD COLUMN `updated_at` DATETIME NULL AFTER `created_at`,
        ADD COLUMN `version` INT UNSIGNED NOT NULL DEFAULT 1 AFTER `updated_at`,
        ADD COLUMN `note_id` BIGINT UNSIGNED NULL,
        ADD KEY `idx_source` (`source_id`)",
    "UPDATE `issues` SET `direction` = 'down', `sent_at` = `created_at`, `updated_at` = `created_at`",
    "INSERT INTO `issues` (`org_id`, `sender_id`, `direction`, `kind`, `title`, `body`, `plan_id`, `need_reply`, `remind_freq`, `status`,
            `sent_at`, `created_at`, `updated_at`, `version`, `note_id`)
        SELECT `org_id`, `owner_id`, IF(`status` = 'private', NULL, 'up'), 'tip', `title`, `body`, `plan_id`, 0, 'auto',
            IF(`status` = 'private', 'draft', 'active'), IF(`status` = 'private', NULL, `submitted_at`), `created_at`, COALESCE(`updated_at`, `created_at`), 1, `id`
        FROM `notes` ORDER BY `id`",
    // the superior's comment (批示) is the recipient's reply; done_at = when it was written
    "INSERT INTO `issue_recipients` (`issue_id`, `user_id`, `read_at`, `done_at`, `reply`)
        SELECT i.`id`, n.`submitted_to`, n.`read_at`, IF(n.`reply` IS NULL, NULL, n.`read_at`), n.`reply`
        FROM `notes` n JOIN `issues` i ON i.`note_id` = n.`id`
        WHERE n.`status` <> 'private' AND n.`submitted_to` IS NOT NULL",
    "UPDATE `notifications` m JOIN `issues` i ON i.`note_id` = m.`biz_id`
        SET m.`biz_type` = 'issue', m.`biz_id` = i.`id`, m.`link` = CONCAT('/affairs/issues?id=', i.`id`),
            m.`type` = CASE m.`type` WHEN 'note_submitted' THEN 'issue_reported' WHEN 'note_replied' THEN 'issue_up_replied' ELSE 'issue_up_read' END
        WHERE m.`biz_type` = 'note'",
    // messages about notes deleted long ago have nothing left to open
    "DELETE FROM `notifications` WHERE `biz_type` = 'note'",
    "ALTER TABLE `issues` DROP COLUMN `note_id`",
    "DROP TABLE `notes`",
    "DELETE FROM `menus` WHERE `code` = 'aff-notes'",
));
