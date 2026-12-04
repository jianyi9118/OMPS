<?php
namespace Omps\Modules\Performance\Services;

use Omps\Core\HttpException;
use Omps\Core\Request;
use Omps\Core\ValidationException;
use Omps\Core\Validator;
use Omps\Database\DB;
use Omps\Engines\Audit;
use Omps\Engines\Files;
use Omps\Engines\Permission;
use Omps\Engines\WorkCalendar;
use Omps\Modules\Plan\Services\PlanService;

/**
 * 写报告 (design §9.7, v0.58): daily, weekly, monthly, quarterly and annual reports.
 *
 * Writing: the page lists the tasks assigned to me in the period (see tasks()). Each line I write becomes my
 * result on the task's report sub-plan for that day / week / … (made on first save, is_report = 1, title "日报"
 * etc.), or on the task itself when the task is exactly that period. The % of a line is the task's completion:
 * it is stored on the result and the task takes it from the latest approved report (PerformanceService).
 * Draft keeps everything as drafts; Submit submits: daily reports take effect at once, weekly and longer ones go
 * to review like any result (unit heads' own results take effect at once anyway).
 * work_reports keeps the "other work" text and the submitted time of each report.
 *
 * Reading: a report is all of a person's results on plans of that length in that period — the same rule as
 * the execution statistics (PerfStatsService), so plans made by hand count too. I see mine; reviewers see the
 * people in their scope (perf.audit), as in the review list.
 */
class WorkReportService
{
    const CYCLES = array('day', 'week', 'month', 'quarter', 'annual');
    /** The shorter reports a report can quote. */
    const BELOW = array('week' => 'day', 'month' => 'week', 'quarter' => 'month', 'annual' => 'quarter');
    const SHOWN = array('submitted', 'approved', 'returned', 'withdrawn');

    private static function cycleOf($c)
    {
        return in_array($c, self::CYCLES, true) ? $c : 'day';
    }

    private static function dateOf($d)
    {
        $d = (string) $d;
        return preg_match('/^\d{4}-\d{2}-\d{2}$/', $d) && strtotime($d) !== false ? $d : date('Y-m-d');
    }

    private static function rank($level)
    {
        return (int) array_search($level, PlanService::LEVELS, true);
    }

    private static function brief(array $p)
    {
        return array('id' => (int) $p['id'], 'title' => (string) $p['title'], 'level' => (string) $p['level'], 'start' => (string) $p['start_date'], 'end' => (string) $p['end_date'],
            'tl_mode' => (string) $p['time_label_mode'], 'tl_text' => str_or_empty($p['time_label_text']));
    }

    /** Titles from the main plan down to the plan's parent. */
    private static function path(array $plans, array $p)
    {
        $out = array();
        for ($q = $p; $q['parent_id'] !== null && isset($plans[(int) $q['parent_id']]); $q = $plans[(int) $q['parent_id']]) {
            array_unshift($out, (string) $plans[(int) $q['parent_id']]['title']);
        }
        return $out;
    }

    /**
     * Tasks to write on in the period: active plans assigned to me that overlap it and are longer than it, or are
     * exactly it (then the line is written on the task itself). Only the lowest of nested ones; never the
     * report sub-plans. [id => exact], in tree order.
     */
    private static function tasks(array $plans, $me, $cycle, $start, $end)
    {
        $cand = array();
        foreach ($plans as $id => $p) {
            if (!empty($p['is_report']) || (string) $p['status'] !== 'active' || !in_array($me, $p['assignees'], true)) {
                continue;
            }
            if ((string) $p['start_date'] > $end || (string) $p['end_date'] < $start) {
                continue;
            }
            $exact = (string) $p['start_date'] === $start && (string) $p['end_date'] === $end;
            if ($exact || self::rank((string) $p['level']) < self::rank($cycle)) {
                $cand[$id] = $exact;
            }
        }
        $order = array();
        foreach ($cand as $id => $_) {
            $keys = array();
            for ($q = $plans[$id]; ; $q = $plans[(int) $q['parent_id']]) {
                array_unshift($keys, (string) $q['start_date'] . '|' . sprintf('%02d', self::rank((string) $q['level'])) . '|' . sprintf('%012d', (int) $q['id']));
                if ($q['parent_id'] === null || !isset($plans[(int) $q['parent_id']])) {
                    break;
                }
                if (isset($cand[(int) $q['parent_id']])) {
                    $order[(int) $q['parent_id']] = null; // has a candidate below it: only the lowest one is listed
                }
            }
            if (!array_key_exists($id, $order)) {
                $order[$id] = implode('/', $keys);
            }
        }
        $out = array();
        $keep = array_filter($order, function ($k) {
            return $k !== null;
        });
        asort($keep, SORT_STRING);
        foreach ($keep as $id => $_) {
            $out[$id] = $cand[$id];
        }
        return $out;
    }

    /** My report sub-plan of a task for the period (or null). */
    private static function reportPlan(array $plans, array $task, $me, $cycle, $start, $end)
    {
        $s = max($start, (string) $task['start_date']);
        $e = min($end, (string) $task['end_date']);
        foreach ($plans as $id => $p) {
            if (!empty($p['is_report']) && (int) $p['parent_id'] === (int) $task['id'] && (string) $p['level'] === $cycle
                && (string) $p['start_date'] === $s && (string) $p['end_date'] === $e && in_array($me, $p['assignees'], true)) {
                return $p;
            }
        }
        return null;
    }

    private static function result($r)
    {
        if ($r === null) {
            return null;
        }
        return array('id' => (int) $r['id'], 'status' => (string) $r['status'], 'done' => str_or_empty($r['done_content']),
            'progress' => $r['progress'] === null ? null : round((float) $r['progress'], 2), 'comment' => str_or_empty($r['review_comment']), 'version' => (int) $r['version'],
            'editable' => in_array((string) $r['status'], PerformanceService::EDITABLE, true));
    }

    // ---------- writing ----------

    /** The form of my report of $cycle holding $date. */
    public static function form(Request $req, $cycle, $date)
    {
        $cycle = self::cycleOf($cycle);
        list($key, $start, $end) = PerfStatsService::periodOf($cycle, self::dateOf($date));
        $base = array('cycle' => $cycle, 'key' => $key, 'start' => $start, 'end' => $end, 'today' => date('Y-m-d'),
            'workday' => $cycle !== 'day' || WorkCalendar::fromSettings()->isWorkday(strtotime($start . ' 12:00:00')));
        if ($req->user['person_id'] === null || !Permission::can($req->user, 'perf.edit')) {
            return array_merge($base, array('person' => false, 'rows' => array(), 'other' => '', 'status' => 'none', 'submitted_at' => ''));
        }
        $me = (int) $req->user['person_id'];
        $plans = PlanService::loadAll();
        $reports = PerformanceService::byPlans(array_keys($plans));
        $latest = PerformanceService::latestReported($plans, $reports, false);
        $prog = PerformanceService::progressMap($plans, $reports);
        $below = self::BELOW;
        $rows = array();
        foreach (self::tasks($plans, $me, $cycle, $start, $end) as $id => $exact) {
            $task = $plans[$id];
            $target = $exact ? $task : self::reportPlan($plans, $task, $me, $cycle, $start, $end);
            $r = $target !== null && isset($reports[(int) $target['id']][$me]) ? $reports[(int) $target['id']][$me] : null;
            $own = isset($reports[$id][$me]) ? $reports[$id][$me] : null;
            // the task % to start from: this report's, else my latest report's, else my own result's, else the task's completion
            if ($r !== null && $r['progress'] !== null) {
                $pct = (float) $r['progress'];
            } elseif (isset($latest[$id][$me])) {
                $pct = $latest[$id][$me];
            } elseif ($own !== null && $own['progress'] !== null) {
                $pct = (float) $own['progress'];
            } else {
                $pct = isset($prog[$id]) ? $prog[$id] : 0.0;
            }
            // what the shorter reports of the period say about this task, for "quote"
            $quote = array();
            if (isset($below[$cycle])) {
                foreach ($plans as $kid => $k) {
                    if (!empty($k['is_report']) && (int) $k['parent_id'] === $id && (string) $k['level'] === $below[$cycle] && (string) $k['start_date'] >= $start
                        && (string) $k['end_date'] <= $end && isset($reports[$kid][$me]) && str_or_empty($reports[$kid][$me]['done_content']) !== '') {
                        $quote[] = array('plan' => self::brief($k), 'done' => (string) $reports[$kid][$me]['done_content']);
                    }
                }
                usort($quote, function ($a, $b) {
                    return strcmp($a['plan']['start'], $b['plan']['start']);
                });
            }
            $rows[] = array('task' => self::brief($task), 'path' => self::path($plans, $task), 'direct' => $exact, 'result' => self::result($r),
                'progress' => round($pct, 2), 'quote' => $quote);
        }
        $wr = DB::table('work_reports')->where('person_id', $me)->where('cycle', $cycle)->where('period_start', $start)->first();
        return array_merge($base, array('person' => true, 'rows' => $rows, 'other' => $wr ? str_or_empty($wr['other_work']) : '',
            'status' => $wr ? (string) $wr['status'] : 'none', 'submitted_at' => $wr && $wr['submitted_at'] !== null ? substr((string) $wr['submitted_at'], 0, 16) : '',
            'self_approves' => $cycle === 'day' || PerformanceService::selfApproves($req->user)));
    }

    /**
     * Save (draft) or submit my report. $in: cycle, date, submit, other, rows: [{plan_id (task), done, progress, version}].
     * Lines left empty are skipped; lines waiting for review stay as they are.
     */
    public static function save(Request $req, array $in)
    {
        if ($req->user['person_id'] === null || !Permission::can($req->user, 'perf.edit')) {
            throw HttpException::forbidden();
        }
        $me = (int) $req->user['person_id'];
        $v = Validator::check($in, array('cycle' => 'required|in:' . implode(',', self::CYCLES), 'date' => 'required|date', 'rows' => 'nullable|array',
            'other' => 'nullable|string|max:5000'), array('cycle' => 'wr.field.cycle', 'date' => 'wr.field.date', 'other' => 'wr.field.other'));
        $cycle = $v['cycle'];
        $submit = !empty($in['submit']);
        list(, $start, $end) = PerfStatsService::periodOf($cycle, $v['date']);
        $plans = PlanService::loadAll();
        $reports = PerformanceService::byPlans(array_keys($plans));
        $tasks = self::tasks($plans, $me, $cycle, $start, $end);
        // check every line first: nothing is stored when one is wrong
        $lines = array();
        $errors = array();
        foreach (isset($v['rows']) && is_array($v['rows']) ? $v['rows'] : array() as $row) {
            $tid = is_array($row) && isset($row['plan_id']) ? (int) $row['plan_id'] : 0;
            if (!isset($tasks[$tid])) {
                throw ValidationException::field('rows', 'wr.err.task');
            }
            $done = isset($row['done']) && is_string($row['done']) ? trim($row['done']) : '';
            if ($done === '') {
                continue;
            }
            $task = $plans[$tid];
            $target = $tasks[$tid] ? $task : self::reportPlan($plans, $task, $me, $cycle, $start, $end);
            $r = $target !== null && isset($reports[(int) $target['id']][$me]) ? $reports[(int) $target['id']][$me] : null;
            if ($r !== null && !in_array((string) $r['status'], PerformanceService::EDITABLE, true)) {
                continue; // waiting for review: withdraw first
            }
            try {
                $chk = PerformanceService::checkResult(array('done' => $done, 'progress' => isset($row['progress']) ? $row['progress'] : null,
                    'version' => isset($row['version']) ? $row['version'] : null), $submit);
            } catch (ValidationException $e) {
                foreach ($e->errors as $f => $msg) {
                    $errors['row.' . $tid . '.' . $f] = $msg;
                }
                continue;
            }
            $lines[] = array($task, $target, $chk);
        }
        if ($errors) {
            throw new ValidationException($errors);
        }
        $other = isset($v['other']) && $v['other'] !== null ? trim((string) $v['other']) : '';
        $wr = DB::table('work_reports')->where('person_id', $me)->where('cycle', $cycle)->where('period_start', $start)->first();
        if ($submit && !$lines && $other === '' && !$wr) {
            throw ValidationException::field('rows', 'wr.err.empty');
        }
        $auto = $submit && ($cycle === 'day' || PerformanceService::selfApproves($req->user));
        $title = __('wr.plan_title.' . $cycle);
        $uid = $req->userId();
        DB::transaction(function () use ($req, $lines, $me, $cycle, $start, $end, $title, $submit, $auto, $other, $wr, $uid) {
            foreach ($lines as $line) {
                list($task, $target, $chk) = $line;
                if ($target === null) {
                    $s = max($start, (string) $task['start_date']);
                    $e = min($end, (string) $task['end_date']);
                    $id = PlanService::createReportPlan($req, $task, $cycle, $s, $e, $title, $me);
                    $target = array('id' => $id);
                }
                // reviewers and the log read "task · 周报"
                $p = array('id' => (int) $target['id'], 'title' => $target === $task ? (string) $task['title'] : (string) $task['title'] . ' · ' . $title);
                PerformanceService::store($req, $p, $me, $chk, $submit, $auto);
            }
            $data = array('other_work' => $other === '' ? null : $other, 'updated_at' => now(), 'updated_by' => $uid);
            if ($submit) {
                $data['status'] = 'submitted';
                $data['submitted_at'] = now();
            }
            if ($wr) {
                DB::table('work_reports')->where('id', (int) $wr['id'])->update($data);
            } elseif ($other !== '' || $submit || $lines) {
                DB::table('work_reports')->insert(array_merge($data, array('org_id' => (int) config('app.org_id', 1), 'person_id' => $me, 'cycle' => $cycle,
                    'period_start' => $start, 'period_end' => $end, 'status' => $submit ? 'submitted' : 'draft', 'created_at' => now(), 'created_by' => $uid)));
            }
        });
        $label = __('wr.cycle.' . $cycle) . ' ' . $start;
        if ($submit) {
            Audit::op($req->user, 'perf', 'work_report_submitted', 'work_report', null, $label, array('lines' => count($lines)), $req->ip());
        } else {
            Audit::op($req->user, 'perf', 'work_report_saved', 'work_report', null, $label, array('lines' => count($lines)), $req->ip());
        }
        return array('saved' => count($lines), 'submitted' => $submit, 'auto' => $auto);
    }

    // ---------- reading ----------

    /** People whose reports the user may read: [id => [name, dept]]; me first. */
    private static function readable($user)
    {
        $out = array();
        if ($user['person_id'] !== null) {
            $me = DB::table('personnel_profiles p')->leftJoin('departments d', 'd.id', '=', 'p.dept_id')->where('p.id', (int) $user['person_id'])
                ->select(array('p.id', 'p.name', 'd.name as dept_name'))->first();
            if ($me) {
                $out[(int) $me['id']] = array('id' => (int) $me['id'], 'name' => (string) $me['name'], 'dept' => str_or_empty($me['dept_name']), 'me' => true);
            }
        }
        if (Permission::can($user, 'perf.audit') && Permission::scope($user) !== 'self') {
            $q = DB::table('personnel_profiles p')->active()->leftJoin('departments d', 'd.id', '=', 'p.dept_id')->where('p.status', 'active')
                ->select(array('p.id', 'p.name', 'd.name as dept_name'))->orderBy('p.name');
            Permission::scopePersonnel($q, $user, 'p');
            foreach ($q->get() as $p) {
                if (!isset($out[(int) $p['id']])) {
                    $out[(int) $p['id']] = array('id' => (int) $p['id'], 'name' => (string) $p['name'], 'dept' => str_or_empty($p['dept_name']), 'me' => false);
                }
            }
        }
        return $out;
    }

    /** Results on plans of these lengths, of these people, in [from, to] (either may be ''). */
    private static function resultRows(array $personIds, array $cycles, $from, $to)
    {
        $rows = array();
        foreach (array_chunk($personIds, 400) as $chunk) {
            $sql = "SELECT a.person_id, p.id AS plan_id, p.parent_id, p.level, p.start_date, p.end_date, p.is_report, r.id AS report_id, r.status, r.submitted_at
                FROM plan_assignments a JOIN plans p ON p.id = a.plan_id AND p.deleted_at IS NULL AND p.status <> 'cancelled'
                JOIN performance_reports r ON r.plan_id = a.plan_id AND r.person_id = a.person_id
                WHERE a.person_id IN (" . implode(',', array_fill(0, count($chunk), '?')) . ') AND p.level IN (' . implode(',', array_fill(0, count($cycles), '?')) . ")
                  AND r.status IN ('submitted','approved','returned','withdrawn')";
            $params = array_merge($chunk, $cycles);
            if ($from !== '') {
                $sql .= ' AND p.end_date >= ?';
                $params[] = $from;
            }
            if ($to !== '') {
                $sql .= ' AND p.start_date <= ?';
                $params[] = $to;
            }
            foreach (DB::select($sql, $params) as $r) {
                $rows[] = $r;
            }
        }
        return $rows;
    }

    /**
     * 工作报告 → 报告列表: the daily to annual reports of me and my people, and my 综合报告 (report.view).
     * $in: cycle ('' = all, day … annual, doc = 综合报告 only), person_id, kw (person or department; title of a 综合报告),
     * from, to, gaps (also list missing reports), page, size.
     */
    public static function index(Request $req, array $in)
    {
        $type = isset($in['cycle']) ? (string) $in['cycle'] : '';
        $people = self::readable($req->user);
        $choices = array();
        foreach ($people as $p) {
            $choices[] = array('id' => $p['id'], 'name' => $p['name'], 'me' => $p['me']);
        }
        $kw = isset($in['kw']) ? mb_strtolower(trim((string) $in['kw'])) : '';
        if ($kw !== '') {
            $people = array_filter($people, function ($p) use ($kw) {
                return mb_strpos(mb_strtolower($p['name'] . ' ' . $p['dept']), $kw) !== false;
            });
        }
        $cycles = in_array($type, self::CYCLES, true) ? array($type) : self::CYCLES;
        $pid = isset($in['person_id']) ? (int) $in['person_id'] : 0;
        $ids = $type === 'doc' ? array() : ($pid ? (isset($people[$pid]) ? array($pid) : array()) : array_keys($people));
        $d = function ($k) use ($in) {
            $x = isset($in[$k]) ? (string) $in[$k] : '';
            return preg_match('/^\d{4}-\d{2}-\d{2}$/', $x) && strtotime($x) !== false ? $x : '';
        };
        $from = $d('from');
        $to = $d('to');
        $groups = array();
        $add = function ($person, $cycle, $key, $start, $end) use (&$groups) {
            $g = $person . '|' . $cycle . '|' . $key;
            if (!isset($groups[$g])) {
                $groups[$g] = array('person_id' => $person, 'cycle' => $cycle, 'key' => $key, 'start' => $start, 'end' => $end, 'items' => 0,
                    'counts' => array(), 'submitted_at' => '', 'other' => false, 'missing' => false);
            }
            return $g;
        };
        if ($ids) {
            foreach (self::resultRows($ids, $cycles, $from, $to) as $r) {
                list($key, $s, $e) = PerfStatsService::periodOf((string) $r['level'], (string) $r['start_date']);
                $g = $add((int) $r['person_id'], (string) $r['level'], $key, $s, $e);
                $groups[$g]['items']++;
                $st = (string) $r['status'];
                $groups[$g]['counts'][$st] = isset($groups[$g]['counts'][$st]) ? $groups[$g]['counts'][$st] + 1 : 1;
                $at = substr(str_or_empty($r['submitted_at']), 0, 16);
                if ($at > $groups[$g]['submitted_at']) {
                    $groups[$g]['submitted_at'] = $at;
                }
            }
            $q = DB::table('work_reports')->whereIn('person_id', $ids)->whereIn('cycle', $cycles)->where('status', 'submitted');
            if ($from !== '') {
                $q->where('period_end', '>=', $from);
            }
            if ($to !== '') {
                $q->where('period_start', '<=', $to);
            }
            foreach ($q->get() as $w) {
                list($key, $s, $e) = PerfStatsService::periodOf((string) $w['cycle'], (string) $w['period_start']);
                $g = $add((int) $w['person_id'], (string) $w['cycle'], $key, $s, $e);
                $groups[$g]['other'] = str_or_empty($w['other_work']) !== '';
                $at = substr(str_or_empty($w['submitted_at']), 0, 16);
                if ($at > $groups[$g]['submitted_at']) {
                    $groups[$g]['submitted_at'] = $at;
                }
            }
            if (!empty($in['gaps'])) {
                foreach (PerfStatsService::missingFor($ids, $from, $to, $cycles) as $m) {
                    $g = $m['person_id'] . '|' . $m['cycle'] . '|' . $m['key'];
                    if (!isset($groups[$g]) || !array_intersect(array_keys($groups[$g]['counts']), array('submitted', 'approved'))) {
                        $g = $add($m['person_id'], $m['cycle'], $m['key'], $m['start'], $m['end']);
                        $groups[$g]['missing'] = true;
                    }
                }
            }
        }
        $list = array();
        foreach ($groups as $g) {
            $g['type'] = 'person';
            $g['person'] = $people[$g['person_id']]['name'];
            $g['dept'] = $people[$g['person_id']]['dept'];
            $list[] = $g;
        }
        // my 综合报告: when all types or that type are shown, and no one else is picked
        $canDocs = Permission::can($req->user, 'report.view') && class_exists('\\Omps\\Modules\\Report\\Services\\ReportService');
        if ($canDocs && ($type === '' || $type === 'doc') && (!$pid || !empty($people[$pid]['me']))) {
            list($docs) = \Omps\Modules\Report\Services\ReportService::ownList($req, array('from' => $from, 'to' => $to, 'kw' => isset($in['kw']) ? (string) $in['kw'] : ''));
            foreach ($docs as $x) {
                $x['type'] = 'doc';
                $x['cycle'] = 'doc';
                $x['report_kind'] = $x['kind'];
                unset($x['kind']);
                if ($x['end'] === '') {
                    $x['end'] = substr($x['updated_at'], 0, 10);
                }
                $list[] = $x;
            }
        }
        $ord = array_flip(array_merge(self::CYCLES, array('doc')));
        usort($list, function ($a, $b) use ($ord) {
            if ($a['end'] !== $b['end']) {
                return strcmp($b['end'], $a['end']);
            }
            if ($a['cycle'] !== $b['cycle']) {
                return $ord[$a['cycle']] - $ord[$b['cycle']];
            }
            return $a['type'] === 'person' ? strcmp($a['person'], $b['person']) : $b['id'] - $a['id'];
        });
        $size = isset($in['size']) ? max(10, min(100, (int) $in['size'])) : 30;
        $total = count($list);
        $pages = max(1, (int) ceil($total / $size));
        $page = isset($in['page']) ? max(1, min($pages, (int) $in['page'])) : 1;
        $rows = array_slice($list, ($page - 1) * $size, $size);
        return array('can_docs' => $canDocs, 'rows' => $rows, 'total' => $total, 'page' => $page, 'pages' => $pages, 'size' => $size, 'people' => $choices);
    }

    /** One report: every result of the person on plans of that length in the period, and the other work. */
    public static function show(Request $req, $personId, $cycle, $date)
    {
        $people = self::readable($req->user);
        $personId = (int) $personId;
        if (!isset($people[$personId])) {
            Audit::denied($req, 'work_report', array('person_id' => $personId));
            throw HttpException::notFound();
        }
        $cycle = self::cycleOf($cycle);
        list($key, $start, $end) = PerfStatsService::periodOf($cycle, self::dateOf($date));
        $own = !empty($people[$personId]['me']);
        $plans = PlanService::loadAll();
        $items = array();
        foreach (self::resultRows(array($personId), array($cycle), $start, $end) as $r) {
            if (PerfStatsService::periodOf($cycle, (string) $r['start_date'])[0] !== $key || !isset($plans[(int) $r['plan_id']])) {
                continue;
            }
            $row = DB::table('performance_reports')->find((int) $r['report_id']);
            $p = $plans[(int) $r['plan_id']];
            // others read the current text once it reached them; a withdrawn one shows its last approved text
            $text = (string) $row['status'] === 'withdrawn' && !$own ? str_or_empty($row['appr_content']) : str_or_empty($row['done_content']);
            $pct = (string) $row['status'] === 'withdrawn' && !$own ? $row['appr_progress'] : $row['progress'];
            $task = !empty($p['is_report']) && $p['parent_id'] !== null && isset($plans[(int) $p['parent_id']]) ? $plans[(int) $p['parent_id']] : $p;
            $items[] = array('task' => self::brief($task), 'path' => self::path($plans, $task), 'plan' => self::brief($p), 'status' => (string) $row['status'],
                'done' => $text, 'problems' => str_or_empty($row['problems']), 'progress' => $pct === null ? null : round((float) $pct, 2),
                'comment' => str_or_empty($row['review_comment']), 'id' => (int) $row['id'], 'files' => Files::forRecord('performance', (int) $row['id']));
        }
        usort($items, function ($a, $b) {
            return strcmp(implode('/', $a['path']) . '/' . $a['task']['title'], implode('/', $b['path']) . '/' . $b['task']['title']);
        });
        $wr = DB::table('work_reports')->where('person_id', $personId)->where('cycle', $cycle)->where('period_start', $start)->first();
        $other = $wr && ($own || (string) $wr['status'] === 'submitted') ? str_or_empty($wr['other_work']) : '';
        return array('person' => $people[$personId]['name'], 'dept' => $people[$personId]['dept'], 'own' => $own, 'cycle' => $cycle, 'key' => $key, 'start' => $start, 'end' => $end,
            'items' => $items, 'other' => $other, 'submitted_at' => $wr && $wr['submitted_at'] !== null ? substr((string) $wr['submitted_at'], 0, 16) : '');
    }

    /** Where a message about a report sub-plan leads: the report page at its period. */
    public static function linkFor($level, $start)
    {
        return '/plans/write?cycle=' . rawurlencode((string) $level) . '&date=' . rawurlencode((string) $start);
    }
}
