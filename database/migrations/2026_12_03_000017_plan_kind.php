<?php
// Plan views (design §9.4.1): a plan is a project (a piece of work) or a period plan (a slice of its parent's
// time). The system decides from the dates (PlanService::kindAuto); `kind` holds only a choice made by hand
// and stays NULL while the automatic rule applies, so existing plans need no backfill.
return array('up' => array(
    "ALTER TABLE `plans` ADD COLUMN `kind` ENUM('project','period') NULL AFTER `level`",
));
