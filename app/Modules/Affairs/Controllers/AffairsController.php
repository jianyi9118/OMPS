<?php
namespace Omps\Modules\Affairs\Controllers;

use Omps\Core\Controller;
use Omps\Core\Request;
use Omps\Modules\Affairs\Services\IssueService;
use Omps\Modules\Affairs\Services\NotificationService;
use Omps\Modules\Affairs\Services\RuleService;
use Omps\Modules\Affairs\Services\TodoService;

class AffairsController extends Controller
{
    // ---------- pages ----------
    /** 待办与通知 (v0.53): 待处理 · 通知 · 已处理. */
    public function inboxPage(Request $req)
    {
        return $this->renderPage($req, 'Affairs::page', 'menu.aff_inbox', array(), array('inbox'));
    }

    /** The old 待办事项 and 我的通知 addresses open the matching tab of 待办与通知. */
    public function todoPage(Request $req)
    {
        return \Omps\Core\Response::redirect(url('/affairs/inbox', $req->str('tab') === 'done' ? array('tab' => 'done') : array()));
    }

    public function notifyPage(Request $req)
    {
        return \Omps\Core\Response::redirect(url('/affairs/inbox', array('tab' => 'note')));
    }

    /** The old notebook address opens 工作事项 (v0.52). */
    public function notesPage(Request $req)
    {
        return \Omps\Core\Response::redirect(url('/affairs/issues'));
    }

    public function issuesPage(Request $req)
    {
        return $this->renderPage($req, 'Affairs::page', 'menu.aff_issues', array(), array('issues'));
    }

    public function rulesPage(Request $req)
    {
        return $this->renderPage($req, 'Affairs::page', 'menu.reminders', array(), array('rules'));
    }

    // ---------- bell, to-dos, notifications, preferences ----------
    public function pulse(Request $req)
    {
        return NotificationService::pulse($req);
    }

    public function todo(Request $req)
    {
        return NotificationService::todo($req);
    }

    public function bell(Request $req)
    {
        return NotificationService::bell($req);
    }

    public function todoHistory(Request $req)
    {
        list($page, $size) = $this->pageArgs($req);
        return TodoService::history($req->user, $this->filterArgs($req), $page, $size);
    }

    public function notifications(Request $req)
    {
        list($page, $size) = $this->pageArgs($req);
        return NotificationService::index($req, $req->str('tab') === 'unread' ? 'unread' : 'all', $this->filterArgs($req), $page, $size);
    }

    public function readOne(Request $req)
    {
        return NotificationService::readOne($req, $this->idParam($req));
    }

    public function readAll(Request $req)
    {
        return NotificationService::readAll($req);
    }

    public function prefs(Request $req)
    {
        return NotificationService::prefs($req->userId());
    }

    public function savePrefs(Request $req)
    {
        return NotificationService::savePrefs($req, $req->body);
    }

    // ---------- 工作事项 ----------
    public function issues(Request $req)
    {
        list($page, $size) = $this->pageArgs($req);
        $box = $req->str('box') === 'in' ? 'in' : 'mine';
        return IssueService::index($req, $box, $req->str('filter'), $this->filterArgs($req), $page, $size);
    }

    public function issuesMeta(Request $req)
    {
        return IssueService::meta($req);
    }

    public function issue(Request $req)
    {
        return IssueService::show($req, $this->idParam($req));
    }

    public function createIssue(Request $req)
    {
        return IssueService::create($req, $req->body);
    }

    public function updateIssue(Request $req)
    {
        return IssueService::update($req, $this->idParam($req), $req->body);
    }

    public function deleteIssue(Request $req)
    {
        return IssueService::delete($req, $this->idParam($req));
    }

    public function attachIssue(Request $req)
    {
        return IssueService::attach($req, $this->idParam($req));
    }

    public function detachIssue(Request $req)
    {
        return IssueService::detach($req, $this->idParam($req), $this->idParam($req, 'rel'));
    }

    public function reportIssue(Request $req)
    {
        return IssueService::report($req, $this->idParam($req));
    }

    public function sendIssue(Request $req)
    {
        return IssueService::send($req, $this->idParam($req), $req->body);
    }

    public function readIssue(Request $req)
    {
        return IssueService::read($req, $this->idParam($req));
    }

    public function replyIssue(Request $req)
    {
        return IssueService::reply($req, $this->idParam($req), $req->body);
    }

    public function forwardIssue(Request $req)
    {
        return IssueService::forward($req, $this->idParam($req));
    }

    public function nudgeIssue(Request $req)
    {
        return IssueService::nudge($req, $this->idParam($req));
    }

    public function withdrawIssue(Request $req)
    {
        return IssueService::withdraw($req, $this->idParam($req));
    }

    public function copyIssue(Request $req)
    {
        return IssueService::copy($req, $this->idParam($req));
    }

    // ---------- reminder rules ----------
    public function rules(Request $req)
    {
        return RuleService::index();
    }

    public function updateRule(Request $req)
    {
        return RuleService::update($req, $this->idParam($req), $req->body);
    }

    public function previewRule(Request $req)
    {
        return RuleService::preview($req->int('id'), $req->body);
    }
}
