<?php
namespace Omps\Modules\Affairs\Services;

use Omps\Core\HttpException;
use Omps\Core\Request;
use Omps\Core\ValidationException;
use Omps\Database\DB;
use Omps\Engines\WorkCalendar;

/**
 * 待办与通知 (design §13.1, v0.53): the bell, the to-dos with the messages that belong to them, the notices,
 * and personal reminder preferences.
 *  - A message belongs to a to-do when it points at the same record (biz type and id): the to-do row shows
 *    how often it was reminded and the latest reminder, and the message is not counted as an unread notice.
 *  - Messages that asked for something (ACTION) leave with their to-do: once it is handled, by me or by
 *    someone else, they are marked read. Everything else is a notice (a result, for information).
 *  - One number everywhere (menu, bell, page title): to-dos + unread notices.
 * Every page asks /api/v1/me/pulse every 60 seconds (plain AJAX): the counts, the newest unread message
 * (for the 5-second pop-up) and items due within 24 hours (yellow bar).
 */
class NotificationService
{
    const PREFS = array('quiet_on' => '0', 'quiet_from' => '12:00', 'quiet_to' => '13:30', 'popup' => '1');
    /** Messages that ask the recipient to do something; they are shown with the to-do and leave with it. */
    const ACTION = array('issue_sent_tip', 'issue_sent_doc', 'issue_sent_order', 'issue_reported', 'issue_nudge', 'remind_issue_unread', 'remind_issue_due',
        'remind_issue_overdue', 'remind_issue_interval', 'perf_submitted', 'remind_review', 'perf_returned', 'remind_perf_daily', 'remind_perf_period',
        'change_submitted', 'remind_change', 'leave_applied', 'staff_moved_out', 'device_fault_reported', 'device_fault_assigned', 'device_anomaly');
    /** Of those, the reminders and nudges counted on the to-do row ("已提醒 n 次"). */
    const REMINDERS = array('issue_nudge', 'remind_issue_unread', 'remind_issue_due', 'remind_issue_overdue', 'remind_issue_interval', 'remind_review',
        'remind_perf_daily', 'remind_perf_period', 'remind_change');

    public static function present(array $n)
    {
        $p = $n['params'] === null ? array() : json_decode((string) $n['params'], true);
        return array('id' => (int) $n['id'], 'type' => (string) $n['type'], 'level' => (string) $n['level'], 'params' => is_array($p) ? $p : array(),
            'link' => str_or_empty($n['link']), 'read' => $n['read_at'] !== null, 'at' => (string) $n['created_at']);
    }

    private static function key($type, $id)
    {
        return $type . '#' . (int) $id;
    }

    /**
     * To-dos with their messages, and the counts: todo, notify (unread notices), issues (work items to handle).
     * Also returns keys (records of the to-dos), used to tell notices from to-do messages.
     */
    public static function inbox(array $user)
    {
        $todo = TodoService::build($user);
        $uid = (int) $user['id'];
        $keys = array();
        foreach ($todo['rows'] as $r) {
            if (!empty($r['biz'])) {
                $keys[self::key($r['biz'][0], $r['biz'][1])] = true;
            }
        }
        // messages that asked for something whose to-do is gone (handled) are read now
        $stale = array();
        foreach (DB::table('notifications')->where('user_id', $uid)->whereNull('read_at')->whereIn('type', self::ACTION)->select(array('id', 'biz_type', 'biz_id'))->get() as $n) {
            if (!isset($keys[self::key($n['biz_type'], $n['biz_id'])])) {
                $stale[] = (int) $n['id'];
            }
        }
        if ($stale) {
            DB::table('notifications')->whereIn('id', $stale)->whereNull('read_at')->update(array('read_at' => now()));
        }
        // reminders and nudges about each to-do: how many, and the latest
        $trail = array();
        if ($keys) {
            foreach (DB::table('notifications')->where('user_id', $uid)->whereIn('type', self::REMINDERS)->orderBy('id', 'DESC')->limit(1000)
                ->select(array('id', 'type', 'params', 'created_at', 'biz_type', 'biz_id'))->get() as $n) {
                $k = self::key($n['biz_type'], $n['biz_id']);
                if (!isset($keys[$k])) {
                    continue;
                }
                if (!isset($trail[$k])) {
                    $p = $n['params'] === null ? array() : json_decode((string) $n['params'], true);
                    $trail[$k] = array('n' => 0, 'latest' => array('type' => (string) $n['type'], 'params' => is_array($p) ? $p : array(), 'at' => (string) $n['created_at']));
                }
                $trail[$k]['n']++;
            }
        }
        foreach ($todo['rows'] as &$r) {
            $k = empty($r['biz']) ? '' : self::key($r['biz'][0], $r['biz'][1]);
            $r['reminded'] = isset($trail[$k]) ? $trail[$k]['n'] : 0;
            $r['latest'] = isset($trail[$k]) ? $trail[$k]['latest'] : null;
            unset($r['biz']);
        }
        unset($r);
        $counts = $todo['counts'];
        $counts['notify'] = self::noticeCount($uid, $keys);
        return array('rows' => $todo['rows'], 'urgent' => $todo['urgent'], 'counts' => $counts, 'keys' => $keys);
    }

    /** Unread messages that are not about one of my to-dos. */
    private static function noticeCount($uid, array $keys)
    {
        $n = 0;
        foreach (DB::select('SELECT biz_type, biz_id, COUNT(*) AS c FROM notifications WHERE user_id = ? AND read_at IS NULL GROUP BY biz_type, biz_id', array((int) $uid)) as $g) {
            if ($g['biz_type'] === null || !isset($keys[self::key($g['biz_type'], $g['biz_id'])])) {
                $n += (int) $g['c'];
            }
        }
        return $n;
    }

    /** Restrict a notifications query to notices: not about one of the to-dos (keys). */
    private static function onlyNotices($q, array $keys)
    {
        if (!$keys) {
            return $q;
        }
        $sql = array();
        $args = array();
        foreach (array_keys($keys) as $k) {
            list($type, $id) = explode('#', $k, 2);
            $sql[] = '(biz_type = ? AND biz_id = ?)';
            $args[] = $type;
            $args[] = (int) $id;
        }
        return $q->whereRaw('biz_type IS NULL OR NOT (' . implode(' OR ', $sql) . ')', $args);
    }

    /** The newest unread notices (bell, workbench). */
    public static function newNotices($uid, array $keys, $limit)
    {
        $q = DB::table('notifications')->where('user_id', (int) $uid)->whereNull('read_at');
        return array_map(array(__CLASS__, 'present'), self::onlyNotices($q, $keys)->orderBy('id', 'DESC')->limit((int) $limit)->get());
    }

    public static function pulse(Request $req)
    {
        try {
            Scheduler::maybeRun();
        } catch (\Exception $e) {
            \Omps\Core\Logger::error('scheduler: ' . $e->getMessage());
        }
        $uid = $req->userId();
        $box = self::inbox($req->user);
        $latest = DB::table('notifications')->where('user_id', $uid)->whereNull('read_at')->orderBy('id', 'DESC')->first();
        $counts = $box['counts'];
        return array('unread' => $counts['notify'], 'attention' => $counts['todo'] + $counts['notify'], 'counts' => $counts,
            'latest' => $latest ? self::present($latest) : null, 'urgent' => $box['urgent'], 'popup' => self::prefs($uid)['popup'] === '1');
    }

    /** 待处理: the to-dos with their reminders. */
    public static function todo(Request $req)
    {
        $box = self::inbox($req->user);
        return array('rows' => $box['rows'], 'counts' => $box['counts']);
    }

    /** The bell: the most urgent to-dos first, then the newest unread notices. */
    public static function bell(Request $req)
    {
        $box = self::inbox($req->user);
        return array('todo' => array_slice($box['rows'], 0, 3), 'counts' => $box['counts'], 'notices' => self::newNotices($req->userId(), $box['keys'], 5));
    }

    /**
     * 通知: tab unread = unread notices only; tab all = every message, with those about a current to-do
     * marked (folded). $f = list filters: period on the time the message was sent; the keyword is looked for
     * in the message's values (names, titles…), which is what the text shows besides the fixed wording.
     */
    public static function index(Request $req, $tab, array $f, $page, $size)
    {
        $box = self::inbox($req->user);
        $q = DB::table('notifications')->where('user_id', $req->userId());
        if ($tab === 'unread') {
            self::onlyNotices($q->whereNull('read_at'), $box['keys']);
        }
        $q->whereFilters($f, 'created_at', array('text' => 'params'));
        $res = $q->orderBy('id', 'DESC')->paginate($page, $size);
        $rows = array();
        foreach ($res['rows'] as $n) {
            $x = self::present($n);
            $x['folded'] = $n['biz_type'] !== null && isset($box['keys'][self::key($n['biz_type'], $n['biz_id'])]);
            $rows[] = $x;
        }
        $res['rows'] = $rows;
        $res['unread'] = $box['counts']['notify'];
        $res['todo'] = $box['counts']['todo'];
        return $res;
    }

    public static function readOne(Request $req, $id)
    {
        $n = DB::table('notifications')->where('id', (int) $id)->where('user_id', $req->userId())->first();
        if (!$n) {
            throw HttpException::notFound();
        }
        if ($n['read_at'] === null) {
            DB::table('notifications')->where('id', (int) $id)->update(array('read_at' => now()));
        }
        return array('link' => str_or_empty($n['link']));
    }

    public static function readAll(Request $req)
    {
        $n = DB::table('notifications')->where('user_id', $req->userId())->whereNull('read_at')->update(array('read_at' => now()));
        return array('marked' => (int) $n, 'unread' => 0);
    }

    // ---------- personal preferences ----------

    public static function prefs($userId)
    {
        $out = self::PREFS;
        foreach (DB::table('user_prefs')->where('user_id', (int) $userId)->get() as $p) {
            if (array_key_exists((string) $p['pkey'], $out)) {
                $out[(string) $p['pkey']] = (string) $p['pvalue'];
            }
        }
        return $out;
    }

    public static function savePrefs(Request $req, array $in)
    {
        $cur = self::prefs($req->userId());
        $new = array(
            'quiet_on' => !empty($in['quiet_on']) ? '1' : '0',
            'quiet_from' => isset($in['quiet_from']) ? trim((string) $in['quiet_from']) : $cur['quiet_from'],
            'quiet_to' => isset($in['quiet_to']) ? trim((string) $in['quiet_to']) : $cur['quiet_to'],
            'popup' => !isset($in['popup']) || !empty($in['popup']) ? '1' : '0',
        );
        foreach (array('quiet_from', 'quiet_to') as $k) {
            if (!WorkCalendar::validTime($new[$k])) {
                throw ValidationException::field($k, 'pref.err.time');
            }
        }
        if ($new['quiet_on'] === '1' && $new['quiet_from'] === $new['quiet_to']) {
            throw ValidationException::field('quiet_to', 'pref.err.same');
        }
        $uid = $req->userId();
        DB::transaction(function () use ($new, $uid) {
            foreach ($new as $k => $v) {
                DB::table('user_prefs')->where('user_id', $uid)->where('pkey', $k)->delete();
                DB::table('user_prefs')->insert(array('user_id' => $uid, 'pkey' => $k, 'pvalue' => $v));
            }
        });
        return $new;
    }
}
