/* 待办与通知 (v0.53): 待处理 (to-dos, with the reminders and nudges about each), 通知 (results, for information)
   and 已处理 (what I handled). One number for the menu and the bell: to-dos + unread notices. */
(function () {
  "use strict";
  var O = window.OMPS, t = O.t;
  var view = document.getElementById("view");
  var TABS = ["todo", "note", "done"];
  var tab0 = O.qs("tab") === "notify" ? "note" : O.qs("tab");
  var state = O.keep("inbox", { tab: TABS.indexOf(tab0) >= 0 ? tab0 : "todo", nf: "unread", page: 1 });
  var counts = { todo: -1, notify: 0 }, built = "";

  var KIND_PILL = { issue_order: "warn", issue_report: "", issue_read: "", perf_review: "", leave_review: "", change_review: "", perf_returned: "bad", perf_write: "", staff_assign: "warn" };
  var RESULT_PILL = { done: "ok", read: "", approved: "ok", returned: "warn", assigned: "info", fixed: "ok", cancelled: "", confirmed: "ok", ignored: "" };
  var LEVEL = { info: "", warn: "warn", urgent: "bad" };

  function kindCol() {
    return { t: t("todo.col.kind"), f: function (r) { return '<span class="todo-k">' + O.pill(t("todo.kind." + r.kind), KIND_PILL[r.kind] || "") + "</span>"; } };
  }

  function when(r) {
    if (r.kind === "issue_order" && r.due) {
      return (r.overdue ? O.pill(t("issue.overdue"), "bad") + " " : "") + '<span class="mono">' + O.esc(t("issue.due_at", { due: r.due })) + "</span>" +
        '<div class="muted" style="font-size:12px">' + O.esc(O.left(r.due)) + "</div>";
    }
    if (r.kind === "perf_write" && r.due) return '<span class="mono">' + O.esc(t("todo.ends", { date: r.due })) + "</span>";
    return r.at ? '<span class="mono muted">' + O.esc(String(r.at).slice(0, 16)) + "</span>" : "";
  }

  /* the reminders and nudges about a to-do, under its text */
  function trail(r) {
    if (!r.reminded) return "";
    return '<div class="ibx-trail">' + O.icon("bell", 12) + " " + O.esc(t("todo.latest", { text: O.notifyText(r.latest), ago: O.ago(r.latest.at) })) +
      (r.reminded > 1 ? " · " + O.esc(t("todo.reminded", { n: r.reminded })) : "") + "</div>";
  }

  function shell() {
    // the sub-page bar is a full-width row, the same as on 审核与统计
    view.innerHTML = '<div class="subnav" style="border:1px solid var(--line);border-radius:4px" id="ib_tabs" role="tablist"></div>' +
      '<div id="ib_body" style="display:grid;gap:12px"></div>';
    document.getElementById("ib_tabs").addEventListener("click", function (e) {
      if (e.target.closest && e.target.closest("#ib_prefs")) { O.prefsDialog(); return; }
      var b = e.target.closest ? e.target.closest("[data-tab]") : null;
      if (b && b.getAttribute("data-tab") !== state.tab) {
        state.tab = b.getAttribute("data-tab");
        state.page = 1;
        // each tab has its own dates and words
        state.period = "all"; state.from = ""; state.to = ""; state.kw = ""; state.field = "";
        load();
      }
    });
  }

  function drawTabs() {
    document.getElementById("ib_tabs").innerHTML = [["todo", t("todo.tab.pending") + (counts.todo > 0 ? " (" + counts.todo + ")" : "")],
      ["note", t("inbox.tab.note") + (counts.notify ? " (" + counts.notify + ")" : "")], ["done", t("todo.tab.done")]].map(function (x) {
      return '<button type="button" role="tab" data-tab="' + x[0] + '" class="' + (state.tab === x[0] ? "on" : "") + '" aria-selected="' + (state.tab === x[0]) + '">' + O.esc(x[1]) + "</button>";
    }).join("") +
      // 提醒设置 sits on the same row as the sub-pages
      '<span class="sn-act"><button type="button" class="btn sm" id="ib_prefs">' + O.icon("gear", 14) + " " + O.esc(t("inbox.prefs")) + "</button></span>";
  }

  /* the bar of a tab is drawn once (so the search box keeps its focus); each load redraws the card */
  function body() {
    if (built !== state.tab || !document.getElementById("ib_card")) {
      built = state.tab;
      var el = document.getElementById("ib_body");
      // 待处理 has no search or buttons: no tool bar (an empty bar would leave a blank strip)
      el.innerHTML = (state.tab === "todo" ? '<span id="ib_acts" hidden></span>' : '<div class="bar" id="ib_tools"><span class="sp"></span><span id="ib_acts" style="display:contents"></span></div>') +
        '<div class="card" id="ib_card"></div>';
      var bar = document.getElementById("ib_tools");
      if (state.tab === "note") {
        bar.insertBefore(O.filters({ state: state, onChange: load, period: t("notify.col.at"), placeholder: t("notify.search") }), bar.querySelector(".sp"));
        bar.insertAdjacentHTML("afterbegin", '<div class="chips" id="ib_nf"><button type="button" class="chip" data-nf="unread">' + O.esc(t("inbox.nf.unread")) +
          '</button><button type="button" class="chip" data-nf="all">' + O.esc(t("notify.tab_all")) + "</button></div>");
        bar.querySelector("#ib_nf").addEventListener("click", function (e) {
          var b = e.target.closest ? e.target.closest("[data-nf]") : null;
          if (b) { state.nf = b.getAttribute("data-nf"); state.page = 1; load(); }
        });
      }
      if (state.tab === "done") bar.insertBefore(O.filters({ state: state, onChange: load, period: t("todo.col.done_at"), placeholder: t("todo.search") }), bar.querySelector(".sp"));
    }
    var cs = document.querySelectorAll("#ib_nf [data-nf]");
    for (var i = 0; i < cs.length; i++) cs[i].classList.toggle("on", cs[i].getAttribute("data-nf") === state.nf);
    var card = document.getElementById("ib_card");
    card.innerHTML = "";
    return card;
  }

  function renderTodo(res) {
    counts = { todo: res.counts.todo, notify: res.counts.notify };
    drawTabs();
    var card = body();
    document.getElementById("ib_acts").innerHTML = "";
    card.appendChild(O.table({
      cols: [
        kindCol(),
        { t: t("todo.col.item"), cls: "wrap", f: function (r) { return (r.unread ? '<span class="udot" aria-hidden="true"></span>' : "") + O.esc(t("todo.msg." + r.kind, r.params)) + trail(r); } },
        { t: t("todo.col.when"), f: when }
      ],
      rows: res.rows, empty: t("todo.empty"),
      acts: function () { return [{ icon: "go", tip: t("todo.handle"), pri: true, fn: function (r) { O.go(r.link); } }]; }
    }));
    card.insertAdjacentHTML("beforeend", '<div class="ibx-hint"><span>' + O.esc(t("todo.count", { n: res.rows.length })) + "</span></div>");
  }

  function renderNotes(res) {
    counts.notify = res.unread;
    counts.todo = res.todo;
    drawTabs();
    var card = body();
    document.getElementById("ib_acts").innerHTML = res.unread ? '<button type="button" class="btn" id="ib_all">' + O.icon("check", 14) + " " + O.esc(t("notify.read_all")) + "</button>" : "";
    var all = document.getElementById("ib_all");
    if (all) all.addEventListener("click", function () { O.api("POST", "/api/v1/notifications/read-all", {}).then(function () { O.status(t("notify.all_read")); O.pulse(); load(); }, O.failed); });
    if (!res.rows.length) {
      card.innerHTML = '<div class="card-b muted">' + O.esc(t(state.kw || state.from || state.to ? "notify.none_found" : state.nf === "unread" ? "notify.empty_unread" : "notify.none")) + "</div>";
      return;
    }
    card.innerHTML = '<ul class="list nlist">' + res.rows.map(function (n, i) {
      var unread = !n.read && !n.folded;
      return '<li data-i="' + i + '" class="' + (unread ? "unread" : "") + '"><span class="lvl">' + O.icon(n.level === "info" ? "bell" : "alert", 16) + '</span><span class="grow"><b>' +
        O.esc(O.notifyText(n)) + '</b><div class="sub">' + O.esc(O.ago(n.at)) + " · " + O.esc(n.at.slice(0, 16)) + (n.level !== "info" ? " " + O.pill(t("notify.level." + n.level), LEVEL[n.level]) : "") +
        (n.folded ? " " + O.pill(t("inbox.folded"), "info") : "") + "</div></span>" + (n.link ? '<span class="ib" aria-hidden="true">' + O.icon("go") + "</span>" : "") + "</li>";
    }).join("") + "</ul>";
    card.appendChild(O.pager(res, function (p) { state.page = p; load(); }));
    card.querySelector("ul").addEventListener("click", function (e) {
      var li = e.target.closest ? e.target.closest("li[data-i]") : null;
      if (!li) return;
      var n = res.rows[+li.getAttribute("data-i")];
      O.api("POST", "/api/v1/notifications/" + n.id + "/read", {}).then(function (r) { if (r.link) O.go(r.link); else { O.pulse(); load(); } }, O.failed);
    });
  }

  function renderDone(res) {
    drawTabs();
    var card = body();
    document.getElementById("ib_acts").innerHTML = "";
    card.appendChild(O.table({
      cols: [
        kindCol(),
        { t: t("todo.col.item"), cls: "wrap", f: function (r) { return O.esc(t("todo.subj." + r.kind, r.params)); } },
        { t: t("todo.col.result"), f: function (r) { return O.pill(t("todo.result." + r.result), RESULT_PILL[r.result] || ""); } },
        { t: t("todo.col.done_at"), f: function (r) { return '<span class="mono muted">' + O.esc(String(r.at).slice(0, 16)) + "</span>"; } }
      ],
      rows: res.rows, empty: t(state.kw || state.from || state.to ? "todo.none_found" : "todo.done_empty"),
      acts: function () { return [{ icon: "go", tip: t("todo.view"), fn: function (r) { O.go(r.link); } }]; }
    }));
    card.appendChild(O.pager(res, function (p) { state.page = p; load(); }));
  }

  function load() {
    if (state.tab === "todo") return O.api("GET", "/api/v1/todo").then(renderTodo, O.failed);
    var q = O.filterQuery(state);
    q.page = state.page;
    if (state.tab === "note") {
      q.tab = state.nf;
      return O.api("GET", "/api/v1/notifications", null, q).then(renderNotes, O.failed);
    }
    return O.api("GET", "/api/v1/todo/history", null, q).then(renderDone, O.failed);
  }

  /* a new to-do or notice: the counts on the tabs follow, the open list is read again */
  O.onPulse("inbox", function (p) {
    var c = p.counts || {};
    if (counts.todo < 0 || (c.todo === counts.todo && c.notify === counts.notify)) return;
    if (state.tab === "done") { counts = { todo: c.todo, notify: c.notify }; drawTabs(); } else load();
  });
  shell();
  load();
})();
