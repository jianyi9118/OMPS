/*
 * 计划与业绩 → 工作报告 (design §9.7, v0.59): daily to annual reports, 综合报告 and the report list.
 * A daily (… annual) report lists the tasks assigned to me in the period; each line becomes my result on the
 * task's report sub-plan for that period (made by the server on first save). The % of a line is the task's
 * completion. 综合报告 (reports.js) compiles approved results into an editable report; 生成报告 stores it.
 * The report list holds both: the daily to annual reports of me and my people, and my 综合报告.
 */
(function () {
  "use strict";
  var O = window.OMPS, t = O.t;
  var view = document.getElementById("view");
  var CYCLES = ["day", "week", "month", "quarter", "annual"];
  var BELOW = { week: "day", month: "week", quarter: "month", annual: "quarter" };
  var DOCS = O.has("report.view");
  var TABS = CYCLES.concat(DOCS ? ["gen", "list"] : ["list"]);
  var qt = O.qs("tab") || O.qs("cycle");
  var st = O.keep("workreport", { tab: "day", hc: "", person: 0, gaps: false, page: 1 }, { tab: O.qs("tab") ? "tab" : "cycle" });
  if (TABS.indexOf(qt) >= 0) st.tab = qt;
  if (TABS.indexOf(st.tab) < 0) st.tab = st.tab === "history" ? "list" : "day";
  var date = /^\d{4}-\d{2}-\d{2}$/.test(O.qs("date") || "") ? O.qs("date") : "";
  var openId = +O.qs("report") || 0; // a stored 综合报告 to open (old /reports?id= links)
  var form = null, dirty = false, ed = null;

  /* ---------- dates and period names ---------- */
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function ymd(x) { return x.getFullYear() + "-" + pad(x.getMonth() + 1) + "-" + pad(x.getDate()); }
  function dt(s) { return new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)); }
  function isoWeek(s) {
    var x = dt(s), u = new Date(Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()));
    u.setUTCDate(u.getUTCDate() + 4 - (u.getUTCDay() || 7));
    return Math.ceil(((u - new Date(Date.UTC(u.getUTCFullYear(), 0, 1))) / 86400000 + 1) / 7);
  }
  function periodLabel(cycle, start, end) {
    var y = +start.slice(0, 4), m = +start.slice(5, 7);
    if (cycle === "day") return t("wr.period.day", { date: start, wd: t("common.wd" + dt(start).getDay()) });
    if (cycle === "week") return t("wr.period.week", { w: isoWeek(start), s: start.slice(5), e: end.slice(5) });
    if (cycle === "month") return t("wr.period.month", { y: y, m: m });
    if (cycle === "quarter") return t("wr.period.quarter", { y: y, q: Math.ceil(m / 3) });
    return t("wr.period.annual", { y: y });
  }
  /* the period before / after the one starting at start */
  function shift(cycle, start, dir) {
    var x = dt(start);
    if (cycle === "day") x.setDate(x.getDate() + dir);
    else if (cycle === "week") x.setDate(x.getDate() + 7 * dir);
    else if (cycle === "month") x = new Date(x.getFullYear(), x.getMonth() + dir, 1);
    else if (cycle === "quarter") x = new Date(x.getFullYear(), x.getMonth() + 3 * dir, 1);
    else x = new Date(x.getFullYear() + dir, 0, 1);
    return ymd(x);
  }

  /* ---------- frame: sub-pages on one row, the date switch at its right end ---------- */
  function frame() {
    view.innerHTML = '<div class="subnav" id="wr_tabs" style="border:1px solid var(--line);border-radius:4px;margin-bottom:12px"></div><div id="wr_body"></div>';
    document.getElementById("wr_tabs").addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("button") : null;
      if (!b) return;
      if (b.hasAttribute("data-tab")) leave(function () { st.tab = b.getAttribute("data-tab"); route(); });
      if (b.hasAttribute("data-go")) leave(function () {
        var g = b.getAttribute("data-go");
        date = g === "now" ? "" : shift(st.tab, form.start, g === "next" ? 1 : -1);
        load();
      });
    });
    route();
  }
  function tabsHtml(nav) {
    return TABS.map(function (c) {
      return '<button type="button" data-tab="' + c + '" class="' + (st.tab === c ? "on" : "") + '">' + O.esc(t(CYCLES.indexOf(c) >= 0 ? "wr.cycle." + c : "wr.tab." + c)) + "</button>";
    }).join("") + (nav ? '<span class="sn-act wr-nav">' + nav + "</span>" : "");
  }
  function body() { return document.getElementById("wr_body"); }
  function route() {
    dirty = false;
    ed = null;
    if (st.tab === "list") { document.getElementById("wr_tabs").innerHTML = tabsHtml(""); history(); }
    else if (st.tab === "gen") { document.getElementById("wr_tabs").innerHTML = tabsHtml(""); ed = O.reports.editor(body(), { onSaved: openDoc }); }
    else load();
  }
  /* a stored 综合报告: its paper, versions, print, download (shown under 报告列表) */
  function openDoc(id) {
    ed = null;
    st.tab = "list";
    document.getElementById("wr_tabs").innerHTML = tabsHtml("");
    O.reports.preview(body(), id, { back: route, edit: editDoc });
  }
  function editDoc(d) {
    ed = O.reports.editor(body(), { report: d, onSaved: openDoc, onCancel: function () { openDoc(d.id); } });
  }
  /* leaving a report with unsaved lines asks first */
  function leave(go) {
    if (!dirty && !(ed && ed.dirty())) { go(); return; }
    O.confirm({ title: t("wr.discard_title"), msg: t("wr.discard"), ok: t("wr.discard_ok"), danger: true }).then(function (ok) { if (ok) go(); });
  }

  /* ---------- writing ---------- */
  function load() {
    O.api("GET", "/api/v1/work-reports/form", null, { cycle: st.tab, date: date }).then(function (f) {
      form = f;
      dirty = false;
      var now = f.start <= f.today && f.today <= f.end;
      document.getElementById("wr_tabs").innerHTML = tabsHtml(
        '<button type="button" class="btn sm" data-go="prev" title="' + O.esc(t("wr.prev")) + '" aria-label="' + O.esc(t("wr.prev")) + '">‹</button>' +
        "<b>" + O.esc(periodLabel(f.cycle, f.start, f.end)) + "</b>" + (f.workday ? "" : " " + O.pill(t("wr.rest_day"), "warn")) +
        '<button type="button" class="btn sm" data-go="next" title="' + O.esc(t("wr.next")) + '" aria-label="' + O.esc(t("wr.next")) + '">›</button>' +
        (now ? "" : '<button type="button" class="btn sm" data-go="now">' + O.esc(t("wr.now." + f.cycle)) + "</button>"));
      drawForm();
    }, O.failed);
  }

  function rowHtml(r, i) {
    var res = r.result, locked = res && !res.editable;
    var head = '<div class="wr-task"><b>' + O.esc(r.task.title) + "</b>" + (r.path.length ? '<small>' + O.esc(r.path.join(" › ")) + "</small>" : "") +
      "<small>" + O.plan.levelPill(r.task.level) + ' <span class="mono">' + O.esc(O.plan.label(r.task)) + "</span></small></div>";
    var state = res ? '<div class="wr-st">' + O.perf.statusPill(res.status) + (res.status === "returned" && res.comment ? ' <span class="em">' + O.esc(t("perf.reason")) + O.esc(t("common.colon")) + O.esc(res.comment) + "</span>" : "") +
      (locked ? ' <button type="button" class="btn link" data-withdraw="' + res.id + '">' + O.esc(t("wr.withdraw")) + "</button>" : "") + "</div>" : "";
    var quote = !locked && r.quote.length ? '<button type="button" class="btn link" data-quote="' + i + '">' + O.esc(t("wr.quote." + form.cycle)) + "</button>" : "";
    return '<div class="wr-row" data-i="' + i + '">' + head +
      '<div class="wr-text"><textarea rows="3" maxlength="5000" data-done="' + i + '" placeholder="' + O.esc(t("wr.ph.done")) + '"' + (locked ? " disabled" : "") + ">" + O.esc(res ? res.done : "") + "</textarea>" +
      '<span class="em" id="wr_e_' + r.task.id + '"></span>' + state + quote + "</div>" +
      '<div class="wr-pct"><label for="wr_p_' + i + '">' + O.esc(t("wr.task_pct")) + '</label><span><input type="text" inputmode="decimal" maxlength="6" id="wr_p_' + i + '" data-pct="' + i + '" value="' +
      O.esc(r.progress === null ? "" : String(r.progress)) + '"' + (locked ? " disabled" : "") + '> %</span></div></div>';
  }

  function drawForm() {
    var body = document.getElementById("wr_body"), f = form;
    if (!f.person) { body.innerHTML = '<div class="card"><div class="card-b muted">' + O.esc(t("wr.no_person")) + "</div></div>"; return; }
    var rows = f.rows.length ? f.rows.map(rowHtml).join("") : '<div class="wr-row wr-none muted">' + O.esc(t("wr.no_tasks")) + "</div>";
    body.innerHTML = '<div class="card wr-form">' + rows +
      '<div class="wr-row"><div class="wr-task"><b>' + O.esc(t("wr.other")) + "</b><small>" + O.esc(t("wr.other_sub")) + "</small></div>" +
      '<div class="wr-text"><textarea rows="2" maxlength="5000" id="wr_other" placeholder="' + O.esc(t("wr.ph.other")) + '">' + O.esc(f.other) + "</textarea></div><div></div></div>" +
      '<div class="wr-foot"><span class="muted" id="wr_count"></span><span class="sp"></span>' +
      '<button type="button" class="btn" id="wr_draft">' + O.esc(t("wr.save_draft")) + '</button><button type="button" class="btn pri" id="wr_submit">' + O.esc(t("wr.submit")) + "</button></div></div>";
    count();
    var card = body.querySelector(".wr-form");
    card.addEventListener("input", function () { dirty = true; count(); });
    card.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("button") : null;
      if (!b) return;
      if (b.id === "wr_draft") send(false, b);
      if (b.id === "wr_submit") send(true, b);
      if (b.hasAttribute("data-quote")) {
        var i = +b.getAttribute("data-quote"), ta = card.querySelector('[data-done="' + i + '"]');
        var text = form.rows[i].quote.map(function (q) { return "[" + O.plan.label(q.plan) + "] " + q.done.replace(/\s+$/, ""); }).join("\n");
        ta.value = (ta.value.replace(/\s+$/, "") ? ta.value.replace(/\s+$/, "") + "\n" : "") + text;
        dirty = true;
        count();
      }
      if (b.hasAttribute("data-withdraw")) {
        O.api("POST", "/api/v1/perf/reports/" + b.getAttribute("data-withdraw") + "/withdraw", {}).then(function () { O.status(t("perf.withdrawn")); load(); }, O.failed);
      }
    });
  }

  function count() {
    var el = document.getElementById("wr_count");
    if (!el || !form.rows.length) { if (el) el.textContent = ""; return; }
    var n = 0;
    Array.prototype.forEach.call(view.querySelectorAll("[data-done]"), function (ta) { if (ta.value.trim()) n++; });
    el.textContent = t("wr.written", { n: n, m: form.rows.length });
  }

  function send(submit, btn) {
    var rows = [];
    form.rows.forEach(function (r, i) {
      var ta = view.querySelector('[data-done="' + i + '"]');
      if (!ta || ta.disabled) return;
      rows.push({ plan_id: r.task.id, done: ta.value, progress: view.querySelector('[data-pct="' + i + '"]').value.trim(), version: r.result ? r.result.version : null });
    });
    Array.prototype.forEach.call(view.querySelectorAll(".wr-text .em"), function (x) { x.textContent = ""; });
    var bs = view.querySelectorAll(".wr-foot button");
    Array.prototype.forEach.call(bs, function (x) { x.disabled = true; });
    O.api("PUT", "/api/v1/work-reports", { cycle: form.cycle, date: form.start, submit: submit, rows: rows, other: document.getElementById("wr_other").value }).then(function (res) {
      dirty = false;
      O.status(t(!submit ? "wr.saved_draft" : res.auto ? "wr.submitted_auto" : "wr.submitted_review"));
      load();
    }, function (err) {
      Array.prototype.forEach.call(bs, function (x) { x.disabled = false; });
      if (err && err.fields) {
        Object.keys(err.fields).forEach(function (k) {
          var m = /^row\.(\d+)\.(\w+)$/.exec(k), el = m ? document.getElementById("wr_e_" + m[1]) : null;
          if (el) el.textContent = (el.textContent ? el.textContent + " " : "") + err.fields[k];
        });
        O.status(err.message, "err");
        return;
      }
      O.failed(err);
    });
  }

  /* ---------- history: my reports and those of the people I review ---------- */
  function history() {
    var body = document.getElementById("wr_body");
    body.innerHTML = '<div class="bar" id="wh_bar"><span class="chips" id="wh_kinds"></span><select id="wh_person" aria-label="' + O.esc(t("wr.h.person")) + '"></select>' +
      '<button type="button" class="chip' + (st.gaps ? " on" : "") + '" id="wh_gaps" aria-pressed="' + !!st.gaps + '">' + O.esc(t("wr.h.gaps")) + "</button>" +
      (DOCS ? '<span class="sp"></span><button type="button" class="btn" id="wh_new">' + O.icon("plus", 14) + " " + O.esc(t("report.new_manual")) + "</button>" : "") + "</div>" +
      '<div class="card" id="wh_card"></div>';
    var bar = document.getElementById("wh_bar");
    bar.insertBefore(O.filters({ state: st, onChange: loadHistory, period: t("wr.col.period"), placeholder: t("wr.h.search") }), bar.firstChild);
    document.getElementById("wh_kinds").innerHTML = [""].concat(CYCLES, DOCS ? ["doc"] : []).map(function (c) {
      return '<button type="button" class="chip' + (st.hc === c ? " on" : "") + '" data-hc="' + c + '">' + O.esc(t(c === "doc" ? "wr.tab.gen" : c ? "wr.cycle." + c : "wr.h.all")) + "</button>";
    }).join("");
    if (DOCS) document.getElementById("wh_new").addEventListener("click", function () { O.reports.manualForm(openDoc); });
    bar.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("[data-hc]") : null;
      if (!b) return;
      st.hc = b.getAttribute("data-hc");
      st.page = 1;
      Array.prototype.forEach.call(bar.querySelectorAll("[data-hc]"), function (x) { x.classList.toggle("on", x === b); });
      loadHistory();
    });
    document.getElementById("wh_person").addEventListener("change", function (e) { st.person = +e.target.value; st.page = 1; loadHistory(); });
    document.getElementById("wh_gaps").addEventListener("click", function (e) {
      st.gaps = !st.gaps;
      e.currentTarget.classList.toggle("on", st.gaps);
      e.currentTarget.setAttribute("aria-pressed", String(st.gaps));
      st.page = 1;
      loadHistory();
    });
    loadHistory();
  }

  function stateHtml(r) {
    if (r.missing) return O.pill(t("wr.st.missing"), "warn");
    var out = [];
    [["approved", "ok"], ["submitted", "info"], ["returned", "bad"], ["withdrawn", ""]].forEach(function (x) {
      if (r.counts[x[0]]) out.push(O.pill(t("wr.st." + x[0], { n: r.counts[x[0]] }), x[1]));
    });
    if (!out.length && r.other) out.push(O.pill(t("wr.st.other_only")));
    return out.join(" ");
  }

  function loadHistory() {
    var q = O.filterQuery(st);
    q.cycle = st.hc;
    q.person_id = st.person || "";
    q.gaps = st.gaps ? 1 : "";
    q.page = st.page;
    q.size = O.pageSize();
    O.api("GET", "/api/v1/work-reports", null, q).then(function (res) {
      var sel = document.getElementById("wh_person"), card = document.getElementById("wh_card");
      if (!sel || !card) return;
      sel.innerHTML = '<option value="0">' + O.esc(t("wr.h.all_people")) + "</option>" + res.people.map(function (p) {
        return '<option value="' + p.id + '"' + (p.id === st.person ? " selected" : "") + ">" + O.esc(p.me ? t("wr.h.me", { name: p.name }) : p.name) + "</option>";
      }).join("");
      sel.hidden = res.people.length < 2;
      card.innerHTML = "";
      var doc = function (r) { return r.type === "doc"; };
      card.appendChild(O.table({
        cols: [
          { t: t("wr.col.period"), f: function (r) {
            var label = doc(r) ? (r.start ? r.start + " – " + r.end : "—") : periodLabel(r.cycle, r.start, r.end);
            return '<button type="button" class="lk" data-open="1" style="text-align:left">' + O.esc(label) + "</button>"; } },
          { t: t("wr.col.cycle"), f: function (r) { return O.esc(doc(r) ? t("wr.type." + r.report_kind) : t("wr.cycle." + r.cycle)); } },
          { t: t("wr.col.person"), cls: "wrap", f: function (r) {
            if (doc(r)) return O.esc(r.title);
            return O.esc(r.person) + (r.dept ? '<div class="muted" style="font-size:12px">' + O.esc(r.dept) + "</div>" : ""); } },
          { t: t("wr.col.items"), cls: "num", f: function (r) { return !doc(r) && r.items ? String(r.items) : "—"; } },
          { t: t("wr.col.state"), f: function (r) { return doc(r) ? '<span class="muted">v' + r.version + (r.docs ? " · " + O.esc(t("report.docs", { n: r.docs })) : "") + "</span>" : stateHtml(r); } },
          { t: t("wr.col.at"), f: function (r) { return '<span class="mono">' + O.esc((doc(r) ? r.updated_at.slice(0, 16) : r.submitted_at) || "—") + "</span>"; } }
        ],
        rows: res.rows, empty: t("wr.empty"),
        acts: function (r) {
          if (doc(r)) {
            return [
              { icon: "eye", tip: t("report.preview"), fn: function (x) { openDoc(x.id); } },
              { icon: "upload", tip: t("report.upload"), fn: function (x) { O.reports.uploadDocs(x.id, loadHistory); } },
              { icon: "edit", tip: t("common.edit"), fn: function (x) {
                O.api("GET", "/api/v1/reports/" + x.id).then(function (d) { if (d.kind === "gen") editDoc(d); else O.reports.editManual(d, loadHistory); }, O.failed); } },
              { icon: "trash", tip: t("common.delete"), danger: true, fn: function (x) { O.reports.remove(x, loadHistory); } }
            ];
          }
          return r.missing && !r.items ? [] : [{ icon: "eye", tip: t("wr.view"), fn: openReport }];
        }, slots: 1
      }));
      card.appendChild(O.pager(res, function (p) { st.page = p; loadHistory(); }));
      card.querySelector("tbody").addEventListener("click", function (e) {
        var b = e.target.closest ? e.target.closest("[data-open]") : null;
        if (!b) return;
        var tr = b.closest("tr"), i = Array.prototype.indexOf.call(tr.parentNode.children, tr), r = res.rows[i];
        if (!r) return;
        if (r.type === "doc") openDoc(r.id);
        else if (!(r.missing && !r.items)) openReport(r);
      });
    }, O.failed);
  }

  function para(s) { return O.esc(s || "").replace(/\n/g, "<br>"); }

  function openReport(r) {
    O.api("GET", "/api/v1/work-reports/view", null, { person_id: r.person_id, cycle: r.cycle, date: r.start }).then(function (d) {
      var el = document.createElement("div");
      el.className = "wr-view";
      el.innerHTML = (d.items.length ? d.items.map(function (x) {
        return '<div class="wr-item"><div class="wr-ih"><b>' + O.esc(x.task.title) + "</b>" + O.perf.statusPill(x.status) +
          (x.progress !== null ? '<span class="muted">' + O.esc(t("wr.task_pct")) + " " + O.esc(O.perf.pct(x.progress)) + "</span>" : "") + "</div>" +
          (x.path.length ? '<div class="muted" style="font-size:12.5px">' + O.esc(x.path.join(" › ")) + "</div>" : "") +
          '<div class="wr-it">' + para(x.done) + "</div>" +
          (x.problems ? '<div><span class="muted">' + O.esc(t("perf.label.problems")) + O.esc(t("common.colon")) + "</span>" + para(x.problems) + "</div>" : "") +
          O.perf.filesHtml(x.files, false) +
          (x.status === "returned" && x.comment ? '<div class="em">' + O.esc(t("perf.reason")) + O.esc(t("common.colon")) + O.esc(x.comment) + "</div>" : "") + "</div>";
      }).join("") : '<p class="muted">' + O.esc(t("wr.no_items")) + "</p>") +
        (d.other ? '<div class="wr-item"><div class="wr-ih"><b>' + O.esc(t("wr.other")) + '</b></div><div class="wr-it">' + para(d.other) + "</div></div>" : "");
      var btns = [];
      if (d.own) btns.push({ t: t("wr.edit_mine"), cls: "pri", fn: function () { st.tab = d.cycle; date = d.start; O.closeDrawer(); route(); return false; } });
      btns.push({ t: t("common.close") });
      O.drawer({ title: d.person + " · " + t("wr.cycle." + d.cycle), sub: periodLabel(d.cycle, d.start, d.end) + (d.submitted_at ? " · " + t("wr.submitted_at", { at: d.submitted_at }) : ""),
        width: 720, tabs: [{ t: t("wr.cycle." + d.cycle), el: el }], buttons: btns });
    }, O.failed);
  }

  window.addEventListener("beforeunload", function (e) { if (dirty) { e.preventDefault(); e.returnValue = ""; } });
  O.plan.meta().then(function () {
    if (openId) st.tab = "list";
    frame();
    if (openId) openDoc(openId);
  }, O.failed);
})();
