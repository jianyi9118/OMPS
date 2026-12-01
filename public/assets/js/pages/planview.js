/*
 * Plan views (design §9.4.1): the same plans read by time, by project, by person, or grouped in any order.
 * Each plan has two coordinates whatever way it was built: the projects above it (row.proj, from the server)
 * and its own period (year › quarter › month › week › day, from its dates). A view only groups by them.
 * OMPS.planView.controls(el, view, opts) draws the switch; .arrange(rows, view, ctx) returns the grouped list.
 */
(function () {
  "use strict";
  var O = window.OMPS, t = O.t;
  var PRESETS = { tree: null, time: ["time"], project: ["project", "time"], person: ["person", "project", "time"], custom: null };
  var ALL_DIMS = ["person", "dept", "project", "time"];
  var DEPTHS = ["annual", "quarter", "month", "week", "day"]; // "time down to": 1..5
  var LV_N = { annual: 1, quarter: 2, month: 3, week: 4, day: 5 };

  /* ---------- the view a page opens with: address bar, then the person's last choice, then the plain tree ---------- */
  function normalize(v, mine) {
    v = v || {};
    var dimsOk = mine ? ["project", "time"] : ALL_DIMS;
    var out = { by: PRESETS.hasOwnProperty(v.by) ? v.by : "tree", to: Math.min(5, Math.max(1, +v.to || 5)), root: +v.root || 0, done: !!v.done, dims: [] };
    if (mine && out.by === "person") out.by = "tree";
    (Array.isArray(v.dims) ? v.dims : []).forEach(function (d) { if (dimsOk.indexOf(d) >= 0 && out.dims.indexOf(d) < 0) out.dims.push(d); });
    if (PRESETS[out.by]) out.dims = PRESETS[out.by].slice();
    return out;
  }
  function initial(saved, mine) {
    var v = normalize(saved, mine), by = O.qs("by");
    if (by && PRESETS.hasOwnProperty(by) && !(mine && by === "person")) {
      v.by = by;
      if (PRESETS[by]) v.dims = PRESETS[by].slice();
    }
    if (O.qs("to")) v.to = Math.min(5, Math.max(1, +O.qs("to") || 5));
    if (O.qs("root")) v.root = +O.qs("root") || 0;
    return v;
  }

  /* ---------- dates (UTC, so no daylight saving) ---------- */
  function D(s) { var a = String(s).split("-"); return new Date(Date.UTC(+a[0], a[1] - 1, +a[2])); }
  function add(x, n) { return new Date(x.getTime() + n * 864e5); }
  function dow(x) { return (x.getUTCDay() + 6) % 7; }
  function pad(n, w) { var s = String(n); while (s.length < (w || 2)) s = "0" + s; return s; }
  function isoWeek(x) {
    var th = add(x, 3 - dow(x)), y = th.getUTCFullYear(), j = D(y + "-01-04"), w1 = add(j, -dow(j));
    return { y: y, w: Math.round((th - w1) / 6048e5) + 1, thu: th, mon: add(x, -dow(x)) };
  }
  function md(x) { return (x.getUTCMonth() + 1) + "/" + x.getUTCDate(); }
  function ymd(x) { return new Date(x).toISOString().slice(0, 10); }

  /* The periods of a plan from the year down to its own level, at most `to` deep. A week belongs to the
     month of its Thursday (the month holding most of its days), as in the report statistics. Plans longer
     than a year have no period of their own: they are listed directly under their main plan or project. */
  function timePath(r, to) {
    if (r.level === "long") return [];
    var n = LV_N[r.level] || 1, s = D(r.start), ref = n >= 4 ? isoWeek(s).thu : s;
    var y = ref.getUTCFullYear(), m = ref.getUTCMonth(), q = Math.floor(m / 3), out = [];
    out.push({ k: "Y" + y, s: y + "-01-01", e: y + "-12-31", lv: "annual", label: t("plan.tl.year", { y: y }) });
    if (n >= 2) out.push({ k: "Q" + y + q, s: ymd(Date.UTC(y, q * 3, 1)), e: ymd(Date.UTC(y, q * 3 + 3, 0)), lv: "quarter", label: t("plan.tl.q" + (q + 1)) });
    if (n >= 3) out.push({ k: "M" + y + pad(m), s: ymd(Date.UTC(y, m, 1)), e: ymd(Date.UTC(y, m + 1, 0)), lv: "month", label: t("plan.tl.m", { m: m + 1 }) });
    if (n >= 4) { var w = isoWeek(s); out.push({ k: "W" + w.y + pad(w.w), s: ymd(w.mon), e: ymd(add(w.mon, 6)), lv: "week", label: t("plan.tl.w", { w: w.w }) + " · " + md(w.mon) + "–" + md(add(w.mon, 6)) }); }
    if (n >= 5) out.push({ k: "D" + r.start, s: r.start, e: r.start, lv: "day", label: t("plan.view.day", { m: s.getUTCMonth() + 1, d: s.getUTCDate(), wd: t("plan.view.wd" + (dow(s) + 1)) }) });
    return out.slice(0, to);
  }

  function finished(r) { return r.status === "done" || (r.progress !== undefined && r.progress >= 100); }
  function late(r, today) { return r.status === "active" && r.end < today && !(r.progress >= 100); }

  /*
   * Group the rows. view: {dims, to, done}; ctx: {today, closed}.
   * A main plan (the top of each branch in the list) is the heading of its branch: its own row heads the group
   * and the grouping happens inside it. It is the outermost level unless people or departments come first in
   * the order (by person: person › main plan › project › time). A project with plans under it heads its group too.
   * Heading plans are also placed under their own assignees, as a plain row where nothing else of that person is.
   * A plan without a project or without a period of its own simply skips that level: no groups are made up.
   * Returns display entries in order: {g: true, key, depth, seg, n, avg, late, plan, closed} for a heading,
   * {g: false, depth, r, collab, crumb} for a plan.
   */
  function arrange(rows, view, ctx) {
    var dims = view.dims, useProj = dims.indexOf("project") >= 0, usePerson = dims.indexOf("person") >= 0, useDept = dims.indexOf("dept") >= 0;
    var byId = {}, seq = {};
    rows.forEach(function (r, i) { byId[r.id] = r; seq[r.id] = i; });
    function topOf(r) { while (r.parent_id !== null && byId[r.parent_id]) r = byId[r.parent_id]; return r.id; }
    var items = rows.filter(function (r) { return !r.context && !(view.done && finished(r)); });
    var under = {}, hasKids = {};
    items.forEach(function (r) {
      var tp = topOf(r);
      r._top = tp;
      if (tp !== r.id) hasKids[tp] = true;
      r.proj.forEach(function (p) { under[p.id] = true; });
    });
    function node(key, seg) { return { key: key, seg: seg, kids: {}, order: [], rows: [] }; }
    var top = node("", null);
    // the main plan level comes before the first project or time level; people and departments may come first
    var mainAt = dims.length;
    dims.forEach(function (d, i) { if ((d === "project" || d === "time") && i < mainAt) mainAt = i; });
    items.forEach(function (r) {
      var isMain = r._top === r.id && !!hasKids[r.id];                       // heads its branch
      var isProj = !isMain && useProj && r.kind === "project" && !!under[r.id]; // heads its project group
      var inst = [null];
      if (usePerson || useDept) {
        inst = r.assignees.length ? r.assignees.map(function (id, i) { return { id: id, name: r.assignee_names[i], dept: (r.assignee_depts || [])[i] || "" }; })
          : [{ id: 0, name: t("plan.view.nobody"), dept: "" }];
        if (!usePerson) { var seen = {}; inst = inst.filter(function (x) { if (seen["d" + x.dept]) return false; seen["d" + x.dept] = 1; return true; }); }
      }
      inst.forEach(function (who) {
        var segs = [], stop = false;
        function add(sg) { if (!stop) segs.push(sg); }
        function addMain() {
          if (r._top === r.id && !isMain) return; // a main plan with nothing under it is a plain row
          add({ k: "T" + r._top, type: "main", id: r._top, label: byId[r._top].title });
          if (isMain) stop = true;
        }
        dims.forEach(function (dm, i) {
          if (i === mainAt) addMain();
          if (dm === "person") add({ k: "P" + who.id, o: who.name, rk: who.id ? 1 : 2, type: "person", label: who.name, sub: who.dept });
          else if (dm === "dept") add({ k: "D" + who.dept, o: who.dept, rk: who.dept ? 1 : 2, type: "dept", label: who.dept || t("plan.no_dept") });
          else if (dm === "project") {
            var pp = r.proj.filter(function (x) { return x.id !== r._top; });
            pp.forEach(function (x, j) { add({ k: "J" + x.id, type: "project", id: x.id, label: x.title, sub: j > 0 }); });
            if (isProj) { add({ k: "J" + r.id, type: "project", id: r.id, label: r.title, sub: pp.length > 0 }); stop = true; }
          } else timePath(r, view.to).forEach(function (x) { x.type = "time"; add(x); });
        });
        if (mainAt === dims.length) addMain();
        var n = top, key = "";
        segs.forEach(function (sg) {
          key += "/" + sg.k;
          if (!n.kids[sg.k]) { n.kids[sg.k] = node(key, sg); n.order.push(sg.k); }
          n = n.kids[sg.k];
        });
        var e = { r: r, collab: usePerson && r.assignees.length > 1 };
        if (isMain || isProj) n.self = e; else n.rows.push(e);
      });
    });
    /*
     * One level is listed from early to late: plans by their start, groups of periods by the period's start,
     * main plans and projects by their own start (or by the earliest plan in them when the plan is not in the
     * list). Same start: the longer one first, as in the tree. People and departments are listed by name.
     */
    function span(n) {
      if (n.span) return n.span;
      var sg = n.seg, p = sg && sg.id && byId[sg.id];
      if (sg && sg.type === "time") n.span = [sg.s, sg.e];
      else if (p) n.span = [p.start, p.end];
      else {
        var lo = "9999", hi = "0000";
        n.rows.forEach(function (e) { if (e.r.start < lo) lo = e.r.start; if (e.r.end > hi) hi = e.r.end; });
        n.order.forEach(function (k) { var x = span(n.kids[k]); if (x[0] < lo) lo = x[0]; if (x[1] > hi) hi = x[1]; });
        n.span = [lo, hi];
      }
      return n.span;
    }
    function named(x) { return !!x.k && (x.k.seg.type === "person" || x.k.seg.type === "dept"); }
    function cmp(a, b) {
      var na = named(a), nb = named(b);
      if (na && nb) {
        var d = (a.k.seg.rk === undefined ? 1 : a.k.seg.rk) - (b.k.seg.rk === undefined ? 1 : b.k.seg.rk);
        return d || String(a.k.seg.o).localeCompare(String(b.k.seg.o));
      }
      if (na !== nb) return na ? 1 : -1;
      if (a.s !== b.s) return a.s < b.s ? -1 : 1;
      if (a.e !== b.e) return a.e > b.e ? -1 : 1;
      return a.q - b.q;
    }
    function entries(n) {
      return n.rows.map(function (e) { return { r: e, s: e.r.start, e: e.r.end, q: seq[e.r.id] }; })
        .concat(n.order.map(function (key) { var k = n.kids[key], sp = span(k); return { k: k, s: sp[0], e: sp[1], q: k.seg.id && seq[k.seg.id] !== undefined ? seq[k.seg.id] : 1e6 }; }))
        .sort(cmp);
    }
    function bare(n) { return !n.rows.length && !n.order.length && !!n.self; } // a heading with nothing under it here
    function plansIn(n, acc) {
      if (bare(n)) acc[n.self.r.id] = n.self.r;
      n.rows.forEach(function (e) { acc[e.r.id] = e.r; });
      n.order.forEach(function (k) { plansIn(n.kids[k], acc); });
      return acc;
    }
    var out = [];
    function item(e, depth) {
      out.push({ g: false, id: e.r.id, depth: depth, r: e.r, collab: e.collab,
        crumb: useProj ? "" : e.r.proj.filter(function (x) { return x.id !== e.r._top && x.id !== e.r.id; }).map(function (x) { return x.title; }).join(" › ") });
    }
    function group(k, depth) {
      if (bare(k)) { item(k.self, depth); return; }
      var list = Object.keys(plansIn(k, {})).map(function (id) { return byId[id]; });
      var sum = 0, has = 0;
      list.forEach(function (r) { if (r.progress !== undefined) { sum += +r.progress; has++; } });
      var plan = (k.seg.type === "project" || k.seg.type === "main") && byId[k.seg.id] && !byId[k.seg.id].context ? byId[k.seg.id] : null;
      var closed = !!ctx.closed[k.key];
      out.push({ g: true, id: plan ? plan.id : undefined, key: k.key, depth: depth, seg: k.seg, n: list.length, avg: has ? Math.round(sum / has) : null,
        late: list.filter(function (r) { return late(r, ctx.today); }).length, plan: plan, closed: closed });
      if (!closed) walk(k, depth + 1);
    }
    function walk(n, depth) {
      entries(n).forEach(function (x) { if (x.k) group(x.k, depth); else item(x.r, depth); });
    }
    walk(top, 0);
    return out;
  }

  /* ---------- the switch (on the page) and the grouping order (in the filter dialog) ---------- */
  function ways(mine) { return ["tree", "time", "project"].concat(mine ? [] : ["person"]).concat(["custom"]); }
  function waysHtml(v, mine) {
    return ways(mine).map(function (w) { return '<button type="button" class="btn' + (w === v.by ? " pri" : "") + '" data-by="' + w + '">' + O.esc(t("plan.view.by." + w)) + "</button>"; }).join("");
  }
  /* switch the way of reading; custom starts from what is shown (from the plain tree: project › time) */
  function choose(v, by) {
    if (by === "custom" && v.by === "tree") v.dims = ["project", "time"];
    v.by = by;
    if (PRESETS[by]) v.dims = PRESETS[by].slice();
  }
  function orderText(v) { return v.dims.length ? v.dims.map(function (d) { return t("plan.view.dim." + d); }).join(" › ") : t("plan.view.flat"); }
  /* the grouping order: each level can move earlier or later or be removed; missing ones can be added */
  function orderEditor(el, v, mine) {
    function draw() {
      var miss = (mine ? ["project", "time"] : ALL_DIMS).filter(function (d) { return v.dims.indexOf(d) < 0; });
      el.innerHTML = '<span class="chips pv-order">' + (v.dims.length ? v.dims.map(function (d, i) {
        return (i ? '<span class="muted">›</span>' : "") + '<span class="chip on">' + O.esc(t("plan.view.dim." + d)) +
          '<button type="button" data-mv="' + i + '" data-dir="-1" title="' + O.esc(t("plan.view.earlier")) + '"' + (i ? "" : " disabled") + ">‹</button>" +
          '<button type="button" data-mv="' + i + '" data-dir="1" title="' + O.esc(t("plan.view.later")) + '"' + (i < v.dims.length - 1 ? "" : " disabled") + ">›</button>" +
          '<button type="button" data-rm="' + i + '" title="' + O.esc(t("plan.view.remove")) + '">×</button></span>';
      }).join("") : '<span class="muted">' + O.esc(t("plan.view.flat")) + "</span>") +
        miss.map(function (d) { return '<button type="button" class="chip" data-add="' + d + '">' + O.icon("plus", 12) + " " + O.esc(t("plan.view.dim." + d)) + "</button>"; }).join("") + "</span>";
    }
    el.onclick = function (e) {
      var b = e.target.closest ? e.target.closest("button") : null;
      if (!b || b.disabled) return;
      var a = b.dataset;
      if (a.mv !== undefined) { var i = +a.mv, j = i + (+a.dir), x = v.dims[i]; v.dims[i] = v.dims[j]; v.dims[j] = x; }
      else if (a.rm !== undefined) v.dims.splice(+a.rm, 1);
      else if (a.add) v.dims.push(a.add);
      else return;
      draw();
    };
    draw();
  }

  /* remember the choice for this person and put it in the address bar, so a copied link opens the same view */
  var saveTimer = 0;
  function remember(mode, v) {
    try {
      var u = new URL(window.location.href);
      ["by", "to", "root"].forEach(function (k) { u.searchParams.delete(k); });
      if (v.by !== "tree") { u.searchParams.set("by", v.by); u.searchParams.set("to", String(v.to)); }
      if (v.root) u.searchParams.set("root", String(v.root));
      window.history.replaceState(null, "", u.pathname + u.search + u.hash);
    } catch (e) { /* old browser: the address stays as it was */ }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      O.api("PUT", "/api/v1/plans/view", { mode: mode, by: v.by, dims: v.dims, to: v.to, root: v.root, done: v.done }).then(null, function () { /* not essential */ });
    }, 800);
  }

  O.planView = { waysHtml: waysHtml, choose: choose, orderText: orderText, orderEditor: orderEditor, arrange: arrange, initial: initial, remember: remember, timePath: timePath, DEPTHS: DEPTHS };
})();
