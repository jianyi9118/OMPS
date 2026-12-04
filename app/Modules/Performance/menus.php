<?php
return array(
    // 写报告: daily to annual reports (design §9.7); writing needs perf.edit, the history is for everyone with plans
    array('code' => 'plan-write', 'parent' => 'g-plan', 'title' => 'menu.plan_write', 'icon' => null, 'route' => '/plans/write', 'perm' => 'plan.view', 'sort' => 15),
    array('code' => 'perf-review', 'parent' => 'g-plan', 'title' => 'menu.perf_review', 'icon' => null, 'route' => '/performance/review', 'perm' => 'perf.audit', 'sort' => 30),
    // 请假管理 sits with the people (组织与人员管理, v0.54); the leave code stays in this module
    array('code' => 'org-leaves', 'parent' => 'g-org', 'title' => 'menu.leaves', 'icon' => null, 'route' => '/org/leaves', 'perm' => 'perf.audit', 'sort' => 30),
);
