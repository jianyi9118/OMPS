/* "My tasks" and "Plans & results" pages: one tree, filters, add / edit / delete (phase 3); completion and results (phase 4);
   read by time, project or person (plan views, design §9.4.1, planview.js). The filters sit in one dialog, so the bar stays short. */
(function () {
  "use strict";
  var O = window.OMPS, t = O.t;
  var view = document.getElementById("view");
  var mode = view.getAttribute("data-page") === "tree" ? "tree" : "mine";
  var PER0 = mode === "tree" ? "year" : "month";
  var state = { per: PER0, dept_id: "", person_id: "", kw: "" };
  var closed = {};   // tree: plan id → folded
  var folded = {};   // grouped views: group key → folded
  var META = null;
  var rows = [];
  var pv = null;     // the way of reading: {by, dims, to, root, done}
  var titles = {};   // titles of main plans seen, for the plan picker
  var PERS = ["week", "month", "year", "all"];

  function shell() {
    view.innerHTML = (mode === "mine" ? '<div class="card"><div class="card-b" id="pl_sum" style="display:flex;gap:18px;flex-wrap:wrap;align-items:center"></div></div>' : "") +
      '<div class="bar" id="pl_bar"></div><div class="card" id="pl_card"></div>';
    var bar = document.getElementById("pl_bar");
    bar.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("button") : null;
      if (!b) return;
      var a = b.dataset;
      if (a.by) {
        O.planView.choose(pv, a.by);
        folded = {};
        changed();
        if (a.by === "custom") filters(); // the grouping order is set in the dialog
      }
      else if (a.flt) filters();
      else if (a.fold) fold(a.fold === "open");
      else if (b.id === "pl_add") O.plan.openForm({ top: true, levels: META.topLevels, defaultSelf: mode === "mine", onSaved: load });
    });
    bar.addEventListener("input", O.debounce(function (e) { if (e.target.id === "pl_kw") { state.kw = e.target.value.trim(); load(true); } }, 350));
    drawBar();
  }

  /* the bar: way of reading, the filter button with what is set, search, fold / unfold, new plan */
  function drawBar() {
    var sum = summary(), n = sum.filter(function (x) { return x[1]; }).length;
    var html = '<span class="muted">' + O.esc(t("plan.view.by")) + "</span>" + O.planView.waysHtml(pv, mode === "mine");
    html += '<button type="button" class="btn' + (n ? " pv-on" : "") + '" data-flt="1">' + O.icon("filter", 14) + " " + O.esc(t("plan.flt.btn")) + (n ? ' <b class="pv-n">' + n + "</b>" : "") + "</button>";
    html += '<span class="muted pv-sum" title="' + O.esc(t("plan.flt.tip")) + '">' + O.esc(sum.map(function (x) { return x[0]; }).join(" · ")) + "</span>";
    html += '<input type="search" id="pl_kw" placeholder="' + O.esc(t("plan.search")) + '" value="' + O.esc(state.kw) + '"><span class="sp"></span>';
    html += '<button type="button" class="ib" data-fold="open" title="' + O.esc(t("plan.view.open_all")) + '" aria-label="' + O.esc(t("plan.view.open_all")) + '">' + O.icon("down") + "</button>" +
      '<button type="button" class="ib" data-fold="close" title="' + O.esc(t("plan.view.close_all")) + '" aria-label="' + O.esc(t("plan.view.close_all")) + '">' + O.icon("up") + "</button>";
    if (META.canAddTop) html += '<button type="button" class="btn pri" id="pl_add">' + O.icon("plus", 14) + " " + O.esc(t(mode === "tree" ? "plan.add_main" : "plan.add_new")) + "</button>";
    if (mode === "mine" && O.device) html += '<button type="button" class="btn" data-a="reportFault" title="' + O.esc(t("device.report.hint")) + '">' + O.icon("wrench", 14) + " " + O.esc(t("device.report.title")) + "</button>";
    document.getElementById("pl_bar").innerHTML = html;
  }

  /* what is set, shortest first: [text, differs from the default] */
  function summary() {
    var out = [], grouped = pv.by !== "tree";
    if (pv.root && titles[pv.root]) out.push([titles[pv.root], true]);
    out.push([t("plan.per." + state.per), state.per !== PER0]);
    if (state.dept_id) { var d = META.filterDepts.filter(function (x) { return String(x.id) === String(state.dept_id); })[0]; out.push([d ? d.name : "", true]); }
    if (state.person_id) { var c = META.candidates.filter(function (x) { return String(x.id) === String(state.person_id); })[0]; out.push([c ? c.name : "", true]); }
    // the grouping order of the ready-made ways is shown by the button itself; only a custom order is spelt out
    if (pv.by === "custom") out.push([t("plan.view.order", { order: O.planView.orderText(pv) }), true]);
    if (grouped && pv.dims.indexOf("time") >= 0 && pv.to < 5) out.push([t("plan.flt.to_sum", { level: t("plan.level." + O.planView.DEPTHS[pv.to - 1]) }), true]);
    if (grouped && pv.done) out.push([t("plan.view.hide_done"), true]);
    return out;
  }

  /* the filter dialog: plan, period, department, person, grouping order, time down to, hide finished */
  function filters() {
    var f = { per: state.per, dept_id: state.dept_id, person_id: state.person_id, root: pv.root, to: pv.to, done: pv.done, dims: pv.dims.slice() };
    var grouped = pv.by !== "tree";
    var box = document.createElement("div");
    function opts(list, cur) {
      return '<option value="">' + O.esc(t("plan.flt.all")) + "</option>" + list.map(function (o) {
        return '<option value="' + O.esc(o[0]) + '"' + (String(o[0]) === String(cur) ? " selected" : "") + ">" + O.esc(o[1]) + "</option>"; }).join("");
    }
    function chips(list, cur, attr) {
      return '<div class="chips">' + list.map(function (x) { return '<button type="button" class="chip' + (String(x[0]) === String(cur) ? " on" : "") + '" data-' + attr + '="' + x[0] + '">' + O.esc(x[1]) + "</button>"; }).join("") + "</div>";
    }
    function fld(label, html) { return '<div class="fld"><label>' + O.esc(label) + "</label>" + html + "</div>"; }
    function draw() {
      var rs = roots();
      var html = "";
      if (rs.length) html += fld(t("plan.flt.plan"), '<select id="pf_root">' + opts(rs.map(function (r) { return [r.id, r.title]; }), f.root || "") + "</select>");
      html += fld(t("plan.flt.period"), chips(PERS.map(function (p) { return [p, t("plan.per." + p)]; }), f.per, "per"));
      if (mode === "tree") {
        html += fld(t("plan.flt.dept"), '<select id="pf_dept">' + opts(O.deptOpts(META.filterDepts), f.dept_id) + "</select>");
        html += fld(t("plan.flt.person"), '<select id="pf_person">' + opts(META.candidates.map(function (c) { return [c.id, c.name]; }), f.person_id) + "</select>");
      }
      if (pv.by === "custom") html += fld(t("plan.view.order_label"), '<div id="pf_order"></div>');
      if (grouped && f.dims.indexOf("time") >= 0) html += fld(t("plan.view.to"), chips(O.planView.DEPTHS.map(function (d, i) { return [i + 1, t("plan.level." + d)]; }), f.to, "to"));
      if (grouped) html += fld("", '<label class="pv-chk"><input type="checkbox" id="pf_done"' + (f.done ? " checked" : "") + "> " + O.esc(t("plan.view.hide_done")) + "</label>");
      box.innerHTML = '<div class="pv-dlg">' + html + "</div>";
      var oe = box.querySelector("#pf_order");
      if (oe) O.planView.orderEditor(oe, f, mode === "mine");
    }
    box.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("button") : null;
      if (!b) return;
      if (b.dataset.per) { f.per = b.dataset.per; draw(); }
      else if (b.dataset.to) { f.to = +b.dataset.to; draw(); }
      else if (b.closest("#pf_order")) { setTimeout(draw, 0); } // the order decides whether "time down to" is offered
    });
    box.addEventListener("change", function (e) {
      if (e.target.id === "pf_root") f.root = +e.target.value || 0;
      else if (e.target.id === "pf_dept") f.dept_id = e.target.value;
      else if (e.target.id === "pf_person") f.person_id = e.target.value;
      else if (e.target.id === "pf_done") f.done = e.target.checked;
    });
    draw();
    O.modal({ title: t("plan.flt.title"), width: 560, body: box, buttons: [
      { t: t("plan.flt.reset"), cls: "pv-reset", fn: function () {
        f.per = PER0; f.dept_id = ""; f.person_id = ""; f.root = 0; f.to = 5; f.done = false;
        if (pv.by === "custom") f.dims = ["project", "time"];
        draw();
        return false;
      } },
      { t: t("common.cancel") },
      { t: t("common.ok"), cls: "pri", fn: function () {
        var reload = f.per !== state.per || f.dept_id !== state.dept_id || f.person_id !== state.person_id;
        if (f.root !== pv.root || f.dims.join() !== pv.dims.join()) folded = {};
        state.per = f.per; state.dept_id = f.dept_id; state.person_id = f.person_id;
        pv.root = f.root; pv.to = f.to; pv.done = f.done;
        if (pv.by === "custom") pv.dims = f.dims;
        changed();
        if (reload) load();
      } }
    ] });
  }

  /* the way of reading or a filter changed: remember it, redraw the bar and the list */
  function changed() {
    O.planView.remember(mode, pv);
    drawBar();
    render();
  }

  function fold(open) {
    folded = {};
    if (open) { closed = {}; render(); return; }
    if (pv.by === "tree") rootRows().forEach(function (r) { if (r.depth === minDepth() && r.has_children) closed[r.id] = true; });
    else {
      // inside the main plans: fold their first groups (folding the main plans would leave only their names)
      var list = arranged(), mains = list.some(function (x) { return x.g && x.depth === 0 && x.seg.type === "main"; });
      list.forEach(function (x) { if (x.g && x.depth === (mains ? 1 : 0)) folded[x.key] = true; });
    }
    render();
  }

  /* main plans that hold other plans, for the plan picker */
  function roots() {
    var out = [];
    rows.forEach(function (r) { if (r.depth === 0 && r.has_children) { titles[r.id] = r.title; out.push({ id: r.id, title: r.title }); } });
    if (pv.root && !out.some(function (r) { return r.id === pv.root; })) {
      // the chosen plan has nothing under the current filters: keep it chosen (an empty list says so)
      if (titles[pv.root]) out.push({ id: pv.root, title: titles[pv.root] }); else pv.root = 0;
    }
    return out;
  }

  /* rows under the chosen plan (all rows when none is chosen) */
  function rootRows() {
    if (!pv.root) return rows;
    var inside = {}, out = [];
    inside[pv.root] = true;
    rows.forEach(function (r) { if (r.id === pv.root || (r.parent_id !== null && inside[r.parent_id])) { inside[r.id] = true; out.push(r); } });
    return out;
  }
  function minDepth() { var m = 99; rootRows().forEach(function (r) { if (r.depth < m) m = r.depth; }); return m; }
  function arranged() { return O.planView.arrange(rootRows(), pv, { today: META.today, closed: folded }); }

  function visibleRows() {
    var out = [], hideBelow = null;
    rootRows().forEach(function (r) {
      if (hideBelow !== null) { if (r.depth > hideBelow) return; hideBelow = null; }
      out.push(r);
      if (closed[r.id] && r.has_children) hideBelow = r.depth;
    });
    return out;
  }

  function acts(r) {
    if (!r || r.context) return [];
    return [
      r.caps.write ? { icon: "write", tip: t("perf.write"), pri: true, fn: function (x) { O.perf.write(x.id, load); } }
        : (r.caps.results ? { icon: "eye", tip: t("perf.view"), fn: function (x) { O.perf.view(x.id, load); } } : null),
      r.caps.add.length ? { icon: "plus", tip: t("plan.add_child"), fn: addChild } : null,
      r.caps.edit ? { icon: "edit", tip: t("common.edit"), fn: function (x) { O.api("GET", "/api/v1/plans/" + x.id).then(function (p) { O.plan.openForm({ plan: p, onSaved: load }); }, O.failed); } } : null,
      r.caps.del ? { icon: "trash", tip: t("common.delete"), danger: true, fn: function (x) { O.plan.remove(x, load); } } : null
    ];
  }
  function assignedCell(r) {
    if (mode === "mine") {
      var mineOwn = META.me && r.owner_person_id === META.me;
      var others = r.assignee_names.filter(function (n, i) { return r.assignees[i] !== META.me; });
      return '<span class="muted">' + O.esc(mineOwn ? t("plan.self_made") : (r.owner || "—") + (others.length ? " · " + others.join(t("common.list_sep")) : "")) + "</span>";
    }
    return O.esc(r.assignee_names.join(t("common.list_sep")) || "—");
  }
  function timeCell(r) {
    var late = !r.context && r.status === "active" && r.end < META.today && r.progress < 100;
    return '<span class="mono">' + O.esc(O.plan.label(r)) + "</span>" + (late ? " " + O.pill(t("plan.state.ended"), "warn") : "");
  }
  function titleLink(r, bold) {
    return '<button type="button" class="lk" data-open="' + r.id + '" style="text-align:left' + (bold ? ";font-weight:500" : "") + '">' + O.esc(r.title) + "</button>";
  }
  function legend(card) {
    card.insertAdjacentHTML("beforeend", O.legend([["write", t("perf.write")], ["eye", t("perf.view")], ["plus", t("plan.add_child")], ["edit", t("common.edit")], ["trash", t("common.delete")]]) +
      (mode === "tree" && pv.by === "tree" ? '<div class="card-b muted" style="font-size:12.5px;padding-top:0">' + O.esc(t("plan.tree_hint")) + "</div>" : "") +
      (pv.by !== "tree" ? '<div class="card-b muted" style="font-size:12.5px;padding-top:0">' + O.esc(t("plan.view.hint")) + "</div>" : ""));
  }

  function render() {
    var card = document.getElementById("pl_card");
    card.innerHTML = "";
    if (pv.by === "tree") renderTree(card); else renderGrouped(card);
    card.onclick = function (e) {
      var tg = e.target.closest ? e.target.closest("[data-tog]") : null;
      if (tg) { var id = +tg.getAttribute("data-tog"); closed[id] = !closed[id]; render(); return; }
      var op = e.target.closest ? e.target.closest("[data-open]") : null;
      if (op) { O.plan.openDetail(+op.getAttribute("data-open"), { onChanged: load }); return; }
      var gk = e.target.closest ? e.target.closest("tr.pv-g") : null;
      if (gk && !(e.target.closest("button[data-act]"))) { var k = gk.getAttribute("data-gk"); folded[k] = !folded[k]; render(); }
    };
  }

  function renderTree(card) {
    var top = minDepth();
    card.appendChild(O.table({
      cols: [
        { t: t(mode === "mine" ? "plan.col.task" : "plan.col.plan"), cls: "wrap", f: function (r) {
          var tog = r.has_children ? '<button type="button" class="lk" data-tog="' + r.id + '" style="width:16px;display:inline-block">' + (closed[r.id] ? "▸" : "▾") + "</button>" : '<span class="muted" style="width:16px;display:inline-block">·</span>';
          return '<div style="padding-left:' + ((r.depth - top) * 22) + 'px;display:flex;gap:6px;align-items:center' + (r.context ? ";opacity:.55" : "") + '">' + tog + O.plan.levelPill(r.level) +
            titleLink(r, r.depth === top) + O.plan.scopeTag(r) + "</div>";
        } },
        { t: t(mode === "mine" ? "plan.col.assigned" : "plan.col.assignees"), f: assignedCell },
        { t: t("plan.col.time"), f: timeCell },
        { t: t("plan.col.progress"), f: function (r) { return r.context ? '<span class="muted">' + O.esc(O.perf.pct(r.progress)) + "</span>" : O.perf.progress(r.progress); } },
        { t: t(mode === "mine" ? "plan.col.my_result" : "plan.col.results"), cls: "wrap", f: resultCell }
      ],
      rows: visibleRows(),
      empty: t(mode === "mine" ? "plan.empty_mine" : "plan.empty"),
      acts: acts,
      slots: 4
    }));
    legend(card);
  }

  /* grouped: a heading row per group (folds on click), the plans under it */
  function renderGrouped(card) {
    var list = arranged();
    var pad = function (x) { return "padding-left:" + (x.depth * 20) + "px"; };
    function heading(x) {
      var s = x.seg, lab;
      if (s.type === "main") lab = O.plan.levelPill(x.plan ? x.plan.level : "long") + " " + (x.plan ? titleLink(x.plan, true) + O.plan.scopeTag(x.plan) : '<b class="pv-gt">' + O.esc(s.label) + "</b>");
      else if (s.type === "project") lab = O.pill(t(s.sub ? "plan.view.subproject" : "plan.view.project"), "info") + " " + (x.plan ? titleLink(x.plan, true) : '<b class="pv-gt">' + O.esc(s.label) + "</b>");
      else if (s.type === "person") lab = '<b class="pv-gt">' + O.esc(s.label) + "</b>" + (s.sub ? ' <span class="muted" style="font-size:12px">' + O.esc(s.sub) + "</span>" : "");
      else if (s.type === "time") lab = O.pill(t("plan.level." + s.lv)) + ' <b class="pv-gt">' + O.esc(s.label) + "</b>";
      else lab = '<b class="pv-gt">' + O.esc(s.label) + "</b>";
      return '<div class="pv-c" style="' + pad(x) + '"><span class="pv-tog">' + (x.closed ? "▸" : "▾") + "</span>" + lab + "</div>";
    }
    function summary(x) {
      return '<span class="muted" style="font-size:12.5px">' + O.esc(t("plan.view.count", { n: x.n })) + "</span>" +
        (x.late ? ' <span class="pv-late">' + O.esc(t("plan.view.late", { n: x.late })) + "</span>" : "");
    }
    card.appendChild(O.table({
      cols: [
        { t: t(mode === "mine" ? "plan.col.task" : "plan.col.plan"), cls: "wrap", f: function (x) {
          if (x.g) return heading(x);
          var r = x.r;
          return '<div class="pv-c" style="' + pad(x) + '"><span class="pv-tog muted">·</span>' + O.plan.levelPill(r.level) + titleLink(r, false) +
            (x.collab ? " " + O.pill(t("plan.view.collab")) : "") + (x.crumb ? ' <span class="muted pv-crumb">' + O.esc(x.crumb) + "</span>" : "") + "</div>";
        } },
        { t: t(mode === "mine" ? "plan.col.assigned" : "plan.col.assignees"), f: function (x) { return x.g ? (x.plan ? assignedCell(x.plan) : "") : assignedCell(x.r); } },
        { t: t("plan.col.time"), f: function (x) { return x.g ? (x.plan ? timeCell(x.plan) : "") : timeCell(x.r); } },
        { t: t("plan.col.progress"), f: function (x) {
          if (!x.g) return O.perf.progress(x.r.progress);
          if (x.plan) return O.perf.progress(x.plan.progress);
          return x.avg === null ? "" : '<span title="' + O.esc(t("plan.view.avg_tip")) + '">' + O.perf.progress(x.avg) + "</span>";
        } },
        { t: t(mode === "mine" ? "plan.col.my_result" : "plan.col.results"), cls: "wrap", f: function (x) { return x.g ? summary(x) : resultCell(x.r); } }
      ],
      rows: list,
      rowCls: function (x) { return x.g ? "pv-g pv-d" + Math.min(x.depth, 2) : ""; },
      rowAttr: function (x) { return x.g ? ' data-gk="' + O.esc(x.key) + '"' : ""; },
      empty: t(pv.done ? "plan.view.empty" : (mode === "mine" ? "plan.empty_mine" : "plan.empty")),
      acts: function (x) { return x.g ? acts(x.plan) : acts(x.r); },
      slots: 4
    }));
    legend(card);
  }

  /* my result (My tasks) or a summary of everyone's results (Plans & results) */
  function resultCell(r) {
    if (r.context) return "";
    if (mode === "mine") {
      if (r.due_today) return O.pill(t("perf.due_today"), "bad");
      if (META.me && r.assignees.indexOf(META.me) < 0) return '<span class="muted">—</span>';
      return O.perf.statusPill(r.my ? r.my.status : "none");
    }
    if (!r.assignees.length) return '<span class="muted">—</span>';
    var c = r.results.counts, order = ["approved", "submitted", "returned", "withdrawn", "draft", "none"];
    var pills = order.filter(function (k) { return c[k]; }).map(function (k) {
      return r.assignees.length === 1 ? O.perf.statusPill(k) : O.perf.statusPill(k).replace("</span>", " " + c[k] + "</span>");
    }).join(" ");
    return pills + (r.results.snippet ? ' <span class="muted" style="font-size:12px">' + O.esc(r.results.snippet) + "</span>" : "");
  }

  function addChild(r) {
    O.api("GET", "/api/v1/plans/" + r.id).then(function (p) {
      O.plan.openForm({ parent: p, levels: p.caps.add, manager: p.caps.assign || (META.manager && !p.dept_id), defaultSelf: !META.manager || mode === "mine", onSaved: function () { closed[r.id] = false; load(); } });
    }, O.failed);
  }

  function mineSummary() {
    var box = document.getElementById("pl_sum");
    if (!box) return;
    var roots = rows.filter(function (r) { return r.depth === 0; }).length;
    var todayDays = rows.filter(function (r) { return r.due_today; }).length;
    box.innerHTML = '<div style="font-size:16px">' + O.esc(t("plan.sum_tasks")) + ' <b class="num">' + roots + "</b></div>" +
      '<div style="font-size:16px">' + O.esc(t("plan.sum_today")) + ' <b class="num">' + todayDays + "</b></div>" +
      '<span class="muted" style="flex:1;min-width:220px">' + O.esc(t(META.manager ? "plan.mine_hint_leader" : "plan.mine_hint")) + "</span>";
  }

  var jumpId = 0; // plan to flash after the list loads

  /* keepBar: typing in the search box, so the bar (and the box) stays as it is */
  function load(keepBar) {
    O.api("GET", "/api/v1/plans", null, { mode: mode, per: state.per === "all" ? "" : state.per, dept_id: state.dept_id, person_id: state.person_id, kw: state.kw }).then(function (res) {
      rows = res.rows;
      mineSummary();
      roots();
      if (keepBar !== true) drawBar();
      render();
      if (jumpId) {
        // a jump (to-do, notification): flash the plan's row; open it only when it is not in the list
        var id = jumpId, p = rows.filter(function (x) { return x.id === id; })[0];
        jumpId = 0;
        if (p && O.flashRow(id)) O.focusBar(p.title);
        else O.plan.openDetail(id).then(null, function () { /* not visible any more */ });
      }
    }, O.failed);
  }

  O.plan.meta().then(function (m) {
    META = m;
    jumpId = +O.qs("plan") || 0;
    pv = O.planView.initial(m.views ? m.views[mode] : null, mode === "mine");
    shell();
    load();
  }, O.failed);
})();
