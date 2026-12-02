<?php
/** 我的事务 sits right below the workbench (design §17); each item shows a red pending count. */
return array(
    array('code' => 'g-aff', 'parent' => null, 'title' => 'menu.g_aff', 'icon' => 'msg', 'route' => null, 'perm' => null, 'sort' => 20),
    array('code' => 'aff-todo', 'parent' => 'g-aff', 'title' => 'menu.aff_inbox', 'icon' => null, 'route' => '/affairs/inbox', 'perm' => null, 'sort' => 10),
    array('code' => 'aff-issues', 'parent' => 'g-aff', 'title' => 'menu.aff_issues', 'icon' => null, 'route' => '/affairs/issues', 'perm' => null, 'sort' => 20),
    array('code' => 'aff-leave', 'parent' => 'g-aff', 'title' => 'menu.aff_leave', 'icon' => null, 'route' => '/affairs/leave', 'perm' => 'leave.apply', 'sort' => 35),
    array('code' => 'sys-reminders', 'parent' => 'g-sys', 'title' => 'menu.reminders', 'icon' => null, 'route' => '/system/reminders', 'perm' => 'notify.rules', 'sort' => 70),
);
