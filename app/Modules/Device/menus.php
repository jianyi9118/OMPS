<?php
/** Device management (phase 6): device admins (兼任设备管理员), unit heads, super admin. */
return array(
    array('code' => 'g-dev', 'parent' => null, 'title' => 'menu.g_dev', 'icon' => 'dev', 'route' => null, 'perm' => null, 'sort' => 400),
    array('code' => 'dev-archive', 'parent' => 'g-dev', 'title' => 'menu.dev_archive', 'icon' => null, 'route' => '/device/archive', 'perm' => 'device.view', 'sort' => 10, 'device_admin' => true),
    array('code' => 'dev-monitor', 'parent' => 'g-dev', 'title' => 'menu.dev_monitor', 'icon' => null, 'route' => '/device/monitor', 'perm' => 'device.view', 'sort' => 20, 'device_admin' => true),
    // 我的事务 → 设备报修: everyone reports a fault and follows their own reports (v0.56)
    array('code' => 'aff-repair', 'parent' => 'g-aff', 'title' => 'menu.aff_repair', 'icon' => null, 'route' => '/affairs/repair', 'perm' => null, 'sort' => 38),
    array('code' => 'dev-repair', 'parent' => 'g-dev', 'title' => 'menu.dev_repair', 'icon' => null, 'route' => '/device/repair', 'perm' => 'device.view', 'sort' => 30, 'device_admin' => true),
);
