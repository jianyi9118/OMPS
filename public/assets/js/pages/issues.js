/* 工作事项 (v0.52): items written for oneself first, then reported up to the superior or sent down to staff;
   received items are read, commented (批示) or completed and replied, and forwarded to one's own staff */
(function () {
  "use strict";
  var O = window.OMPS, t = O.t;
  var view = document.getElementById("view");
  var meta = null;
  var tab0 = O.qs("tab");
  // old links: ?tab=inbox (notebook) and ?tab=in open the received box, ?tab=sent the written one
  var state = O.keep("issues", { box: tab0 === "in" || tab0 === "inbox" ? "in" : tab0 ? "mine" : "", filter: "", page: 1 }, { box: "tab" });
  var list = [], lastRes = null, headKey = "", cur = null, dirty = false, focusId = +O.qs("id") || 0, replyFiles = [];

  var FILTERS = { mine: ["", "draft", "sent", "open"], "in": ["pending", "all"] };
  function para(s) { return O.esc(s || "").replace(/\n/g, "<br>"); }
  function filtered() { return !!(state.kw || state.from || state.to); }
  function isIn() { return state.box === "in"; }
  function api(path) { return "/api/v1/issues" + (path || ""); }

  function filesHtml(files, removable) {
    if (!files || !files.length) return "";
    return '<div class="isfiles">' + files.map(function (f) {
      return '<div class="isf"><span class="grow"><a class="lk" href="' + O.esc(O.url("/api/v1/files/" + f.relation_id)) + '">' + O.esc(f.name) + '</a> <span class="muted" style="font-size:12px">' +
        O.esc(O.fileSize(f.size)) + "</span></span>" + (f.image ? '<a class="ib" target="_blank" rel="noopener" href="' + O.esc(O.url("/api/v1/files/" + f.relation_id, { inline: 1 })) + '" title="' +
        O.esc(t("file.preview")) + '">' + O.icon("eye") + "</a>" : "") + '<a class="ib" href="' + O.esc(O.url("/api/v1/files/" + f.relation_id)) + '" title="' + O.esc(t("issue.download")) + '">' + O.icon("download") + "</a>" +
        (removable ? '<button type="button" class="ib danger" data-rmfile="' + f.relation_id + '" title="' + O.esc(t("issue.remove_file")) + '">' + O.icon("trash") + "</button>" : "") + "</div>";
    }).join("") + "</div>";
  }

  /* direction tag: only me / ↑ reported / ↓ sent down */
  function dirTag(x) {
    if (isIn()) return x.direction === "up" ? '<span class="isdir up">↑ ' + O.esc(t("issue.dir.reported_by", { name: x.sender })) + "</span>"
      : '<span class="isdir dn">↓ ' + O.esc(t("issue.dir.from", { name: x.sender })) + "</span>";
    if (x.status === "draft") return '<span class="isdir">' + O.esc(t("issue.dir.draft")) + "</span>";
    return x.direction === "up" ? '<span class="isdir up">↑ ' + O.esc(t("issue.dir.up_to", { name: x.to })) + "</span>"
      : '<span class="isdir dn">↓ ' + O.esc(t("issue.dir.down_n", { n: x.n })) + "</span>";
  }

  /* state of a received item (list row or detail) */
  function inPill(x) {
    if (x.status === "withdrawn") return O.pill(t("issue.st.withdrawn"));
    if (x.overdue) return O.pill(t("issue.st.overdue"), "bad");
    if (x.direction === "up") return x.done ? O.pill(t("issue.st.commented"), "ok") : x.read ? O.pill(t("issue.st.read"), "ok") : O.pill(t("issue.st.unread"), "warn");
    if (x.need_reply) return x.done ? O.pill(t("issue.st.done"), "ok") : O.pill(t("issue.st.todo"), "warn");
    return x.read ? O.pill(t("issue.st.read"), "ok") : O.pill(t("issue.st.unread"), "warn");
  }

  /* state of an item I wrote */
  function minePill(x) {
    if (x.status === "draft") return "";
    if (x.status === "withdrawn") return O.pill(t("issue.st.withdrawn"));
    if (x.direction === "up") return x.done ? O.pill(t("issue.st.commented"), "ok") : x.read ? O.pill(t("issue.st.read"), "ok") : O.pill(t("issue.st.unread_by"), "warn");
    var a = x.need_reply ? x.done : x.read;
    return (x.overdue ? O.pill(t("issue.overdue_n", { n: x.overdue }), "bad") + " " : "") +
      O.pill(t(x.need_reply ? "issue.prog_done" : "issue.prog_read", { a: a, n: x.n }), a < x.n ? (x.need_reply ? "warn" : "") : "ok");
  }

  function shell() {
    view.innerHTML = '<div class="nb"><div class="card nbl" id="is_l"><div id="is_head"></div><div id="is_ls"></div></div><div class="card" id="is_r"></div></div>';
    document.getElementById("is_l").addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("button") : null;
      if (!b) return;
      if (b.hasAttribute("data-box")) {
        var box = b.getAttribute("data-box");
        if (box === state.box) return;
        leave().then(function () { switchBox(box); cur = null; loadList(); });
      }
      else if (b.hasAttribute("data-f")) { state.filter = b.getAttribute("data-f"); state.page = 1; loadList(); }
      else if (b.hasAttribute("data-id")) { var id = +b.getAttribute("data-id"); if (!cur || cur.id !== id) leave().then(function () { open(id); }); }
      else if (b.id === "is_new") { leave().then(newItem); }
    });
  }

  /* the other box has other filters and dates: start it unfiltered */
  function switchBox(box) {
    state.box = box;
    state.filter = FILTERS[box][0];
    state.period = "all"; state.from = ""; state.to = ""; state.kw = ""; state.field = ""; state.page = 1;
  }

  /* the head (boxes, chips, filters) is drawn again only when the box or the pending count changes, so the search box keeps its focus */
  function drawHead() {
    var key = state.box + "|" + meta.pending;
    if (key === headKey && document.querySelector("#is_head .bar")) return;
    headKey = key;
    var chips = isIn() ? [["pending", t("issue.f.pending")], ["all", t("issue.f.all")]]
      : [["", t("issue.f.all")], ["draft", t("issue.f.draft")], ["sent", t("issue.f.sent")], ["open", t("issue.f.open")]];
    var h = document.getElementById("is_head");
    h.innerHTML = '<div class="subnav" style="border-bottom:1px solid var(--line-2)">' +
      '<button type="button" data-box="mine" class="' + (isIn() ? "" : "on") + '">' + O.esc(t("issue.box.mine")) + "</button>" +
      '<button type="button" data-box="in" class="' + (isIn() ? "on" : "") + '">' + O.esc(t("issue.box.in")) + (meta.pending ? " (" + meta.pending + ")" : "") + "</button>" +
      // 新建 sits on the same row as 我写的 / 收到的
      (isIn() ? "" : '<span class="sn-act"><button type="button" class="btn sm pri" id="is_new">' + O.icon("plus", 14) + " " + O.esc(t("issue.new")) + "</button></span>") + "</div>" +
      '<div class="bar" style="display:grid;gap:8px">' +
      '<div class="chips">' + chips.map(function (c) { return '<button type="button" class="chip" data-f="' + c[0] + '">' + O.esc(c[1]) + "</button>"; }).join("") + "</div></div>";
    var fields = [["title", t("issue.field.title")], ["body", t("issue.field.body")]];
    if (isIn()) fields.push(["sender", t("issue.col.sender")]);
    h.querySelector(".bar").appendChild(O.filters({ state: state, onChange: loadList, compact: true, period: t(isIn() ? "issue.col.at" : "issue.col.updated"), fields: fields,
      placeholder: t("issue.search") }));
  }

  function drawLeft() {
    drawHead();
    var cs = document.querySelectorAll("#is_head [data-f]");
    for (var i = 0; i < cs.length; i++) cs[i].classList.toggle("on", cs[i].getAttribute("data-f") === state.filter);
    var l = document.getElementById("is_ls");
    l.innerHTML = '<div class="nbls">' + (list.length ? list.map(function (x) {
        var when = x.due && x.need_reply ? (isIn() && !x.done ? O.left(x.due) : t("issue.due_at", { due: x.due })) : x.at.slice(5, 16);
        var unread = isIn() && !x.read && x.status === "active";
        return '<button type="button" class="nbi' + (x.status === "withdrawn" ? " off" : "") + (cur && cur.id === x.id ? " on" : "") + '" data-id="' + x.id + '"><div class="nbi-h"><b>' +
          (unread ? '<span class="udot"></span>' : "") + O.esc(x.title) + "</b>" + (isIn() ? inPill(x) : minePill(x)) + "</div>" +
          '<div class="nbi-s">' + dirTag(x) + ' <span class="' + (x.overdue && isIn() ? "bad" : "") + '">' + O.esc(when) + "</span></div>" +
          (!isIn() && x.status === "draft" && x.snippet ? '<div class="nbi-m">' + O.esc(x.snippet) + "</div>" : "") + "</button>";
      }).join("") : '<div class="card-b muted">' + O.esc(t(filtered() ? "issue.none_found" : isIn() ? (state.filter === "pending" ? "issue.in_empty" : "issue.in_none") : "issue.mine_empty")) + "</div>") + "</div>";
    if (lastRes) l.appendChild(O.pager(lastRes, function (p) { state.page = p; loadList(); }));
  }

  function loadList() {
    var q = O.filterQuery(state);
    q.box = state.box;
    q.filter = state.filter;
    q.page = state.page;
    return O.api("GET", api(), null, q).then(function (res) {
      list = res.rows;
      lastRes = res;
      drawLeft();
      if (!cur) {
        if (focusId) open(focusId);
        else if (!isIn() && list.length) open(list[0].id);
        else if (!isIn() && !filtered()) newItem();
        // a received item is opened by a click only: opening marks it read
        else document.getElementById("is_r").innerHTML = '<div class="card-b muted">' + O.esc(t(list.length ? "issue.pick" : "issue.none_found")) + "</div>";
      }
    }, O.failed);
  }

  function refreshMeta() {
    return O.api("GET", api("/meta")).then(function (m) { meta = m; });
  }

  function reload(id) {
    cur = null;
    return refreshMeta().then(loadList).then(function () { if (id) return open(id); });
  }

  /* ---------- my draft ---------- */
  function planOpts(sel) {
    return '<option value="">' + O.esc(t("issue.no_plan")) + "</option>" + meta.plans.map(function (p) {
      return '<option value="' + p.id + '"' + (sel === p.id ? " selected" : "") + ">" + O.esc(t("plan.level." + p.level) + " · " + p.title) + "</option>";
    }).join("");
  }

  function editor(x) {
    cur = x;
    dirty = false;
    var r = document.getElementById("is_r");
    var sup = meta.superior;
    r.innerHTML = '<div class="card-b nbed">' +
      (x.source ? '<div class="muted" style="font-size:12.5px">' + O.esc(t("issue.forward_of", { name: x.source.sender, title: x.source.title })) + "</div>" : "") +
      '<input class="inp nbt" id="ie_title" maxlength="200" placeholder="' + O.esc(t("issue.field.title")) + '" value="' + O.esc(x.title || "") + '">' +
      '<textarea class="inp nbb" id="ie_body" maxlength="50000" placeholder="' + O.esc(t("issue.body_ph")) + '">' + O.esc(x.body || "") + "</textarea>" +
      '<div class="fld"><label>' + O.esc(t("issue.field.files")) + '</label><div id="ie_files"></div><div class="isrow" style="margin-top:6px"><button type="button" class="btn sm" id="ie_pick">' +
        O.icon("upload", 14) + " " + O.esc(t("issue.add_files")) + "</button></div></div>" +
      '<details class="more"' + (x.plan ? " open" : "") + '><summary>' + O.esc(t("issue.more")) + '</summary><label class="muted" style="font-size:12.5px;display:block;margin-top:8px">' +
        O.esc(t("issue.field.plan")) + ' <select class="inp" id="ie_plan" style="width:auto;max-width:100%">' + planOpts(x.plan ? x.plan.id : null) + "</select></label></details>" +
      '<div class="nbfoot"><span class="muted" id="ie_state" style="font-size:12.5px"></span><span style="flex:1"></span>' +
      (x.id ? '<button type="button" class="btn danger" id="ie_del">' + O.esc(t("common.delete")) + "</button>" : "") +
      '<button type="button" class="btn" id="ie_save">' + O.esc(t("common.save")) + "</button>" +
      (sup ? '<button type="button" class="btn" id="ie_report">' + O.esc(t("issue.report_to", { name: sup.name })) + "</button>" : "") +
      (meta.can_send ? '<button type="button" class="btn pri" id="ie_send">' + O.esc(t("issue.send_btn")) + "</button>" : "") + "</div>" +
      (sup || meta.can_send ? "" : '<div class="muted" style="font-size:12.5px">' + O.esc(t("issue.no_way")) + "</div>") + "</div>";
    drawFiles();
    stateLine();
    ["ie_title", "ie_body"].forEach(function (k) { document.getElementById(k).addEventListener("input", function () { dirty = true; stateLine(); }); });
    document.getElementById("ie_plan").addEventListener("change", function () { dirty = true; stateLine(); });
    document.getElementById("ie_save").addEventListener("click", function () { save(true); });
    document.getElementById("ie_pick").addEventListener("click", addFiles);
    document.getElementById("ie_files").addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("[data-rmfile]") : null;
      if (b) removeFile(+b.getAttribute("data-rmfile"));
    });
    var b;
    if ((b = document.getElementById("ie_del"))) b.addEventListener("click", remove);
    if ((b = document.getElementById("ie_report"))) b.addEventListener("click", report);
    if ((b = document.getElementById("ie_send"))) b.addEventListener("click", function () { ready().then(function () { sendDialog(cur); }, function () {}); });
    if (!x.id) document.getElementById("ie_title").focus();
  }

  function drawFiles() {
    var el = document.getElementById("ie_files");
    if (el) el.innerHTML = cur.files && cur.files.length ? filesHtml(cur.files, true) : '<span class="muted" style="font-size:12.5px">' + O.esc(t("issue.no_files")) + "</span>";
  }

  function stateLine() {
    var el = document.getElementById("ie_state");
    if (!el || !cur) return;
    el.textContent = t("issue.private_only") + " · " + (dirty ? t("issue.unsaved") : cur.updated_at ? t("issue.saved_at", { at: cur.updated_at.slice(5, 16) }) : t("issue.unsaved"));
  }

  function values() {
    var title = document.getElementById("ie_title").value.trim();
    var body = document.getElementById("ie_body").value;
    if (!title) title = body.trim() ? body.trim().split("\n")[0].slice(0, 30) : "";
    var plan = document.getElementById("ie_plan").value;
    return { title: title, body: body, plan_id: plan ? +plan : null, version: cur && cur.version ? cur.version : null };
  }

  /* save; returns a promise. Empty new items are dropped silently unless force (a file or a send needs a record). */
  function save(loud, force) {
    if (!cur || !document.getElementById("ie_title")) return Promise.resolve();
    var v = values();
    if (!cur.id && !force && !v.title && !v.body.trim()) return Promise.resolve();
    if (!v.title) v.title = t("issue.untitled");
    var p = cur.id ? O.api("PUT", api("/" + cur.id), v) : O.api("POST", api(), v);
    return p.then(function (r) {
      var isNew = !cur.id;
      cur.id = r.id;
      cur.version = r.version;
      cur.title = v.title;
      cur.updated_at = new Date().toISOString().replace("T", " ").slice(0, 19);
      var ti = document.getElementById("ie_title");
      if (ti && !ti.value.trim()) ti.value = v.title;
      dirty = false;
      stateLine();
      if (loud) O.status(t("common.saved"));
      // a new item gets its delete button (the text stays as typed)
      if (isNew) { cur.body = v.body; cur.plan = v.plan_id ? { id: v.plan_id } : null; cur.files = cur.files || []; editor(cur); }
      return loadList();
    }, function (e) { O.failed(e); throw e; });
  }

  /* the item must exist and be saved before files are added or it is sent */
  function ready() {
    // an empty new item is not stored as "untitled": ask for a title first
    if (!cur.id && !document.getElementById("ie_title").value.trim() && !document.getElementById("ie_body").value.trim()) {
      O.status(t("issue.err.write_first"), "err");
      document.getElementById("ie_title").focus();
      return Promise.reject();
    }
    return dirty || !cur.id ? save(false, true) : Promise.resolve();
  }

  /* switching away saves the open draft first, so nothing is lost */
  function leave() {
    if (cur && dirty && document.getElementById("ie_title")) return save(false).then(function () { cur = null; }, function () { return Promise.reject(); });
    cur = null;
    return Promise.resolve();
  }

  function newItem() {
    editor({ id: 0, title: "", body: "", plan: null, files: [], updated_at: "" });
    drawLeft();
  }

  function addFiles() {
    O.pickFiles({ multiple: true }, function (fl) {
      if (!fl.length) return;
      ready().then(function () {
        return O.upload(api("/" + cur.id + "/files"), fl, {}).then(function (r) { cur.files = r.files; cur.version = r.version; drawFiles(); }, O.failed);
      }, function () {});
    });
  }

  function removeFile(rel) {
    O.api("DELETE", api("/" + cur.id + "/files/" + rel)).then(function (r) { cur.files = r.files; cur.version = r.version; drawFiles(); }, O.failed);
  }

  function remove() {
    O.confirm({ title: t("issue.delete_title"), msg: t("issue.delete_confirm", { title: cur.title }), danger: true, ok: t("common.delete") }).then(function (ok) {
      if (!ok) return;
      O.api("DELETE", api("/" + cur.id)).then(function () { cur = null; dirty = false; O.status(t("issue.deleted")); loadList(); }, O.failed);
    });
  }

  function report() {
    var sup = meta.superior;
    ready().then(function () {
      O.confirm({ title: t("issue.report_title"), msg: t("issue.report_confirm", { name: sup.name }), ok: t("issue.report_to", { name: sup.name }) }).then(function (ok) {
        if (!ok) return;
        var id = cur.id;
        O.api("POST", api("/" + id + "/report"), {}).then(function (r) { O.status(t("issue.reported", { name: r.to })); reload(id); }, O.failed);
      });
    }, function () {});
  }

  /* 下发: recipients, read only or complete and reply by a deadline; the text and files are the draft's */
  function sendDialog(x) {
    var times = [];
    var p2 = function (n) { return (n < 10 ? "0" : "") + n; };
    for (var m = 480; m <= 1110; m += 30) times.push(p2(Math.floor(m / 60)) + ":" + p2(m % 60));
    var dueDate = x.due ? x.due.slice(0, 10) : "", dueTime = x.due ? x.due.slice(11, 16) : "17:30";
    if (times.indexOf(dueTime) < 0) times.push(dueTime);
    var box = document.createElement("div");
    box.style.display = "grid";
    box.style.gap = "12px";
    var heads = [];
    meta.groups.forEach(function (g) { g.people.forEach(function (p) { if (p.head) heads.push(p.user_id); }); });
    box.innerHTML =
      '<div class="fld"><label><b class="req">*</b>' + O.esc(t("issue.field.recipients")) + ' <span class="muted" id="sf_n" style="font-weight:400"></span></label>' +
        '<div class="isrow" style="margin-bottom:6px"><button type="button" class="btn sm" data-q="all">' + O.esc(t("issue.pick_all")) + "</button>" +
        (meta.wide && heads.length ? '<button type="button" class="btn sm" data-q="heads">' + O.esc(t("issue.pick_heads")) + "</button>" : "") +
        '<button type="button" class="btn sm" data-q="none">' + O.esc(t("issue.pick_none")) + "</button></div>" +
        '<div class="ispick" id="sf_people">' + (meta.groups.length ? meta.groups.map(function (g, gi) {
          return '<div class="grp"><b><label><input type="checkbox" data-g="' + gi + '"> ' + O.esc(g.dept || t("issue.no_dept")) + "</label></b>" + g.people.map(function (p) {
            return '<label><input type="checkbox" data-u="' + p.user_id + '" data-gi="' + gi + '"> ' + O.esc(p.name) + (p.head ? ' <span class="muted" style="font-size:11px">' + O.esc(t("issue.head")) + "</span>" : "") + "</label>";
          }).join("") + "</div>";
        }).join("") : '<span class="muted">' + O.esc(t("issue.no_people")) + "</span>") + '</div><span class="em" id="sf_rerr" style="color:var(--bad);font-size:12px"></span></div>' +
      '<div class="fld"><label>' + O.esc(t("issue.field.need")) + '</label><div class="opts"><label><input type="radio" name="sf_need" value="0"' + (x.need_reply ? "" : " checked") + "> " + O.esc(t("issue.need.read")) +
        '</label><label><input type="radio" name="sf_need" value="1"' + (x.need_reply ? " checked" : "") + "> " + O.esc(t("issue.need.reply")) + "</label></div>" +
        '<span class="hint" id="sf_needhint">' + O.esc(t("issue.read_done")) + "</span></div>" +
      '<div class="fld" id="sf_duef"' + (x.need_reply ? "" : " hidden") + '><label><b class="req">*</b>' + O.esc(t("issue.field.due")) + '</label><div class="isrow">' + O.dateInput("sf_date", dueDate) +
        '<select class="inp" id="sf_time">' + times.map(function (v) { return "<option" + (v === dueTime ? " selected" : "") + ">" + v + "</option>"; }).join("") + "</select></div>" +
        '<span class="em" id="sf_derr" style="color:var(--bad);font-size:12px"></span></div>' +
      '<details class="more"><summary>' + O.esc(t("issue.more")) + '</summary><div class="fld" style="margin-top:8px"><label>' + O.esc(t("issue.field.freq")) + '</label><select class="inp" id="sf_freq" style="width:auto">' +
        meta.freqs.map(function (q) { return '<option value="' + q + '">' + O.esc(t("issue.freq." + q)) + "</option>"; }).join("") + '</select><span class="hint">' + O.esc(t("issue.freq_hint")) + "</span></div></details>" +
      '<div class="hint">' + O.esc(t("issue.send_hint")) + "</div>";
    box.querySelector("#sf_needhint").hidden = !!x.need_reply;
    function picked() { return Array.prototype.map.call(box.querySelectorAll("input[data-u]:checked"), function (i) { return +i.getAttribute("data-u"); }); }
    function syncCount() { var n = picked().length; box.querySelector("#sf_n").textContent = n ? t("issue.picked", { n: n }) : ""; }
    box.addEventListener("change", function (e) {
      var g = e.target.getAttribute && e.target.getAttribute("data-g");
      if (g !== null && g !== undefined) Array.prototype.forEach.call(box.querySelectorAll('input[data-gi="' + g + '"]'), function (i) { i.checked = e.target.checked; });
      if (e.target.name === "sf_need") { box.querySelector("#sf_duef").hidden = e.target.value !== "1"; box.querySelector("#sf_needhint").hidden = e.target.value === "1"; }
      syncCount();
    });
    box.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("button[data-q]") : null;
      if (!b) return;
      var q = b.getAttribute("data-q");
      Array.prototype.forEach.call(box.querySelectorAll("input[data-u]"), function (i) { i.checked = q === "all" || (q === "heads" && heads.indexOf(+i.getAttribute("data-u")) >= 0); });
      Array.prototype.forEach.call(box.querySelectorAll("input[data-g]"), function (i) { i.checked = false; });
      syncCount();
    });
    O.modal({ title: t("issue.send_title", { title: x.title }), width: 720, sticky: true, body: box, buttons: [{ t: t("common.cancel") }, { t: t("issue.send"), cls: "pri", fn: function () {
      var need = box.querySelector('input[name="sf_need"]:checked').value;
      var fields = { need_reply: need, recipients: picked().join(","), remind_freq: box.querySelector("#sf_freq").value };
      if (need === "1") { fields.due_date = box.querySelector("#sf_date").value.trim(); fields.due_time = box.querySelector("#sf_time").value; }
      box.querySelector("#sf_rerr").textContent = "";
      box.querySelector("#sf_derr").textContent = "";
      return O.api("POST", api("/" + x.id + "/send"), fields).then(function (r) {
        O.status(t("issue.sent_n", { n: r.n }));
        reload(x.id);
      }, function (e) {
        if (e && e.fields) {
          if (e.fields.recipients) box.querySelector("#sf_rerr").textContent = e.fields.recipients;
          if (e.fields.due_date) box.querySelector("#sf_derr").textContent = e.fields.due_date;
          O.status(e.message, "err");
          return Promise.reject(null);
        }
        return Promise.reject(e);
      });
    } }] });
  }

  /* ---------- an item I sent ---------- */
  function ownerView(x) {
    cur = x;
    dirty = false;
    var r = document.getElementById("is_r");
    var up = x.direction === "up", rec = x.recipients;
    var trail = [];
    if (up) {
      trail.push(t("issue.trail_up", { name: x.to, at: x.at.slice(0, 16) }));
      if (rec[0]) trail.push(rec[0].read_at ? t("issue.trail_read", { name: x.to, at: rec[0].read_at.slice(0, 16) }) : t("issue.trail_not_read", { name: x.to }));
    } else {
      trail.push(t("issue.trail_down", { n: rec.length, at: x.at.slice(0, 16) }) + (x.remind_freq !== "auto" ? " · " + t("issue.freq." + x.remind_freq) : ""));
    }
    var html = '<div class="card-b nbview"><div class="nbv-h"><h3>' + O.esc(x.title) + "</h3>" +
      (x.status === "withdrawn" ? O.pill(t("issue.st.withdrawn")) : up ? "" : O.pill(t(x.need_reply ? "issue.need.reply" : "issue.need.read"), x.need_reply ? "warn" : "")) + "</div>" +
      '<div class="nbtrail">' + trail.map(function (s) { return "<span>" + O.icon("dot", 12) + " " + O.esc(s) + "</span>"; }).join("") + "</div>" +
      (x.status === "withdrawn" ? '<div class="note">' + O.esc(t("issue.withdrawn_mine", { at: x.withdrawn_at.slice(0, 16) })) + "</div>" : "") +
      (x.need_reply && x.due ? '<div class="isdue">' + O.esc(t("issue.due_at", { due: x.due })) + "</div>" : "") +
      (x.source ? '<div class="muted" style="font-size:12.5px">' + O.esc(t("issue.forward_of", { name: x.source.sender, title: x.source.title })) + "</div>" : "") +
      (x.plan ? '<div class="muted" style="font-size:12.5px">' + O.esc(t("issue.plan_is", { plan: t("plan.level." + x.plan.level) + " · " + x.plan.title })) + "</div>" : "") +
      '<div style="line-height:1.7">' + (x.body ? para(x.body) : '<span class="muted">' + O.esc(t("issue.no_body")) + "</span>") + "</div>" + filesHtml(x.files);
    if (up) {
      var c = rec[0];
      if (c && c.done_at) html += '<div class="nbreply"><b>' + O.esc(t("issue.comment_by", { name: x.to, at: c.done_at.slice(5, 16) })) + "</b><br>" + para(c.reply) + "</div>" + filesHtml(c.files);
    } else {
      var a = 0, over = 0, fwd = false;
      rec.forEach(function (p) { if (x.need_reply ? p.done_at : p.read_at) a++; if (p.overdue) over++; if (p.forward) fwd = true; });
      var pct = rec.length ? Math.round(a * 100 / rec.length) : 0;
      html += '<div class="isprog"><b>' + O.esc(t("issue.result")) + '</b><span class="pbar"><i style="width:' + pct + '%"></i></span><span>' +
        O.esc(t(x.need_reply ? "issue.prog_done" : "issue.prog_read", { a: a, n: rec.length })) + (over ? " · " + O.esc(t("issue.overdue_n", { n: over })) : "") + "</span></div>" +
        '<div class="tw"><table class="tbl sm rftbl"><thead><tr><th>' + O.esc(t("issue.col.person")) + "</th><th>" + O.esc(t("issue.col.read")) + "</th>" +
        (x.need_reply ? "<th>" + O.esc(t("issue.col.done")) + "</th><th>" + O.esc(t("issue.col.reply")) + "</th>" : "") + (fwd ? "<th>" + O.esc(t("issue.col.forward")) + "</th>" : "") +
        "<th>" + O.esc(t("issue.col.remind")) + "</th></tr></thead><tbody>" +
        rec.map(function (p) {
          return "<tr><td>" + O.esc(p.name) + (p.dept ? '<div class="muted" style="font-size:12px">' + O.esc(p.dept) + "</div>" : "") + "</td>" +
            "<td>" + (p.read_at ? '<span class="mono">' + O.esc(p.read_at.slice(5, 16)) + "</span>" : O.pill(t("issue.st.unread"), "warn")) + "</td>" +
            (x.need_reply ? "<td>" + (p.done_at ? '<span class="mono">' + O.esc(p.done_at.slice(5, 16)) + "</span>" + (p.late ? " " + O.pill(t("issue.late"), "warn") : "")
              : p.overdue ? O.pill(t("issue.st.overdue"), "bad") : '<span class="muted">' + O.esc(t("issue.st.todo")) + "</span>") + "</td>" +
              '<td class="wrap">' + (p.reply ? para(p.reply) : "") + filesHtml(p.files) + "</td>" : "") +
            (fwd ? '<td style="font-size:12.5px">' + (p.forward ? O.esc(t("issue.fwd_short", { n: p.forward.n, a: p.forward.finished })) : "") + "</td>" : "") +
            '<td style="font-size:12px">' + O.esc(t("issue.remind_short", { n: p.remind_count })) + (p.nudge_count ? "<br>" + O.esc(t("issue.nudged_short", { n: p.nudge_count })) : "") +
            (p.next_remind ? '<br><span class="muted">' + O.esc(t("issue.next_remind", { at: p.next_remind })) + "</span>" : "") + "</td></tr>";
        }).join("") + "</tbody></table></div>";
    }
    html += '<div class="nbfoot"><span style="flex:1" class="muted" >' + O.esc(x.status === "active" ? t("issue.locked_hint") : "") + "</span>" +
      (x.caps.copy ? '<button type="button" class="btn" id="iv_copy">' + O.esc(t("issue.copy")) + "</button>" : "") +
      (x.caps.withdraw ? '<button type="button" class="btn danger" id="iv_withdraw">' + O.esc(t("issue.withdraw")) + "</button>" : "") +
      (x.caps.nudge ? '<button type="button" class="btn pri" id="iv_nudge">' + O.esc(t("issue.nudge")) + "</button>" : "") + "</div></div>";
    r.innerHTML = html;
    var b;
    if ((b = document.getElementById("iv_copy"))) b.addEventListener("click", function () {
      O.api("POST", api("/" + x.id + "/copy"), {}).then(function (n) { O.status(t("issue.copied")); state.filter = ""; state.page = 1; reload(n.id); }, O.failed);
    });
    if ((b = document.getElementById("iv_withdraw"))) b.addEventListener("click", function () {
      O.confirm({ title: t("issue.withdraw"), msg: t("issue.withdraw_confirm", { title: x.title }), danger: true, ok: t("issue.withdraw") }).then(function (ok) {
        if (!ok) return;
        O.api("POST", api("/" + x.id + "/withdraw"), {}).then(function (res) { O.status(t(res.draft ? "issue.back_to_draft" : "issue.withdrawn")); reload(x.id); }, O.failed);
      });
    });
    if ((b = document.getElementById("iv_nudge"))) b.addEventListener("click", function () {
      O.api("POST", api("/" + x.id + "/nudge"), {}).then(function (res) {
        O.status(t("issue.nudged", { n: res.nudged }) + (res.skipped ? " " + t("issue.nudge_skipped", { n: res.skipped }) : ""));
        reload(x.id);
      }, O.failed);
    });
  }

  /* ---------- an item sent to me ---------- */
  function recipientView(x) {
    cur = x;
    dirty = false;
    replyFiles = [];
    var m = x.mine, up = x.direction === "up";
    var r = document.getElementById("is_r");
    var pillX = { status: x.status, direction: x.direction, overdue: m.overdue, need_reply: x.need_reply, done: !!m.done_at, read: true };
    var dueBox = x.need_reply && x.due ? '<div class="isdue' + (m.overdue ? " bad" : "") + '">' + O.esc(t("issue.due_at", { due: x.due })) + " · " +
      O.esc(m.done_at ? (m.late ? t("issue.done_late") : t("issue.done_in_time")) : O.left(x.due)) + "</div>" : "";
    var who = x.sender + (x.sender_dept ? " · " + x.sender_dept : "");
    r.innerHTML = '<div class="card-b nbview"><div class="nbv-h"><h3>' + O.esc(x.title) + "</h3>" + inPill(pillX) + "</div>" +
      '<div class="muted">' + O.esc(up ? t("issue.reported_by_at", { name: who, at: x.at.slice(0, 16) }) : t("issue.from", { name: who, at: x.at.slice(0, 16) })) + "</div>" +
      (x.status === "withdrawn" ? '<div class="note">' + O.esc(t("issue.withdrawn_note", { at: x.withdrawn_at.slice(0, 16) })) + "</div>" : "") + dueBox +
      (x.source ? '<div class="muted" style="font-size:12.5px">' + O.esc(t("issue.forward_of", { name: x.source.sender, title: x.source.title })) + "</div>" : "") +
      (x.plan ? '<div class="muted" style="font-size:12.5px">' + O.esc(t("issue.plan_is", { plan: t("plan.level." + x.plan.level) + " · " + x.plan.title })) + "</div>" : "") +
      '<div style="line-height:1.7">' + (x.body ? para(x.body) : '<span class="muted">' + O.esc(t("issue.no_body")) + "</span>") + "</div>" + filesHtml(x.files) +
      (m.done_at ? '<div class="nbreply"><b>' + O.esc(t(up ? "issue.my_comment" : "issue.my_reply", { at: m.done_at.slice(0, 16) })) + "</b><br>" + para(m.reply) + "</div>" + filesHtml(m.files) : "") +
      (x.caps.reply ? '<div class="fld"><label>' + (up ? "" : '<b class="req">*</b>') + O.esc(t(up ? "issue.comment_to" : "issue.reply_to", { name: x.sender })) + '</label><textarea class="inp" id="ir_text" rows="4" maxlength="2000"></textarea><span class="em" id="ir_err"></span></div>' : "") +
      (!up && !x.need_reply && x.status === "active" ? '<div class="muted" style="font-size:12.5px">' + O.esc(t("issue.read_done")) + "</div>" : "") +
      (m.forward ? '<div class="istrail"><span>' + O.icon("transfer", 12) + " " + O.esc(t("issue.forwarded", { n: m.forward.n, a: m.forward.finished })) +
        ' <a href="#" class="lk" id="ir_fwdopen">' + O.esc(t("issue.open_forward")) + "</a></span></div>" : "") +
      '<div class="nbfoot">' +
      (x.caps.reply && !up ? '<button type="button" class="btn" id="ir_pick">' + O.icon("upload", 14) + " " + O.esc(t("issue.attach")) + '</button><span id="ir_files" class="muted" style="font-size:12.5px"></span>' : "") +
      (x.caps.forward ? '<button type="button" class="btn" id="ir_fwd">' + O.esc(t(m.forward_draft ? "issue.forward_continue" : "issue.forward")) + "</button>" : "") +
      '<span style="flex:1"></span>' +
      (x.caps.reply ? '<button type="button" class="btn pri" id="ir_send">' + O.esc(t(up ? "issue.comment_btn" : "issue.reply_btn")) + "</button>" : "") + "</div>" +
      (x.status === "active" && x.need_reply && !m.done_at ? '<div class="istrail"><span>' + O.icon("bell", 12) + " " + O.esc(t("issue.remind_info", { n: m.remind_count })) +
        (m.next_remind ? " · " + O.esc(t("issue.next_remind", { at: m.next_remind })) : "") + "</span></div>" : "") + "</div>";
    var b;
    if ((b = document.getElementById("ir_pick"))) b.addEventListener("click", function () {
      O.pickFiles({ multiple: true }, function (fl) { replyFiles = replyFiles.concat(fl); document.getElementById("ir_files").textContent = replyFiles.map(function (f) { return f.name; }).join(t("common.list_sep")); });
    });
    if ((b = document.getElementById("ir_send"))) b.addEventListener("click", function () {
      var txt = document.getElementById("ir_text").value.trim();
      document.getElementById("ir_err").textContent = "";
      if (!txt) { document.getElementById("ir_err").textContent = t(up ? "issue.err.comment_required" : "issue.err.reply_required"); return; }
      this.disabled = true;
      var btn = this;
      O.upload(api("/" + x.id + "/reply"), replyFiles, { reply: txt }).then(function (res) {
        O.status(t(up ? "issue.commented" : res.late ? "issue.replied_late" : "issue.replied")); O.pulse(); reload(x.id);
      }, function (e) { btn.disabled = false; if (e && e.fields && e.fields.reply) document.getElementById("ir_err").textContent = e.fields.reply; else O.failed(e); });
    });
    if ((b = document.getElementById("ir_fwd"))) b.addEventListener("click", function () {
      O.api("POST", api("/" + x.id + "/forward"), {}).then(function (res) {
        switchBox("mine");
        cur = null;
        loadList().then(function () { return open(res.id); }).then(function () {
          if (cur && cur.id === res.id && cur.caps && cur.caps.edit) { O.status(t("issue.forward_hint")); sendDialog(cur); }
        });
      }, O.failed);
    });
    if ((b = document.getElementById("ir_fwdopen"))) b.addEventListener("click", function (e) { e.preventDefault(); open(m.forward.id); });
  }

  /* opening a received item marks it read */
  function markRead(x) {
    var item = list.filter(function (y) { return y.id === x.id; })[0];
    if (x.status !== "active" || (item ? item.read : !!x.mine.read_at)) return Promise.resolve();
    return O.api("POST", api("/" + x.id + "/read"), {}).then(function () {
      if (item) item.read = true;
      O.pulse();
      return refreshMeta().then(drawLeft);
    }, O.failed);
  }

  function open(id) {
    return O.api("GET", api("/" + id)).then(function (x) {
      var want = x.role === "owner" ? "mine" : "in", switched = state.box !== want;
      if (switched) switchBox(want);
      if (x.role === "owner") { if (x.caps.edit) editor(x); else ownerView(x); }
      else recipientView(x);
      var after = function () {
        if (focusId !== x.id) return;
        if (!list.some(function (y) { return y.id === x.id; }) && state.filter !== FILTERS[state.box][state.box === "in" ? 1 : 0]) {
          // a filter hides the item: show everything so it can be highlighted
          state.filter = FILTERS[state.box][state.box === "in" ? 1 : 0];
          state.page = 1;
          return loadList().then(after);
        }
        focusId = 0;
        O.focusBar(t("issue.located", { title: x.title }));
        O.flash(document.querySelector('.nbi[data-id="' + x.id + '"]'));
        O.pulse();
      };
      return (switched ? loadList() : Promise.resolve(drawLeft())).then(function () {
        return x.role === "recipient" ? markRead(x) : null;
      }).then(after);
    }, function (e) { focusId = 0; O.failed(e); cur = null; });
  }

  window.addEventListener("beforeunload", function (e) {
    if (dirty) { e.preventDefault(); e.returnValue = ""; }
  });

  shell();
  refreshMeta().then(function () {
    if (FILTERS[state.box] === undefined) state.box = meta.pending ? "in" : "mine";
    if (FILTERS[state.box].indexOf(state.filter) < 0) state.filter = FILTERS[state.box][0];
    return loadList();
  }, O.failed);
})();
