<?php
// 写报告 and 综合报告 are one page, 计划与业绩 → 工作报告 (v0.59): the old 综合报告 menu entry goes; /reports redirects.
return array('up' => array(
    "DELETE FROM `menus` WHERE `code` = 'reports'",
));
