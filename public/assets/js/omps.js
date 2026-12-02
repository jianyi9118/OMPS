/*
 * OMPS front-end core (no third-party libraries).
 * OMPS.t()  translation    OMPS.api()  JSON API with CSRF    OMPS.modal()/confirm()  dialogs
 * OMPS.form()  form builder    OMPS.table()  table with icon actions    OMPS.status()  status bar
 * All visible text comes from the language pack in #omps-boot (design §16).
 */
(function (w, d) {
  "use strict";

  var bootEl = d.getElementById("omps-boot");
  var BOOT = bootEl ? JSON.parse(bootEl.textContent || "{}") : {};
  var I18N = BOOT.i18n || {};
  var handlers = {};

  function esc(v) {
    if (v === null || v === undefined) return "";
    return String(v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* translation: {name} placeholders; a param {t: "key"} is itself translated */
  function t(key, params) {
    var s = Object.prototype.hasOwnProperty.call(I18N, key) ? I18N[key] : "⟦" + key + "⟧";
    if (params) {
      s = s.replace(/\{(\w+)\}/g, function (m, k) {
        if (!Object.prototype.hasOwnProperty.call(params, k)) return m;
        var v = params[k];
        if (Object.prototype.toString.call(v) === "[object Array]") return v.join(t("common.list_sep"));
        if (v && typeof v === "object" && v.t) return t(v.t);
        return v === null || v === undefined ? "" : String(v);
      });
    }
    return s;
  }

  function icon(name, size) {
    var s = size || 16;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">' + ((w.OMPS_ICON || {})[name] || "") + "</svg>";
  }

  function fillIcons(root) {
    var list = (root || d).querySelectorAll("svg[data-icon]");
    for (var i = 0; i < list.length; i++) {
      var k = list[i].getAttribute("data-icon");
      list[i].innerHTML = (w.OMPS_ICON || {})[k] || "";
      list[i].removeAttribute("data-icon");
    }
  }

  function url(path, query) {
    path = "/" + String(path || "/").replace(/^\/+/, "");
    var qs = "";
    if (query) {
      var parts = [];
      Object.keys(query).forEach(function (k) {
        var v = query[k];
        if (v !== undefined && v !== null && v !== "") parts.push(encodeURIComponent(k) + "=" + encodeURIComponent(v));
      });
      qs = parts.join("&");
    }
    if (BOOT.rewrite) return (BOOT.base || "") + path + (qs ? "?" + qs : "");
    return (BOOT.base || "") + "/index.php?r=" + encodeURIComponent(path) + (qs ? "&" + qs : "");
  }

  /* JSON API. Resolves with data; rejects with {status, code, message, fields}. */
  function api(method, path, body, query) {
    if (query && query.page !== undefined && query.size === undefined) {
      var q2 = {};
      for (var qk in query) if (Object.prototype.hasOwnProperty.call(query, qk)) q2[qk] = query[qk];
      q2.size = pageSize();
      query = q2;
    }
    var opts = { method: method, credentials: "same-origin", headers: { "Accept": "application/json", "X-CSRF-Token": BOOT.csrf || "" } };
    if (body !== undefined && body !== null) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    return fetch(url(path, query), opts).then(function (res) {
      return res.text().then(function (txt) {
        var json = null;
        try { json = txt ? JSON.parse(txt) : null; } catch (e) { json = null; }
        if (res.ok && json && json.ok) return json.data;
        var err = { status: res.status, code: "server_error", message: t("error.server"), fields: null };
        if (json && json.error) {
          err.code = json.error.code;
          err.message = json.error.message;
          err.fields = json.error.fields || null;
        }
        if (res.status === 401 && BOOT.user) {
          w.location.href = url("/login");
        }
        throw err;
      });
    }, function () {
      throw { status: 0, code: "network", message: t("error.network"), fields: null };
    });
  }

  /* status bar message (falls back to a small toast on pages without a status bar) */
  var stTimer = null;
  function status(msg, kind) {
    var el = d.getElementById("stMsg");
    if (!el) {
      el = d.getElementById("toast");
      if (!el) {
        el = d.createElement("div");
        el.id = "toast";
        el.className = "toast";
        d.body.appendChild(el);
      }
    }
    el.textContent = msg;
    el.className = (el.id === "toast" ? "toast show " : "msg flash ") + (kind || "ok");
    clearTimeout(stTimer);
    stTimer = setTimeout(function () { el.classList.remove("flash"); if (el.id === "toast") el.classList.remove("show"); }, 4000);
  }

  /* A refused action (400 / 403 / 404 / 409 ...) is explained in a dialog, not only in the status bar,
     so the reason cannot be missed. Network and server errors go to the status bar. */
  function failed(err) {
    var msg = err && err.message ? err.message : t("error.server");
    status(msg, "err");
    if (err && err.status >= 400 && err.status < 500 && err.status !== 401 && err.status !== 422) {
      info(t("error.title_refused"), "<p>" + esc(msg) + "</p>");
    }
  }

  /* ---------- dialogs ---------- */
  var modalStack = [];
  function modal(opt) {
    var host = d.getElementById("mhost") || d.body;
    var wrap = d.createElement("div");
    var mask = d.createElement("div");
    mask.className = "mask m";
    var box = d.createElement("div");
    box.className = "modal";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.style.width = (opt.width || 520) + "px";
    box.innerHTML = '<div class="m-h"><span></span><button type="button" class="x" aria-label="' + esc(t("common.close")) + '">✕</button></div><div class="m-b"></div><div class="m-f"></div>';
    box.querySelector(".m-h span").textContent = opt.title || "";
    var b = box.querySelector(".m-b");
    if (typeof opt.body === "string") b.innerHTML = opt.body; else if (opt.body) b.appendChild(opt.body);
    var foot = box.querySelector(".m-f");
    var api_ = { el: box, body: b, close: close, busy: busy };
    (opt.buttons || [{ t: t("common.close") }]).forEach(function (btn) {
      var el = d.createElement("button");
      el.type = "button";
      el.className = "btn " + (btn.cls || "");
      el.textContent = btn.t;
      el.addEventListener("click", function () {
        if (!btn.fn) return close();
        var r = btn.fn(api_);
        if (r && typeof r.then === "function") {
          busy(true);
          r.then(function (v) { busy(false); if (v !== false) close(); }, function (e) { busy(false); if (e) failed(e); });
        } else if (r !== false) {
          close();
        }
      });
      foot.appendChild(el);
    });
    function busy(on) {
      var bs = foot.querySelectorAll("button");
      for (var i = 0; i < bs.length; i++) bs[i].disabled = !!on;
    }
    function close() {
      if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
      modalStack = modalStack.filter(function (m) { return m !== api_; });
      if (opt.onClose) opt.onClose();
    }
    mask.addEventListener("click", function () { if (!opt.sticky) close(); });
    box.querySelector(".x").addEventListener("click", close);
    wrap.appendChild(mask);
    wrap.appendChild(box);
    host.appendChild(wrap);
    modalStack.push(api_);
    var first = box.querySelector("input:not([type=hidden]):not([disabled]),select,textarea");
    if (first) first.focus();
    return api_;
  }

  function confirmBox(opt) {
    return new Promise(function (resolve) {
      var done = false;
      modal({
        title: opt.title, width: opt.width || 440, body: '<p>' + (opt.html || esc(opt.msg || "")) + "</p>",
        onClose: function () { if (!done) resolve(false); },
        buttons: [
          { t: t("common.cancel") },
          { t: opt.ok || t("common.ok"), cls: opt.danger ? "danger fill" : "pri", fn: function () { done = true; resolve(true); } }
        ]
      });
    });
  }

  function info(title, html) {
    return modal({ title: title, body: html, buttons: [{ t: t("common.ok"), cls: "pri" }] });
  }

  /* dropdown menu anchored to an element */
  function dropdown(anchor, items) {
    closeDropdown();
    var host = d.getElementById("ddhost") || d.body;
    var dd = d.createElement("div");
    dd.className = "dd";
    items.forEach(function (it) {
      if (it.sep) {
        var s = d.createElement("div");
        s.className = "sep";
        dd.appendChild(s);
        return;
      }
      var b = d.createElement("button");
      b.type = "button";
      b.className = "it" + (it.on ? " on" : "");
      b.innerHTML = (it.icon ? icon(it.icon) : "") + "<span></span>";
      b.querySelector("span").textContent = it.t;
      b.addEventListener("click", function () { closeDropdown(); it.fn(); });
      dd.appendChild(b);
    });
    host.appendChild(dd);
    var r = anchor.getBoundingClientRect();
    dd.style.top = (r.bottom + 4) + "px";
    var left = Math.min(r.right - dd.offsetWidth, w.innerWidth - dd.offsetWidth - 8);
    dd.style.left = Math.max(8, left) + "px";
    setTimeout(function () { d.addEventListener("click", closeDropdown, { once: true }); }, 0);
  }
  function closeDropdown() {
    var host = d.getElementById("ddhost");
    if (host) host.innerHTML = "";
  }

  /* ---------- forms ----------
   * fields: [{name, label, type: text|password|number|date|select|textarea|checkbox|radio|static|group,
   *           req, opts: [[value, label]], hint, max, span2, readonly, value}]
   */
  function form(fields, values) {
    values = values || {};
    var el = d.createElement("div");
    el.className = "fgrid";
    fields.forEach(function (f) {
      if (f.hide) return;
      if (f.type === "group") {
        var g = d.createElement("div");
        g.className = "gtitle";
        g.textContent = f.label;
        el.appendChild(g);
        return;
      }
      var wrap = d.createElement("div");
      wrap.className = "fld" + (f.span2 || f.type === "textarea" ? " span2" : "");
      wrap.setAttribute("data-f", f.name);
      var id = "f_" + f.name + "_" + Math.random().toString(36).slice(2, 7);
      var v = values[f.name] !== undefined && values[f.name] !== null ? values[f.name] : (f.value !== undefined ? f.value : "");
      var lab = '<label for="' + id + '">' + (f.req ? '<b class="req">*</b>' : "") + esc(f.label) + "</label>";
      var input = "";
      var dis = f.readonly ? " disabled" : "";
      if (f.type === "select") {
        input = '<select id="' + id + '" name="' + esc(f.name) + '"' + dis + ">" + (f.req || f.noEmpty ? "" : '<option value="">' + esc(f.empty || t("common.none")) + "</option>") +
          (f.opts || []).map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(v) ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join("") + "</select>";
      } else if (f.type === "textarea") {
        input = '<textarea id="' + id + '" name="' + esc(f.name) + '" rows="' + (f.rows || 3) + '"' + (f.max ? ' maxlength="' + f.max + '"' : "") + dis + ">" + esc(v) + "</textarea>";
      } else if (f.type === "checkbox") {
        lab = "";
        input = '<label class="opts"><input type="checkbox" id="' + id + '" name="' + esc(f.name) + '"' + (v ? " checked" : "") + dis + "> " + esc(f.label) + "</label>";
      } else if (f.type === "radio") {
        input = '<div class="opts">' + (f.opts || []).map(function (o, i) {
          return '<label><input type="radio" name="' + esc(f.name) + '" value="' + esc(o[0]) + '"' + (String(o[0]) === String(v) || (v === "" && i === 0 && f.req) ? " checked" : "") + dis + "> " + esc(o[1]) + "</label>";
        }).join("") + "</div>";
      } else if (f.type === "date") {
        input = '<input type="text" class="date" id="' + id + '" name="' + esc(f.name) + '" inputmode="numeric" autocomplete="off" maxlength="10" placeholder="' + esc(t("common.date_format")) + '" value="' + esc(v) + '"' + dis + ">";
      } else if (f.type === "static") {
        input = '<div class="ro">' + (f.html !== undefined ? f.html : esc(v)) + "</div>";
      } else {
        input = '<input id="' + id + '" name="' + esc(f.name) + '" type="' + (f.type || "text") + '" value="' + esc(v) + '"' + (f.max ? ' maxlength="' + f.max + '"' : "") +
          (f.placeholder ? ' placeholder="' + esc(f.placeholder) + '"' : "") + (f.autocomplete ? ' autocomplete="' + esc(f.autocomplete) + '"' : "") + dis + ">";
      }
      wrap.innerHTML = lab + input + (f.hint ? '<span class="hint">' + esc(f.hint) + "</span>" : "") + '<span class="em"></span>';
      el.appendChild(wrap);
    });
    return {
      el: el,
      values: function () {
        var out = {};
        fields.forEach(function (f) {
          if (f.hide || f.type === "group" || f.type === "static" || f.readonly) return;
          if (f.type === "radio") {
            var c = el.querySelector('input[name="' + f.name + '"]:checked');
            out[f.name] = c ? c.value : "";
          } else {
            var inp = el.querySelector('[name="' + f.name + '"]');
            if (!inp) return;
            out[f.name] = f.type === "checkbox" ? inp.checked : inp.value.trim();
            if (f.int && out[f.name] !== "") out[f.name] = parseInt(out[f.name], 10);
            if (f.int && out[f.name] === "") out[f.name] = null;
          }
        });
        return out;
      },
      errors: function (map) {
        var all = el.querySelectorAll(".fld");
        for (var i = 0; i < all.length; i++) {
          all[i].classList.remove("err");
          all[i].querySelector(".em").textContent = "";
        }
        if (!map) return;
        Object.keys(map).forEach(function (k) {
          var f = el.querySelector('[data-f="' + k + '"]');
          if (f) {
            f.classList.add("err");
            f.querySelector(".em").textContent = map[k];
          }
        });
      }
    };
  }

  /* submit helper for modal forms: shows field errors, keeps the dialog open on failure */
  function submit(frm, promise) {
    frm.errors(null);
    return promise.then(function (v) { return v; }, function (err) {
      if (err && err.fields) {
        frm.errors(err.fields);
        status(err.message, "err");
        return Promise.reject(null);
      }
      return Promise.reject(err);
    });
  }

  /* ---------- tables ----------
   * cfg: {cols: [{t, f(row) -> html, cls}], rows, empty, acts(row) -> [{icon, tip, fn, danger, pri}] | null, slots}
   */
  function table(cfg) {
    var wrap = d.createElement("div");
    wrap.className = "tw";
    var head = cfg.cols.map(function (c) { return '<th class="' + (c.cls || "") + '">' + esc(c.t) + "</th>"; }).join("") + (cfg.acts ? '<th class="actc">' + esc(t("common.actions")) + "</th>" : "");
    var slots = cfg.slots || 0;
    var actLists = [];
    if (cfg.acts) {
      cfg.rows.forEach(function (r) {
        var a = cfg.acts(r);
        actLists.push(a);
        slots = Math.max(slots, a.length);
      });
    }
    var body = cfg.rows.length ? cfg.rows.map(function (r, i) {
      var tds = cfg.cols.map(function (c) { return '<td class="' + (c.cls || "") + '">' + (c.f ? c.f(r) : esc(r[c.k])) + "</td>"; }).join("");
      if (cfg.acts) {
        var a = actLists[i];
        var html = "";
        for (var s = 0; s < slots; s++) {
          var x = a[s];
          html += x ? '<button type="button" class="ib ' + (x.danger ? "danger " : "") + (x.pri ? "pri" : "") + '" data-row="' + i + '" data-act="' + s + '" title="' + esc(x.tip) + '" aria-label="' + esc(x.tip) + '">' + icon(x.icon) + "</button>"
            : '<span class="ib gap" aria-hidden="true"></span>';
        }
        tds += '<td class="actc"><div class="ibs">' + html + "</div></td>";
      }
      // the record id on the row lets a jump find it (flashRow)
      // rowCls / rowAttr: extra class and attributes for a row (group headings in the plan views)
      var cls = cfg.rowCls ? cfg.rowCls(r) : "";
      return "<tr" + (r && r.id !== undefined && r.id !== null ? ' data-row-id="' + esc(String(r.id)) + '"' : "") + (cls ? ' class="' + esc(cls) + '"' : "") +
        (cfg.rowAttr ? cfg.rowAttr(r) : "") + ">" + tds + "</tr>";
    }).join("") : '<tr class="empty"><td colspan="' + (cfg.cols.length + (cfg.acts ? 1 : 0)) + '">' + esc(cfg.empty || t("common.empty")) + "</td></tr>";
    wrap.innerHTML = '<table class="tbl"><thead><tr>' + head + "</tr></thead><tbody>" + body + "</tbody></table>";
    wrap.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("button[data-act]") : null;
      if (!b) return;
      var row = cfg.rows[+b.getAttribute("data-row")];
      var act = actLists[+b.getAttribute("data-row")][+b.getAttribute("data-act")];
      if (act && act.fn) act.fn(row);
    });
    return wrap;
  }

  /* ---------- lists: page size, pager, period and keyword filters (every list) ---------- */
  var PAGE_SIZES = [10, 20, 30, 50, 100];
  /** The page size this viewer chose (kept in the browser), 30 until changed. */
  function pageSize(v) {
    if (v !== undefined) { store("omps.pageSize", String(v)); return v; }
    var n = +(store("omps.pageSize") || 0);
    return PAGE_SIZES.indexOf(n) >= 0 ? n : 30;
  }

  /* pager: total on the left; page size and « ‹ [page] / pages › » on the right (type a page number and press Enter).
     In a narrow column it takes two lines: total and size, then the page buttons. */
  function pager(res, onPage) {
    var el = d.createElement("div");
    el.className = "pager";
    var size = res.size || pageSize();
    var pages = Math.max(1, Math.ceil(res.total / size));
    var cur = Math.min(Math.max(1, res.page || 1), pages);
    function btn(p, label, tip, off) {
      return '<button type="button"' + (off ? " disabled" : ' data-p="' + p + '"') + ' title="' + esc(tip) + '" aria-label="' + esc(tip) + '">' + label + "</button>";
    }
    el.innerHTML = '<span class="pg-info">' + esc(t("common.total", { n: res.total })) + "</span>" +
      '<label class="pg-size">' + esc(t("pager.per_page")) + ' <select>' + PAGE_SIZES.map(function (n) {
        return '<option value="' + n + '"' + (n === size ? " selected" : "") + ">" + n + "</option>"; }).join("") + "</select></label>" +
      '<span class="pg-nav">' + btn(1, "«", t("pager.first"), cur <= 1) + btn(cur - 1, "‹", t("pager.prev"), cur <= 1) +
      '<span class="pg-cur"><input type="text" inputmode="numeric" maxlength="6" value="' + cur + '" aria-label="' + esc(t("pager.go_to_label")) + '" title="' + esc(t("pager.go_to_label")) + '"' +
      (pages > 1 ? "" : " readonly") + '><span class="pg-of">/ ' + pages + "</span></span>" +
      btn(cur + 1, "›", t("pager.next"), cur >= pages) + btn(pages, "»", t("pager.last"), cur >= pages) + "</span>";
    var inp = el.querySelector(".pg-cur input");
    function jump() {
      var n = parseInt(inp.value, 10);
      if (!(n >= 1)) { inp.value = cur; return; }
      n = Math.min(n, pages);
      if (n === cur) { inp.value = cur; return; }
      onPage(n);
    }
    el.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("button[data-p]") : null;
      if (b) onPage(+b.getAttribute("data-p"));
    });
    inp.addEventListener("focus", function () { inp.select(); });
    inp.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); jump(); }
      else if (e.key === "Escape") { inp.value = cur; inp.blur(); }
    });
    inp.addEventListener("change", jump);
    el.querySelector(".pg-size select").addEventListener("change", function (e) { pageSize(+e.target.value); onPage(1); });
    return el;
  }

  /* period presets as dates (weeks start on Monday) */
  function periodRange(code) {
    var n = new Date();
    n.setHours(0, 0, 0, 0);
    if (code === "day") return [ymd(n), ymd(n)];
    if (code === "week") {
      var s = new Date(n);
      s.setDate(n.getDate() - (n.getDay() + 6) % 7);
      var e = new Date(s);
      e.setDate(s.getDate() + 6);
      return [ymd(s), ymd(e)];
    }
    if (code === "month") return [ymd(new Date(n.getFullYear(), n.getMonth(), 1)), ymd(new Date(n.getFullYear(), n.getMonth() + 1, 0))];
    if (code === "year") return [n.getFullYear() + "-01-01", n.getFullYear() + "-12-31"];
    return ["", ""];
  }

  /*
   * Filter controls for a list bar: one search box, a "Filter" button that opens a panel, and a tag
   * for every filter in effect (× clears it). opt: {
   *   state: object that gets period / from / to / kw / field,
   *   onChange(): reload from page 1 (state.page is reset here),
   *   period: label of the date the period applies to (e.g. t("device.fault.reported_at")), omit for none,
   *   fields: [[key, label], ...] the keyword can be limited to (first choice "all fields"), omit for none,
   *   placeholder: search hint, compact: true in a narrow side panel }
   * The page's own drop-downs in the same bar (category, status, department...) move into the panel
   * and keep working as before; status chips and action buttons stay in the bar.
   * Returns an element to put into the bar; it does not reload by itself on creation.
   */
  var PERIODS = [["all", "period.all"], ["day", "period.day"], ["week", "period.week"], ["month", "period.month"], ["year", "period.year"], ["custom", "period.custom"]];
  function filters(opt) {
    var st = opt.state;
    if (!st.period) st.period = "all";
    if (st.from === undefined) st.from = "";
    if (st.to === undefined) st.to = "";
    if (st.kw === undefined) st.kw = "";
    if (st.field === undefined) st.field = "";
    // the defaults just added are part of how the page opened, not a change to save
    kept.forEach(function (x) { if (x.st === st) x.at = keptJson(st); });
    var el = d.createElement("div");
    el.className = "flt" + (opt.compact ? " compact" : "");
    var ph = opt.placeholder || t("filter.search");
    el.innerHTML = '<span class="flt-kw">' + icon("search", 14) + '<input type="search" value="' + esc(st.kw) + '" placeholder="' + esc(ph) + '" aria-label="' + esc(ph) + '"></span>' +
      '<span class="flt-more"><button type="button" class="btn flt-btn" aria-haspopup="true" aria-expanded="false">' + icon("filter", 14) + " " + esc(t("filter.button")) +
      '<b class="flt-n" hidden></b></button><div class="flt-pop" role="dialog" aria-label="' + esc(t("filter.button")) + '" hidden><div class="flt-rows"></div>' +
      '<div class="flt-foot"><button type="button" class="btn link flt-reset">' + esc(t("filter.reset")) + '</button><span class="sp"></span><button type="button" class="btn pri flt-done">' +
      esc(t("filter.done")) + "</button></div></div></span><span class=\"flt-tags\"></span>";
    var pop = el.querySelector(".flt-pop"), rows = el.querySelector(".flt-rows"), tags = el.querySelector(".flt-tags"), btnEl = el.querySelector(".flt-btn");
    var adopted = [];

    function changed() { st.page = 1; opt.onChange(); refresh(); }
    var firstOwn = null;
    function row(label, html, own) {
      var r = d.createElement("div");
      r.className = "flt-row";
      r.innerHTML = '<span class="flt-l">' + esc(label) + '</span><div class="flt-c">' + (html || "") + "</div>";
      // the page's own filters come first, then the period and the search field
      if (own && firstOwn === null) firstOwn = rows.firstChild;
      if (own) rows.insertBefore(r, firstOwn); else rows.appendChild(r);
      return r.querySelector(".flt-c");
    }
    if (opt.period) {
      row(opt.period, '<span class="seg" role="group">' + PERIODS.map(function (c) {
        return '<button type="button" data-pd="' + c[0] + '" aria-pressed="' + (st.period === c[0]) + '"' + (st.period === c[0] ? ' class="on"' : "") + ">" + esc(t(c[1])) + "</button>"; }).join("") +
        '</span><span class="flt-range"' + (st.period === "custom" ? "" : " hidden") + ">" + dateInput("", st.from, ' data-k="from" aria-label="' + esc(t("period.from")) + '"') +
        '<span class="muted">–</span>' + dateInput("", st.to, ' data-k="to" aria-label="' + esc(t("period.to")) + '"') + "</span>");
    }
    if (opt.fields && opt.fields.length) {
      row(t("filter.field"), '<select data-fld>' + '<option value="">' + esc(t("filter.all_fields")) + "</option>" + opt.fields.map(function (f) {
        return '<option value="' + esc(f[0]) + '"' + (st.field === f[0] ? " selected" : "") + ">" + esc(f[1]) + "</option>"; }).join("") + "</select>");
    }

    /* the page's own drop-downs next to us move into the panel (with their listeners) */
    function labelOf(node, sel) {
      if (node !== sel) {
        var txt = "";
        for (var i = 0; i < node.childNodes.length; i++) if (node.childNodes[i].nodeType === 3) txt += node.childNodes[i].nodeValue;
        txt = txt.replace(new RegExp("\\s*[^\\s\\w\\u3400-\\u9fff]+\\s*$"), "").trim(); // drop a trailing colon in any script
        if (txt) return txt;
      }
      if (sel.getAttribute("aria-label") || sel.title) return sel.getAttribute("aria-label") || sel.title;
      // a first option "<All>xx" or "xx: <All>" (<All> = this language's word for "all") gives the name xx;
      // that option then reads just "<All>"
      var o = sel.options.length && sel.options[0].value === "" ? sel.options[0] : null;
      var all = t("period.all").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      var m = o ? (new RegExp("^" + all + "\\s*(.+)$", "i").exec(o.text) || new RegExp("^(.+?)\\s*[^\\s\\w\\u3400-\\u9fff]\\s*" + all + "$", "i").exec(o.text)) : null;
      if (!m) return "";
      o.text = t("period.all");
      var name = m[1].trim();
      return name.charAt(0).toUpperCase() + name.slice(1);
    }
    function adopt() {
      var bar = el.parentNode;
      if (!bar) return;
      var kids = Array.prototype.slice.call(bar.children);
      kids.forEach(function (n) {
        if (n === el || n.hasAttribute("data-keep")) return;
        var sel = n.tagName === "SELECT" ? n : (n.tagName === "LABEL" ? n.querySelector("select") : null);
        if (!sel) return;
        var label = labelOf(n, sel);
        var c = row(label || t("filter.other"), "", true);
        if (!label) c.parentNode.classList.add("nolabel");
        var entry = { sel: sel, label: label, shown: label, row: c.parentNode, wrap: n };
        if (n !== sel) {
          // keep the select, drop the label text now shown on the left
          for (var i = n.childNodes.length - 1; i >= 0; i--) if (n.childNodes[i].nodeType === 3) n.removeChild(n.childNodes[i]);
        }
        c.appendChild(n);
        adopted.push(entry);
        // pages may refill the options later (e.g. after each load): keep the name and the plain "All"
        // and may hide one that does not apply (e.g. the result filter outside the login log): hide its row too
        if (w.MutationObserver) {
          new MutationObserver(function (ms) {
            for (var i = 0; i < ms.length; i++) if (ms[i].type === "childList") entry.label = "";
            refresh();
          }).observe(sel, { childList: true, attributes: true, attributeFilter: ["hidden", "style"] });
        }
        sel.addEventListener("change", function () { setTimeout(refresh, 0); });
      });
      refresh();
    }
    setTimeout(adopt, 0);

    /* tags for what is in effect, and the count on the button */
    function periodText() {
      if (st.period === "custom") {
        if (st.from && st.to) return st.from + " – " + st.to;
        return st.from ? "≥ " + st.from : (st.to ? "≤ " + st.to : "");
      }
      for (var i = 0; i < PERIODS.length; i++) if (PERIODS[i][0] === st.period) return t(PERIODS[i][1]);
      return "";
    }
    function refresh() {
      // drop-downs filled after we took them (options loaded later): name them now
      adopted.forEach(function (a) {
        if (a.label) return;
        a.label = labelOf(a.wrap, a.sel) || a.shown || "";
        if (a.label) { a.shown = a.label; a.row.classList.remove("nolabel"); a.row.querySelector(".flt-l").textContent = a.label; }
      });
      adopted.forEach(function (a) { a.row.hidden = a.sel.hidden || a.sel.style.display === "none" || (a.wrap !== a.sel && a.wrap.hidden); });
      var list = [];
      if (opt.period && st.period !== "all" && periodText()) list.push({ k: "period", text: t("filter.tag", { name: opt.period, value: periodText() }) });
      adopted.forEach(function (a, i) {
        if (!a.row.hidden && a.sel.selectedIndex > 0 && a.sel.value !== "") {
          var o = a.sel.options[a.sel.selectedIndex].text;
          list.push({ k: "sel" + i, text: a.label && o.indexOf(a.label) < 0 ? t("filter.tag", { name: a.label, value: o }) : o });
        }
      });
      if (st.field && opt.fields) {
        opt.fields.forEach(function (f) { if (f[0] === st.field) list.push({ k: "field", text: t("filter.tag", { name: t("filter.field"), value: f[1] }) }); });
      }
      tags.innerHTML = list.map(function (x) {
        return '<span class="flt-tag">' + esc(x.text) + '<button type="button" data-x="' + x.k + '" title="' + esc(t("filter.remove")) + '" aria-label="' + esc(t("filter.remove") + " " + x.text) + '">×</button></span>';
      }).join("");
      var n = el.querySelector(".flt-n");
      n.hidden = !list.length;
      n.textContent = list.length;
      btnEl.classList.toggle("on", list.length > 0);
    }

    function setPeriod(code) {
      st.period = code;
      var bs = el.querySelectorAll("[data-pd]");
      for (var i = 0; i < bs.length; i++) { var on = bs[i].getAttribute("data-pd") === code; bs[i].classList.toggle("on", on); bs[i].setAttribute("aria-pressed", on ? "true" : "false"); }
      el.querySelector(".flt-range").hidden = code !== "custom";
      if (code === "custom") {
        st.from = el.querySelector('[data-k="from"]').value.trim();
        st.to = el.querySelector('[data-k="to"]').value.trim();
        if (!st.from && !st.to) { el.querySelector('[data-k="from"]').focus(); refresh(); return; }
      } else {
        var r = periodRange(code);
        st.from = r[0];
        st.to = r[1];
      }
      changed();
    }
    function clear(k, quiet) {
      if (k === "period") {
        st.period = "all"; st.from = ""; st.to = "";
        var fi = el.querySelector('[data-k="from"]'), ti = el.querySelector('[data-k="to"]');
        if (fi) { fi.value = ""; ti.value = ""; }
        var bs = el.querySelectorAll("[data-pd]");
        for (var i = 0; i < bs.length; i++) { var on = bs[i].getAttribute("data-pd") === "all"; bs[i].classList.toggle("on", on); bs[i].setAttribute("aria-pressed", on ? "true" : "false"); }
        if (el.querySelector(".flt-range")) el.querySelector(".flt-range").hidden = true;
        if (!quiet) changed();
      } else if (k === "field") {
        st.field = "";
        el.querySelector("[data-fld]").value = "";
        if (!quiet && st.kw) changed(); else refresh();
      } else {
        var a = adopted[+k.slice(3)];
        a.sel.selectedIndex = 0;
        a.sel.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }

    /* panel open / close */
    function close() {
      if (pop.hidden) return;
      pop.hidden = true;
      btnEl.setAttribute("aria-expanded", "false");
      d.removeEventListener("mousedown", outside, true);
      d.removeEventListener("keydown", onKey, true);
    }
    function outside(e) {
      if (el.querySelector(".flt-more").contains(e.target)) return;
      if (e.target.closest && e.target.closest(".dp")) return; // the date picker belongs to the panel
      close();
    }
    function onKey(e) { if (e.key === "Escape" && !d.querySelector(".dp")) { close(); btnEl.focus(); } }
    btnEl.addEventListener("click", function () {
      if (!pop.hidden) { close(); return; }
      pop.hidden = false;
      btnEl.setAttribute("aria-expanded", "true");
      // keep the panel on screen
      pop.style.left = "0";
      pop.style.right = "auto";
      var r = pop.getBoundingClientRect();
      if (r.right > w.innerWidth - 8) { pop.style.left = "auto"; pop.style.right = "0"; }
      d.addEventListener("mousedown", outside, true);
      d.addEventListener("keydown", onKey, true);
    });
    el.querySelector(".flt-done").addEventListener("click", close);
    el.querySelector(".flt-reset").addEventListener("click", function () {
      var any = false;
      if (opt.period && st.period !== "all") { clear("period", true); any = true; }
      if (st.field) { clear("field", true); any = true; }
      adopted.forEach(function (a) {
        if (a.sel.selectedIndex > 0) { a.sel.selectedIndex = 0; any = true; }
      });
      if (!any) return;
      // one reload: the page reads its drop-downs on change; tell it through the first one, else reload here
      if (adopted.length) adopted[0].sel.dispatchEvent(new Event("change", { bubbles: true }));
      else changed();
      refresh();
    });

    el.addEventListener("click", function (e) {
      var x = e.target.closest ? e.target.closest("[data-x]") : null;
      if (x) { clear(x.getAttribute("data-x")); return; }
      var b = e.target.closest ? e.target.closest("[data-pd]") : null;
      if (b) setPeriod(b.getAttribute("data-pd"));
    });
    el.addEventListener("change", function (e) {
      var k = e.target.getAttribute && e.target.getAttribute("data-k");
      if (k === "from" || k === "to") {
        var v = e.target.value.trim();
        if (v && !parseYmd(v)) return;
        st[k] = v;
        changed();
      } else if (e.target.hasAttribute && e.target.hasAttribute("data-fld")) {
        st.field = e.target.value;
        if (st.kw) changed(); else refresh();
      }
    });
    var box = el.querySelector('input[type="search"]');
    box.addEventListener("input", debounce(function () {
      var v = box.value.trim();
      if (v !== st.kw) { st.kw = v; changed(); }
    }, 350));
    return el;
  }

  /** Query parameters of the filters, to merge into a list request. */
  function filterQuery(st) {
    return { from: st.from || "", to: st.to || "", kw: st.kw || "", field: st.field || "" };
  }

  function legend(items) {
    return '<div class="iblegend">' + items.map(function (it) { return "<span>" + icon(it[0], 14) + " " + esc(it[1]) + "</span>"; }).join("") + "</div>";
  }

  function pill(text, kind) {
    return '<span class="pill ' + (kind || "") + '">' + esc(text) + "</span>";
  }

  function has(perm) {
    return !!(BOOT.user && BOOT.user.perms && BOOT.user.perms.indexOf(perm) >= 0);
  }

  function debounce(fn, ms) {
    var tm = null;
    return function () {
      var args = arguments, self = this;
      clearTimeout(tm);
      tm = setTimeout(function () { fn.apply(self, args); }, ms || 300);
    };
  }

  /* ---------- date field: own picker, so no browser-language text appears (design §16) ---------- */
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function ymd(dt) { return dt.getFullYear() + "-" + pad2(dt.getMonth() + 1) + "-" + pad2(dt.getDate()); }
  function today() { return ymd(new Date()); }
  function parseYmd(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ""));
    if (!m) return null;
    var dt = new Date(+m[1], +m[2] - 1, +m[3]);
    return dt.getMonth() === +m[2] - 1 ? dt : null;
  }
  var dpEl = null;
  function closeDatePicker() {
    if (dpEl && dpEl.parentNode) dpEl.parentNode.removeChild(dpEl);
    dpEl = null;
  }
  function openDatePicker(input) {
    closeDatePicker();
    var sel = parseYmd(input.value);
    var view = sel ? new Date(sel.getFullYear(), sel.getMonth(), 1) : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    dpEl = d.createElement("div");
    dpEl.className = "dp";
    dpEl.setAttribute("role", "dialog");
    function draw() {
      var y = view.getFullYear(), mo = view.getMonth();
      var first = (new Date(y, mo, 1).getDay() + 6) % 7;
      var start = new Date(y, mo, 1 - first);
      var html = '<div class="dp-h"><button type="button" data-n="-12">«</button><button type="button" data-n="-1">‹</button><b>' +
        esc(t("common.year_month", { y: y, m: mo + 1 })) + '</b><button type="button" data-n="1">›</button><button type="button" data-n="12">»</button></div><div class="dp-g">';
      for (var w = 1; w <= 7; w++) html += "<span>" + esc(t("common.wd" + (w % 7))) + "</span>";
      for (var i = 0; i < 42; i++) {
        var c = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
        var v = ymd(c);
        html += '<button type="button" data-d="' + v + '" class="' + (c.getMonth() !== mo ? "o " : "") + (v === today() ? "t " : "") + (v === input.value ? "on" : "") + '">' + c.getDate() + "</button>";
      }
      html += '</div><div class="dp-f"><button type="button" class="btn link" data-d="' + today() + '">' + esc(t("common.today")) + '</button><button type="button" class="btn link" data-d="">' + esc(t("common.clear")) + "</button></div>";
      dpEl.innerHTML = html;
    }
    draw();
    dpEl.addEventListener("mousedown", function (e) { e.preventDefault(); });
    dpEl.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("button") : null;
      if (!b) return;
      if (b.hasAttribute("data-n")) {
        view = new Date(view.getFullYear(), view.getMonth() + (+b.getAttribute("data-n")), 1);
        draw();
        return;
      }
      input.value = b.getAttribute("data-d");
      input.dispatchEvent(new Event("change", { bubbles: true }));
      closeDatePicker();
    });
    d.body.appendChild(dpEl);
    var r = input.getBoundingClientRect();
    var top = r.bottom + 4;
    if (top + dpEl.offsetHeight > w.innerHeight - 8) top = Math.max(8, r.top - dpEl.offsetHeight - 4);
    dpEl.style.top = top + "px";
    dpEl.style.left = Math.max(8, Math.min(r.left, w.innerWidth - dpEl.offsetWidth - 8)) + "px";
  }
  d.addEventListener("focusin", function (e) {
    if (e.target && e.target.classList && e.target.classList.contains("date") && e.target.tagName === "INPUT") openDatePicker(e.target);
  });
  d.addEventListener("focusout", function (e) {
    if (e.target && e.target.classList && e.target.classList.contains("date")) setTimeout(closeDatePicker, 150);
  });
  function dateInput(id, value, extra) {
    return '<input type="text" class="date" inputmode="numeric" autocomplete="off" maxlength="10" placeholder="' + esc(t("common.date_format")) + '"' +
      (id ? ' id="' + esc(id) + '"' : "") + ' value="' + esc(value || "") + '"' + (extra || "") + ">";
  }

  /* ---------- side drawer with tabs ----------
   * opt: {title, sub, width, tabs: [{t, el}], buttons: [{t, cls, fn(api)}], foot}
   */
  var drawerApi = null;
  function drawer(opt) {
    closeDrawer();
    var host = d.getElementById("dhost") || d.body;
    var wrap = d.createElement("div");
    wrap.innerHTML = '<div class="mask"></div><aside class="drawer" role="dialog" aria-modal="true"><div class="d-h"><span class="dt"></span> <span class="muted ds" style="font-weight:400;font-size:13px"></span><button type="button" class="x" aria-label="' +
      esc(t("common.close")) + '">✕</button></div><div class="dtabs"></div><div class="d-b"></div><div class="d-f"><span class="l"></span></div></aside>';
    var box = wrap.querySelector(".drawer");
    box.style.width = Math.min(opt.width || 760, w.innerWidth) + "px";
    box.querySelector(".dt").textContent = opt.title || "";
    box.querySelector(".ds").textContent = opt.sub || "";
    if (opt.foot) box.querySelector(".d-f .l").textContent = opt.foot;
    var tabsEl = box.querySelector(".dtabs"), bodyEl = box.querySelector(".d-b"), footEl = box.querySelector(".d-f");
    var tabs = opt.tabs || [];
    if (tabs.length < 2) tabsEl.style.display = "none";
    tabs.forEach(function (tb, i) {
      var b = d.createElement("button");
      b.type = "button";
      b.textContent = tb.t;
      b.className = i ? "" : "on";
      b.addEventListener("click", function () { show(i); });
      tabsEl.appendChild(b);
      var pane = d.createElement("div");
      pane.hidden = i !== 0;
      pane.appendChild(tb.el);
      bodyEl.appendChild(pane);
    });
    function show(i) {
      var bs = tabsEl.querySelectorAll("button"), ps = bodyEl.children;
      for (var k = 0; k < ps.length; k++) { ps[k].hidden = k !== i; if (bs[k]) bs[k].classList.toggle("on", k === i); }
    }
    function busy(on) {
      var bs = footEl.querySelectorAll("button");
      for (var i = 0; i < bs.length; i++) bs[i].disabled = !!on;
    }
    var api_ = { el: box, close: closeDrawer, show: show, busy: busy, markTab: function (i, bad) { var b = tabsEl.querySelectorAll("button")[i]; if (b) b.classList.toggle("has-err", !!bad); } };
    (opt.buttons || []).forEach(function (btn) {
      var el = d.createElement("button");
      el.type = "button";
      el.className = "btn " + (btn.cls || "");
      el.textContent = btn.t;
      el.addEventListener("click", function () {
        if (!btn.fn) return closeDrawer();
        var r = btn.fn(api_);
        if (r && typeof r.then === "function") {
          busy(true);
          r.then(function (v) { busy(false); if (v !== false) closeDrawer(); }, function (e) { busy(false); if (e) failed(e); });
        } else if (r !== false) closeDrawer();
      });
      footEl.appendChild(el);
    });
    wrap.querySelector(".mask").addEventListener("click", closeDrawer);
    box.querySelector(".x").addEventListener("click", closeDrawer);
    host.appendChild(wrap);
    fillIcons(wrap);
    drawerApi = { wrap: wrap, onClose: opt.onClose };
    return api_;
  }
  function closeDrawer() {
    if (!drawerApi) return;
    var cb = drawerApi.onClose;
    if (drawerApi.wrap.parentNode) drawerApi.wrap.parentNode.removeChild(drawerApi.wrap);
    drawerApi = null;
    if (cb) cb();
  }

  /* ---------- editable table for repeatable records ----------
   * cfg: {cols: [{k, t, type: text|ym|date|select|bool, opts, max, req}], rows, readonly, empty, addText}
   */
  function repeat(cfg) {
    var rows = (cfg.rows || []).map(function (r) { return JSON.parse(JSON.stringify(r)); });
    var el = d.createElement("div");
    function cell(c, r, i) {
      var v = r[c.k] === undefined || r[c.k] === null ? "" : r[c.k];
      if (cfg.readonly) {
        if (c.type === "bool") return esc(v ? t("common.yes") : t("common.no"));
        if (c.type === "select") { var o = (c.opts || []).filter(function (x) { return String(x[0]) === String(v); })[0]; return esc(o ? o[1] : v); }
        return esc(v === "" ? "—" : v);
      }
      var a = ' data-i="' + i + '" data-k="' + esc(c.k) + '"';
      if (c.type === "bool") return '<input type="checkbox"' + a + (v ? " checked" : "") + ">";
      if (c.type === "select") return "<select" + a + '><option value=""></option>' + (c.opts || []).map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(v) ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join("") + "</select>";
      if (c.type === "date") return '<input type="text" class="date" inputmode="numeric" maxlength="10" placeholder="' + esc(t("common.date_format")) + '"' + a + ' value="' + esc(v) + '">';
      if (c.type === "ym") return '<input type="text" inputmode="numeric" maxlength="7" placeholder="' + esc(t("common.ym_format")) + '"' + a + ' value="' + esc(v) + '" style="min-width:90px">';
      return '<input type="text"' + a + ' value="' + esc(v) + '"' + (c.max ? ' maxlength="' + c.max + '"' : "") + ">";
    }
    function draw() {
      var head = cfg.cols.map(function (c) { return "<th>" + (c.req && !cfg.readonly ? '<b class="req">*</b>' : "") + esc(c.t) + "</th>"; }).join("") + (cfg.readonly ? "" : "<th></th>");
      var body = rows.length ? rows.map(function (r, i) {
        return "<tr>" + cfg.cols.map(function (c) { return "<td>" + cell(c, r, i) + "</td>"; }).join("") +
          (cfg.readonly ? "" : '<td class="actc"><button type="button" class="ib danger" data-del="' + i + '" title="' + esc(t("common.delete")) + '">' + icon("trash") + "</button></td>") + "</tr>";
      }).join("") : '<tr class="empty"><td colspan="' + (cfg.cols.length + 1) + '">' + esc(cfg.empty || t("common.empty")) + "</td></tr>";
      el.innerHTML = '<div class="tw"><table class="tbl sm"><thead><tr>' + head + "</tr></thead><tbody>" + body + "</tbody></table></div>" +
        (cfg.readonly ? "" : '<div style="margin-top:8px"><button type="button" class="btn sm" data-add="1">' + icon("plus", 14) + " " + esc(cfg.addText || t("common.add_row")) + "</button></div>");
    }
    function sync() {
      var ins = el.querySelectorAll("[data-k]");
      for (var j = 0; j < ins.length; j++) {
        var i = +ins[j].getAttribute("data-i"), k = ins[j].getAttribute("data-k");
        rows[i][k] = ins[j].type === "checkbox" ? ins[j].checked : ins[j].value.trim();
      }
    }
    el.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("button") : null;
      if (!b) return;
      if (b.hasAttribute("data-add")) { sync(); var n = {}; cfg.cols.forEach(function (c) { n[c.k] = c.type === "bool" ? true : ""; }); rows.push(n); draw(); }
      if (b.hasAttribute("data-del")) { sync(); rows.splice(+b.getAttribute("data-del"), 1); draw(); }
    });
    draw();
    return { el: el, values: function () { if (!cfg.readonly) sync(); return rows; } };
  }

  /* ---------- uploads (own button: the browser's file button shows browser-language text) ---------- */
  function pickFiles(opt, cb) {
    var inp = d.createElement("input");
    inp.type = "file";
    if (opt.multiple) inp.multiple = true;
    if (opt.accept) inp.accept = opt.accept;
    inp.style.display = "none";
    inp.addEventListener("change", function () { var list = Array.prototype.slice.call(inp.files || []); if (inp.parentNode) inp.parentNode.removeChild(inp); if (list.length) cb(list); });
    d.body.appendChild(inp);
    inp.click();
  }
  function upload(path, files, fields) {
    var fd = new FormData();
    files.forEach(function (f) { fd.append("file[]", f, f.name); });
    Object.keys(fields || {}).forEach(function (k) { fd.append(k, fields[k]); });
    return fetch(url(path), { method: "POST", credentials: "same-origin", headers: { "Accept": "application/json", "X-CSRF-Token": BOOT.csrf || "" }, body: fd }).then(function (res) {
      return res.text().then(function (txt) {
        var json = null;
        try { json = txt ? JSON.parse(txt) : null; } catch (e) { json = null; }
        if (res.ok && json && json.ok) return json.data;
        var err = { status: res.status, code: "server_error", message: res.status === 413 ? t("file.err.too_big_any") : t("error.server"), fields: null };
        if (json && json.error) { err.code = json.error.code; err.message = json.error.message; err.fields = json.error.fields || null; }
        throw err;
      });
    });
  }
  /* Word template choices for a document type (built-in layout and uploaded templates, default first) */
  function docChoices(type) {
    return api("GET", "/api/v1/doc-templates/choices", null, { type: type }).then(function (r) { return r.choices; });
  }
  function fileSize(n) {
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(0) + " KB";
    return (n / 1048576).toFixed(1) + " MB";
  }

  /* department options with indentation for selects */
  function deptOpts(list) {
    return (list || []).map(function (x) { return [x.id, new Array((x.depth || 0) + 1).join("   ") + x.name]; });
  }

  /* ---------- shell: menu, language, user menu ---------- */
  function on(name, fn) { handlers[name] = fn; }

  d.addEventListener("click", function (e) {
    var el = e.target.closest ? e.target.closest("[data-a]") : null;
    if (!el) return;
    var fn = handlers[el.getAttribute("data-a")];
    if (fn) {
      e.preventDefault();
      fn(el, e);
    }
  });

  on("mgrp", function (el) {
    var app = d.getElementById("app");
    if (app && app.classList.contains("collapsed") && w.innerWidth > 860) {
      w.location.href = el.getAttribute("data-href");
      return;
    }
    var kids = el.nextElementSibling;
    var open = el.classList.toggle("open");
    el.setAttribute("aria-expanded", open ? "true" : "false");
    if (kids) kids.hidden = !open;
  });
  /* the side bar button says what a click does: collapse the wide menu, or expand the folded one */
  function navTip() {
    var app = d.getElementById("app"), b = d.getElementById("navBtn");
    if (!app || !b) return;
    var tip = t(app.classList.contains("collapsed") ? "layout.expand" : "layout.collapse");
    b.title = tip;
    b.setAttribute("aria-label", tip);
  }
  on("collapse", function () {
    var app = d.getElementById("app");
    var c = app.classList.toggle("collapsed");
    try { w.localStorage.setItem("omps.nav", c ? "1" : "0"); } catch (e) { /* storage unavailable */ }
    navTip();
  });
  on("mnav", function () { d.getElementById("app").classList.toggle("mnav"); });

  function setLang(code) {
    api("POST", "/api/v1/lang", { lang: code }).then(function () { w.location.reload(); }, failed);
  }
  on("langMenu", function (el) {
    var items = [];
    var def = (BOOT.languages || []).filter(function (l) { return l.code === BOOT.defaultLang; })[0];
    if (BOOT.user) {
      items.push({ t: t("layout.lang_auto", { name: def ? def.name : BOOT.defaultLang }), on: !BOOT.userLang, fn: function () { setLang("auto"); } });
      items.push({ sep: true });
    }
    (BOOT.languages || []).forEach(function (l) {
      items.push({ t: l.name, on: BOOT.user ? BOOT.userLang === l.code : BOOT.lang === l.code, fn: function () { setLang(l.code); } });
    });
    dropdown(el, items);
  });
  /* own light / dark choice: one click switches between the two (sun = light now, moon = dark now) */
  on("themeToggle", function (el) {
    var cur = d.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light", next = cur === "dark" ? "light" : "dark";
    var apply = function (m) {
      BOOT.theme = m;
      d.documentElement.setAttribute("data-theme", m);
      el.title = t(m === "dark" ? "theme.to_light" : "theme.to_dark");
    };
    apply(next);
    api("POST", "/api/v1/me/theme", { mode: next }).then(null, function (e) { apply(cur); failed(e); });
  });
  on("userMenu", function (el) {
    dropdown(el, [
      { t: t("menu.profile"), icon: "user", fn: function () { w.location.href = url("/me/profile"); } },
      { t: t("pref.title"), icon: "bell", fn: prefsDialog },
      { t: t("auth.change_password"), icon: "key", fn: function () { w.location.href = url("/password"); } },
      { sep: true },
      { t: t("auth.sign_out"), icon: "logout", fn: function () {
        api("POST", "/api/v1/auth/logout", {}).then(function (r) { w.location.href = r.redirect; }, failed);
      } }
    ]);
  });

  d.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      closeDropdown();
      if (dpEl) { closeDatePicker(); return; }
      if (modalStack.length) { modalStack[modalStack.length - 1].close(); return; }
      closeDrawer();
    }
  });



  /* ---------- custom fields (phase 7): form fields, detail rows and list cells from definitions ---------- */
  var cf = {
    text: function (d, v) {
      if (v === null || v === undefined || v === "") return "";
      if (d.type === "select") { var o = d.options.filter(function (x) { return x.key === String(v); })[0]; return o ? o.label : String(v); }
      if (d.type === "bool") return t(v === true || v === 1 || v === "1" ? "common.yes" : "common.no");
      return String(v);
    },
    /* O.form field list; readonly shows the values only */
    fields: function (defs, readonly) {
      if (!defs || !defs.length) return [];
      var out = [{ type: "group", label: t("cf.group") }];
      defs.forEach(function (d) {
        var f = { name: "cf__" + d.key, label: d.label, req: d.required && !readonly };
        if (readonly) { f.type = "static"; f.span2 = d.type === "textarea"; out.push(f); return; }
        if (d.type === "textarea") { f.type = "textarea"; f.max = 20000; }
        else if (d.type === "date") f.type = "date";
        else if (d.type === "select") { f.type = "select"; f.opts = d.options.filter(function (o) { return o.enabled; }).map(function (o) { return [o.key, o.label]; }); }
        else if (d.type === "bool") { f.type = "select"; f.opts = [["1", t("common.yes")], ["0", t("common.no")]]; }
        else if (d.type === "text") f.max = 500;
        else f.max = 20;
        out.push(f);
      });
      return out;
    },
    /* initial values for the form ({cf__key: value}) */
    values: function (defs, vals, readonly) {
      var out = {};
      (defs || []).forEach(function (d) {
        var v = vals ? vals[d.key] : null;
        if (readonly) { out["cf__" + d.key] = cf.text(d, v) || "—"; return; }
        if (v === null || v === undefined) return;
        out["cf__" + d.key] = d.type === "bool" ? (v ? "1" : "0") : String(v);
      });
      return out;
    },
    /* {key: value} from form values; removes the cf__ entries */
    collect: function (formValues) {
      var out = {};
      Object.keys(formValues).forEach(function (k) {
        if (k.indexOf("cf__") === 0) { out[k.slice(4)] = formValues[k]; delete formValues[k]; }
      });
      return out;
    },
    rows: function (defs, vals) {
      return (defs || []).map(function (d) { return [d.label, esc(cf.text(d, vals ? vals[d.key] : null)) || "—", d.type === "textarea"]; });
    },
    /* table columns for fields shown in lists (rows carry .custom) */
    cols: function (defs) {
      return (defs || []).map(function (d) {
        return { t: d.label, cls: d.type === "textarea" || d.type === "text" ? "wrap" : (d.type === "int" || d.type === "decimal" ? "num" : ""),
          f: function (r) { return esc(cf.text(d, r.custom ? r.custom[d.key] : null)) || '<span class="muted">—</span>'; } };
      });
    }
  };

  /* ---------- my affairs: bell, menu counts, pop-up, urgent bar (design §13.1, §17) ----------
   * Every page asks the server once a minute (plain AJAX). Text is rendered here from the message
   * type + params, so it follows the language. */
  var baseTitle = d.title;
  var pulseData = null;
  var pulseHooks = {};
  function store(k, v) {
    try { if (v === undefined) return w.localStorage.getItem(k); w.localStorage.setItem(k, v); } catch (e) { /* storage unavailable */ }
    return null;
  }
  function notifyText(n) { return t("notify.msg." + n.type, n.params || {}); }
  /* a stored link "/path?a=1" → URL for this installation */
  function go(link) {
    if (!link) return;
    var i = link.indexOf("?"), q = {};
    if (i >= 0) new URLSearchParams(link.slice(i + 1)).forEach(function (v, k) { q[k] = v; });
    w.location.href = url(i >= 0 ? link.slice(0, i) : link, q);
  }
  function ago(at) {
    var s = Math.max(0, (Date.now() - new Date(String(at).replace(" ", "T")).getTime()) / 1000);
    if (s < 60) return t("notify.just_now");
    if (s < 3600) return t("notify.min_ago", { n: Math.floor(s / 60) });
    if (s < 86400) return t("notify.hour_ago", { n: Math.floor(s / 3600) });
    return String(at).slice(5, 16);
  }
  function setBadge(code, n) {
    var els = d.querySelectorAll('[data-badge="' + code + '"]');
    for (var i = 0; i < els.length; i++) { els[i].textContent = n > 99 ? "99+" : String(n); els[i].hidden = !n; }
  }
  function applyPulse(p) {
    pulseData = p;
    // one number everywhere (待办与通知): to-dos + unread notices; a message about a to-do is not counted again
    var c = p.counts || {}, n = (c.todo || 0) + (c.notify || 0);
    var bn = d.getElementById("bellN");
    if (bn) bn.textContent = n ? (n > 99 ? "99+" : String(n)) : "";
    setBadge("aff-todo", n);
    setBadge("aff-issues", c.issues || 0);
    setBadge("g-aff", n);
    d.title = (n ? "(" + n + ") " : "") + baseTitle;
    var last = +(store("omps.lastNote") || 0);
    if (p.latest && p.latest.id > last) {
      store("omps.lastNote", String(p.latest.id));
      if (last && p.popup) popNote(p.latest);
    }
    drawUrge(p.urgent || []);
    Object.keys(pulseHooks).forEach(function (k) { pulseHooks[k](p); });
  }
  function pulse() {
    if (!BOOT.user) return;
    api("GET", "/api/v1/me/pulse").then(applyPulse, function () { /* try again next minute */ });
  }
  function popNote(n) {
    var el = d.createElement("button");
    el.type = "button";
    el.className = "ntoast";
    el.innerHTML = icon("bell", 16) + "<span></span>";
    el.querySelector("span").textContent = notifyText(n);
    el.addEventListener("click", function () { api("POST", "/api/v1/notifications/" + n.id + "/read", {}).then(function (r) { go(r.link); }, failed); });
    d.body.appendChild(el);
    setTimeout(function () { el.classList.add("show"); }, 20);
    setTimeout(function () { el.classList.remove("show"); setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 300); }, 5000);
  }
  /* time left until a deadline, or how long it is overdue */
  function left(due) {
    var ms = new Date(String(due).replace(" ", "T")).getTime() - Date.now();
    if (ms <= 0) return t("issue.overdue_days", { n: Math.max(1, Math.ceil(-ms / 86400000)) });
    if (ms < 3600000) return t("issue.left_min", { n: Math.max(1, Math.round(ms / 60000)) });
    if (ms < 86400000 * 2) return t("issue.left_hour", { n: Math.round(ms / 3600000) });
    return t("issue.left_day", { n: Math.floor(ms / 86400000) });
  }
  function drawUrge(list) {
    var host = d.getElementById("urgeHost");
    if (!host) return;
    var now = Date.now();
    var show = list.filter(function (x) { return +(store("omps.snooze." + x.id) || 0) < now; });
    if (!show.length) { host.innerHTML = ""; return; }
    var first = show[0];
    host.innerHTML = '<div class="urge" role="alert">' + icon("alert", 18) + '<span class="grow"><b>' + esc(t("issue.urge_title", { n: show.length })) + "</b> " +
      show.slice(0, 3).map(function (x) { return esc(t("common.quoted", { s: x.title })) + '<span class="ud">' + esc(x.overdue ? left(x.due) : t("issue.due_at", { due: x.due }) + " · " + left(x.due)) + "</span>"; }).join(" ") +
      '</span><button type="button" class="btn sm pri" data-urge="go">' + esc(t("issue.urge_go")) + '</button><button type="button" class="btn sm" data-urge="later">' + esc(t("issue.urge_later")) + "</button></div>";
    host.querySelector('[data-urge="go"]').addEventListener("click", function () { go("/affairs/issues?id=" + first.id); });
    host.querySelector('[data-urge="later"]').addEventListener("click", function () {
      show.forEach(function (x) { store("omps.snooze." + x.id, String(Date.now() + 3600000)); });
      host.innerHTML = "";
    });
  }
  /* the bell (待办与通知): the most urgent to-dos first, then the newest unread notices */
  on("bell", function (el) {
    api("GET", "/api/v1/me/bell").then(function (res) {
      closeDropdown();
      var host = d.getElementById("ddhost") || d.body;
      var dd = d.createElement("div");
      dd.className = "dd bellp";
      var c = res.counts || {};
      dd.innerHTML = '<div class="dd-h"><b>' + esc(t("notify.bell_todo", { n: c.todo || 0 })) + "</b></div>" +
        '<div class="nl"><ul class="list">' + (res.todo.length ? res.todo.map(function (r, i) {
          return '<li data-t="' + i + '"><span class="grow"><b>' + esc(t("todo.msg." + r.kind, r.params)) + '</b>' +
            (r.due && r.kind === "issue_order" ? '<div class="sub' + (r.overdue ? " bad" : "") + '">' + esc(left(r.due)) + "</div>" : "") + "</span></li>";
        }).join("") : '<li><span class="grow muted">' + esc(t("todo.empty")) + "</span></li>") + "</ul></div>" +
        '<div class="dd-h"><b>' + esc(t("notify.bell_new", { n: c.notify || 0 })) + '</b><span class="r">' +
        (c.notify ? '<button type="button" class="btn link" data-b="all">' + esc(t("notify.read_all")) + "</button>" : "") + "</span></div>" +
        '<div class="nl"><ul class="list">' + (res.notices.length ? res.notices.map(function (n, i) {
          return '<li data-i="' + i + '" class="unread"><span class="grow"><b>' + esc(notifyText(n)) + '</b><div class="sub">' + esc(ago(n.at)) + "</div></span></li>";
        }).join("") : '<li><span class="grow muted">' + esc(t("notify.empty_unread")) + "</span></li>") + "</ul></div>" +
        '<div class="sep"></div><button type="button" class="it" data-b="more"><span>' + esc(t("notify.view_all")) + "</span></button>";
      dd.addEventListener("click", function (e) {
        e.stopPropagation();
        var li = e.target.closest ? e.target.closest("li[data-i]") : null;
        var lt = e.target.closest ? e.target.closest("li[data-t]") : null;
        var b = e.target.closest ? e.target.closest("[data-b]") : null;
        if (lt) {
          closeDropdown();
          go(res.todo[+lt.getAttribute("data-t")].link);
        } else if (li) {
          var n = res.notices[+li.getAttribute("data-i")];
          api("POST", "/api/v1/notifications/" + n.id + "/read", {}).then(function (r) { closeDropdown(); if (r.link) go(r.link); else pulse(); }, failed);
        } else if (b && b.getAttribute("data-b") === "all") {
          api("POST", "/api/v1/notifications/read-all", {}).then(function () { closeDropdown(); pulse(); }, failed);
        } else if (b) {
          go("/affairs/inbox");
        }
      });
      host.appendChild(dd);
      var r = el.getBoundingClientRect();
      dd.style.top = (r.bottom + 4) + "px";
      dd.style.left = Math.max(8, Math.min(r.right - dd.offsetWidth, w.innerWidth - dd.offsetWidth - 8)) + "px";
      setTimeout(function () { d.addEventListener("click", closeDropdown, { once: true }); }, 0);
    }, failed);
  });

  /* jump to a record (design §17 跳转定位): scroll it into view, highlight it, show a bar on top */
  function focusBar(text) {
    var host = d.getElementById("page");
    if (!host) return;
    var old = d.getElementById("fbar");
    if (old) old.parentNode.removeChild(old);
    var bar = d.createElement("div");
    bar.className = "fbar";
    bar.id = "fbar";
    bar.innerHTML = icon("go", 14) + '<span class="grow"></span><button type="button" class="btn link">' + esc(t("common.close")) + "</button>";
    bar.querySelector(".grow").textContent = t("notify.located", { what: text });
    bar.querySelector("button").addEventListener("click", function () { bar.parentNode.removeChild(bar); });
    var urge = d.getElementById("urgeHost");
    host.insertBefore(bar, urge ? urge.nextSibling : host.firstChild);
  }
  function flash(el) {
    if (!el) return;
    el.classList.add("fhl", "fpulse");
    if (el.scrollIntoView) el.scrollIntoView({ block: "center", behavior: "smooth" });
    setTimeout(function () { el.classList.remove("fpulse"); }, 4500);
  }
  /** Flash the table row of record id (O.table rows carry data-row-id); false when it is not on screen. */
  function flashRow(id, root) {
    if (!id) return false;
    var el = (root || d).querySelector('tr[data-row-id="' + String(id).replace(/[^\w-]/g, "") + '"]');
    if (el) flash(el);
    return !!el;
  }
  function qs(k) { return new URLSearchParams(w.location.search).get(k) || ""; }

  /*
   * keep(name, st, urlKeys): a page's settings (tab, filters, period, search, drop-downs) survive leaving the
   * page. The saved values are put into st now, and st is saved again when the page is left. Kept in this
   * browser per account. Not kept: the page number and a jump target (page, only, id). What the address says
   * wins: a jump to a record (?id=, ?focus=, ?plan=) opens the page as before, so no old filter hides the
   * record, and a setting named in the address (urlKeys maps st keys to parameters, {tab: "tab"} by default)
   * is not replaced.
   */
  var kept = [], KEEP_SKIP = { page: 1, only: 1, id: 1 };
  function keepKey(name) { return "omps.keep." + (BOOT.user ? BOOT.user.id : 0) + "." + name; }
  function keep(name, st, urlKeys) {
    urlKeys = urlKeys || { tab: "tab" };
    var saved = null;
    try { saved = JSON.parse(store(keepKey(name)) || "null"); } catch (e) { saved = null; }
    if (saved && typeof saved === "object" && !(qs("id") || qs("focus") || qs("plan"))) {
      Object.keys(saved).forEach(function (k) {
        var v = saved[k];
        if (KEEP_SKIP[k] || v === null || typeof v === "object" || (urlKeys[k] && qs(urlKeys[k]))) return;
        st[k] = v;
      });
    }
    kept = kept.filter(function (x) { return x.name !== name; });
    // what the page opened with: left untouched (e.g. after a jump), the saved settings stay as they were
    kept.push({ name: name, st: st, at: keptJson(st) });
    return st;
  }
  function keptJson(st) {
    var o = {};
    Object.keys(st).sort().forEach(function (k) {
      var v = st[k];
      if (!KEEP_SKIP[k] && v !== null && v !== undefined && typeof v !== "object" && typeof v !== "function") o[k] = v;
    });
    return JSON.stringify(o);
  }
  function saveKept() {
    kept.forEach(function (x) {
      var now = keptJson(x.st);
      if (now !== x.at) { store(keepKey(x.name), now); x.at = now; }
    });
  }
  w.addEventListener("pagehide", saveKept);
  d.addEventListener("visibilitychange", function () { if (d.visibilityState === "hidden") saveKept(); });

  /* personal reminder preferences (user menu) */
  function prefsDialog() {
    api("GET", "/api/v1/me/prefs").then(function (p) {
      var hours = [];
      for (var m = 0; m < 1440; m += 30) hours.push([pad2(Math.floor(m / 60)) + ":" + pad2(m % 60), pad2(Math.floor(m / 60)) + ":" + pad2(m % 60)]);
      var f = form([
        { name: "popup", type: "checkbox", label: t("pref.popup"), span2: true },
        { name: "quiet_on", type: "checkbox", label: t("pref.quiet_on"), span2: true },
        { name: "quiet_from", label: t("pref.quiet_from"), type: "select", opts: hours, noEmpty: true },
        { name: "quiet_to", label: t("pref.quiet_to"), type: "select", opts: hours, noEmpty: true }
      ], { popup: p.popup === "1", quiet_on: p.quiet_on === "1", quiet_from: p.quiet_from, quiet_to: p.quiet_to });
      var box = d.createElement("div");
      box.appendChild(f.el);
      box.insertAdjacentHTML("beforeend", '<p class="muted" style="font-size:12.5px;margin:10px 0 0">' + esc(t("pref.hint")) + "</p>");
      modal({ title: t("pref.title"), width: 480, body: box, buttons: [{ t: t("common.cancel") }, { t: t("common.save"), cls: "pri", fn: function () {
        return submit(f, api("PUT", "/api/v1/me/prefs", f.values())).then(function () { status(t("common.saved")); });
      } }] });
    }, failed);
  }

  try {
    if (w.localStorage.getItem("omps.nav") === "1" && d.getElementById("app")) d.getElementById("app").classList.add("collapsed");
  } catch (e) { /* storage unavailable */ }
  navTip();
  fillIcons(d);
  if (BOOT.user && d.getElementById("bellBtn")) {
    pulse();
    setInterval(pulse, 60000);
  }

  w.OMPS = {
    boot: BOOT, t: t, esc: esc, icon: icon, url: url, api: api, status: status, failed: failed, modal: modal, confirm: confirmBox, info: info,
    dropdown: dropdown, form: form, submit: submit, table: table, pager: pager, pageSize: pageSize, filters: filters, filterQuery: filterQuery, periodRange: periodRange, legend: legend, pill: pill, has: has, debounce: debounce,
    deptOpts: deptOpts, on: on, fillIcons: fillIcons, today: today, dateInput: dateInput,
    drawer: drawer, closeDrawer: closeDrawer, repeat: repeat, pickFiles: pickFiles, upload: upload, fileSize: fileSize, docChoices: docChoices,
    notifyText: notifyText, go: go, ago: ago, pulse: pulse, onPulse: function (k, fn) { pulseHooks[k] = fn; if (pulseData) fn(pulseData); },
    focusBar: focusBar, flash: flash, flashRow: flashRow, qs: qs, keep: keep, left: left, cf: cf, prefsDialog: prefsDialog
  };
})(window, document);
