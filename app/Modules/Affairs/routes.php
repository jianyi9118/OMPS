<?php
/** @var \Omps\Core\Router $router */
$c = 'Omps\Modules\Affairs\Controllers\AffairsController@';

// every signed-in account: own to-dos, notifications, 工作事项 (the old notebook address redirects)
$router->get('/affairs/inbox', $c . 'inboxPage');
$router->get('/affairs/todo', $c . 'todoPage');
$router->get('/affairs/notifications', $c . 'notifyPage');
$router->get('/affairs/notes', $c . 'notesPage');
$router->get('/affairs/issues', $c . 'issuesPage');

$router->get('/api/v1/me/pulse', $c . 'pulse');
$router->get('/api/v1/me/bell', $c . 'bell');
$router->get('/api/v1/me/prefs', $c . 'prefs');
$router->put('/api/v1/me/prefs', $c . 'savePrefs');
$router->get('/api/v1/todo', $c . 'todo');
$router->get('/api/v1/todo/history', $c . 'todoHistory');

$router->get('/api/v1/notifications', $c . 'notifications');
$router->post('/api/v1/notifications/read-all', $c . 'readAll');
$router->post('/api/v1/notifications/{id}/read', $c . 'readOne');

// 工作事项: own items, or items sent to me (checked in IssueService); sending down needs issue.send
$router->get('/api/v1/issues/meta', $c . 'issuesMeta');
$router->get('/api/v1/issues', $c . 'issues');
$router->post('/api/v1/issues', $c . 'createIssue');
$router->get('/api/v1/issues/{id}', $c . 'issue');
$router->put('/api/v1/issues/{id}', $c . 'updateIssue');
$router->delete('/api/v1/issues/{id}', $c . 'deleteIssue');
$router->post('/api/v1/issues/{id}/files', $c . 'attachIssue');
$router->delete('/api/v1/issues/{id}/files/{rel}', $c . 'detachIssue');
$router->post('/api/v1/issues/{id}/report', $c . 'reportIssue');
$router->post('/api/v1/issues/{id}/send', $c . 'sendIssue', array('perm' => 'issue.send'));
$router->post('/api/v1/issues/{id}/read', $c . 'readIssue');
$router->post('/api/v1/issues/{id}/reply', $c . 'replyIssue');
$router->post('/api/v1/issues/{id}/forward', $c . 'forwardIssue', array('perm' => 'issue.send'));
$router->post('/api/v1/issues/{id}/nudge', $c . 'nudgeIssue');
$router->post('/api/v1/issues/{id}/withdraw', $c . 'withdrawIssue');
$router->post('/api/v1/issues/{id}/copy', $c . 'copyIssue');

// reminder rules (system management)
$router->group(array('perm' => 'notify.rules'), function ($r) use ($c) {
    $r->get('/system/reminders', $c . 'rulesPage');
    $r->get('/api/v1/reminder-rules', $c . 'rules');
    $r->post('/api/v1/reminder-rules/preview', $c . 'previewRule');
    $r->put('/api/v1/reminder-rules/{id}', $c . 'updateRule');
});
