<?php
// 写报告 (design §9.7, v0.58): daily to annual reports. Each line of a report is a result on a sub-plan of the
// task, made by the report page for that day / week / month / quarter / year (plans.is_report = 1). Such
// sub-plans are a record only: they do not count in the equal shares of their parent's completion.
// work_reports keeps what belongs to the report as a whole: the "other work" text and when it was submitted.
return array('up' => array(
    "ALTER TABLE `plans` ADD COLUMN `is_report` TINYINT(1) NOT NULL DEFAULT 0 AFTER `status`",

    "CREATE TABLE `work_reports` (
        `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        `org_id` BIGINT UNSIGNED NOT NULL DEFAULT 1,
        `person_id` BIGINT UNSIGNED NOT NULL,
        `cycle` ENUM('day','week','month','quarter','annual') NOT NULL,
        `period_start` DATE NOT NULL,
        `period_end` DATE NOT NULL,
        `other_work` TEXT NULL,
        `status` ENUM('draft','submitted') NOT NULL DEFAULT 'draft',
        `submitted_at` DATETIME NULL,
        `created_at` DATETIME NOT NULL,
        `created_by` BIGINT UNSIGNED NULL,
        `updated_at` DATETIME NULL,
        `updated_by` BIGINT UNSIGNED NULL,
        PRIMARY KEY (`id`),
        UNIQUE KEY `uk_period` (`person_id`, `cycle`, `period_start`),
        KEY `idx_period` (`cycle`, `period_start`)
    ) {options}",
));
