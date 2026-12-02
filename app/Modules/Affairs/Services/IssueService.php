<?php
namespace Omps\Modules\Affairs\Services;

use Omps\Core\HttpException;
use Omps\Core\Request;
use Omps\Core\ValidationException;
use Omps\Core\Validator;
use Omps\Database\DB;
use Omps\Engines\Audit;
use Omps\Engines\Files;
use Omps\Engines\Notify;
use Omps\Engines\Permission;
use Omps\Engines\WorkCalendar;

/**
 * 工作事项 (design §10.7–10.8): the notebook and issued items in one.
 *  - Everyone writes items for themselves first (status draft). A draft is visible only to its writer;
 *    no role can read someone else's drafts: every query filters on "own, or sent to me".
 *  - 上报 (direction up): one button sends it to the superior the system picks (member → department
 *    head → unit head). The superior's opening = read; they may write a comment (批示) once.
 *  - 下发 (direction down, permission issue.send): to people in the sender's scope, "read only" or
 *    "complete and reply by a deadline". Read-only items are finished by opening them. Overdue items
 *    are reminded by the scheduler (rules issue_unread / issue_due / issue_overdue, or the interval chosen).
 *  - Sent items are locked. Withdraw: when nobody has opened it yet the item goes back to a draft
 *    (the messages are taken back); otherwise it becomes "withdrawn" and stays as a record.
 *  - 转发给下属: a recipient who may send copies a received item (text and documents) into a new draft
 *    and sends it down; the original sender sees how far each forward has got.
 *  - Files: 工作事项/<writer>/<title>/<uploader>/. Documents are visible to the writer and the recipients;
 *    reply files only to the writer and the uploader.
 *  - Logs keep the title and the action only, never the text.
 */
class IssueService
{
    const KINDS = array('tip', 'doc', 'order');
    const FREQS = array('auto', 'day', 'half', '2h');
    /** Messages that tell a recipient about an item; taken back when the item returns to a draft. */
    const TO_RECIPIENT = array('issue_sent_tip', 'issue_sent_doc', 'issue_sent_order', 'issue_reported', 'issue_nudge',
        'remind_issue_unread', 'remind_issue_due', 'remind_issue_overdue', 'remind_issue_interval');

    /** Accounts the user may send to: active people in their scope with an active account, not themselves. */
    public static function allowedRecipients(array $user)
    {
        $out = array();
        if (!Permission::can($user, 'issue.send')) {
            return $out;
        }
        $deptNames = array();
        foreach (DB::table('departments')->active()->select(array('id', 'name', 'leader_person_id'))->get() as $d) {
            $deptNames[(int) $d['id']] = array((string) $d['name'], int_or_null($d['leader_person_id']));
        }
        $active = array();
        foreach (DB::select("SELECT id, status FROM personnel_profiles WHERE deleted_at IS NULL") as $p) {
            $active[(int) $p['id']] = (string) $p['status'] === 'active';
        }
        foreach (Notify::users() as $u) {
            if ($u['id'] === (int) $user['id'] || $u['person_id'] === null || empty($active[$u['person_id']])) {
                continue;
            }
            if (!Permission::personInScope($user, array('id' => $u['person_id'], 'dept_id' => $u['dept_id']))) {
                continue;
            }
            $d = $u['dept_id'] !== null && isset($deptNames[$u['dept_id']]) ? $deptNames[$u['dept_id']] : null;
            $out[$u['id']] = array('user_id' => $u['id'], 'name' => $u['name'], 'dept_id' => $u['dept_id'], 'dept' => $d ? $d[0] : '',
                'head' => $d !== null && $d[1] !== null && $d[1] === $u['person_id']);
        }
        return $out;
    }

    private static function names(array $userIds)
    {
        $out = array();
        $ids = array_values(array_unique(array_filter(array_map('intval', $userIds))));
        if ($ids) {
            foreach (DB::table('users u')->leftJoin('personnel_profiles p', 'p.id', '=', 'u.person_id')->whereIn('u.id', $ids)
                ->select(array('u.id', 'u.display_name', 'p.name'))->get() as $u) {
                $out[(int) $u['id']] = $u['name'] !== null && $u['name'] !== '' ? (string) $u['name'] : (string) $u['display_name'];
            }
        }
        return $out;
    }

    private static function nameOf($userId)
    {
        $n = self::names(array((int) $userId));
        return isset($n[(int) $userId]) ? $n[(int) $userId] : '';
    }

    /** Plans assigned to me, offered as "关联计划". */
    private static function myPlans(array $user)
    {
        if ($user['person_id'] === null) {
            return array();
        }
        $out = array();
        foreach (DB::select("SELECT p.id, p.title, p.level FROM plan_assignments a JOIN plans p ON p.id = a.plan_id WHERE a.person_id = ? AND p.deleted_at IS NULL
            ORDER BY p.end_date DESC, p.id DESC LIMIT 300", array((int) $user['person_id'])) as $p) {
            $out[] = array('id' => (int) $p['id'], 'title' => (string) $p['title'], 'level' => (string) $p['level']);
        }
        return $out;
    }

    /** Received items waiting for me: not opened, or to complete and not done yet. */
    public static function pendingCount($userId)
    {
        return (int) DB::value("SELECT COUNT(*) FROM issue_recipients ir JOIN issues i ON i.id = ir.issue_id WHERE ir.user_id = ? AND i.status = 'active'
            AND ir.done_at IS NULL AND (i.need_reply = 1 OR ir.read_at IS NULL)", array((int) $userId));
    }

    public static function meta(Request $req)
    {
        $can = Permission::can($req->user, 'issue.send');
        $groups = array();
        if ($can) {
            foreach (self::allowedRecipients($req->user) as $r) {
                $k = $r['dept_id'] === null ? 0 : $r['dept_id'];
                if (!isset($groups[$k])) {
                    $groups[$k] = array('dept_id' => $r['dept_id'], 'dept' => $r['dept'], 'people' => array());
                }
                $groups[$k]['people'][] = array('user_id' => $r['user_id'], 'name' => $r['name'], 'head' => $r['head']);
            }
        }
        $scope = Permission::scope($req->user);
        $sup = Notify::superiorOf($req->user);
        return array('can_send' => $can, 'groups' => array_values($groups), 'wide' => $scope === 'unit' || $scope === 'all', 'freqs' => self::FREQS,
            'superior' => $sup ? array('id' => $sup['id'], 'name' => $sup['name']) : null, 'plans' => self::myPlans($req->user),
            'pending' => self::pendingCount($req->userId()));
    }

    private static function overdue(array $i, $doneAt)
    {
        return (int) $i['need_reply'] === 1 && $i['due_at'] !== null && (string) $i['status'] === 'active' && $doneAt === null && (string) $i['due_at'] < now();
    }

    private static function due(array $i)
    {
        return $i['due_at'] === null ? '' : substr((string) $i['due_at'], 0, 16);
    }

    /** Keyword fields of the lists (the browser offers the same keys); the received list also searches the sender. */
    const SEARCH = array('title' => 'i.title', 'body' => 'i.body');

    /**
     * box mine: what I wrote (filter draft / sent / open; period on the last change);
     * box in: what was sent to me (filter pending / all; period on the time it was sent).
     */
    public static function index(Request $req, $box, $filter, array $f, $page, $size)
    {
        $uid = $req->userId();
        if ($box === 'mine') {
            $q = DB::table('issues i')->where('i.sender_id', $uid)->select(array('i.*'));
            if ($filter === 'draft') {
                $q->where('i.status', 'draft');
            } elseif ($filter === 'sent') {
                $q->where('i.status', '<>', 'draft');
            } elseif ($filter === 'open') {
                $q->where('i.status', 'active')->whereRaw('EXISTS (SELECT 1 FROM issue_recipients r WHERE r.issue_id = i.id AND r.done_at IS NULL AND (i.need_reply = 1 OR r.read_at IS NULL))');
            }
            $q->whereFilters($f, 'i.updated_at', self::SEARCH);
            $res = $q->orderBy('i.updated_at', 'DESC')->orderBy('i.id', 'DESC')->paginate($page, $size);
            $ids = array();
            foreach ($res['rows'] as $i) {
                if ((string) $i['status'] !== 'draft') {
                    $ids[] = (int) $i['id'];
                }
            }
            $stats = array();
            $to = array();
            if ($ids) {
                $marks = implode(',', array_fill(0, count($ids), '?'));
                foreach (DB::select("SELECT ir.issue_id, COUNT(*) AS n, SUM(ir.read_at IS NOT NULL) AS nread, SUM(ir.done_at IS NOT NULL) AS ndone,
                        SUM(i.need_reply = 1 AND i.due_at IS NOT NULL AND i.due_at < ? AND ir.done_at IS NULL) AS nover, MIN(ir.user_id) AS first_user
                    FROM issue_recipients ir JOIN issues i ON i.id = ir.issue_id WHERE ir.issue_id IN ($marks) GROUP BY ir.issue_id", array_merge(array(now()), $ids)) as $s) {
                    $stats[(int) $s['issue_id']] = $s;
                    $to[] = (int) $s['first_user'];
                }
            }
            $names = self::names($to);
            $rows = array();
            foreach ($res['rows'] as $i) {
                $s = isset($stats[(int) $i['id']]) ? $stats[(int) $i['id']] : array('n' => 0, 'nread' => 0, 'ndone' => 0, 'nover' => 0, 'first_user' => 0);
                $up = (string) $i['direction'] === 'up';
                $rows[] = array('id' => (int) $i['id'], 'title' => (string) $i['title'], 'status' => (string) $i['status'], 'direction' => str_or_empty($i['direction']),
                    'snippet' => mb_substr(trim(preg_replace('/\s+/u', ' ', (string) $i['body'])), 0, 60), 'need_reply' => (int) $i['need_reply'] === 1,
                    'due' => self::due($i), 'at' => (string) ($i['updated_at'] !== null ? $i['updated_at'] : $i['created_at']), 'sent_at' => str_or_empty($i['sent_at']),
                    'n' => (int) $s['n'], 'read' => (int) $s['nread'], 'done' => (int) $s['ndone'], 'overdue' => (string) $i['status'] === 'active' ? (int) $s['nover'] : 0,
                    'to' => $up && isset($names[(int) $s['first_user']]) ? $names[(int) $s['first_user']] : '');
            }
            $res['rows'] = $rows;
            return $res;
        }
        $q = DB::table('issue_recipients ir')->join('issues i', 'i.id', '=', 'ir.issue_id')->leftJoin('users su', 'su.id', '=', 'i.sender_id')
            ->leftJoin('personnel_profiles sp', 'sp.id', '=', 'su.person_id')->where('ir.user_id', $uid)->where('i.status', '<>', 'draft')
            ->select(array('i.*', 'ir.read_at', 'ir.done_at', 'ir.id as rid'));
        if ($filter !== 'all') {
            $q->where('i.status', 'active')->whereNull('ir.done_at')->whereRaw('(i.need_reply = 1 OR ir.read_at IS NULL)');
        }
        $q->whereFilters($f, 'i.sent_at', array_merge(self::SEARCH, array('sender' => array('sp.name', 'su.display_name'))));
        $res = $q->orderBy('i.sent_at', 'DESC')->orderBy('i.id', 'DESC')->paginate($page, $size);
        $senders = array();
        foreach ($res['rows'] as $i) {
            $senders[] = (int) $i['sender_id'];
        }
        $names = self::names($senders);
        $rows = array();
        foreach ($res['rows'] as $i) {
            $rows[] = array('id' => (int) $i['id'], 'title' => (string) $i['title'], 'direction' => str_or_empty($i['direction']), 'need_reply' => (int) $i['need_reply'] === 1,
                'due' => self::due($i), 'status' => (string) $i['status'], 'at' => str_or_empty($i['sent_at']),
                'sender' => isset($names[(int) $i['sender_id']]) ? $names[(int) $i['sender_id']] : '', 'read' => $i['read_at'] !== null, 'done' => $i['done_at'] !== null,
                'overdue' => self::overdue($i, $i['done_at']));
        }
        $res['rows'] = $rows;
        return $res;
    }

    private static function load($id)
    {
        $i = DB::table('issues')->find((int) $id);
        if (!$i) {
            throw HttpException::notFound();
        }
        return $i;
    }

    private static function recipientRow($issueId, $userId)
    {
        return DB::table('issue_recipients')->where('issue_id', (int) $issueId)->where('user_id', (int) $userId)->first();
    }

    /** Forwards of an item that are under way: [sender user id => ['n', 'read', 'done', 'need_reply']]. */
    private static function forwards($issueId, $senderId = null)
    {
        $args = array((int) $issueId);
        $sql = "SELECT f.sender_id, f.id, f.need_reply, COUNT(r.id) AS n, SUM(r.read_at IS NOT NULL) AS nread, SUM(r.done_at IS NOT NULL) AS ndone
            FROM issues f LEFT JOIN issue_recipients r ON r.issue_id = f.id WHERE f.source_id = ? AND f.status = 'active'";
        if ($senderId !== null) {
            $sql .= ' AND f.sender_id = ?';
            $args[] = (int) $senderId;
        }
        $out = array();
        foreach (DB::select($sql . ' GROUP BY f.id, f.sender_id, f.need_reply ORDER BY f.id', $args) as $f) {
            $k = (int) $f['sender_id'];
            if (!isset($out[$k])) {
                $out[$k] = array('ids' => array(), 'n' => 0, 'finished' => 0);
            }
            $out[$k]['ids'][] = (int) $f['id'];
            $out[$k]['n'] += (int) $f['n'];
            $out[$k]['finished'] += (int) $f['need_reply'] === 1 ? (int) $f['ndone'] : (int) $f['nread'];
        }
        return $out;
    }

    /** The item as its writer or a recipient sees it; others get 404 (logged). */
    public static function show(Request $req, $id)
    {
        $i = self::load($id);
        $uid = $req->userId();
        $mine = (int) $i['sender_id'] === $uid;
        $r = $mine ? null : self::recipientRow((int) $i['id'], $uid);
        if (!$mine && (!$r || (string) $i['status'] === 'draft')) {
            Audit::denied($req, 'issue', array('id' => (int) $id));
            throw HttpException::notFound();
        }
        $status = (string) $i['status'];
        $up = (string) $i['direction'] === 'up';
        $plan = $i['plan_id'] === null ? null : DB::selectOne('SELECT id, title, level FROM plans WHERE id = ? AND deleted_at IS NULL', array((int) $i['plan_id']));
        $source = null;
        if ($i['source_id'] !== null) {
            $s = DB::selectOne('SELECT id, title, sender_id FROM issues WHERE id = ?', array((int) $i['source_id']));
            if ($s) {
                $source = array('title' => (string) $s['title'], 'sender' => self::nameOf((int) $s['sender_id']));
            }
        }
        $base = array('id' => (int) $i['id'], 'title' => (string) $i['title'], 'body' => str_or_empty($i['body']), 'status' => $status, 'direction' => str_or_empty($i['direction']),
            'need_reply' => (int) $i['need_reply'] === 1, 'due' => self::due($i), 'remind_freq' => (string) $i['remind_freq'],
            'at' => str_or_empty($i['sent_at']), 'updated_at' => (string) ($i['updated_at'] !== null ? $i['updated_at'] : $i['created_at']), 'withdrawn_at' => str_or_empty($i['withdrawn_at']),
            'sender' => self::nameOf((int) $i['sender_id']), 'sender_dept' => '', 'files' => Files::forRecord('issue', (int) $i['id']), 'version' => (int) $i['version'],
            'plan' => $plan ? array('id' => (int) $plan['id'], 'title' => (string) $plan['title'], 'level' => (string) $plan['level']) : null, 'source' => $source);
        $su = Notify::user((int) $i['sender_id']);
        if ($su && $su['dept_id'] !== null) {
            $base['sender_dept'] = (string) DB::value('SELECT name FROM departments WHERE id = ?', array($su['dept_id']));
        }
        if ($mine) {
            $list = array();
            if ($status !== 'draft') {
                $fwd = self::forwards((int) $i['id']);
                $rows = DB::table('issue_recipients ir')->join('users u', 'u.id', '=', 'ir.user_id')->leftJoin('personnel_profiles p', 'p.id', '=', 'u.person_id')
                    ->leftJoin('departments d', 'd.id', '=', 'p.dept_id')->where('ir.issue_id', (int) $i['id'])
                    ->select(array('ir.*', 'u.display_name', 'p.name as person_name', 'd.name as dept_name'))->orderBy('d.sort')->orderBy('ir.id')->get();
                foreach ($rows as $x) {
                    $info = Scheduler::recipientInfo($i, $x);
                    $f = isset($fwd[(int) $x['user_id']]) ? $fwd[(int) $x['user_id']] : null;
                    $list[] = array('user_id' => (int) $x['user_id'], 'name' => $x['person_name'] !== null ? (string) $x['person_name'] : (string) $x['display_name'],
                        'dept' => str_or_empty($x['dept_name']), 'read_at' => str_or_empty($x['read_at']), 'done_at' => str_or_empty($x['done_at']), 'reply' => str_or_empty($x['reply']),
                        'files' => Files::forRecord('issue_reply', (int) $x['id']), 'overdue' => self::overdue($i, $x['done_at']),
                        'late' => $x['done_at'] !== null && $i['due_at'] !== null && (string) $x['done_at'] > (string) $i['due_at'],
                        'nudge_count' => (int) $x['nudge_count'], 'nudged_at' => str_or_empty($x['nudged_at']), 'remind_count' => $info['remind_count'], 'next_remind' => $info['next_remind'],
                        'forward' => $f ? array('n' => $f['n'], 'finished' => $f['finished']) : null);
                }
            }
            $open = false;
            foreach ($list as $x) {
                if ((int) $i['need_reply'] === 1 ? $x['done_at'] === '' : $x['read_at'] === '') {
                    $open = true;
                }
            }
            Notify::markRead($uid, 'issue', (int) $i['id']);
            $draft = $status === 'draft';
            return array_merge($base, array('role' => 'owner', 'recipients' => $list, 'to' => $up && $list ? $list[0]['name'] : '',
                'caps' => array('edit' => $draft, 'delete' => $draft, 'report' => $draft && Notify::superiorOf($req->user) !== null,
                    'send' => $draft && Permission::can($req->user, 'issue.send'), 'withdraw' => $status === 'active', 'nudge' => $status === 'active' && !$up && $open,
                    'copy' => !$draft)));
        }
        $info = Scheduler::recipientInfo($i, $r);
        $mf = self::forwards((int) $i['id'], $uid);
        $mf = isset($mf[$uid]) ? $mf[$uid] : null;
        $draftFwd = (int) DB::value("SELECT id FROM issues WHERE source_id = ? AND sender_id = ? AND status = 'draft' ORDER BY id DESC LIMIT 1", array((int) $i['id'], $uid));
        $active = $status === 'active';
        return array_merge($base, array('role' => 'recipient', 'mine' => array('read_at' => str_or_empty($r['read_at']), 'done_at' => str_or_empty($r['done_at']),
            'reply' => str_or_empty($r['reply']), 'files' => Files::forRecord('issue_reply', (int) $r['id']), 'overdue' => self::overdue($i, $r['done_at']),
            'late' => $r['done_at'] !== null && $i['due_at'] !== null && (string) $r['done_at'] > (string) $i['due_at'],
            'remind_count' => $info['remind_count'], 'next_remind' => $info['next_remind'],
            'forward' => $mf ? array('id' => $mf['ids'][0], 'n' => $mf['n'], 'finished' => $mf['finished']) : null, 'forward_draft' => $draftFwd ?: null),
            'caps' => array('reply' => $active && $r['done_at'] === null && ($up || (int) $i['need_reply'] === 1),
                'forward' => $active && !$up && Permission::can($req->user, 'issue.send'))));
    }

    // ---------- the writer's draft ----------

    private static function fields(Request $req, array $in)
    {
        $v = Validator::check($in, array('title' => 'required|string|max:200', 'body' => 'nullable|string|max:50000', 'plan_id' => 'nullable|int', 'version' => 'nullable|int'),
            array('title' => 'issue.field.title', 'body' => 'issue.field.body', 'plan_id' => 'issue.field.plan'));
        $plan = isset($v['plan_id']) && $v['plan_id'] ? (int) $v['plan_id'] : null;
        if ($plan !== null) {
            $ok = false;
            foreach (self::myPlans($req->user) as $p) {
                if ($p['id'] === $plan) {
                    $ok = true;
                }
            }
            if (!$ok) {
                throw ValidationException::field('plan_id', 'issue.err.plan');
            }
        }
        return array('title' => (string) $v['title'], 'body' => isset($v['body']) && $v['body'] !== '' ? (string) $v['body'] : null, 'plan_id' => $plan,
            'version' => isset($v['version']) ? $v['version'] : null);
    }

    private static function newDraft(Request $req, $title, $body, $planId, array $extra = array())
    {
        return DB::table('issues')->insert(array_merge(array('org_id' => (int) config('app.org_id', 1), 'sender_id' => $req->userId(), 'direction' => null, 'kind' => 'tip',
            'title' => $title, 'body' => $body, 'plan_id' => $planId, 'need_reply' => 0, 'remind_freq' => 'auto', 'status' => 'draft',
            'created_at' => now(), 'updated_at' => now(), 'version' => 1), $extra));
    }

    public static function create(Request $req, array $in)
    {
        $v = self::fields($req, $in);
        $id = self::newDraft($req, $v['title'], $v['body'], $v['plan_id']);
        Audit::op($req->user, 'issue', 'issue_created', 'issue', $id, $v['title'], null, $req->ip());
        return array('id' => $id, 'version' => 1);
    }

    /** Own item, or 404 (logged). */
    private static function own(Request $req, $id)
    {
        $i = self::load($id);
        if ((int) $i['sender_id'] !== $req->userId()) {
            Audit::denied($req, 'issue', array('id' => (int) $id));
            throw HttpException::notFound();
        }
        return $i;
    }

    private static function draft(Request $req, $id)
    {
        $i = self::own($req, $id);
        if ((string) $i['status'] !== 'draft') {
            throw HttpException::conflict('issue.err.locked');
        }
        return $i;
    }

    public static function update(Request $req, $id, array $in)
    {
        $i = self::draft($req, $id);
        $v = self::fields($req, $in);
        if ($v['version'] !== null && (int) $v['version'] !== (int) $i['version']) {
            throw HttpException::conflict('error.stale');
        }
        if (DB::table('issues')->where('id', (int) $i['id'])->where('status', 'draft')->where('version', (int) $i['version'])
            ->increment('version', 1, array('title' => $v['title'], 'body' => $v['body'], 'plan_id' => $v['plan_id'], 'updated_at' => now())) === 0) {
            throw HttpException::conflict('error.stale');
        }
        return array('id' => (int) $i['id'], 'version' => (int) $i['version'] + 1);
    }

    public static function delete(Request $req, $id)
    {
        $i = self::draft($req, $id);
        $uid = $req->userId();
        DB::transaction(function () use ($i, $uid) {
            Files::removeRelations(Files::relationsOf('issue', array((int) $i['id'])), $uid);
            DB::table('issues')->where('id', (int) $i['id'])->where('status', 'draft')->delete();
        });
        Audit::op($req->user, 'issue', 'issue_deleted', 'issue', (int) $i['id'], (string) $i['title'], null, $req->ip());
        return array('ok' => true);
    }

    private static function touch($id)
    {
        DB::table('issues')->where('id', (int) $id)->increment('version', 1, array('updated_at' => now()));
    }

    /** Attach documents to a draft. */
    public static function attach(Request $req, $id)
    {
        $i = self::draft($req, $id);
        $list = isset($req->files['file']) ? $req->files['file'] : array();
        if (!$list) {
            throw ValidationException::field('file', 'issue.err.no_file');
        }
        foreach ($list as $up) {
            Files::check($up);
        }
        $folders = array(Files::folder('file.folder.issues'), (string) $req->user['name'], (string) $i['title'], (string) $req->user['name']);
        foreach ($list as $up) {
            Files::store($req, $up, 'issue', (int) $i['id'], 'doc', $folders, $req->user['person_id']);
        }
        self::touch((int) $i['id']);
        return array('files' => Files::forRecord('issue', (int) $i['id']), 'version' => (int) $i['version'] + 1);
    }

    /** Take a document off a draft (a file nothing else uses goes to the recycle bin). */
    public static function detach(Request $req, $id, $relationId)
    {
        $i = self::draft($req, $id);
        $rel = Files::relation($relationId);
        if ((string) $rel['biz_type'] !== 'issue' || (int) $rel['biz_id'] !== (int) $i['id']) {
            throw HttpException::notFound();
        }
        $uid = $req->userId();
        DB::transaction(function () use ($rel, $uid) {
            Files::removeRelations(array($rel), $uid);
        });
        self::touch((int) $i['id']);
        Audit::op($req->user, 'files', 'file_deleted', 'issue', (int) $i['id'], (string) $rel['original_name'], null, $req->ip());
        return array('files' => Files::forRecord('issue', (int) $i['id']), 'version' => (int) $i['version'] + 1);
    }

    /** The documents of one item are linked to another (copy, forward); nothing is stored twice. */
    private static function copyFiles($fromId, $toId, $userId)
    {
        foreach (DB::select("SELECT r.file_id, r.person_id FROM file_relations r JOIN files f ON f.id = r.file_id WHERE r.biz_type = 'issue' AND r.biz_id = ? AND f.status = 'normal'
            ORDER BY r.id", array((int) $fromId)) as $r) {
            DB::table('file_relations')->insert(array('file_id' => (int) $r['file_id'], 'biz_type' => 'issue', 'biz_id' => (int) $toId, 'biz_group' => 'doc',
                'person_id' => $r['person_id'], 'is_reference' => 1, 'created_by' => (int) $userId, 'created_at' => now()));
        }
    }

    // ---------- sending ----------

    /** 上报: to the superior the system picks. */
    public static function report(Request $req, $id)
    {
        $i = self::draft($req, $id);
        $sup = Notify::superiorOf($req->user);
        if (!$sup) {
            throw HttpException::conflict('issue.err.no_superior');
        }
        $kind = Files::forRecord('issue', (int) $i['id']) ? 'doc' : 'tip';
        DB::transaction(function () use ($i, $sup, $kind) {
            if (DB::table('issues')->where('id', (int) $i['id'])->where('status', 'draft')->increment('version', 1, array('direction' => 'up', 'status' => 'active',
                'kind' => $kind, 'need_reply' => 0, 'due_at' => null, 'remind_freq' => 'auto', 'sent_at' => now(), 'updated_at' => now(), 'overdue_told' => 0,
                'withdrawn_at' => null)) === 0) {
                throw HttpException::conflict('error.stale');
            }
            DB::table('issue_recipients')->insert(array('issue_id' => (int) $i['id'], 'user_id' => (int) $sup['id']));
        });
        Notify::send(array((int) $sup['id']), 'issue_reported', array('name' => $req->user['name'], 'title' => (string) $i['title']),
            '/affairs/issues?id=' . (int) $i['id'], 'issue', (int) $i['id'], $req->userId());
        Audit::op($req->user, 'issue', 'issue_reported', 'issue', (int) $i['id'], (string) $i['title'], array('to' => $sup['name']), $req->ip());
        return array('ok' => true, 'to' => $sup['name']);
    }

    private static function recipientIds($raw)
    {
        $list = is_array($raw) ? $raw : explode(',', (string) $raw);
        $ids = array();
        foreach ($list as $x) {
            $x = trim((string) $x);
            if ($x !== '' && ctype_digit($x)) {
                $ids[(int) $x] = (int) $x;
            }
        }
        return array_values($ids);
    }

    /** 下发: to people in my scope, read only or complete and reply by a deadline. */
    public static function send(Request $req, $id, array $in)
    {
        $i = self::draft($req, $id);
        $v = Validator::check($in, array('due_date' => 'nullable|date', 'due_time' => 'nullable|string|max:5', 'remind_freq' => 'nullable|in:auto,day,half,2h'),
            array('due_date' => 'issue.field.due', 'due_time' => 'issue.field.due', 'remind_freq' => 'issue.field.freq'));
        $needReply = isset($in['need_reply']) && ($in['need_reply'] === true || in_array((string) $in['need_reply'], array('1', 'true'), true));
        $ids = self::recipientIds(isset($in['recipients']) ? $in['recipients'] : array());
        if (!$ids) {
            throw ValidationException::field('recipients', 'issue.err.no_recipients');
        }
        $allowed = self::allowedRecipients($req->user);
        foreach ($ids as $rid) {
            if (!isset($allowed[$rid])) {
                Audit::denied($req, 'issue_recipient', array('user_id' => $rid));
                throw ValidationException::field('recipients', 'issue.err.recipient_scope');
            }
        }
        $due = null;
        if ($needReply) {
            if (empty($v['due_date'])) {
                throw ValidationException::field('due_date', 'issue.err.due_required');
            }
            $time = !empty($v['due_time']) ? (string) $v['due_time'] : '17:30';
            if (!WorkCalendar::validTime($time)) {
                throw ValidationException::field('due_date', 'issue.err.due_time');
            }
            $due = $v['due_date'] . ' ' . $time . ':00';
            if ($due <= now()) {
                throw ValidationException::field('due_date', 'issue.err.due_past');
            }
        }
        $kind = $needReply ? 'order' : (Files::forRecord('issue', (int) $i['id']) ? 'doc' : 'tip');
        $freq = !empty($v['remind_freq']) ? (string) $v['remind_freq'] : 'auto';
        DB::transaction(function () use ($i, $needReply, $due, $kind, $freq, $ids) {
            if (DB::table('issues')->where('id', (int) $i['id'])->where('status', 'draft')->increment('version', 1, array('direction' => 'down', 'status' => 'active',
                'kind' => $kind, 'need_reply' => $needReply ? 1 : 0, 'due_at' => $due, 'remind_freq' => $freq, 'sent_at' => now(), 'updated_at' => now(),
                'overdue_told' => 0, 'withdrawn_at' => null)) === 0) {
                throw HttpException::conflict('error.stale');
            }
            foreach ($ids as $rid) {
                DB::table('issue_recipients')->insert(array('issue_id' => (int) $i['id'], 'user_id' => $rid));
            }
        });
        Notify::send($ids, 'issue_sent_' . $kind, array('name' => $req->user['name'], 'title' => (string) $i['title'], 'due' => $due === null ? '' : substr($due, 0, 16)),
            '/affairs/issues?id=' . (int) $i['id'], 'issue', (int) $i['id'], $req->userId(), $kind === 'order' ? 'warn' : 'info');
        Audit::op($req->user, 'issue', 'issue_sent', 'issue', (int) $i['id'], (string) $i['title'], array('kind' => $kind, 'recipients' => count($ids), 'due' => $due), $req->ip());
        return array('id' => (int) $i['id'], 'kind' => $kind, 'n' => count($ids));
    }

    // ---------- recipients ----------

    private static function asRecipient(Request $req, $id)
    {
        $i = self::load($id);
        $r = self::recipientRow((int) $i['id'], $req->userId());
        if (!$r || (string) $i['status'] === 'draft') {
            Audit::denied($req, 'issue', array('id' => (int) $id));
            throw HttpException::notFound();
        }
        return array($i, $r);
    }

    /** Opening an item marks it read (and the bell messages about it); a reported item tells its writer. */
    public static function read(Request $req, $id)
    {
        list($i, $r) = self::asRecipient($req, $id);
        if ($r['read_at'] === null && DB::table('issue_recipients')->where('id', (int) $r['id'])->whereNull('read_at')->update(array('read_at' => now())) > 0
            && (string) $i['direction'] === 'up' && (string) $i['status'] === 'active') {
            Notify::send(array((int) $i['sender_id']), 'issue_up_read', array('name' => $req->user['name'], 'title' => (string) $i['title']),
                '/affairs/issues?id=' . (int) $i['id'], 'issue', (int) $i['id'], $req->userId());
        }
        Notify::markRead($req->userId(), 'issue', (int) $i['id']);
        return array('ok' => true);
    }

    /** Down: "complete and reply" (required text, optional files). Up: the superior's comment (批示), once. */
    public static function reply(Request $req, $id, array $in)
    {
        list($i, $r) = self::asRecipient($req, $id);
        $up = (string) $i['direction'] === 'up';
        if ((string) $i['status'] !== 'active') {
            throw HttpException::conflict('issue.err.withdrawn');
        }
        if (!$up && (int) $i['need_reply'] !== 1) {
            throw HttpException::conflict('issue.err.no_reply_needed');
        }
        if ($r['done_at'] !== null) {
            throw HttpException::conflict('issue.err.already_done');
        }
        $v = Validator::check($in, array('reply' => 'required|string|max:2000'), array('reply' => $up ? 'issue.field.comment' : 'issue.field.reply'));
        $list = isset($req->files['file']) ? $req->files['file'] : array();
        foreach ($list as $up1) {
            Files::check($up1);
        }
        if (DB::table('issue_recipients')->where('id', (int) $r['id'])->whereNull('done_at')->update(array('done_at' => now(), 'reply' => (string) $v['reply'],
            'read_at' => $r['read_at'] === null ? now() : $r['read_at'])) === 0) {
            throw HttpException::conflict('issue.err.already_done');
        }
        if ($list) {
            $folders = array(Files::folder('file.folder.issues'), self::nameOf((int) $i['sender_id']), (string) $i['title'], (string) $req->user['name']);
            foreach ($list as $up1) {
                Files::store($req, $up1, 'issue_reply', (int) $r['id'], 'reply', $folders, $req->user['person_id']);
            }
        }
        $late = !$up && $i['due_at'] !== null && now() > (string) $i['due_at'];
        Notify::markRead($req->userId(), 'issue', (int) $i['id']);
        Notify::send(array((int) $i['sender_id']), $up ? 'issue_up_replied' : ($late ? 'issue_done_late' : 'issue_done'), array('name' => $req->user['name'], 'title' => (string) $i['title']),
            '/affairs/issues?id=' . (int) $i['id'], 'issue', (int) $i['id'], $req->userId());
        Audit::op($req->user, 'issue', 'issue_replied', 'issue', (int) $i['id'], (string) $i['title'], array('late' => $late), $req->ip());
        return array('ok' => true, 'late' => $late);
    }

    /** 转发给下属: a received item (text and documents) into a new draft of mine; an unsent one is reused. */
    public static function forward(Request $req, $id)
    {
        list($i, $r) = self::asRecipient($req, $id);
        if ((string) $i['status'] !== 'active' || (string) $i['direction'] !== 'down') {
            throw HttpException::conflict('issue.err.withdrawn');
        }
        if (!Permission::can($req->user, 'issue.send')) {
            throw HttpException::forbidden();
        }
        $uid = $req->userId();
        $old = (int) DB::value("SELECT id FROM issues WHERE source_id = ? AND sender_id = ? AND status = 'draft' ORDER BY id DESC LIMIT 1", array((int) $i['id'], $uid));
        if ($old) {
            return array('id' => $old);
        }
        $due = $i['due_at'] !== null && (string) $i['due_at'] > now() ? (string) $i['due_at'] : null;
        $nid = DB::transaction(function () use ($req, $i, $uid, $due) {
            $nid = self::newDraft($req, (string) $i['title'], $i['body'], null, array('source_id' => (int) $i['id'], 'need_reply' => (int) $i['need_reply'], 'due_at' => $due));
            self::copyFiles((int) $i['id'], $nid, $uid);
            return $nid;
        });
        Audit::op($req->user, 'issue', 'issue_created', 'issue', $nid, (string) $i['title'], array('forward_of' => (int) $i['id']), $req->ip());
        return array('id' => $nid);
    }

    // ---------- the writer after sending ----------

    private static function sent(Request $req, $id)
    {
        $i = self::own($req, $id);
        if ((string) $i['status'] !== 'active') {
            throw HttpException::conflict((string) $i['status'] === 'draft' ? 'issue.err.not_sent' : 'issue.err.withdrawn');
        }
        return $i;
    }

    /** Remind people who have not read (read only) or finished (complete and reply); once an hour per person. */
    public static function nudge(Request $req, $id)
    {
        $i = self::sent($req, $id);
        if ((string) $i['direction'] !== 'down') {
            throw HttpException::conflict('issue.err.nothing_to_nudge');
        }
        $order = (int) $i['need_reply'] === 1;
        $rows = DB::table('issue_recipients')->where('issue_id', (int) $i['id'])->whereNull('done_at')->get();
        $limit = date('Y-m-d H:i:s', time() - 3600);
        $to = array();
        $wait = 0;
        foreach ($rows as $r) {
            if (!$order && $r['read_at'] !== null) {
                continue;
            }
            if ($r['nudged_at'] !== null && (string) $r['nudged_at'] > $limit) {
                $wait++;
                continue;
            }
            $to[] = $r;
        }
        if (!$to) {
            throw HttpException::conflict($wait ? 'issue.err.nudge_wait' : 'issue.err.nothing_to_nudge');
        }
        $ids = array();
        foreach ($to as $r) {
            DB::table('issue_recipients')->where('id', (int) $r['id'])->increment('nudge_count', 1, array('nudged_at' => now()));
            $ids[] = (int) $r['user_id'];
        }
        Notify::send($ids, 'issue_nudge', array('name' => $req->user['name'], 'title' => (string) $i['title'], 'due' => self::due($i)),
            '/affairs/issues?id=' . (int) $i['id'], 'issue', (int) $i['id'], $req->userId(), 'warn');
        Audit::op($req->user, 'issue', 'issue_nudged', 'issue', (int) $i['id'], (string) $i['title'], array('people' => count($ids)), $req->ip());
        return array('nudged' => count($ids), 'skipped' => $wait);
    }

    /**
     * Withdraw. Nobody has opened it yet: back to a draft (the messages are taken back) to change and send again.
     * Someone has: it becomes "withdrawn", stays as a record, and those who still had something to do are told.
     */
    public static function withdraw(Request $req, $id)
    {
        $i = self::sent($req, $id);
        $rows = DB::table('issue_recipients')->where('issue_id', (int) $i['id'])->get();
        $opened = false;
        foreach ($rows as $r) {
            if ($r['read_at'] !== null) {
                $opened = true;
            }
        }
        if (!$opened) {
            DB::transaction(function () use ($i) {
                DB::table('issue_recipients')->where('issue_id', (int) $i['id'])->delete();
                DB::table('issues')->where('id', (int) $i['id'])->increment('version', 1, array('status' => 'draft', 'direction' => null, 'sent_at' => null,
                    'overdue_told' => 0, 'updated_at' => now()));
            });
            Notify::retract('issue', (int) $i['id'], self::TO_RECIPIENT);
            Audit::op($req->user, 'issue', 'issue_withdrawn', 'issue', (int) $i['id'], (string) $i['title'], array('draft' => true), $req->ip());
            return array('ok' => true, 'draft' => true);
        }
        DB::table('issues')->where('id', (int) $i['id'])->where('status', 'active')->increment('version', 1, array('status' => 'withdrawn', 'withdrawn_at' => now(), 'updated_at' => now()));
        $open = array();
        foreach ($rows as $r) {
            if ($r['done_at'] === null && ((int) $i['need_reply'] === 1 || $r['read_at'] === null)) {
                $open[] = (int) $r['user_id'];
            }
        }
        Notify::send($open, 'issue_withdrawn', array('name' => $req->user['name'], 'title' => (string) $i['title']), '/affairs/issues?id=' . (int) $i['id'], 'issue', (int) $i['id'], $req->userId());
        Audit::op($req->user, 'issue', 'issue_withdrawn', 'issue', (int) $i['id'], (string) $i['title'], null, $req->ip());
        return array('ok' => true, 'draft' => false);
    }

    /** Copy a sent item into a new draft (text, plan and documents), to change and send again. */
    public static function copy(Request $req, $id)
    {
        $i = self::own($req, $id);
        $uid = $req->userId();
        $nid = DB::transaction(function () use ($req, $i, $uid) {
            $nid = self::newDraft($req, (string) $i['title'], $i['body'], $i['plan_id'] === null ? null : (int) $i['plan_id']);
            self::copyFiles((int) $i['id'], $nid, $uid);
            return $nid;
        });
        Audit::op($req->user, 'issue', 'issue_created', 'issue', $nid, (string) $i['title'], array('copy_of' => (int) $i['id']), $req->ip());
        return array('id' => $nid);
    }

    /**
     * Attachments: documents → the writer, and the recipients once sent; reply files → the writer and the
     * uploader. Files are added and removed on the item itself (drafts only), never through the file routes.
     */
    public static function fileAccess(Request $req, $bizType, $bizId, $write)
    {
        if ($write) {
            throw HttpException::forbidden();
        }
        $uid = $req->userId();
        if ($bizType === 'issue') {
            $i = DB::table('issues')->find((int) $bizId);
            if ($i && ((int) $i['sender_id'] === $uid || ((string) $i['status'] !== 'draft' && self::recipientRow((int) $i['id'], $uid)))) {
                return;
            }
        } else {
            $r = DB::table('issue_recipients')->find((int) $bizId);
            $i = $r ? DB::table('issues')->find((int) $r['issue_id']) : null;
            if ($r && $i && ((int) $r['user_id'] === $uid || (int) $i['sender_id'] === $uid)) {
                return;
            }
        }
        Audit::denied($req, $bizType, array('id' => (int) $bizId));
        throw HttpException::notFound();
    }
}
