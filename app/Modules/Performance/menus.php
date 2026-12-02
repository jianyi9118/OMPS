<?php
return array(
    array('code' => 'perf-review', 'parent' => 'g-plan', 'title' => 'menu.perf_review', 'icon' => null, 'route' => '/performance/review', 'perm' => 'perf.audit', 'sort' => 30),
    // 请假管理 sits with the people (组织与人员管理, v0.54); the leave code stays in this module
    array('code' => 'org-leaves', 'parent' => 'g-org', 'title' => 'menu.leaves', 'icon' => null, 'route' => '/org/leaves', 'perm' => 'perf.audit', 'sort' => 30),
);
