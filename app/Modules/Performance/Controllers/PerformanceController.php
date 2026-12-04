<?php
namespace Omps\Modules\Performance\Controllers;

use Omps\Core\Controller;
use Omps\Core\Request;
use Omps\Modules\Performance\Services\LeaveService;
use Omps\Modules\Performance\Services\PerfStatsService;
use Omps\Modules\Performance\Services\PerformanceService;
use Omps\Modules\Performance\Services\WorkReportService;

class PerformanceController extends Controller
{
    public function reviewPage(Request $req)
    {
        // 请假管理 moved to 组织与人员管理 (v0.54): old links open it there
        if ($req->str('view') === 'leaves') {
            $id = $req->str('id');
            return \Omps\Core\Response::redirect(url('/org/leaves', ctype_digit($id) ? array('id' => $id) : array()));
        }
        return $this->renderPage($req, 'Performance::review', 'menu.perf_review', array(), array('plan', 'perf', 'perfstats', 'review'));
    }

    /** 计划与业绩 → 工作报告: daily to annual reports, 综合报告 (reports.js) and the report list. */
    public function writePage(Request $req)
    {
        return $this->renderPage($req, 'Performance::review', 'menu.plan_write', array(), array('plan', 'perf', 'reports', 'workreport'));
    }

    public function workForm(Request $req)
    {
        return WorkReportService::form($req, $req->str('cycle'), $req->str('date'));
    }

    public function workSave(Request $req)
    {
        return WorkReportService::save($req, $req->body);
    }

    public function workIndex(Request $req)
    {
        return WorkReportService::index($req, $req->query);
    }

    public function workShow(Request $req)
    {
        return WorkReportService::show($req, $req->int('person_id'), $req->str('cycle'), $req->str('date'));
    }

    /** 组织与人员管理 → 请假管理: approve the applications of my people, record leave for them. */
    public function leavesPage(Request $req)
    {
        return $this->renderPage($req, 'Performance::review', 'menu.leaves', array(), array('leaves', 'leavemgr'));
    }

    public function mine(Request $req)
    {
        return PerformanceService::mine($req, $this->idParam($req));
    }

    public function save(Request $req)
    {
        return PerformanceService::save($req, $this->idParam($req), $req->body);
    }

    public function upload(Request $req)
    {
        return PerformanceService::upload($req, $this->idParam($req));
    }

    public function forPlan(Request $req)
    {
        return PerformanceService::forPlan($req, $this->idParam($req));
    }

    public function withdraw(Request $req)
    {
        return PerformanceService::withdraw($req, $this->idParam($req));
    }

    public function history(Request $req)
    {
        return PerformanceService::history($req, $this->idParam($req));
    }

    public function reviews(Request $req)
    {
        $tab = $req->str('tab') === 'done' ? 'done' : 'pending';
        list($page, $size) = $this->pageArgs($req);
        return PerformanceService::reviews($req, $tab, $req->int('person_id'), $this->filterArgs($req), $page, $size);
    }

    public function reviewDetail(Request $req)
    {
        return PerformanceService::reviewDetail($req, $this->idParam($req));
    }

    public function approve(Request $req)
    {
        return PerformanceService::approve($req, $req->body);
    }

    public function editApprove(Request $req)
    {
        return PerformanceService::editApprove($req, $this->idParam($req), $req->body);
    }

    public function superiorEdit(Request $req)
    {
        return PerformanceService::superiorEdit($req, $this->idParam($req), $req->body);
    }

    public function returnMany(Request $req)
    {
        return PerformanceService::returnMany($req, $req->body);
    }

    /** Statistics filters from the query string. */
    private function statArgs(Request $req)
    {
        $f = $this->filterArgs($req);
        return array('from' => $f['from'], 'to' => $f['to'], 'kw' => $f['kw'], 'dept_id' => $req->int('dept_id'), 'person_id' => $req->int('person_id'), 'gaps' => $req->int('gaps') === 1);
    }

    public function stats(Request $req)
    {
        return PerfStatsService::summary($req, $this->statArgs($req));
    }

    public function statItems(Request $req)
    {
        list($page, $size) = $this->pageArgs($req);
        return PerfStatsService::items($req, $this->statArgs($req), $req->str('kind'), $req->str('state'), $page, $size);
    }

    public function statExport(Request $req)
    {
        return PerfStatsService::export($req, $this->statArgs($req));
    }

    public function leaves(Request $req)
    {
        list($page, $size) = $this->pageArgs($req);
        $f = $this->statArgs($req);
        $f['kind'] = $req->str('kind');
        $f['status'] = $req->str('status');
        $f['id'] = $req->int('id');
        return LeaveService::index($req, $f, $page, $size);
    }

    public function leaveStore(Request $req)
    {
        return LeaveService::store($req, $req->body);
    }

    public function leaveUpdate(Request $req)
    {
        return LeaveService::update($req, $this->idParam($req), $req->body);
    }

    public function leaveDestroy(Request $req)
    {
        return LeaveService::destroy($req, $this->idParam($req));
    }

    public function leaveApprove(Request $req)
    {
        return LeaveService::decide($req, $this->idParam($req), true, $req->body);
    }

    public function leaveReject(Request $req)
    {
        return LeaveService::decide($req, $this->idParam($req), false, $req->body);
    }

    public function leavePage(Request $req)
    {
        return $this->renderPage($req, 'Performance::leave', 'menu.aff_leave', array(), array('leave'));
    }

    public function leaveMine(Request $req)
    {
        list($page, $size) = $this->pageArgs($req);
        $f = $this->filterArgs($req);
        $f['kind'] = $req->str('kind');
        $f['status'] = $req->str('status');
        $f['id'] = $req->int('id');
        return LeaveService::mine($req, $f, $page, $size);
    }

    public function leaveApply(Request $req)
    {
        return LeaveService::apply($req, $req->body);
    }

    public function leaveApplyUpdate(Request $req)
    {
        return LeaveService::apply($req, $req->body, $this->idParam($req));
    }

    public function leaveWithdraw(Request $req)
    {
        return LeaveService::withdraw($req, $this->idParam($req));
    }
}
