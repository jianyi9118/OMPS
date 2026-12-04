/*
 * 工作报告 → 综合报告 and the report documents (design §10, v0.59), used by workreport.js:
 *   OMPS.reports.editor(el, opts)        conditions on the left, the report on the right, one box per task section;
 *                                        生成报告 stores it (opts.report: edit a stored one instead)
 *   OMPS.reports.preview(el, id, opts)   the paper, versions, print, download, documents
 *   OMPS.reports.manualForm(done) / uploadDocs(id, done) / remove(r, done) / meta()
 * Editing a report changes only the report, never anybody's results.
 */
(function () {
  "use strict";
  var O = window.OMPS, t = O.t;
  var META = null;
  var gen = { start: "", end: "", quick: "month", allTasks: true, tasks: {}, allPeople: true, people: {} };

  function meta() {
    if (META) return Promise.resolve(META);
    return O.api("GET", "/api/v1/reports/meta").then(function (m) { META = m; return m; });
  }
  function para(s) { return O.esc(s || "").replace(/\n/g, "<br>"); }
  function pct(v) { return (Math.round((+v || 0) * 10) / 10) + "%"; }
  function autoIntro(c) { return t("report.default_intro", { start: c.start, end: c.end, tasks: c.stats.tasks, items: c.stats.items }); }

  /* ---------- the editor ---------- */
  function setQuick(k) {
    gen.quick = k;
    var r = META.ranges[k];
    if (r) { gen.start = r[0]; gen.end = r[1]; }
  }

  /* opts: {report: stored report to edit (or none: a new one from conditions), onSaved(id), onCancel()} */
  function editor(el, opts) {
    opts = opts || {};
    var d = null, dirty = false;
    meta().then(function () {
      if (opts.report) {
        el.innerHTML = '<div class="card" id="rg_form"></div>';
        d = opts.report;
        drawForm();
        return;
      }
      if (!gen.start) setQuick("month");
      el.innerHTML = '<div class="split rg-split"><div class="card rcfg"><div class="card-h">' + O.esc(t("report.cond")) + '</div><div class="card-b" id="rg_cfg" style="display:grid;gap:14px"></div></div>' +
        '<div class="card" id="rg_form"></div></div>';
      drawCfg();
      compile();
    }, O.failed);

    function drawCfg() {
      var cfg = el.querySelector("#rg_cfg");
      var quick = [["week", "plan.per.week"], ["month", "plan.per.month"], ["quarter", "report.per.quarter"], ["year", "plan.per.year"]];
      var html = '<div class="fld"><label>' + O.esc(t("report.field.period")) + '</label><div style="display:flex;gap:6px;align-items:center">' + O.dateInput("rg_s", gen.start, ' style="width:120px"') + '<span class="muted">—</span>' + O.dateInput("rg_e", gen.end, ' style="width:120px"') + "</div>" +
        '<div class="chips" style="margin-top:6px">' + quick.map(function (q) { return '<button type="button" class="chip' + (gen.quick === q[0] ? " on" : "") + '" data-quick="' + q[0] + '">' + O.esc(t(q[1])) + "</button>"; }).join("") + '</div><span class="em" id="rg_err_end"></span></div>';
      var nTasks = Object.keys(gen.tasks).length;
      html += '<div class="fld"><label>' + O.esc(t("report.field.tasks")) + '</label><div class="opts"><label><input type="radio" name="rg_ta" value="all"' + (gen.allTasks ? " checked" : "") + "> " + O.esc(t("report.all_tasks")) +
        '</label><label><input type="radio" name="rg_ta" value="pick"' + (gen.allTasks ? "" : " checked") + "> " + O.esc(t("report.pick_tasks")) + "</label></div>";
      if (!gen.allTasks) {
        html += '<div class="rlist">' + (META.tasks.length ? META.tasks.map(function (x) {
          return '<label style="padding-left:' + (x.depth * 14) + 'px"><input type="checkbox" data-task="' + x.id + '"' + (gen.tasks[x.id] ? " checked" : "") + "> " + O.plan.levelPill(x.level) + " " + O.esc(x.title) + "</label>";
        }).join("") : '<span class="muted">' + O.esc(t("plan.empty")) + "</span>") + '</div><span class="muted" style="font-size:12px">' + O.esc(t("report.picked_tasks", { n: nTasks })) + "</span>";
      }
      html += '<span class="em" id="rg_err_plan_ids"></span></div>';
      html += '<div class="fld"><label>' + O.esc(t("report.field.people")) + "</label>";
      if (META.fixed_person) {
        html += '<div class="ro">' + O.esc(META.people.length ? META.people[0].name : "—") + "</div>";
      } else {
        var nPeople = Object.keys(gen.people).length;
        html += '<div class="opts"><label><input type="radio" name="rg_pa" value="all"' + (gen.allPeople ? " checked" : "") + "> " + O.esc(t("report.all_people")) +
          '</label><label><input type="radio" name="rg_pa" value="pick"' + (gen.allPeople ? "" : " checked") + "> " + O.esc(t("report.pick_people")) + "</label></div>";
        if (!gen.allPeople) {
          var groups = [], by = {};
          META.people.forEach(function (p) { var k = p.dept || t("plan.no_dept"); if (!by[k]) { by[k] = []; groups.push(k); } by[k].push(p); });
          html += '<div class="rlist">' + groups.map(function (g) {
            return '<div class="muted" style="font-size:12px;margin-top:4px">' + O.esc(g) + ' <button type="button" class="btn link" data-grp="' + O.esc(g) + '">' + O.esc(t("report.select_dept")) + "</button></div>" +
              by[g].map(function (p) { return '<label><input type="checkbox" data-person="' + p.id + '"' + (gen.people[p.id] ? " checked" : "") + "> " + O.esc(p.name) + "</label>"; }).join("");
          }).join("") + '</div><span class="muted" style="font-size:12px">' + O.esc(t("report.picked_people", { n: nPeople })) + "</span>";
        }
        html += '<span class="em" id="rg_err_person_ids"></span>';
      }
      html += '</div><button type="button" class="btn pri" id="rg_go">' + O.esc(t("report.recompile")) + "</button>";
      cfg.innerHTML = html;
      cfg.onclick = function (e) {
        var b = e.target.closest ? e.target.closest("button") : null;
        if (!b) return;
        if (b.hasAttribute("data-quick")) { setQuick(b.getAttribute("data-quick")); drawCfg(); }
        if (b.hasAttribute("data-grp")) {
          var g = b.getAttribute("data-grp");
          META.people.forEach(function (p) { if ((p.dept || t("plan.no_dept")) === g) gen.people[p.id] = true; });
          drawCfg();
        }
        if (b.id === "rg_go") {
          if (!dirty) { compile(); return; }
          O.confirm({ title: t("report.recompile"), msg: t("report.recompile_confirm"), ok: t("report.recompile"), danger: true }).then(function (ok) { if (ok) compile(); });
        }
      };
      cfg.onchange = function (e) {
        var x = e.target;
        if (x.id === "rg_s") { gen.start = x.value; gen.quick = ""; drawCfg(); }
        if (x.id === "rg_e") { gen.end = x.value; gen.quick = ""; drawCfg(); }
        if (x.name === "rg_ta") { gen.allTasks = x.value === "all"; drawCfg(); }
        if (x.name === "rg_pa") { gen.allPeople = x.value === "all"; drawCfg(); }
        if (x.hasAttribute("data-task")) { if (x.checked) gen.tasks[x.getAttribute("data-task")] = true; else delete gen.tasks[x.getAttribute("data-task")]; drawCfg(); }
        if (x.hasAttribute("data-person")) { if (x.checked) gen.people[x.getAttribute("data-person")] = true; else delete gen.people[x.getAttribute("data-person")]; drawCfg(); }
      };
    }

    function conditions() {
      var body = { start: gen.start, end: gen.end };
      if (!gen.allTasks) body.plan_ids = Object.keys(gen.tasks).map(Number);
      if (!gen.allPeople && !META.fixed_person) body.person_ids = Object.keys(gen.people).map(Number);
      return body;
    }

    /* compile the report for the conditions into the boxes (nothing is stored) */
    function compile() {
      var body = conditions(), btn = el.querySelector("#rg_go");
      ["end", "plan_ids", "person_ids"].forEach(function (k) { var x = el.querySelector("#rg_err_" + k); if (x) x.textContent = ""; });
      if (btn) btn.disabled = true;
      O.api("POST", "/api/v1/reports/preview", body).then(function (res) {
        if (btn) btn.disabled = false;
        d = res;
        d.conditions = body;
        dirty = false;
        drawForm();
      }, function (err) {
        if (btn) btn.disabled = false;
        if (err && err.fields) {
          Object.keys(err.fields).forEach(function (k) { var x = el.querySelector("#rg_err_" + (k === "start" ? "end" : k)); if (x) x.textContent = err.fields[k]; });
          O.status(err.message, "err");
          return;
        }
        O.failed(err);
      });
    }

    function row(label, sub, box) {
      return '<div class="wr-row wr-two"><div class="wr-task"><b>' + O.esc(label) + "</b>" + (sub ? "<small>" + O.esc(sub) + "</small>" : "") + '</div><div class="wr-text">' + box + "</div></div>";
    }
    function drawForm() {
      var form = el.querySelector("#rg_form"), c = d.content;
      var html = row(t("report.field.name"), "", '<input type="text" class="inp" id="rg_title" maxlength="200" style="width:100%" value="' + O.esc(d.title_custom !== undefined ? (d.title_custom || d.title) : d.title) + '">') +
        row(t("report.field.intro"), "", '<textarea rows="2" maxlength="5000" id="rg_intro">' + O.esc(d.intro || autoIntro(c)) + "</textarea>");
      if (!c.sections.length) html += '<div class="wr-row wr-none muted">' + O.esc(t("report.no_sections")) + "</div>";
      c.sections.forEach(function (s, i) {
        var text = s.text !== undefined ? s.text : (s.text_draft || "");
        html += row(t("report.sec_head", { n: i + 1, title: s.plan.title }), t("report.sec_meta", { scope: s.plan.dept || t("plan.unit"), pct: pct(s.progress).replace("%", "") }),
          '<textarea rows="' + Math.min(14, Math.max(3, text.split("\n").length + 1)) + '" maxlength="20000" data-sec="' + s.plan.id + '">' + O.esc(text) + "</textarea>");
      });
      html += row(t("report.field.outro"), "", '<textarea rows="2" maxlength="5000" id="rg_outro" placeholder="' + O.esc(t("wr.ph.other")) + '">' + O.esc(d.outro || "") + "</textarea>");
      html += '<div class="wr-foot"><span class="muted">' + O.esc(t("report.as_of", { time: d.as_of })) + '</span><span class="sp"></span>' +
        (opts.report ? '<button type="button" class="btn" id="rg_cancel">' + O.esc(t("common.cancel")) + "</button>" : "") +
        '<button type="button" class="btn pri" id="rg_save">' + O.esc(t(opts.report ? "common.save" : "report.generate")) + "</button></div>";
      form.innerHTML = html;
      form.oninput = function () { dirty = true; };
      form.onclick = function (e) {
        var b = e.target.closest ? e.target.closest("button") : null;
        if (!b) return;
        if (b.id === "rg_cancel" && opts.onCancel) opts.onCancel();
        if (b.id === "rg_save") save(b);
      };
    }

    function save(btn) {
      var form = el.querySelector("#rg_form");
      var body = { title: form.querySelector("#rg_title").value, intro: form.querySelector("#rg_intro").value, outro: form.querySelector("#rg_outro").value,
        texts: Array.prototype.map.call(form.querySelectorAll("[data-sec]"), function (x) { return { plan_id: +x.getAttribute("data-sec"), text: x.value }; }) };
      btn.disabled = true;
      var req;
      if (opts.report) {
        body.version = d.current;
        req = O.api("PUT", "/api/v1/reports/" + d.id, body).then(function (r) { O.status(t("report.saved", { n: r.version })); return d.id; });
      } else {
        Object.keys(d.conditions).forEach(function (k) { body[k] = d.conditions[k]; });
        req = O.api("POST", "/api/v1/reports/generate", body).then(function (r) { O.status(t("report.saved_to_list")); return r.id; });
      }
      req.then(function (id) { dirty = false; if (opts.onSaved) opts.onSaved(id); }, function (err) { btn.disabled = false; O.failed(err); });
    }

    return { dirty: function () { return dirty; } };
  }

  /* ---------- the paper ---------- */
  function itemHtml(it) {
    return '<div style="padding-left:16px;font-size:13px">' + O.pill(O.plan.label(it.plan), "ok") + " <b>" + O.esc(it.person) + O.esc(t("common.colon")) + "</b>" + para(it.done) +
      (it.problems ? '<div class="muted" style="padding-left:4px">' + O.esc(t("report.problems", { text: it.problems })) + "</div>" : "") + "</div>";
  }
  function paperHtml(d) {
    var h = '<h3 class="ptitle">' + O.esc(d.title) + "</h3>";
    if (d.kind === "manual") {
      if (d.start) h += '<div class="pmeta">' + O.esc(t("report.period", { start: d.start, end: d.end })) + "</div>";
      h += d.body ? '<div style="line-height:1.8">' + para(d.body) + "</div>" : '<p class="muted">' + O.esc(t("report.body_empty")) + "</p>";
      return h;
    }
    var c = d.content, sep = t("common.list_sep");
    h += '<div class="pmeta">' + O.esc(c.tasks === null ? t("report.meta_all_tasks") : t("report.meta_tasks", { list: c.tasks.join(sep) })) + " · " +
      O.esc(c.people === null ? t("report.meta_all_people") : t("report.meta_people", { list: c.people.join(sep) })) + "</div>";
    h += '<div class="rtxt">' + para(d.intro || autoIntro(c)) + "</div>";
    if (!c.sections.length) h += '<p class="muted">' + O.esc(t("report.no_sections")) + "</p>";
    c.sections.forEach(function (s, i) {
      h += '<div class="rsec">' + O.esc(t("report.sec_head", { n: i + 1, title: s.plan.title })) + "<em>" + O.esc(t("report.sec_meta", { scope: s.plan.dept || t("plan.unit"), pct: pct(s.progress).replace("%", "") })) + "</em></div>";
      // written in the editor: the text as it was saved
      if (s.text !== undefined) { h += '<div class="rsec-t">' + para(s.text) + "</div>"; return; }
      if (s.own.length) h += '<div class="muted" style="font-size:12.5px">' + O.esc(t("report.own_results")) + "</div>" + s.own.map(itemHtml).join("");
      s.children.forEach(function (ch, j) {
        var m = t("report.child_meta", { people: ch.assignees.join(sep), pct: pct(ch.progress).replace("%", "") });
        h += '<div style="display:grid;gap:3px;padding-left:8px"><b>' + O.esc(t("report.child_head", { n: j + 1, title: ch.plan.title })) + ' <span class="muted mono" style="font-weight:400">' + O.esc(O.plan.label(ch.plan)) + "</span></b>" +
          '<span class="muted" style="font-size:12.5px">' + O.esc(m) + (ch.own.length ? "" : " · " + O.esc(t(ch.below.length ? "report.no_own_below" : "report.no_results"))) + "</span>" +
          (ch.own.length ? ch.own : ch.below).map(itemHtml).join("") + "</div>";
      });
      if (!s.own.length && !s.children.length) h += '<p class="muted">' + O.esc(t("report.no_results")) + "</p>";
    });
    if (d.outro) h += '<div class="rtxt">' + para(d.outro) + "</div>";
    h += '<div class="pfoot"><span>' + O.esc(t("report.as_of", { time: d.as_of })) + "</span><span>" + (d.version ? "v" + d.version : "") + "</span></div>";
    return h;
  }

  /* ---------- preview of a stored report ---------- */
  /* opts: {back(), edit(d): open the editor for a generated report} */
  function preview(el, id, opts, v) {
    opts = opts || {};
    meta().then(function () { return O.api("GET", "/api/v1/reports/" + id, null, { v: v }); }).then(function (d) {
      var old = d.version !== d.current;
      el.innerHTML = '<div class="card"><div class="rtool">' +
        '<button type="button" class="btn" id="pv_back">' + O.icon("back", 14) + " " + O.esc(t("wr.tab.list")) + "</button>" +
        "<b>v" + d.version + "</b>" + (old ? O.pill(t("report.old_version", { n: d.current }), "warn") : "") + (d.as_of ? '<span class="muted">' + O.esc(t("report.as_of", { time: d.as_of })) + "</span>" : "") +
        '<span class="sp"></span>' +
        (old ? "" : '<button type="button" class="btn" id="pv_edit">' + O.icon("edit", 14) + " " + O.esc(t("common.edit")) + "</button>") +
        (d.versions.length > 1 ? '<button type="button" class="btn" id="pv_ver">' + O.esc(t("report.versions")) + " ▾</button>" : "") +
        (META.can_export ? '<button type="button" class="btn" id="pv_print">' + O.esc(t("report.print")) + '</button><button type="button" class="btn pri" id="pv_dl">' + O.icon("download", 14) + " " + O.esc(t("report.download")) + " ▾</button>" : "") +
        '<button type="button" class="btn danger" id="pv_del">' + O.icon("trash", 14) + " " + O.esc(t("common.delete")) + "</button>" +
        '</div><div class="paperwrap"><div class="paper" id="pv_paper">' + paperHtml(d) + "</div></div></div>" +
        '<div class="card"><div class="card-h">' + O.esc(t("report.docs", { n: d.docs.length })) + '<span class="r"><button type="button" class="btn sm" id="pv_up">' + O.icon("upload", 14) + " " + O.esc(t("report.upload")) + "</button></span></div>" +
        '<div class="card-b" id="pv_docs">' + docsHtml(d.docs) + "</div></div>";
      var again = function () { preview(el, id, opts, v); };
      el.querySelector(".rtool").addEventListener("click", function (e) {
        var b = e.target.closest ? e.target.closest("button") : null;
        if (!b) return;
        if (b.id === "pv_back" && opts.back) opts.back();
        if (b.id === "pv_edit") { if (d.kind === "gen" && opts.edit) opts.edit(d); else editManual(d, function () { preview(el, id, opts); }); }
        if (b.id === "pv_ver") O.dropdown(b, d.versions.map(function (x) { return { t: t("report.version_item", { n: x.no, at: x.at.slice(0, 16), by: x.by || "—" }), on: x.no === d.version, fn: function () { preview(el, id, opts, x.no === d.current ? null : x.no); } }; }));
        if (b.id === "pv_print") printPaper(d);
        if (b.id === "pv_dl") O.docChoices("report").then(function (list) {
          var dl = function (q) { window.location.href = O.url("/api/v1/reports/" + id + "/download", Object.assign({ v: old ? d.version : "" }, q)); };
          var items = list.length > 1 ? list.map(function (c) { return { t: t("report.dl_word_tpl", { name: c.name }), fn: function () { dl({ format: "docx", tpl: c.id }); } }; })
            : [{ t: t("report.dl_word"), fn: function () { dl({ format: "docx" }); } }];
          if (d.kind === "gen") items.push({ t: t("report.dl_excel"), fn: function () { dl({ format: "xlsx" }); } });
          O.dropdown(b, items);
        }, O.failed);
        if (b.id === "pv_del") remove(d, function () { if (opts.back) opts.back(); });
      });
      el.querySelector("#pv_up").addEventListener("click", function () { uploadDocs(id, again); });
      el.querySelector("#pv_docs").addEventListener("click", function (e) {
        var b = e.target.closest ? e.target.closest("[data-delfile]") : null;
        if (!b) return;
        O.confirm({ title: t("report.doc_delete"), msg: t("report.doc_delete_confirm"), ok: t("common.delete"), danger: true }).then(function (ok) {
          if (ok) O.api("DELETE", "/api/v1/files/" + b.getAttribute("data-delfile")).then(function () { O.status(t("common.deleted")); again(); }, O.failed);
        });
      });
    }, O.failed);
  }

  function docsHtml(docs) {
    if (!docs.length) return '<span class="muted">' + O.esc(t("report.no_docs")) + "</span>";
    return '<div class="isfiles">' + docs.map(function (f) {
      return '<div class="isf"><span class="grow"><a class="lk" href="' + O.esc(O.url("/api/v1/files/" + f.relation_id)) + '">' + O.esc(f.name) + '</a> <span class="muted" style="font-size:12px">' + O.esc(O.fileSize(f.size) + " · " + f.at.slice(0, 16)) + "</span></span>" +
        (f.ext === "pdf" || f.image ? '<a class="ib" target="_blank" rel="noopener" href="' + O.esc(O.url("/api/v1/files/" + f.relation_id, { inline: 1 })) + '" title="' + O.esc(t("file.preview")) + '">' + O.icon("eye") + "</a>" : "") +
        '<button type="button" class="ib danger" data-delfile="' + f.relation_id + '" title="' + O.esc(t("common.delete")) + '">' + O.icon("trash") + "</button></div>";
    }).join("") + "</div>";
  }

  function printPaper(d) {
    var area = document.createElement("div");
    area.id = "printArea";
    area.className = "printpage";
    area.innerHTML = '<div class="paper">' + paperHtml(d) + "</div>";
    document.body.appendChild(area);
    document.body.classList.add("printing");
    var done = false;
    var cleanup = function () {
      if (done) return;
      done = true;
      document.body.classList.remove("printing");
      if (area.parentNode) area.parentNode.removeChild(area);
    };
    window.addEventListener("afterprint", cleanup, { once: true });
    O.api("POST", "/api/v1/reports/" + d.id + "/printed", {}, { v: d.version !== d.current ? d.version : "" }).then(null, function () { /* the log is best effort */ });
    window.print();
    setTimeout(cleanup, 1000);
  }

  /* ---------- hand-written reports and documents ---------- */
  function uploadDocs(id, done) {
    O.pickFiles({ multiple: true }, function (files) {
      O.upload("/api/v1/reports/" + id + "/files", files).then(function () { O.status(t("file.uploaded", { n: files.length })); if (done) done(); }, O.failed);
    });
  }

  function editManual(d, done) {
    var f = O.form([
      { name: "title", label: t("report.field.name"), req: true, max: 200, span2: true },
      { name: "start", label: t("report.field.start"), type: "date", req: true },
      { name: "end", label: t("report.field.end"), type: "date", req: true },
      { name: "body", label: t("report.field.body"), type: "textarea", rows: 12, max: 50000 }
    ], { title: d.title, start: d.start, end: d.end, body: d.body });
    O.modal({ title: t("report.edit"), width: 760, sticky: true, body: f.el, buttons: [{ t: t("common.cancel") }, { t: t("common.save"), cls: "pri", fn: function () {
      var body = f.values();
      body.version = d.current;
      return O.submit(f, O.api("PUT", "/api/v1/reports/" + d.id, body)).then(function (r) { O.status(t("report.saved", { n: r.version })); if (done) done(); });
    } }] });
  }

  function manualForm(done) {
    meta().then(function () {
      var m = META.ranges.month;
      var f = O.form([
        { name: "title", label: t("report.field.name"), req: true, max: 200, span2: true },
        { name: "start", label: t("report.field.start"), type: "date", req: true },
        { name: "end", label: t("report.field.end"), type: "date", req: true },
        { name: "body", label: t("report.field.body"), type: "textarea", rows: 10, max: 50000 }
      ], { start: m[0], end: m[1] });
      var files = [];
      var fl = document.createElement("div");
      fl.className = "fld";
      fl.style.marginTop = "10px";
      var drawFiles = function () {
        fl.innerHTML = "<label>" + O.esc(t("report.docs_label")) + "</label>" + (files.length ? '<div class="isfiles">' + files.map(function (x, i) {
          return '<div class="isf"><span class="grow">' + O.esc(x.name) + ' <span class="muted" style="font-size:12px">' + O.esc(O.fileSize(x.size)) + '</span></span><button type="button" class="ib danger" data-rm="' + i + '" title="' + O.esc(t("common.delete")) + '">' + O.icon("trash") + "</button></div>";
        }).join("") + "</div>" : "") + '<div style="margin-top:6px"><button type="button" class="btn sm" data-pick="1">' + O.icon("upload", 14) + " " + O.esc(t("file.choose")) + "</button></div>";
      };
      drawFiles();
      fl.addEventListener("click", function (e) {
        var b = e.target.closest ? e.target.closest("button") : null;
        if (!b) return;
        if (b.hasAttribute("data-pick")) O.pickFiles({ multiple: true }, function (list) { files = files.concat(list); drawFiles(); });
        if (b.hasAttribute("data-rm")) { files.splice(+b.getAttribute("data-rm"), 1); drawFiles(); }
      });
      var box = document.createElement("div");
      box.appendChild(f.el);
      box.appendChild(fl);
      O.modal({ title: t("report.new_manual"), width: 760, sticky: true, body: box, buttons: [{ t: t("common.cancel") }, { t: t("common.save"), cls: "pri", fn: function () {
        return O.submit(f, O.upload("/api/v1/reports/manual", files, f.values())).then(function (r) { O.status(t("common.saved")); if (done) done(r.id); });
      } }] });
    }, O.failed);
  }

  function remove(r, done) {
    O.confirm({ title: t("report.delete"), msg: t("report.delete_confirm", { title: r.title }), ok: t("common.delete"), danger: true }).then(function (ok) {
      if (!ok) return;
      O.api("DELETE", "/api/v1/reports/" + r.id).then(function () { O.status(t("common.deleted")); if (done) done(); }, O.failed);
    });
  }

  O.reports = { meta: meta, editor: editor, preview: preview, paperHtml: paperHtml, manualForm: manualForm, editManual: editManual, uploadDocs: uploadDocs, remove: remove };
})();
