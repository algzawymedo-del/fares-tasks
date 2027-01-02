/* ============================================================
   فارس لا يهاب التجربة — مزامنة لحظية بين التلفون واللاب
   Firebase Realtime Database (بث لحظي عبر EventSource)
   نسخة ١ — بتشتغل لوحدها، من غير أي مكتبة خارجية.
   ============================================================ */
(function () {
  "use strict";
  if (window.__faresSync) return;

  var DB = "https://fares-tasks-default-rtdb.europe-west1.firebasedatabase.app";
  var META_KEY = "fares.sync.v1";
  var BACKUP_KEY = "fares.sync.backup.v1";

  var SECTIONS = [
    { name: "tasks", key: "fares.tasks.v1", merge: "items" },
    { name: "habits", key: "fares.habits.v1" },
    { name: "feed", key: "fares.feed.v1" },
    { name: "chal", key: "fares.challenge.v1" }
  ];

  /* ---------- تخزين خام (قبل أي اعتراض) ---------- */
  var rawSet = Storage.prototype.setItem;
  var rawGet = Storage.prototype.getItem;
  var rawDel = Storage.prototype.removeItem;
  function lsGet(k) { try { return rawGet.call(localStorage, k); } catch (e) { return null; } }
  function lsSet(k, v) { try { rawSet.call(localStorage, k, v); } catch (e) {} }
  function lsDel(k) { try { rawDel.call(localStorage, k); } catch (e) {} }

  function jparse(s) { try { return s ? JSON.parse(s) : null; } catch (e) { return null; } }
  function jstr(o) { try { return JSON.stringify(o); } catch (e) { return ""; } }
  function hash(s) {
    s = String(s || "");
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return h.toString(36) + "." + s.length;
  }
  function nowMs() { return Date.now(); }

  /* ---------- الحالة ---------- */
  var meta = loadMeta();
  var doc = null;            // آخر نسخة من المخزن السحابي
  var applying = false;      // بنكتب من السحابة للأرض (مش تغيير محلي)
  var pushing = {};          // أقسام بترفع دلوقتي
  var pending = {};          // أقسام محتاجة رفع
  var pushTimer = null;
  var es = null;
  var connected = false;
  var conflict = false;
  var retryTimer = null;
  var booted = false;
  var joinUntil = 0;

  function freshMeta() {
    return {
      code: "", device: "d" + Math.random().toString(36).slice(2, 8),
      lastSync: 0, lastError: "", sections: {}, tasks: {}, tombs: {}
    };
  }
  function loadMeta() {
    var m = jparse(lsGet(META_KEY));
    if (!m || typeof m !== "object") return freshMeta();
    var f = freshMeta();
    for (var k in f) if (m[k] === undefined) m[k] = f[k];
    if (!m.sections) m.sections = {};
    if (!m.tasks) m.tasks = {};
    if (!m.tombs) m.tombs = {};
    SECTIONS.forEach(function (s) { if (!m.sections[s.name]) m.sections[s.name] = { ts: 0, dirty: false }; });
    return m;
  }
  function saveMeta() { lsSet(META_KEY, jstr(meta)); }

  function newCode() {
    var a = "abcdefghijkmnpqrstuvwxyz23456789", out = "";
    var buf = new Uint8Array(24);
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(buf);
    else for (var i = 0; i < 24; i++) buf[i] = Math.floor(Math.random() * 256);
    for (var j = 0; j < 24; j++) out += a[buf[j] % a.length];
    return out;
  }

  /* ---------- قراءة/كتابة أقسام التطبيق ---------- */
  function secBy(name) {
    for (var i = 0; i < SECTIONS.length; i++) if (SECTIONS[i].name === name) return SECTIONS[i];
    return null;
  }
  function localRaw(name) { return lsGet(secBy(name).key); }
  function localData(name) { return jparse(localRaw(name)); }

  function snapshotAll() {
    var out = {};
    SECTIONS.forEach(function (s) { out[s.name] = localRaw(s.name); });
    return { at: nowMs(), sections: out };
  }

  /* ---------- اعتراض الحفظ المحلي ---------- */
  var patched = false;
  function patchStorage() {
    if (patched) return;
    patched = true;
    var orig = localStorage.setItem;
    var fn = function (k, v) {
      var r = orig.apply(localStorage, arguments);
      try { if (!applying && secByKey(k)) onLocalWrite(k, v); } catch (e) {}
      return r;
    };
    try { Object.defineProperty(localStorage, "setItem", { value: fn, configurable: true, writable: true }); }
    catch (e) { localStorage.setItem = fn; }
  }
  function secByKey(k) {
    for (var i = 0; i < SECTIONS.length; i++) if (SECTIONS[i].key === k) return SECTIONS[i];
    return null;
  }

  function onLocalWrite(key, value) {
    var s = secByKey(key);
    if (!s) return;
    var st = meta.sections[s.name] || (meta.sections[s.name] = { ts: 0, dirty: false });

    if (s.merge === "items") {
      var parsed = jparse(value);
      var list = (parsed && parsed.tasks) || [];
      var seen = {};
      var changed = false;
      var maxU = st.ts;
      list.forEach(function (t) {
        if (!t || !t.id) return;
        seen[t.id] = 1;
        var h = hash(jstr(t));
        var rec = meta.tasks[t.id];
        if (!rec) { meta.tasks[t.id] = { h: h, u: nowMs() }; changed = true; maxU = Math.max(maxU, meta.tasks[t.id].u); }
        else if (rec.h !== h) { rec.h = h; rec.u = nowMs(); changed = true; maxU = Math.max(maxU, rec.u); }
        if (meta.tombs[t.id]) { delete meta.tombs[t.id]; changed = true; }
      });
      Object.keys(meta.tasks).forEach(function (id) {
        if (!seen[id]) {
          delete meta.tasks[id];
          meta.tombs[id] = nowMs();
          changed = true;
          maxU = Math.max(maxU, meta.tombs[id]);
        }
      });
      if (!changed) { saveMeta(); return; }
      st.ts = maxU; st.dirty = true;
    } else {
      var nh = hash(String(value || ""));
      if (st.h === nh) { saveMeta(); return; }
      st.h = nh; st.ts = nowMs(); st.dirty = true;
    }
    saveMeta();
    schedulePush(s.name);
  }

  /* ---------- الرفع ---------- */
  function schedulePush(name) {
    if (!meta.code) return;
    pending[name] = true;
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(function () { pushTimer = null; flush(); }, 350);
  }

  function flush() {
    Object.keys(pending).forEach(function (n) { delete pending[n]; pushSection(n); });
  }

  function sectionPayload(name) {
    var s = secBy(name);
    var st = meta.sections[name] || { ts: 0 };
    var payload = { ts: st.ts || 0, dev: meta.device, at: nowMs() };
    if (s.merge === "items") {
      var d = localData(name);
      payload.items = (d && d.tasks) || [];
      var u = {};
      payload.items.forEach(function (t) { if (t && t.id && meta.tasks[t.id]) u[t.id] = meta.tasks[t.id].u; });
      payload.u = u;
      payload.tombs = meta.tombs || {};
    } else {
      payload.data = localData(name);
    }
    return payload;
  }

  function pushSection(name) {
    if (!meta.code || pushing[name]) { if (pushing[name]) pending[name] = true; return; }
    pushing[name] = true;
    var payload = sectionPayload(name);
    var url = DB + "/sync/" + meta.code + "/sec/" + name + ".json";
    fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: jstr(payload)
    }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      pushing[name] = false;
      var st = meta.sections[name] || (meta.sections[name] = {});
      st.dirty = false;
      meta.lastSync = nowMs();
      meta.lastError = "";
      if (!doc) doc = {};
      if (!doc.sec) doc.sec = {};
      doc.sec[name] = payload;
      saveMeta();
      paint();
    }).catch(function (e) {
      pushing[name] = false;
      meta.lastError = "مش قادر أرفع";
      pending[name] = true;
      saveMeta();
      paint();
      setTimeout(function () { if (pending[name]) { delete pending[name]; pushSection(name); } }, 5000);
    });
  }

  /* ---------- التنزيل والدمج ---------- */
  function pull() {
    if (!meta.code) return;
    var url = DB + "/sync/" + meta.code + ".json";
    fetch(url, { method: "GET", headers: { "Accept": "application/json" } })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (d) { doc = d || {}; reconcile(); meta.lastError = ""; saveMeta(); paint(); })
      .catch(function () { meta.lastError = "مفيش نت"; saveMeta(); paint(); });
  }

  function setPath(obj, path, value) {
    var parts = path.split("/").filter(Boolean);
    var cur = obj;
    for (var i = 0; i < parts.length - 1; i++) {
      if (!cur[parts[i]] || typeof cur[parts[i]] !== "object") cur[parts[i]] = {};
      cur = cur[parts[i]];
    }
    if (parts.length) cur[parts[parts.length - 1]] = value;
    return obj;
  }

  function reconcile() {
    if (!doc || !doc.sec) { pushAllLocal(); return; }
    SECTIONS.forEach(function (s) { reconcileSection(s); });
    saveMeta();
  }

  function pushAllLocal() {
    SECTIONS.forEach(function (s) {
      var raw = localRaw(s.name);
      if (raw) { var st = meta.sections[s.name] || (meta.sections[s.name] = {}); st.dirty = true; }
    });
    saveMeta();
    flush();
  }

  function reconcileSection(s) {
    var remote = doc.sec && doc.sec[s.name];
    var st = meta.sections[s.name] || (meta.sections[s.name] = { ts: 0, dirty: false });

    if (!remote || typeof remote !== "object") {
      if (localRaw(s.name)) { st.dirty = true; pushSection(s.name); }
      return;
    }

    if (s.merge === "items") return mergeTasks(s, remote, st);

    var rts = Number(remote.ts) || 0;
    var localRawStr = localRaw(s.name);
    var remoteStr = jstr(remote.data);
    if (localRawStr && jstr(jparse(localRawStr)) === remoteStr) { st.ts = Math.max(st.ts, rts); st.dirty = false; return; }
    if (rts > (st.ts || 0)) {
      if (localRawStr && nowMs() > joinUntil && Math.abs(rts - st.ts) < 1500) conflict = true;
      applying = true;
      if (remote.data == null) lsDel(s.key); else lsSet(s.key, jstr(remote.data));
      applying = false;
      st.ts = rts; st.dirty = false;
      refreshApp();
    } else if ((st.ts || 0) > rts || st.dirty) {
      pushSection(s.name);
    }
  }

  function mergeTasks(s, remote, st) {
    var localArr = (localData(s.name) && localData(s.name).tasks) || [];
    var localMap = {};
    localArr.forEach(function (t) { if (t && t.id) localMap[t.id] = t; });

    var ru = remote.u || {}, rt = remote.tombs || {};
    var items = remote.items || [];
    var merged = {};
    var changed = false;

    /* المحلي أولًا */
    Object.keys(localMap).forEach(function (id) {
      merged[id] = localMap[id];
    });

    /* البعيد */
    items.forEach(function (t) {
      if (!t || !t.id) return;
      var rid = t.id, rts = Number(ru[rid]) || 0;
      var lid = meta.tasks[rid] ? meta.tasks[rid].u : 0;
      if (!merged[rid]) {
        if ((meta.tombs[rid] || 0) < rts) { merged[rid] = t; changed = true; }
      } else if (rts > lid) {
        if (jstr(merged[rid]) !== jstr(t)) changed = true;
        merged[rid] = t;
        if (lid && nowMs() > joinUntil && Math.abs(rts - lid) < 1500) conflict = true;
      }
    });

    /* الحذف */
    Object.keys(rt).forEach(function (id) {
      var dts = Number(rt[id]) || 0;
      var lid = meta.tasks[id] ? meta.tasks[id].u : 0;
      if (dts > lid) {
        if (merged[id]) { delete merged[id]; changed = true; }
        meta.tombs[id] = dts;
        delete meta.tasks[id];
      }
    });

    var outArr = Object.keys(merged).map(function (k) { return merged[k]; });

    /* تحديث بصمات المحلي */
    var seen = {};
    outArr.forEach(function (t) {
      seen[t.id] = 1;
      var h = hash(jstr(t));
      var rec = meta.tasks[t.id];
      var rts = Number(ru[t.id]) || 0;
      if (!rec) meta.tasks[t.id] = { h: h, u: Math.max(rts, nowMs()) };
      else if (rec.h !== h) { rec.h = h; rec.u = Math.max(rts, nowMs()); }
      else rec.u = Math.max(rec.u, rts);
      if (meta.tombs[t.id]) delete meta.tombs[t.id];
    });

    var st2 = meta.sections.tasks;
    var maxU = 0;
    Object.keys(meta.tasks).forEach(function (id) { maxU = Math.max(maxU, meta.tasks[id].u || 0); });

    if (changed) {
      applying = true;
      lsSet(s.key, jstr({ app: "fares-tasks", version: 3, tasks: outArr }));
      applying = false;
      st2.ts = Math.max(st2.ts || 0, maxU);
      refreshApp();
    } else if (maxU > (st2.ts || 0)) {
      st2.ts = maxU;
    }

    /* لو عندنا حاجات السحابة مش عارفها، نرفع */
    var needPush = outArr.length !== items.length || changed;
    if (needPush) { st2.dirty = true; pushSection("tasks"); }
    else { st2.dirty = false; }
  }

  function refreshApp() {
    try {
      if (window.__fares && typeof window.__fares.reload === "function") { window.__fares.reload(); return; }
      if (window.__fares && typeof window.__fares.render === "function") { window.__fares.render(); }
    } catch (e) {}
  }

  /* ---------- البث اللحظي ---------- */
  function connect() {
    if (!meta.code || typeof EventSource === "undefined") return;
    disconnect();
    var url = DB + "/sync/" + meta.code + ".json";
    try { es = new EventSource(url); } catch (e) { es = null; return; }
    es.addEventListener("open", function () { connected = true; meta.lastError = ""; paint(); });
    es.addEventListener("put", onEvent);
    es.addEventListener("patch", onEvent);
    es.addEventListener("error", function () {
      connected = false;
      paint();
      if (es && es.readyState === 2) { try { es.close(); } catch (e) {} es = null; retryLater(); }
    });
  }
  function disconnect() { if (es) { try { es.close(); } catch (e) {} es = null; } connected = false; }
  function retryLater() {
    if (retryTimer) return;
    retryTimer = setTimeout(function () { retryTimer = null; if (meta.code && !es) connect(); }, 8000);
  }

  var eventTimer = null;
  function onEvent(ev) {
    var payload;
    try { payload = JSON.parse(ev.data); } catch (e) { return; }
    var path = payload.path || "/";
    var data = payload.data === undefined ? null : payload.data;
    if (path === "/") { doc = data || {}; }
    else {
      if (!doc) doc = {};
      setPath(doc, path, data);
    }
    if (eventTimer) clearTimeout(eventTimer);
    eventTimer = setTimeout(function () { eventTimer = null; reconcile(); meta.lastSync = nowMs(); saveMeta(); paint(); }, 60);
  }

  /* ---------- واجهة ---------- */
  var ui = {};

  function el(tag, style, txt) {
    var e = document.createElement(tag);
    if (style) e.setAttribute("style", style);
    if (txt != null) e.textContent = txt;
    return e;
  }

  function buildChip() {
    var host = document.querySelector(".hdbtns");
    var chip = el("button", "display:inline-flex;align-items:center;gap:6px;height:38px;padding:0 11px;border-radius:12px;" +
      "background:linear-gradient(180deg,rgba(95,199,182,.18),rgba(95,199,182,.06));" +
      "border:1px solid rgba(95,199,182,.45);color:#9BEBDB;font-size:12px;font-weight:800;font-family:inherit;cursor:pointer");
    chip.type = "button";
    chip.id = "syncChip";
    chip.title = "المزامنة بين التلفون واللاب";
    var dot = el("i", "width:8px;height:8px;border-radius:50%;background:#8a6a3a;display:inline-block;flex:0 0 auto");
    var lbl = el("span", "white-space:nowrap", "مزامنة");
    chip.appendChild(dot);
    chip.appendChild(lbl);
    chip.addEventListener("click", openPanel);
    if (host) host.insertBefore(chip, host.firstChild);
    else {
      chip.setAttribute("style", chip.getAttribute("style") + ";position:fixed;top:10px;inset-inline-start:10px;z-index:9999");
      document.body.appendChild(chip);
    }
    ui.chip = chip; ui.dot = dot; ui.lbl = lbl;
  }

  function fmtTime(ms) {
    if (!ms) return "—";
    var d = new Date(ms);
    var h = d.getHours(), m = d.getMinutes(), s = d.getSeconds();
    function p(n) { return (n < 10 ? "0" : "") + n; }
    return p(h) + ":" + p(m) + ":" + p(s);
  }

  function paint() {
    if (!ui.chip) return;
    var color = "#8a6a3a", label = "مزامنة";
    if (!meta.code) { color = "#8a6a3a"; label = "مزامنة"; }
    else if (connected) { color = "#5fc7b6"; label = "لحظي"; }
    else if (meta.lastError) { color = "#e08a6a"; label = "بينقطع"; }
    else { color = "#c9a24a"; label = "بيوصل"; }
    ui.dot.style.background = color;
    ui.lbl.textContent = label + (meta.lastSync ? " · " + fmtTime(meta.lastSync).slice(0, 5) : "");
    ui.chip.title = "المزامنة — آخر مزامنة: " + fmtTime(meta.lastSync);
    if (ui.panel && ui.panel.parentNode) paintPanel();
  }

  function openPanel() {
    if (ui.panel) { ui.panel.parentNode.removeChild(ui.panel); ui.panel = null; }
    var wrap = el("div", "position:fixed;inset:0;z-index:10000;background:rgba(0,0,0,.62);display:flex;align-items:flex-end;justify-content:center;padding:16px");
    wrap.id = "syncWrap";
    var box = el("div", "width:100%;max-width:460px;background:#241611;border:1px solid rgba(201,162,74,.35);border-radius:18px;padding:16px;" +
      "box-shadow:0 18px 60px rgba(0,0,0,.6);font-family:inherit;color:#EADBC8;max-height:88vh;overflow:auto");
    wrap.appendChild(box);

    var head = el("div", "display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:6px");
    head.appendChild(el("b", "font-size:15px;font-weight:800", "المزامنة"));
    var x = el("button", "width:32px;height:32px;border-radius:10px;background:#3A2418;border:1px solid rgba(201,162,74,.3);color:#D6C2AC;font-size:16px;font-weight:800;cursor:pointer", "✕");
    x.type = "button";
    x.addEventListener("click", function () { wrap.parentNode.removeChild(wrap); ui.panel = null; });
    head.appendChild(x);
    box.appendChild(head);

    ui.stat = el("p", "font-size:12.5px;line-height:1.9;color:#C9B49A;margin:4px 0 10px");
    box.appendChild(ui.stat);

    ui.warn = el("p", "display:none;font-size:12px;line-height:1.8;color:#F0B48A;background:rgba(224,138,106,.12);" +
      "border:1px solid rgba(224,138,106,.4);border-radius:11px;padding:9px 11px;margin:0 0 10px");
    box.appendChild(ui.warn);

    var btnRow = el("div", "display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px");
    var bSync = el("button", "flex:1 1 130px;height:40px;border-radius:12px;border:1px solid rgba(201,162,74,.45);" +
      "background:linear-gradient(180deg,rgba(201,162,74,.22),rgba(201,162,74,.08));color:#E8C87A;font-size:13px;font-weight:800;font-family:inherit;cursor:pointer", "مزامنة الآن");
    bSync.type = "button";
    bSync.addEventListener("click", function () { manualSync(); });
    btnRow.appendChild(bSync);
    box.appendChild(btnRow);

    var codeLbl = el("label", "display:block;font-size:12px;font-weight:800;color:#C9B49A;margin:6px 0 5px", "كود المزامنة");
    box.appendChild(codeLbl);
    var codeRow = el("div", "display:flex;gap:6px;align-items:center;margin-bottom:6px");
    ui.codeInput = el("input", "flex:1 1 auto;min-width:0;height:38px;border-radius:10px;border:1px solid rgba(201,162,74,.3);" +
      "background:#1B0F0A;color:#EADBC8;padding:0 10px;font-size:12px;font-family:ui-monospace,monospace;direction:ltr");
    ui.codeInput.type = "text";
    ui.codeInput.spellcheck = false;
    ui.codeInput.autocapitalize = "off";
    ui.codeInput.autocomplete = "off";
    codeRow.appendChild(ui.codeInput);

    var bCopy = el("button", "height:38px;padding:0 10px;border-radius:10px;border:1px solid rgba(201,162,74,.45);" +
      "background:rgba(201,162,74,.12);color:#E8C87A;font-size:12px;font-weight:800;font-family:inherit;cursor:pointer", "نسخ");
    bCopy.type = "button";
    bCopy.addEventListener("click", function () {
      var v = ui.codeInput.value.trim();
      if (!v) return;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(v);
        else { ui.codeInput.select(); document.execCommand("copy"); }
        toastMsg("اتنسخ");
      } catch (e) { ui.codeInput.select(); toastMsg("اتنسخ بالاختيار"); }
    });
    codeRow.appendChild(bCopy);

    var bSave = el("button", "height:38px;padding:0 10px;border-radius:10px;border:1px solid rgba(95,199,182,.5);" +
      "background:rgba(95,199,182,.14);color:#9BEBDB;font-size:12px;font-weight:800;font-family:inherit;cursor:pointer", "حفظ");
    bSave.type = "button";
    bSave.addEventListener("click", function () {
      var v = ui.codeInput.value.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
      if (v.length < 20) { toastMsg("الكود لازم ٢٠ حرف على الأقل"); return; }
      if (v === meta.code) { toastMsg("نفس الكود"); return; }
      setCode(v);
    });
    codeRow.appendChild(bSave);
    box.appendChild(codeRow);

    box.appendChild(el("p", "font-size:11.5px;line-height:1.9;color:#9C8570;margin:0 0 10px",
      "الكود ده سر بينك وبين جهازك. أول جهاز بيعمل كود لوحده — انسخه والصقه على الجهاز التاني عشان يبقوا على نفس البيانات. " +
      "المزامنة بتشتغل والتطبيق مفتوح، وأي تعديل بيوصل في أقل من ثانية."));

    var restore = el("button", "width:100%;height:36px;border-radius:11px;border:1px solid rgba(201,162,74,.3);" +
      "background:#2A1A12;color:#C9B49A;font-size:12px;font-weight:800;font-family:inherit;cursor:pointer", "استعادة نسخة احتياطية (قبل المزامنة)");
    restore.type = "button";
    restore.addEventListener("click", restoreBackup);
    box.appendChild(restore);

    wrap.addEventListener("click", function (e) { if (e.target === wrap) { wrap.parentNode.removeChild(wrap); ui.panel = null; } });
    document.body.appendChild(wrap);
    ui.panel = wrap;
    ui.box = box;
    paintPanel();
  }

  function paintPanel() {
    if (!ui.stat) return;
    var lines = [];
    if (!meta.code) {
      lines.push("المزامنة مقفولة — مفيش كود.");
    } else if (connected) {
      lines.push("متصل • التعديلات بتوصل لحظي");
    } else if (meta.lastError) {
      lines.push("مش متصل (" + meta.lastError + ") — شغال محلي وهيزامن أول ما النت يرجع");
    } else {
      lines.push("بيحاول يتصل…");
    }
    lines.push("آخر مزامنة: " + fmtTime(meta.lastSync));
    ui.stat.textContent = lines.join("\n");
    ui.stat.style.whiteSpace = "pre-line";
    if (ui.codeInput && document.activeElement !== ui.codeInput) ui.codeInput.value = meta.code || "";
    if (ui.warn) {
      if (conflict) {
        ui.warn.style.display = "block";
        ui.warn.textContent = "فيه نسختين اتعدلوا في نفس اللحظة على الجهازين. خدت الأحدث، والنسخة التانية موجودة في النسخة الاحتياطية.";
      } else ui.warn.style.display = "none";
    }
  }

  function toastMsg(t) {
    try { if (window.__fares && window.__fares.toast) { window.__fares.toast(t); return; } } catch (e) {}
    try { console.log("[sync]", t); } catch (e) {}
  }

  /* ---------- أوامر ---------- */
  function manualSync() {
    if (!meta.code) { toastMsg("محتاج كود مزامنة الأول"); return; }
    conflict = false;
    pull();
    SECTIONS.forEach(function (s) {
      var st = meta.sections[s.name];
      if (st && st.dirty) pushSection(s.name);
    });
    toastMsg("بزامن…");
  }

  function setCode(code) {
    backupOnce(true);
    meta.code = code;
    meta.lastSync = 0;
    saveMeta();
    disconnect();
    doc = null;
    /* نسيب بصمة كل قسم زي ما هي (وقت آخر تعديل حقيقي) عشان الدمج يحكم بالأحدث،
       وبنعلّم الأقسام اللي فيها بيانات إنها محتاجة رفع */
    SECTIONS.forEach(function (s) {
      var st = meta.sections[s.name] || (meta.sections[s.name] = { ts: 0, dirty: false });
      var raw = localRaw(s.name);
      st.h = raw ? hash(String(raw)) : null;
      st.dirty = !!raw;
      if (raw && !st.ts) st.ts = nowMs();
    });
    saveMeta();
    joinUntil = nowMs() + 5000;
    connect();
    setTimeout(function () { pull(); }, 400);
    paint();
    toastMsg("اتظبط");
  }

  function backupOnce(force) {
    if (!force && lsGet(BACKUP_KEY)) return;
    var snap = snapshotAll();
    snap.reason = "pre-sync";
    lsSet(BACKUP_KEY, jstr(snap));
  }

  function restoreBackup() {
    var b = jparse(lsGet(BACKUP_KEY));
    if (!b || !b.sections) { toastMsg("مفيش نسخة احتياطية"); return; }
    if (!window.confirm("هنرجّع البيانات اللي كانت على الجهاز قبل المزامنة. متأكد؟")) return;
    applying = true;
    SECTIONS.forEach(function (s) {
      var v = b.sections[s.name];
      if (v == null) lsDel(s.key); else lsSet(s.key, v);
    });
    applying = false;
    refreshApp();
    toastMsg("اترجع");
  }

  /* ---------- التشغيل ---------- */
  function boot() {
    if (booted) return;
    booted = true;
    patchStorage();
    backupOnce(false);
    joinUntil = nowMs() + 5000;

    if (!meta.code) {
      meta.code = newCode();
      saveMeta();
    }
    /* بصمات أولية للأقسام الموجودة، عشان أول رفع يكون كامل */
    SECTIONS.forEach(function (s) {
      var st = meta.sections[s.name] || (meta.sections[s.name] = { ts: 0, dirty: false });
      if (!st.ts && localRaw(s.name)) { st.ts = nowMs(); st.dirty = true; st.h = hash(String(localRaw(s.name))); }
    });
    saveMeta();

    buildChip();
    paint();
    connect();
    setTimeout(function () { pull(); }, 500);
    window.addEventListener("online", function () { if (meta.code) { connect(); pull(); } });
    window.addEventListener("offline", function () { connected = false; paint(); });
    setInterval(function () {
      if (!meta.code) return;
      if (!es) connect();
      if (!connected) pull();
    }, 20000);
    window.__faresSync = {
      sync: manualSync,
      code: function () { return meta.code; },
      setCode: setCode,
      status: function () { return { code: meta.code, connected: connected, lastSync: meta.lastSync, error: meta.lastError, conflict: conflict }; }
    };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { setTimeout(boot, 300); });
  else setTimeout(boot, 300);
})();
