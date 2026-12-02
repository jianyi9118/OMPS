<?php
// 待办事项 and 我的通知 become one page, 待办与通知 (design §13.1, v0.53). The aff-todo menu item now opens
// /affairs/inbox (synced from menus.php); the separate 我的通知 item goes. No data changes: to-dos are still read
// live from the business records, and messages stay in `notifications`.
return array('up' => array(
    "DELETE FROM `menus` WHERE `code` = 'aff-notify'",
));
