<?php
/**
 * My affairs (phase 5). To-dos, 工作事项 (write, report up, receive) and notifications need no permission
 * (every signed-in account has them). send = send items down to people in my scope and forward
 * received ones; rules = adjust reminder rules (design §13.3, the unit head may adjust them).
 */
return array(
    array('code' => 'issue.send', 'group' => 'issue', 'action' => 'send', 'roles' => array('unit_head', 'dept_head')),
    array('code' => 'notify.rules', 'group' => 'notify', 'action' => 'edit', 'roles' => array('unit_head')),
);
