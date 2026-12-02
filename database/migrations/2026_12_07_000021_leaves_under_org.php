<?php
// 请假管理 moves from 计划与业绩 → 审核与统计 to 组织与人员管理 (/org/leaves, design v0.54). Bell messages keep working:
// their links are pointed at the new page (the old address also redirects there).
return array('up' => array(
    "UPDATE `notifications` SET `link` = CONCAT('/org/leaves?id=', SUBSTRING(`link`, LENGTH('/performance/review?view=leaves&id=') + 1))
        WHERE `link` LIKE '/performance/review?view=leaves&id=%'",
    "UPDATE `notifications` SET `link` = '/org/leaves' WHERE `link` = '/performance/review?view=leaves'",
));
