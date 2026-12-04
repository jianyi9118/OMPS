<?php
namespace Omps\Tests;

use Omps\Database\DB;

/**
 * 写报告 (design §9.7): the tasks listed, report sub-plans made once per period, daily reports in effect at
 * once and longer ones reviewed, the task % taken from the latest report, quoting, direct writing on a task
 * that is exactly the period, errors, the history (scope, missing reports, other work) and 综合报告.
 */
class WorkReportTest extends TestCase
{
    /** @var array */
    private $f;

    public function setUp()
    {
        parent::setUp();
        $s = substr(md5(uniqid('', true)), 0, 4);
        $tech = $this->dept('技术部' . $s);
        $soft = $this->dept('软件组', $tech);
        $hr = $this->dept('综合部' . $s);
        $lead = $this->person('李建国', $tech);
        $wang = $this->person('王晓', $soft);
        $chen = $this->person('陈静', $soft);
        $zhou = $this->person('周敏', $hr);
        $boss = $this->person('张伟', null);
        // the statistics expect reports from the hire date on
        DB::table('personnel_profiles')->whereIn('id', array($wang, $chen))->update(array('hire_date' => '2026-11-01', 'created_at' => '2026-11-01 08:00:00'));
        $this->f = array('lead' => $lead, 'wang' => $wang, 'chen' => $chen, 'boss' => $boss,
            'uLead' => $this->user('dept_head', $lead), 'uWang' => $this->user('member', $wang), 'uChen' => $this->user('member', $chen),
            'uZhou' => $this->user('dept_head', $zhou), 'uUnit' => $this->user('unit_head', $boss));
    }

    private function make(array $body)
    {
        $r = $this->request('POST', '/api/v1/plans', $body);
        $this->status(200, $r, 'create ' . $body['title']);
        return $this->data($r)['id'];
    }

    /** unit long (李建国) -> annual 2026 (王晓, 陈静) -> 王晓's own fourth quarter; logged in as 王晓 at the end */
    private function chain()
    {
        $this->login($this->f['uUnit']['username']);
        $long = $this->make(array('title' => '2026–2030 数字化建设规划', 'start' => '2026-01-01', 'end' => '2030-12-31', 'assignees' => array($this->f['lead'])));
        $this->login($this->f['uLead']['username']);
        $annual = $this->make(array('title' => '2026 年度数字化建设计划', 'parent_id' => $long, 'start' => '2026-01-01', 'end' => '2026-12-31',
            'assignees' => array($this->f['wang'], $this->f['chen'])));
        $this->login($this->f['uWang']['username']);
        $q = $this->make(array('title' => '第四季度 · 联调与测试', 'parent_id' => $annual, 'start' => '2026-10-01', 'end' => '2026-12-31'));
        return array($long, $annual, $q);
    }

    private function form($cycle, $date)
    {
        $r = $this->request('GET', '/api/v1/work-reports/form', null, array('cycle' => $cycle, 'date' => $date));
        $this->status(200, $r, 'form');
        return $this->data($r);
    }

    private function write($cycle, $date, array $rows, $submit, $other = '')
    {
        return $this->request('PUT', '/api/v1/work-reports', array('cycle' => $cycle, 'date' => $date, 'submit' => $submit, 'rows' => $rows, 'other' => $other));
    }

    private function reportPlans($parent)
    {
        return DB::table('plans')->where('parent_id', $parent)->where('is_report', 1)->whereNull('deleted_at')->orderBy('start_date')->get();
    }

    private function progress($id)
    {
        foreach ($this->data($this->request('GET', '/api/v1/plans', null, array('mode' => 'tree')))['rows'] as $r) {
            if ($r['id'] === $id) {
                return (float) $r['progress'];
            }
        }
        return null;
    }

    public function testDailyReportsMakeSubPlansAndCarryTheTaskPercent()
    {
        list($long, $annual, $q) = $this->chain();
        $f = $this->form('day', '2026-11-18');
        $this->same(array('2026-11-18', '2026-11-18'), array($f['start'], $f['end']));
        $this->same(array($q), array_map(function ($r) { return $r['task']['id']; }, $f['rows']), 'only the lowest task holding the day');
        $this->same(array('2026–2030 数字化建设规划', '2026 年度数字化建设计划'), $f['rows'][0]['path']);

        $r = $this->write('day', '2026-11-18', array(array('plan_id' => $q, 'done' => '完成接口联调', 'progress' => '30')), true);
        $this->status(200, $r);
        $this->ok($this->data($r)['auto'], 'a daily report is in effect at once');
        $subs = $this->reportPlans($q);
        $this->same(1, count($subs));
        $this->same(array('day', '2026-11-18', '2026-11-18', '日报'), array((string) $subs[0]['level'], (string) $subs[0]['start_date'], (string) $subs[0]['end_date'], (string) $subs[0]['title']));
        $this->same(array($this->f['wang']), array_map('intval', DB::table('plan_assignments')->where('plan_id', $subs[0]['id'])->pluck('person_id')));
        $this->same('approved', (string) DB::value('SELECT status FROM performance_reports WHERE plan_id = ?', array($subs[0]['id'])));

        // the same day again: the same sub-plan, the text comes back
        $f = $this->form('day', '2026-11-18');
        $this->same('完成接口联调', $f['rows'][0]['result']['done']);
        $this->same(30.0, (float) $f['rows'][0]['progress']);
        $this->status(200, $this->write('day', '2026-11-18', array(array('plan_id' => $q, 'done' => '完成接口联调，补充测试用例', 'progress' => '32')), true));
        $this->same(1, count($this->reportPlans($q)), 'no second sub-plan for the same day');

        // the task % comes from the latest report, not from the sub-plans' average
        $this->status(200, $this->write('day', '2026-11-19', array(array('plan_id' => $q, 'done' => '修复两个缺陷', 'progress' => '40')), true));
        $this->same(40.0, $this->progress($q), 'latest approved report');
        $f = $this->form('day', '2026-11-20');
        $this->same(40.0, (float) $f['rows'][0]['progress'], 'the next report starts from the last %');
        $this->same(null, $f['rows'][0]['result']);
        // an empty line is skipped; a draft keeps the sub-plan as a draft
        $this->status(200, $this->write('day', '2026-11-20', array(array('plan_id' => $q, 'done' => '  ', 'progress' => '40')), false, '参加部门例会'));
        $this->same(2, count($this->reportPlans($q)));
        $this->status(200, $this->write('day', '2026-11-20', array(array('plan_id' => $q, 'done' => '整理测试报告', 'progress' => '')), false));
        $this->same('draft', (string) DB::value('SELECT r.status FROM performance_reports r JOIN plans p ON p.id = r.plan_id WHERE p.parent_id = ? AND p.start_date = ?', array($q, '2026-11-20')));
        $this->same(40.0, $this->progress($q), 'a draft does not move the completion');
    }

    public function testWeeklyReportsAreReviewedAndQuoteTheDays()
    {
        list($long, $annual, $q) = $this->chain();
        foreach (array('2026-11-16' => '需求评审', '2026-11-17' => '接口设计') as $d => $text) {
            $this->status(200, $this->write('day', $d, array(array('plan_id' => $q, 'done' => $text, 'progress' => '20')), true));
        }
        $f = $this->form('week', '2026-11-18');
        $this->same(array('2026-11-16', '2026-11-22'), array($f['start'], $f['end']));
        $this->same(array('需求评审', '接口设计'), array_map(function ($x) { return $x['done']; }, $f['rows'][0]['quote']), 'this week\'s daily reports, by date');

        $r = $this->write('week', '2026-11-18', array(array('plan_id' => $q, 'done' => '本周完成需求评审和接口设计', 'progress' => '25')), true, '参加培训');
        $this->status(200, $r);
        $this->same(false, $this->data($r)['auto'], 'weekly reports are reviewed');
        $week = $this->reportPlans($q);
        $week = array_values(array_filter($week, function ($p) { return $p['level'] === 'week'; }))[0];
        $this->same(array('2026-11-16', '2026-11-22', '周报'), array((string) $week['start_date'], (string) $week['end_date'], (string) $week['title']));
        $rid = (int) DB::value('SELECT id FROM performance_reports WHERE plan_id = ?', array($week['id']));
        $this->same('submitted', (string) DB::value('SELECT status FROM performance_reports WHERE id = ?', array($rid)));
        $this->same(1, (int) DB::value('SELECT COUNT(*) FROM notifications WHERE user_id = ? AND type = ? AND biz_id = ?', array($this->f['uLead']['id'], 'perf_submitted', $rid)), 'the head is asked to review');
        $f = $this->form('week', '2026-11-18');
        $this->same('submitted', $f['rows'][0]['result']['status']);
        $this->same(false, $f['rows'][0]['result']['editable'], 'waiting for review: read only');
        $this->same('submitted', $f['status']);
        $this->same('参加培训', $f['other']);

        // the head reads it in the history; a colleague cannot
        $this->login($this->f['uLead']['username']);
        $h = $this->data($this->request('GET', '/api/v1/work-reports', null, array('cycle' => 'week', 'person_id' => $this->f['wang'])));
        $this->same(1, $h['total']);
        $this->same(array('submitted' => 1), $h['rows'][0]['counts']);
        $this->ok($h['rows'][0]['other']);
        $v = $this->data($this->request('GET', '/api/v1/work-reports/view', null, array('person_id' => $this->f['wang'], 'cycle' => 'week', 'date' => '2026-11-16')));
        $this->same('第四季度 · 联调与测试', $v['items'][0]['task']['title']);
        $this->same('本周完成需求评审和接口设计', $v['items'][0]['done']);
        $this->same('参加培训', $v['other']);
        $this->status(200, $this->request('POST', '/api/v1/perf/reviews/approve', array('ids' => array($rid))));
        $this->login($this->f['uChen']['username']);
        $this->status(404, $this->request('GET', '/api/v1/work-reports/view', null, array('person_id' => $this->f['wang'], 'cycle' => 'week', 'date' => '2026-11-16')));
        $this->same(0, $this->data($this->request('GET', '/api/v1/work-reports', null, array('person_id' => $this->f['wang'])))['total'], 'members see only their own');

        // messages about a report sub-plan open the report page at its period
        $this->same('/plans/write?cycle=week&date=2026-11-16', (string) DB::value('SELECT link FROM notifications WHERE type = ? AND biz_id = ? ORDER BY id DESC LIMIT 1', array('perf_approved', $rid)));
    }

    public function testDirectTaskErrorsAndMissingReports()
    {
        list($long, $annual, $q) = $this->chain();
        $nov = $this->make(array('title' => '11 月 · 汇总与报表', 'parent_id' => $q, 'start' => '2026-11-01', 'end' => '2026-11-30'));
        $f = $this->form('month', '2026-11-10');
        $this->same(array($nov), array_map(function ($r) { return $r['task']['id']; }, $f['rows']), 'the month task itself');
        $this->ok($f['rows'][0]['direct']);
        $this->status(200, $this->write('month', '2026-11-10', array(array('plan_id' => $nov, 'done' => '报表全部完成', 'progress' => '100')), true));
        $this->same(0, count($this->reportPlans($nov)), 'written on the task itself');
        $this->same('submitted', (string) DB::value('SELECT status FROM performance_reports WHERE plan_id = ? AND person_id = ?', array($nov, $this->f['wang'])));

        // errors: nothing written, a task that is not in the report, a submitted line without %
        $this->status(422, $this->write('day', '2026-12-01', array(), true));
        $this->status(422, $this->write('day', '2026-11-18', array(array('plan_id' => $long, 'done' => 'x', 'progress' => '1')), true), 'not my task');
        $r = $this->write('day', '2026-11-18', array(array('plan_id' => $nov, 'done' => '只有文字', 'progress' => '')), true);
        $this->status(422, $r);
        $this->ok(isset($r->data['error']['fields']['row.' . $nov . '.progress']), 'the error points at the line');
        $this->same(0, count($this->reportPlans($nov)), 'nothing stored when a line is wrong');

        // missing daily reports of a week: shown only when asked for
        $this->status(200, $this->write('day', '2026-11-16', array(array('plan_id' => $nov, 'done' => '周一', 'progress' => '10')), true));
        $q2 = array('cycle' => 'day', 'from' => '2026-11-16', 'to' => '2026-11-20');
        $h = $this->data($this->request('GET', '/api/v1/work-reports', null, $q2));
        $this->same(1, $h['total']);
        $h = $this->data($this->request('GET', '/api/v1/work-reports', null, array_merge($q2, array('gaps' => 1))));
        $this->same(5, $h['total'], 'four workdays missing');
        $this->same(4, count(array_filter($h['rows'], function ($x) { return $x['missing']; })));

        // 综合报告: the daily lines read as the task's own results, not as sub-tasks
        $this->login($this->f['uLead']['username']);
        $c = $this->data($this->request('POST', '/api/v1/reports/preview', array('start' => '2026-11-01', 'end' => '2026-11-30')))['content'];
        $titles = array();
        $levels = array();
        foreach ($c['sections'] as $s) {
            foreach ($s['children'] as $ch) {
                $titles[] = $ch['plan']['title'];
                foreach (array_merge($ch['own'], $ch['below']) as $it) {
                    $levels[] = $it['plan']['level'];
                }
            }
        }
        $this->ok(!in_array('日报', $titles, true), 'report sub-plans are not listed as sub-tasks');
        $this->ok(in_array('day', $levels, true), 'their text is there');
    }
}
