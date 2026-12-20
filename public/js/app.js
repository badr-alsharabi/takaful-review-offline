/* أداة مراجعة مشروع TAKAFUL | تكافل — المنطق الرئيسي */
(function () {
  "use strict";
  const D = window.TK_DATA;
  const DB = window.TKDB;
  const byId = new Map(D.items.map(function (i) { return [i.id, i]; }));
  const secById = new Map(D.sections.map(function (s) { return [s.id, s]; }));

  const DEC = {
    agree: { label: "موافق", icon: "✅" },
    disagree: { label: "غير موافق", icon: "❌" },
    modify: { label: "يحتاج إلى تعديل", icon: "✏️" },
    undecided: { label: "لم أقرر بعد", icon: "⏳" }
  };
  const EV = { confirmed: "معلومة مؤكدة من ملف", approved: "متطلب سبق اعتماده", proposed: "اقتراح جديد يحتاج موافقتك", open: "نقطة غير محسومة" };
  const ST = { exists: "موجود", missing: "غير موجود", unclear: "غير مؤكد", proposed: "مقترح / غير مطبّق" };
  const BASIS = { apk: "مستخرج من APK", code: "مستنتج من الكود", report: "موثق في تقرير", unverified: "لم أتمكن من التحقق" };

  const S = {
    answers: new Map(),
    atts: new Map(),
    clarifications: new Map(),
    meta: { k: "state", lastItemId: null, createdAt: null, updatedAt: null, lastChangeAt: null, lastExportAt: null },
    urls: new Map(),
    ready: false,
    dbOk: false
  };

  /* ───────── أدوات ───────── */
  function h(tag, attrs) {
    const e = document.createElement(tag);
    if (attrs) {
      for (const k in attrs) {
        const v = attrs[k];
        if (v == null || v === false) continue;
        if (k === "class") e.className = v;
        else if (k === "html") e.innerHTML = v;
        else if (k.slice(0, 2) === "on") e.addEventListener(k.slice(2), v);
        else if (k === "dataset") { for (const d in v) e.dataset[d] = v[d]; }
        else if (v === true) e.setAttribute(k, "");
        else e.setAttribute(k, v);
      }
    }
    const kids = Array.prototype.slice.call(arguments, 2);
    (function add(list) {
      for (const c of list) {
        if (c == null || c === false) continue;
        if (Array.isArray(c)) add(c);
        else e.append(c.nodeType ? c : document.createTextNode(String(c)));
      }
    })(kids);
    return e;
  }
  const $ = function (s, r) { return (r || document).querySelector(s); };
  const fmt = function (n) { return Number(n).toLocaleString("ar-EG"); };
  const nowISO = function () { return new Date().toISOString(); };
  const uid = function () { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); };
  function norm(s) {
    return String(s || "").toLowerCase().replace(/[\u064B-\u0652\u0640]/g, "").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه");
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; });
  }
  function urlFor(att) {
    let u = S.urls.get(att.id);
    if (!u || u.blob !== att.blob) {
      if (u) URL.revokeObjectURL(u.url);
      u = { url: URL.createObjectURL(att.blob), blob: att.blob };
      S.urls.set(att.id, u);
    }
    return u.url;
  }
  function toast(msg, ms) {
    const t = $("#toast");
    t.textContent = msg; t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.hidden = true; }, ms || 2600);
  }

  /* ───────── حالة الحفظ ───────── */
  function setSave(state, msg) {
    const c = $("#savechip");
    c.className = "chip " + (state === "saved" ? "chip-ok" : state === "saving" ? "chip-wait" : state === "error" ? "chip-err" : "chip-ok");
    c.textContent = msg || (state === "saved" ? "تم الحفظ على هذا الجهاز" : state === "saving" ? "جارٍ الحفظ…" : state === "error" ? "لم يُحفظ!" : "جاهز");
    c.dataset.state = state;
  }
  function showWarn(msg, soft) {
    const w = $("#warn");
    if (!msg) { w.hidden = true; w.textContent = ""; return; }
    w.className = "warn" + (soft ? " soft" : "");
    w.textContent = msg; w.hidden = false;
  }
  function onSaveError(e) {
    console.error("save failed", e);
    setSave("error");
    if (DB.isQuota(e)) showWarn("⚠️ تعذر الحفظ: مساحة التخزين على هذا الجهاز غير كافية. لم يُحفظ آخر تغيير ولا تعتمد عليه. احذف مرفقات كبيرة أو صدّر المراجعة ثم حرّر مساحة.");
    else showWarn("⚠️ تعذر الحفظ على هذا الجهاز، ولا تعتبر آخر تغيير محفوظاً. صدّر المراجعة الآن للاحتفاظ بنسخة، ثم أعد المحاولة. (" + (e && e.message ? e.message : "خطأ غير معروف") + ")");
  }

  async function touch() {
    const t = nowISO();
    S.meta.updatedAt = t; S.meta.lastChangeAt = t;
    if (!S.meta.createdAt) S.meta.createdAt = t;
    await DB.put("meta", S.meta);
  }

  const pending = new Map(); // مفتاح → دالة حفظ مؤجلة
  const inFlight = new Set();
  function runDeferred(key, rec) {
    pending.delete(key);
    const job = Promise.resolve().then(rec.fn);
    inFlight.add(job);
    job.catch(onSaveError).finally(function () { inFlight.delete(job); });
  }
  function defer(key, fn, ms) {
    const old = pending.get(key);
    if (old) clearTimeout(old.t);
    setSave("saving");
    const rec = { fn: fn, t: setTimeout(function () { runDeferred(key, rec); }, ms || 350) };
    pending.set(key, rec);
  }
  async function flushPending() {
    const list = Array.from(pending.entries());
    list.forEach(function (entry) { clearTimeout(entry[1].t); runDeferred(entry[0], entry[1]); });
    await Promise.allSettled(Array.from(inFlight));
  }
  window.addEventListener("pagehide", flushPending);
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") flushPending(); });

  /* ───────── الإجابات ───────── */
  function getAns(id) { return S.answers.get(id) || { id: id, decision: "undecided", note: "", updatedAt: null }; }
  async function saveAnswer(id, patch) {
    const next = Object.assign({}, getAns(id), patch, { updatedAt: nowISO() });
    setSave("saving");
    try {
      await DB.put("answers", next);
      S.answers.set(id, next);
      await touch();
      showWarn(null);
      setSave("saved");
      return true;
    } catch (e) { onSaveError(e); return false; }
  }
  function isReviewed(id) { const d = getAns(id).decision; return d === "agree" || d === "disagree" || d === "modify"; }
  function attsOf(itemId) {
    return Array.from(S.atts.values()).filter(function (a) { return a.itemId === itemId; }).sort(function (a, b) { return a.createdAt < b.createdAt ? -1 : 1; });
  }
  function clarificationsOf(itemId) {
    return Array.from(S.clarifications.values()).filter(function (c) { return c.itemId === itemId; })
      .sort(function (a, b) { return a.updatedAt < b.updatedAt ? -1 : 1; });
  }
  function hasData(id) { const a = getAns(id); return a.decision !== "undecided" || a.note.trim() !== "" || attsOf(id).length > 0 || clarificationsOf(id).length > 0; }
  function stats() {
    const total = D.items.length;
    let reviewed = 0; const by = { agree: 0, disagree: 0, modify: 0, undecided: 0 };
    D.items.forEach(function (i) { const d = getAns(i.id).decision; by[d]++; if (isReviewed(i.id)) reviewed++; });
    return { total: total, reviewed: reviewed, pending: total - reviewed, by: by, pct: total ? Math.round((reviewed / total) * 100) : 0 };
  }
  function hasUnexported() {
    if (!S.meta.lastChangeAt) return false;
    return !S.meta.lastExportAt || S.meta.lastExportAt < S.meta.lastChangeAt;
  }

  /* ───────── المرفقات ───────── */
  function extFromMime(m, name) {
    const map = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif", "image/heic": ".heic", "audio/webm": ".webm", "audio/mp4": ".m4a", "audio/mpeg": ".mp3", "audio/ogg": ".ogg", "audio/wav": ".wav", "audio/x-wav": ".wav", "audio/aac": ".aac", "audio/x-m4a": ".m4a" };
    const base = String(m || "").split(";")[0].trim().toLowerCase();
    if (map[base]) return map[base];
    const mm = /\.[a-z0-9]{1,5}$/i.exec(name || "");
    return mm ? mm[0].toLowerCase() : ".bin";
  }
  async function addAttachment(itemId, file, kind, name) {
    const att = {
      id: uid(), itemId: itemId, kind: kind,
      mime: (file.type || "").split(";")[0] || (kind === "audio" ? "audio/webm" : "image/jpeg"),
      name: name || file.name || (kind === "audio" ? "تسجيل" : "صورة"),
      size: file.size, blob: file, caption: "", pins: [], strokes: [], role: "normal", compareWith: null,
      createdAt: nowISO(), updatedAt: nowISO()
    };
    setSave("saving");
    try {
      await DB.put("atts", att);
      S.atts.set(att.id, att);
      await touch();
      showWarn(null); setSave("saved");
      return att;
    } catch (e) { onSaveError(e); toast("تعذر حفظ المرفق — لم يُضف"); return null; }
  }
  async function saveAtt(att) {
    att.updatedAt = nowISO();
    setSave("saving");
    try { await DB.put("atts", att); S.atts.set(att.id, att); await touch(); showWarn(null); setSave("saved"); return true; }
    catch (e) { onSaveError(e); return false; }
  }
  async function commitClarification(att) {
    await flushPending();
    const id = att.itemId + "::" + att.id;
    const old = S.clarifications.get(id);
    if (!(att.pins || []).length && !(att.strokes || []).length) {
      if (!old) return "empty";
      setSave("saving");
      try {
        await DB.del("clarifications", id);
        S.clarifications.delete(id);
        await touch(); showWarn(null); setSave("saved");
        return "removed";
      } catch (e) { onSaveError(e); return "error"; }
    }
    const snapshot = JSON.stringify({ pins: att.pins || [], strokes: att.strokes || [] });
    if (old && old.snapshot === snapshot) return "unchanged";
    const record = {
      id: id, itemId: att.itemId, attachmentId: att.id, imageName: att.name,
      pins: JSON.parse(JSON.stringify(att.pins || [])),
      strokes: JSON.parse(JSON.stringify(att.strokes || [])),
      snapshot: snapshot, updatedAt: nowISO()
    };
    setSave("saving");
    try {
      await DB.put("clarifications", record);
      S.clarifications.set(id, record);
      await touch(); showWarn(null); setSave("saved");
      return "saved";
    } catch (e) { onSaveError(e); return "error"; }
  }
  async function resetReview() {
    if (!confirm("تحذير: سيُحذف تقدم المراجعة على هذا الجهاز، بما فيه القرارات والملاحظات والصور التي أرفقتها والرسومات والعلامات والتسجيلات وملفات النسخ الاحتياطية. ستبقى ملفات الأداة وبنودها وصورها المرجعية كما هي. هل تريد المتابعة؟")) return;
    if (!confirm("تأكيد نهائي: لا يمكن التراجع عن إعادة التعيين بعد إتمامها. هل تريد حذف تقدم المراجعة الآن؟")) return;
    const t = nowISO();
    const metaNext = Object.assign({}, S.meta, { lastItemId: null, updatedAt: t, lastChangeAt: t, lastExportAt: null });
    setSave("saving");
    try {
      await DB.batch([
        { store: "answers", op: "clear" }, { store: "atts", op: "clear" },
        { store: "clarifications", op: "clear" }, { store: "backups", op: "clear" },
        { store: "meta", op: "put", val: metaNext }
      ]);
      S.urls.forEach(function (u) { URL.revokeObjectURL(u.url); });
      S.urls.clear(); S.answers.clear(); S.atts.clear(); S.clarifications.clear(); S.meta = metaNext;
      showWarn(null); setSave("saved"); toast("تمت إعادة تعيين تقدم المراجعة؛ بقيت البنود والصور الأصلية محفوظة.", 4200);
      route();
    } catch (e) { onSaveError(e); }
  }
  async function deleteAtt(att) {
    setSave("saving");
    try {
      await DB.del("atts", att.id);
      S.atts.delete(att.id);
      const u = S.urls.get(att.id); if (u) { URL.revokeObjectURL(u.url); S.urls.delete(att.id); }
      S.atts.forEach(function (o) { if (o.compareWith === att.id) o.compareWith = null; });
      await touch(); setSave("saved");
    } catch (e) { onSaveError(e); }
  }
  async function replaceAtt(att, file) {
    if (att.pins.length && !confirm("استبدال الصورة سيمسح العلامات المرتبطة بها (" + att.pins.length + "). هل تريد المتابعة؟")) return;
    att.blob = file; att.size = file.size;
    att.mime = (file.type || att.mime).split(";")[0]; att.name = file.name || att.name; att.pins = [];
    await saveAtt(att);
  }

  /* ───────── التسجيل الصوتي ───────── */
  const rec = { mr: null, stream: null, chunks: [], t0: 0, timer: null, itemId: null };
  function micSupport() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === "undefined") {
      return location.protocol === "file:" || !window.isSecureContext
        ? "التسجيل الصوتي من داخل الأداة غير متاح في هذه الطريقة لفتح الأداة (يتطلب فتحها عبر https أو localhost). يمكنك إرفاق تسجيل موجود على هاتفك بدلاً من ذلك."
        : "هذا المتصفح لا يدعم التسجيل الصوتي من داخل الأداة. يمكنك إرفاق تسجيل موجود على هاتفك.";
    }
    return null;
  }
  async function startRec(itemId, onTick, onStop) {
    try {
      rec.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      toast("لم يُسمح باستخدام الميكروفون. يمكنك إرفاق تسجيل موجود بدلاً من ذلك.", 4200);
      return false;
    }
    const prefs = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
    const type = prefs.find(function (t) { return MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t); }) || "";
    rec.mr = type ? new MediaRecorder(rec.stream, { mimeType: type }) : new MediaRecorder(rec.stream);
    rec.chunks = []; rec.itemId = itemId; rec.t0 = Date.now();
    rec.mr.ondataavailable = function (e) { if (e.data && e.data.size) rec.chunks.push(e.data); };
    rec.mr.onstop = async function () {
      clearInterval(rec.timer);
      rec.stream.getTracks().forEach(function (t) { t.stop(); });
      const mime = (rec.mr.mimeType || type || "audio/webm").split(";")[0];
      const blob = new Blob(rec.chunks, { type: mime });
      const att = await addAttachment(rec.itemId, blob, "audio", "تسجيل-" + new Date().toLocaleTimeString("en-GB").replace(/:/g, "-") + extFromMime(mime));
      rec.mr = null;
      onStop(att);
    };
    rec.mr.start(1000);
    rec.timer = setInterval(function () { onTick(Math.floor((Date.now() - rec.t0) / 1000)); }, 500);
    return true;
  }
  function stopRec() { if (rec.mr && rec.mr.state !== "inactive") rec.mr.stop(); }

  /* ───────── الشارات ───────── */
  function badges(it) {
    return h("div", null,
      h("span", { class: "badge b-" + it.ev }, EV[it.ev]),
      h("span", { class: "badge b-st b-st-" + it.st }, "الحالة: " + ST[it.st]),
      h("span", { class: "badge b-basis" }, BASIS[it.basis]));
  }
  function decBadge(id) {
    const d = getAns(id).decision;
    return h("span", { class: "dec-" + d, dataset: { dec: d } }, DEC[d].icon + " " + DEC[d].label);
  }

  /* ───────── العرض الأساسي ───────── */
  const view = function () { return $("#view"); };
  let currentCleanup = null;

  function setTop(title, back) {
    $("#top-title").textContent = title;
    const b = $("#btn-back");
    b.hidden = !back;
    b.onclick = function () { if (typeof back === "string") location.hash = back; else history.back(); };
  }
  function setNav(name) {
    document.querySelectorAll("#bottom a").forEach(function (a) { a.classList.toggle("on", a.dataset.nav === name); });
  }

  async function route() {
    flushPending();
    await flushPending();
    if (currentCleanup) { try { currentCleanup(); } catch (e) { /* تجاهل */ } currentCleanup = null; }
    const hash = location.hash || "#/home";
    const parts = hash.replace(/^#\//, "").split("/");
    const v = view(); v.innerHTML = "";
    window.scrollTo(0, 0);
    try {
      switch (parts[0]) {
        case "home": case "": return renderHome(v);
        case "list": return renderList(v, "all");
        case "answers": return renderList(v, "answers");
        case "item": return renderItem(v, decodeURIComponent(parts[1] || ""));
        case "gallery": return renderGallery(v);
        case "sources": return renderSources(v);
        case "annotate": return renderAnnotate(v, parts[1]);
        default: location.hash = "#/home";
      }
    } catch (e) { console.error(e); v.append(h("div", { class: "card" }, "حدث خطأ في عرض الصفحة: " + e.message)); }
  }

  /* ───────── الرئيسية ───────── */
  function renderHome(v) {
    setTop("مراجعة المشروع", false); setNav("home");
    const st = stats();
    const firstPending = D.items.find(function (i) { return !isReviewed(i.id); });
    const resumeId = (S.meta.lastItemId && byId.has(S.meta.lastItemId)) ? S.meta.lastItemId : (firstPending || D.items[0]).id;

    v.append(
      h("div", { class: "card hero" },
        h("img", { src: "assets/takaful-logo.png", alt: "شعار TAKAFUL | تكافل" }),
        h("h1", null, "TAKAFUL | تكافل"),
        h("h2", null, "مراجعة المشروع"),
        h("div", { class: "progress", role: "progressbar", "aria-valuenow": st.pct, "aria-valuemin": 0, "aria-valuemax": 100 }, h("i", { style: "width:" + st.pct + "%" })),
        h("div", { id: "pct", dataset: { pct: st.pct } }, "نسبة الإنجاز: " + fmt(st.pct) + "٪"),
        h("div", { class: "stats" },
          h("div", { class: "stat" }, h("b", { id: "n-reviewed", dataset: { n: st.reviewed } }, fmt(st.reviewed)), "تمت مراجعتها"),
          h("div", { class: "stat" }, h("b", { id: "n-pending", dataset: { n: st.pending } }, fmt(st.pending)), "تنتظر المراجعة"))),
      h("a", { class: "btn primary", id: "btn-continue", href: "#/item/" + encodeURIComponent(resumeId) }, "▶ متابعة المراجعة"),
      h("a", { class: "btn", href: "#/answers", id: "btn-answers" }, "📄 عرض جميع الإجابات"),
      h("button", { class: "btn", id: "btn-export", onclick: function () { window.TK.transfer.exportDialog(); } }, "📤 تصدير ملف المراجعة"),
      h("button", { class: "btn", id: "btn-pdf", onclick: function () { window.TK.pdf.exportPDF(); } }, "📕 إنشاء دليل PDF للقراءة فقط"),
      h("button", { class: "btn", id: "btn-import", onclick: function () { window.TK.transfer.importPick(); } }, "📥 استيراد مراجعة سابقة")
    );
    v.append(h("div", { class: "card" },
      h("h3", null, "إدارة تقدم المراجعة"),
      h("p", { class: "small" }, "إعادة التعيين تحذف بيانات المراجعة المحلية والتسجيلات والمرفقات والنسخ الاحتياطية فقط؛ لا تحذف ملفات الأداة أو الصور المرجعية أو البنود."),
      h("button", { class: "btn danger", id: "btn-reset", onclick: resetReview }, "إعادة تعيين جميع المراجعات")));
    if (hasUnexported()) {
      v.append(h("div", { class: "card", id: "unexported", style: "border-color:#d9a400;background:#fff8e1" },
        "⚠️ لديك تغييرات لم تُصدَّر بعد. الحفظ هنا على هذا الجهاز فقط؛ صدّر الملف وأرسله لتضمن انتقاله."));
    }
    v.append(h("div", { class: "card small" },
      h("b", null, "تنبيه مهم: "),
      "الحفظ المحلي لا يعني أن إجاباتك محفوظة على الإنترنت أو أنها ستنتقل تلقائياً إلى جهاز آخر. يجب أن تصدّر ملف المراجعة وتحتفظ به وترسله إلى ChatGPT حتى تضمن انتقاله. هذه الأداة لا ترسل أي شيء إلى أي خادم."));
    const storageCard = h("div", { class: "card small", id: "storage-info" }, "جارٍ فحص مساحة التخزين…");
    v.append(storageCard);
    storageInfo(storageCard);
  }
  async function storageInfo(el) {
    try {
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
      if (navigator.storage && navigator.storage.estimate) {
        const e = await navigator.storage.estimate();
        const free = e.quota - e.usage;
        const mb = function (b) { return fmt(Math.round(b / 1048576)); };
        el.textContent = "مساحة التخزين: مستخدم " + mb(e.usage) + " م.ب من " + mb(e.quota) + " م.ب.";
        if (free < 50 * 1048576) { el.append(h("b", { style: "color:#b3261e" }, " ⚠️ المساحة المتاحة قليلة؛ قد يتعذر حفظ مرفقات جديدة.")); }
      } else el.textContent = "لا يمكن قياس مساحة التخزين في هذا المتصفح.";
    } catch (e) { el.textContent = "لا يمكن قياس مساحة التخزين في هذا المتصفح."; }
  }

  /* ───────── القوائم ───────── */
  const listState = { q: "", filter: "all" };
  function renderList(v, mode) {
    const isAns = mode === "answers";
    setTop(isAns ? "إجاباتي" : "عناصر المراجعة", false); setNav(isAns ? "answers" : "list");
    const search = h("input", { type: "search", id: "search", placeholder: "ابحث عن شاشة أو ميزة…", value: listState.q, "aria-label": "بحث" });
    const chips = h("div", { class: "filters" });
    const filters = [["all", "الكل"], ["agree", "✅ موافق"], ["disagree", "❌ غير موافق"], ["modify", "✏️ تعديل"], ["undecided", "⏳ لم أقرر"]];
    const box = h("div", { id: "list-box" });
    function draw() {
      chips.innerHTML = "";
      filters.forEach(function (f) {
        chips.append(h("button", { class: "fchip" + (listState.filter === f[0] ? " on" : ""), dataset: { f: f[0] }, onclick: function () { listState.filter = f[0]; draw(); } }, f[1]));
      });
      box.innerHTML = "";
      const q = norm(listState.q);
      let shown = 0;
      D.sections.forEach(function (sec) {
        const its = D.items.filter(function (i) {
          if (i.sec !== sec.id) return false;
          if (isAns && !hasData(i.id)) return false;
          if (listState.filter !== "all" && getAns(i.id).decision !== listState.filter) return false;
          if (q) {
            const hay = norm([i.t, i.d, i.q, sec.title, (i.src || []).join(" "), getAns(i.id).note].join(" "));
            if (hay.indexOf(q) < 0) return false;
          }
          return true;
        });
        if (!its.length) return;
        shown += its.length;
        const det = h("details", { class: "sec", open: (q || listState.filter !== "all" || isAns) ? true : (listState.openSecs && listState.openSecs.has(sec.id)), dataset: { sec: sec.id } },
          h("summary", null, h("span", null, sec.icon + " " + sec.title), h("small", null, fmt(its.length))));
        det.addEventListener("toggle", function () {
          listState.openSecs = listState.openSecs || new Set();
          if (det.open) listState.openSecs.add(sec.id); else listState.openSecs.delete(sec.id);
        });
        its.forEach(function (i) {
          const a = getAns(i.id);
          const na = attsOf(i.id).length;
          det.append(h("a", { class: "item-row", href: "#/item/" + encodeURIComponent(i.id), dataset: { item: i.id } },
            h("div", null, h("b", null, i.t)),
            h("small", null, decBadge(i.id), na ? "  📎 " + fmt(na) : "", isAns && a.note ? h("div", null, "📝 " + a.note.slice(0, 90) + (a.note.length > 90 ? "…" : "")) : null)));
        });
        box.append(det);
      });
      if (!shown) box.append(h("div", { class: "card", id: "empty" }, isAns ? "لا توجد إجابات بعد. ابدأ من «العناصر» أو «متابعة المراجعة»." : "لا توجد نتائج مطابقة."));
    }
    search.addEventListener("input", function () { listState.q = search.value; draw(); });
    v.append(search, chips, box);
    if (isAns) v.append(h("button", { class: "btn primary", onclick: function () { window.TK.transfer.exportDialog(); } }, "📤 تصدير المراجعة كاملة"));
    draw();
  }

  /* ───────── بطاقة عنصر ───────── */
  async function renderItem(v, id) {
    const it = byId.get(id);
    if (!it) { v.append(h("div", { class: "card" }, "العنصر غير موجود.", h("a", { class: "btn", href: "#/list" }, "العودة للعناصر"))); return; }
    setTop(it.t, "#/list"); setNav("list");
    S.meta.lastItemId = id; setSave("saving");
    try { await DB.put("meta", S.meta); setSave("saved"); }
    catch (e) { onSaveError(e); }
    const idx = D.items.indexOf(it);
    const sec = secById.get(it.sec);

    const decWrap = h("div", { class: "decisions", id: "decisions", role: "radiogroup", "aria-label": "القرار" });
    function drawDec() {
      decWrap.innerHTML = "";
      ["agree", "disagree", "modify", "undecided"].forEach(function (k) {
        const on = getAns(id).decision === k;
        decWrap.append(h("button", {
          class: "dbtn " + k + (on ? " on" : ""), role: "radio", "aria-checked": on ? "true" : "false", dataset: { dec: k },
          onclick: async function () { await saveAnswer(id, { decision: k }); drawDec(); }
        }, DEC[k].icon + " " + DEC[k].label));
      });
    }
    drawDec();

    const note = h("textarea", { id: "note", placeholder: "اكتب ملاحظاتك هنا بحرية… وما التعديل الذي تريده بالتفصيل", "aria-label": "ملاحظاتك" });
    note.value = getAns(id).note;
    note.addEventListener("input", function () {
      const val = note.value;
      defer("note:" + id, function () { saveAnswer(id, { note: val }); });
    });
    note.addEventListener("blur", flushPending);

    const attBox = h("div", { id: "atts" });
    const recBox = h("div", { id: "recbox" });
    const clarBox = h("div", { id: "clarifications" });
    function drawClarifications() {
      clarBox.innerHTML = "";
      const entries = clarificationsOf(id);
      clarBox.append(h("h3", null, "سجل التوضيحات المعتمد"));
      if (!entries.length) { clarBox.append(h("p", { class: "small" }, "لا توجد تحديدات معتمدة لهذا البند بعد. افتح صورة، أضف العلامات أو الرسومات، ثم اضغط زر الاعتماد.")); return; }
      entries.forEach(function (c) {
        const card = h("div", { class: "clarification-entry", dataset: { clarification: c.id } },
          h("b", null, c.imageName || "صورة مرتبطة بالبند"),
          h("div", { class: "small" }, "آخر اعتماد: " + new Date(c.updatedAt).toLocaleString("ar")),
          h("div", { class: "small" }, "عدد العلامات: " + fmt((c.pins || []).length) + " · الرسومات: " + fmt((c.strokes || []).length)));
        (c.pins || []).forEach(function (p) {
          card.append(h("div", { class: "clarification-pin" },
            h("b", null, "العلامة " + fmt(p.n) + (p.element ? " — " + p.element : "")),
            h("div", null, "المشكلة: " + (p.problem || "غير موصوفة")),
            h("div", null, "التعديل المطلوب: " + (p.change || "غير موصوف")),
            h("div", { class: "small" }, "الإحداثيات النسبية للصورة: " + (Number(p.x * 100).toFixed(1)) + "٪ أفقياً، " + (Number(p.y * 100).toFixed(1)) + "٪ رأسياً")));
        });
        if (S.atts.has(c.attachmentId)) card.append(h("a", { class: "btn small", href: "#/annotate/" + encodeURIComponent(c.attachmentId) }, "تعديل العلامات على الصورة"));
        clarBox.append(card);
      });
    }
    function drawAtts() {
      attBox.innerHTML = "";
      const list = attsOf(id);
      if (!list.length) attBox.append(h("p", { class: "small", id: "no-atts" }, "لا توجد مرفقات بعد."));
      list.forEach(function (a) { attBox.append(attCard(a, drawAtts, it)); });
    }

    function pick(accept, capture, kind) {
      const inp = h("input", { type: "file", accept: accept, capture: capture || null, hidden: true });
      inp.addEventListener("change", async function () {
        const files = Array.from(inp.files || []);
        for (const f of files) { const a = await addAttachment(id, f, kind); if (a) toast("تمت إضافة المرفق"); }
        drawAtts(); inp.remove();
      });
      document.body.append(inp); inp.click();
    }

    function micBtn() {
      recBox.innerHTML = "";
      const why = micSupport();
      if (why) { recBox.append(h("div", { class: "q", id: "mic-note" }, "ℹ️ " + why)); return; }
      recBox.append(h("button", { class: "btn small", id: "btn-rec", onclick: async function () {
        const timerEl = h("span", { id: "rec-timer" }, "٠٠:٠٠");
        const ok = await startRec(id, function (s) {
          timerEl.textContent = String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
        }, function () { micBtn(); drawAtts(); toast("تم حفظ التسجيل الصوتي"); });
        if (!ok) return;
        recBox.innerHTML = "";
        recBox.append(h("div", { class: "rec" }, h("i", { class: "dot" }), "جارٍ التسجيل… ", timerEl,
          h("button", { class: "btn small primary", id: "btn-stop", onclick: stopRec }, "⏹ إيقاف وحفظ")));
      } }, "🎙️ تسجيل صوتي"));
    }

    v.append(
      h("div", { class: "small" }, "عنصر " + fmt(idx + 1) + " من " + fmt(D.items.length) + " · " + sec.icon + " " + sec.title),
      h("div", { class: "card", id: "item-card" },
        h("h2", { id: "item-title" }, it.t),
        badges(it),
        h("p", null, it.d),
        it.route ? h("p", { class: "small" }, "المسار في التطبيق: ", h("code", null, it.route)) : null,
        refBlock(it),
        h("h3", null, "ما وجدته في المصادر"),
        h("ul", { class: "src" }, (it.src || []).map(function (s) { return h("li", null, s); })),
        h("div", { class: "q" }, h("b", null, "ما الذي يحتاج إلى مراجعتك؟"), h("p", null, it.q))),
      h("div", { class: "card" }, h("h3", null, "قرارك"), decWrap,
        h("p", { class: "small" }, "القرار اختياري. يمكنك ترك العنصر دون قرار والعودة لاحقاً.")),
      h("div", { class: "card" }, h("label", { class: "lbl", for: "note" }, "ملاحظاتك"), note),
      h("div", { class: "card", id: "clarification-card" }, clarBox),
      h("div", { class: "card" },
        h("h3", null, "المرفقات (صور وتسجيلات)"),
        h("div", { class: "row" },
          h("button", { class: "btn small", id: "btn-cam", onclick: function () { pick("image/*", "environment", "image"); } }, "📷 التقاط صورة"),
          h("button", { class: "btn small", id: "btn-img", onclick: function () { pick("image/*", null, "image"); } }, "🖼️ صورة من الهاتف")),
        h("div", { class: "row" }, recBox,
          h("button", { class: "btn small", id: "btn-aud", onclick: function () { pick("audio/*", null, "audio"); } }, "🎧 إرفاق تسجيل موجود")),
        attBox),
      h("div", { class: "nav2" },
        idx < D.items.length - 1 ? h("a", { class: "btn primary", id: "btn-next", href: "#/item/" + encodeURIComponent(D.items[idx + 1].id) }, "التالي ›") : h("a", { class: "btn", href: "#/home" }, "إنهاء"),
        idx > 0 ? h("a", { class: "btn", id: "btn-prev", href: "#/item/" + encodeURIComponent(D.items[idx - 1].id) }, "‹ السابق") : null)
    );
    drawClarifications(); micBtn(); drawAtts();
  }

  function refBlock(it) {
    if (it.ref) {
      const fig = h("figure", { style: "margin:10px 0" },
        h("img", { class: "refimg", src: it.ref.src, alt: it.ref.caption, onclick: function () { lightbox(it.ref.src); } }),
        h("figcaption", { class: "small" }, "🖼️ " + it.ref.caption));
      const edit = h("button", { class: "btn primary", id: "edit-reference-image", onclick: async function () {
        try {
          const response = await fetch(it.ref.src);
          if (!response.ok) throw new Error("تعذر قراءة الصورة المرجعية");
          const blob = await response.blob();
          const att = await addAttachment(it.id, blob, "image", "لقطة مرجعية — " + it.t + ".webp");
          if (att) location.hash = "#/annotate/" + att.id;
        } catch (e) { toast("تعذر فتح الصورة للتحرير: " + e.message, 3500); }
      } }, "✏️ تحديد وتعديل هذه الصورة");
      return h("div", null, fig, edit);
    }
    if (it.sec === "screens") {
      return h("div", { class: "noimg", id: "noimg" }, h("b", null, "لا توجد صورة مرجعية مطابقة مؤكدة"), h("div", null, "لم يظهر في فيديو التسجيل مشهد واضح لهذه الشاشة؛ لا نضع صورة غير مطابقة."));
    }
    return null;
  }

  function attCard(a, redraw, it) {
    const cap = h("input", { type: "text", placeholder: "وصف المرفق…", "aria-label": "وصف المرفق", value: a.caption || "" });
    cap.addEventListener("input", function () { const val = cap.value; defer("cap:" + a.id, function () { a.caption = val; saveAtt(a); }); });
    cap.addEventListener("blur", flushPending);
    const card = h("div", { class: "att", dataset: { att: a.id, kind: a.kind } });
    if (a.kind === "image") {
      card.append(h("img", { class: "thumb", src: urlFor(a), alt: a.caption || a.name, onclick: function () { lightbox(urlFor(a)); } }));
    } else {
      card.append(h("audio", { controls: true, src: urlFor(a), preload: "metadata" }));
    }
    card.append(h("div", { class: "small" }, (a.kind === "image" ? "🖼️ " : "🎧 ") + a.name + " · " + fmt(Math.max(1, Math.round(a.size / 1024))) + " ك.ب"), cap);
    const row = h("div", { class: "row" });
    if (a.kind === "image") row.append(h("a", { class: "btn small primary", href: "#/annotate/" + a.id, dataset: { act: "annotate" } }, "📍 علّم على الصورة" + (a.pins.length ? " (" + fmt(a.pins.length) + ")" : "")));
    row.append(
      h("button", { class: "btn small", dataset: { act: "replace" }, onclick: function () {
        const inp = h("input", { type: "file", accept: a.kind === "image" ? "image/*" : "audio/*", hidden: true });
        inp.addEventListener("change", async function () { if (inp.files[0]) { await replaceAtt(a, inp.files[0]); redraw(); } inp.remove(); });
        document.body.append(inp); inp.click();
      } }, "🔄 استبدال"),
      h("button", { class: "btn small danger", dataset: { act: "delete" }, onclick: async function () { if (confirm("حذف هذا المرفق نهائياً؟")) { await deleteAtt(a); redraw(); } } }, "🗑️ حذف"));
    card.append(row);
    return card;
  }

  /* ───────── تكبير الصور ───────── */
  function lightbox(src) {
    const img = h("img", { src: src, alt: "صورة مكبرة" });
    const lb = h("div", { class: "lightbox", id: "lightbox" },
      h("div", { class: "lb-bar" },
        h("button", { class: "btn small", onclick: function () { lb.remove(); } }, "✕ إغلاق"),
        h("button", { class: "btn small", id: "lb-zoom", onclick: function () { img.classList.toggle("zoom"); } }, "🔍 تكبير / ملاءمة")),
      h("div", { class: "lb-scroll" }, img));
    document.body.append(lb);
  }

  /* ───────── معرض الشاشات ───────── */
  function renderGallery(v) {
    setTop("معرض الشاشات", false); setNav("gallery");
    const screens = D.items.filter(function (i) { return i.sec === "screens"; });
    const withImgs = screens.filter(function (i) { return i.ref || attsOf(i.id).some(function (a) { return a.kind === "image"; }); }).length;
    v.append(h("div", { class: "card" },
      h("b", null, "مصادر الصور: "), "اللقطات المتاحة مستخرجة من فيديو تسجيل TAKAFUL، والشعار من APK. إذا لم تتوفر لقطة مطابقة، يذكر ذلك صراحة؛ لا نستخدم صوراً مولدة أو من تطبيقات أخرى.",
      h("p", null, "الشاشات التي لها صورة: " + fmt(withImgs) + " من " + fmt(screens.length) + ". يمكنك إضافة لقطاتك من الهاتف داخل بطاقة كل شاشة.")));
    const grid = h("div", { class: "grid", id: "gallery-grid" });
    const logoItem = byId.get("id-name");
    const tiles = [logoItem].concat(screens);
    tiles.forEach(function (i) {
      const imgs = attsOf(i.id).filter(function (a) { return a.kind === "image"; });
      let media;
      if (imgs.length) media = h("img", { src: urlFor(imgs[0]), alt: i.t });
      else if (i.ref) media = h("img", { src: i.ref.src, alt: i.t });
      else media = h("div", { class: "noimg" }, "لا توجد صورة مرجعية مؤكدة — تحتاج صورة مرجعية");
      grid.append(h("a", { class: "tile", href: "#/item/" + encodeURIComponent(i.id), dataset: { item: i.id } }, media, h("b", null, i.t),
        h("small", { class: "small" }, i.ref ? (i.ref.source === "APK" ? "شعار حقيقي مستخرج من APK" : "لقطة فعلية من فيديو TAKAFUL") : imgs.length ? "لقطتك (" + fmt(imgs.length) + ")" : "لا توجد لقطة مرجعية مؤكدة")));
    });
    v.append(grid);
  }

  /* ───────── المصادر ───────── */
  function renderSources(v) {
    setTop("مصادر المشروع", false); setNav("sources");
    const code = D.items.filter(function (i) { return i.sec === "screens"; }).length;
    const rep = D.items.filter(function (i) { return i.basis === "report"; }).length;
    const unv = D.items.filter(function (i) { return i.basis === "unverified"; });
    const sl = { used: "✔ استُخدم", partial: "◐ اطُّلع عليه جزئياً", unread: "✖ لم يُقرأ", unavailable: "— غير متوفر / تعذر" };
    v.append(
      h("div", { class: "card", id: "classes" },
        h("h3", null, "تصنيف النتائج"),
        h("ul", { class: "src" },
          h("li", null, "١) شاشات مستخرجة فعلياً من APK: ", h("b", null, "لا شيء"), " (الشعار الحقيقي فقط)."),
          h("li", null, "٢) شاشات مستنتجة من الكود: ", h("b", null, fmt(code)), " شاشة."),
          h("li", null, "٣) عناصر مبنية على وظائف موثقة في التقارير: ", h("b", null, fmt(rep)), " عنصراً."),
          h("li", null, "٤) أشياء لم أتمكن من التحقق منها: ", h("b", null, fmt(unv.length)), " عناصر: " + unv.map(function (i) { return i.t; }).join("، ") + "."))),
      h("div", { class: "card" },
        h("h3", null, "كيف تميّز المعلومات"),
        h("ul", { class: "src" },
          Object.keys(EV).map(function (k) { return h("li", null, h("span", { class: "badge b-" + k }, EV[k])); }),
          h("li", null, "لم أضف أي ميزة جديدة من عندي؛ لذلك لا توجد عناصر من نوع «اقتراح جديد» حالياً.")),
        h("p", { class: "small" }, "الحالات: موجود / غير موجود / غير مؤكد / مقترح — وكل حالة مكتوب بجانبها أساسها (APK أو الكود أو تقرير أو لم أتمكن من التحقق).")),
      h("div", { class: "card", id: "sources-list" },
        h("h3", null, "المواد التي فحصتها"),
        D.sources.map(function (s) {
          return h("div", { class: "srcrow" }, h("b", null, s.n), h("div", { class: "s-" + s.s }, sl[s.s]), h("div", { class: "small" }, s.w));
        })));
  }

  /* ───────── تمييز العلامات على الصورة ───────── */
  function renderAnnotate(v, attId) {
    const att = S.atts.get(attId);
    if (!att || att.kind !== "image") { v.append(h("div", { class: "card" }, "الصورة غير موجودة.", h("a", { class: "btn", href: "#/list" }, "رجوع"))); return; }
    att.pins = att.pins || []; att.strokes = att.strokes || [];
    const it = byId.get(att.itemId) || { t: "عنصر غير معروف", sec: "" };
    setTop("تحديد وتعديل الصورة", "#/item/" + encodeURIComponent(att.itemId)); setNav("list");

    const screens = D.items.filter(function (i) { return i.sec === "screens"; });
    const sIdx = screens.findIndex(function (i) { return i.id === att.itemId; });
    const imgsOfItem = attsOf(att.itemId).filter(function (a) { return a.kind === "image"; });
    const imgNo = imgsOfItem.findIndex(function (a) { return a.id === att.id; }) + 1;
    let scale = 1, selected = att.pins.length ? att.pins[0].id : null, moving = null, addMode = true, drawMode = false, activeStroke = null;
    let ink = "#e11d48", inkWidth = 4;

    const info = h("div", { class: "card small", id: "annot-info" },
      "مرتبطة بـ: ", h("b", null, it.t), sIdx >= 0 ? " (شاشة رقم " + fmt(sIdx + 1) + " من " + fmt(screens.length) + ")" : "",
      " · الصورة رقم " + fmt(imgNo) + " (" + att.name + ")",
      h("div", null, "الصورة الأصلية لا تتغير؛ تحفظ العلامات والرسومات كطبقة مراجعة مستقلة."));
    const stage = h("div", { class: "annot-stage", id: "stage" });
    const img = h("img", { src: urlFor(att), alt: att.caption || att.name, draggable: "false" });
    const canvas = h("canvas", { class: "draw-layer", "aria-label": "طبقة الرسم فوق الصورة" });
    stage.append(img, canvas);
    const scroll = h("div", { class: "annot-scroll", id: "annot-scroll" }, stage);
    const editor = h("div", { id: "pin-editor" });
    const list = h("div", { id: "pin-list" });
    const hint = h("div", { class: "q", id: "annot-hint" });
    const cmpBox = h("div", { id: "cmp-box" });

    const ctx = canvas.getContext("2d");
    function resizeCanvas() {
      const w = Math.max(1, img.clientWidth), hh = Math.max(1, img.clientHeight), dpr = Math.max(1, window.devicePixelRatio || 1);
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(hh * dpr);
      canvas.style.width = w + "px"; canvas.style.height = hh + "px";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawStrokes();
    }
    function drawOne(stroke) {
      if (!stroke || !stroke.points || !stroke.points.length) return;
      const w = img.clientWidth, hh = img.clientHeight;
      ctx.beginPath(); ctx.strokeStyle = stroke.color || "#e11d48"; ctx.lineWidth = stroke.width || 4;
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      stroke.points.forEach(function (p, n) {
        const x = p.x * w, y = p.y * hh;
        if (n === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      if (stroke.points.length === 1) {
        const p = stroke.points[0]; ctx.arc(p.x * w, p.y * hh, Math.max(2, (stroke.width || 4) / 2), 0, Math.PI * 2);
      }
      ctx.stroke();
    }
    function drawStrokes() {
      if (!ctx || !img.clientWidth || !img.clientHeight) return;
      ctx.clearRect(0, 0, img.clientWidth, img.clientHeight);
      (att.strokes || []).forEach(drawOne);
      if (activeStroke) drawOne(activeStroke);
    }
    img.addEventListener("load", resizeCanvas);
    if (img.complete) setTimeout(resizeCanvas, 0);
    if (window.ResizeObserver) {
      const ro = new ResizeObserver(resizeCanvas);
      ro.observe(img);
    } else window.addEventListener("resize", resizeCanvas);
    function pointFromEvent(ev) {
      const r = canvas.getBoundingClientRect();
      return { x: Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)) };
    }
    stage.addEventListener("click", async function (ev) {
      if (drawMode) return;
      const point = pointFromEvent(ev);
      if (moving) {
        moving.x = point.x; moving.y = point.y; selected = moving.id; moving = null;
        await saveAtt(att); drawAll(); return;
      }
      if (!addMode) return;
      const pin = { id: uid(), n: att.pins.reduce(function (max, item) { return Math.max(max, Number(item.n) || 0); }, 0) + 1,
        x: point.x, y: point.y, element: "", problem: "", change: "" };
      att.pins.push(pin); selected = pin.id;
      await saveAtt(att); drawAll();
    });
    canvas.addEventListener("pointerdown", function (ev) {
      if (!drawMode) return;
      ev.preventDefault(); ev.stopPropagation();
      canvas.setPointerCapture(ev.pointerId);
      activeStroke = { color: ink, width: inkWidth, points: [pointFromEvent(ev)] };
      drawStrokes();
    });
    canvas.addEventListener("pointermove", function (ev) {
      if (!drawMode || !activeStroke) return;
      ev.preventDefault(); ev.stopPropagation();
      activeStroke.points.push(pointFromEvent(ev)); drawStrokes();
    });
    async function finishStroke(ev) {
      if (!activeStroke) return;
      if (ev) { ev.preventDefault(); ev.stopPropagation(); }
      if (activeStroke.points.length) att.strokes.push(activeStroke);
      activeStroke = null; drawStrokes(); await saveAtt(att);
      toast("تم حفظ الرسم على الصورة");
    }
    canvas.addEventListener("pointerup", finishStroke);
    canvas.addEventListener("pointercancel", finishStroke);
    canvas.addEventListener("click", function (ev) { if (drawMode) { ev.preventDefault(); ev.stopPropagation(); } });

    function setScale(s) { scale = Math.max(1, Math.min(4, s)); stage.style.width = (scale * 100) + "%"; zl.textContent = Math.round(scale * 100) + "٪"; setTimeout(resizeCanvas, 30); }
    const zl = h("span", { id: "zoom-label", style: "min-width:60px;text-align:center;font-weight:700" }, "١٠٠٪");
    function drawHint() {
      hint.textContent = drawMode ? "وضع القلم مفعّل: اسحب بإصبعك أو القلم فوق الصورة للرسم والتحديد." :
        moving ? "اضغط على الموضع الجديد للعلامة رقم " + fmt(moving.n) + "." :
        addMode ? "اضغط على أي موضع في الصورة لوضع علامة مرقمة، أو فعّل القلم للرسم الحر." : "وضع الإضافة متوقف. اضغط «إضافة علامة» لتفعيله.";
    }
    function drawPins() {
      stage.querySelectorAll(".pin").forEach(function (p) { p.remove(); });
      att.pins.forEach(function (p) {
        stage.append(h("button", { class: "pin" + (selected === p.id ? " sel" : ""), style: "left:" + (p.x * 100) + "%;top:" + (p.y * 100) + "%", dataset: { pin: p.id, n: p.n }, "aria-label": "علامة " + p.n,
          onclick: function (ev) { ev.stopPropagation(); selected = p.id; moving = null; drawAll(); } }, fmt(p.n)));
      });
    }
    function drawList() {
      list.innerHTML = "";
      list.append(h("h3", null, "العلامات (" + fmt(att.pins.length) + ") · الرسومات (" + fmt(att.strokes.length) + ")"));
      if (!att.pins.length && !att.strokes.length) list.append(h("p", { class: "small" }, "لم تضف علامات أو رسومات بعد."));
      att.pins.forEach(function (p) {
        list.append(h("div", { class: "srcrow", dataset: { pinrow: p.id }, onclick: function () { selected = p.id; drawAll(); } },
          h("b", null, "(" + fmt(p.n) + ") " + (p.element || "بدون اسم")), h("div", { class: "small" }, p.problem ? "المشكلة: " + p.problem : "")));
      });
    }
    function drawEditor() {
      editor.innerHTML = "";
      const p = att.pins.find(function (x) { return x.id === selected; });
      if (!p) return;
      const mk = function (key, label, ph, ta) {
        const el = ta ? h("textarea", { style: "min-height:80px", placeholder: ph, id: "pin-" + key }) : h("input", { type: "text", placeholder: ph, id: "pin-" + key });
        el.value = p[key] || "";
        el.addEventListener("input", function () { const val = el.value; defer("pin:" + p.id + key, function () { p[key] = val; saveAtt(att).then(function () { drawList(); }); }); });
        el.addEventListener("blur", flushPending);
        return [h("label", { class: "lbl", for: "pin-" + key }, label), el];
      };
      editor.append(h("div", { class: "card" },
        h("h3", null, "العلامة رقم " + fmt(p.n)),
        mk("element", "اسم العنصر (مثل: زر الحفظ، قائمة الأسر، خانة البحث)", "اسم العنصر"),
        mk("problem", "المشكلة", "ما المشكلة؟", true),
        mk("change", "التعديل المطلوب", "ما الذي تريده بدلاً منه؟", true),
        h("div", { class: "row" },
          h("button", { class: "btn small", id: "pin-move", onclick: function () { moving = p; drawHint(); toast("اضغط على الموضع الجديد"); } }, "↔️ نقل العلامة"),
          h("button", { class: "btn small danger", id: "pin-del", onclick: async function () {
            if (!confirm("حذف العلامة رقم " + p.n + "؟")) return;
            att.pins = att.pins.filter(function (x) { return x.id !== p.id; }); selected = null; await saveAtt(att); drawAll();
          } }, "🗑️ حذف العلامة"))));
    }
    function drawCompare() {
      cmpBox.innerHTML = "";
      const others = imgsOfItem.filter(function (a) { return a.id !== att.id; });
      const sel = h("select", { id: "cmp-select", "aria-label": "اختر الشكل المقترح" }, h("option", { value: "" }, "— بدون مقارنة —"),
        others.map(function (o, i) { return h("option", { value: o.id, selected: att.compareWith === o.id }, (o.caption || o.name) + " (صورة " + fmt(i + 1) + ")"); }));
      sel.addEventListener("change", async function () { att.compareWith = sel.value || null; await saveAtt(att); drawCompare(); });
      cmpBox.append(h("div", { class: "card" }, h("h3", null, "الشكل الحالي والشكل المقترح جنباً إلى جنب"),
        h("p", { class: "small" }, "أضف صورة ثانية لنفس العنصر (الشكل المقترح) ثم اخترها هنا. هذه الصورة تُعدّ «الشكل الحالي»."),
        others.length ? sel : h("p", { class: "small", id: "cmp-empty" }, "لا توجد صورة أخرى في هذا العنصر للمقارنة.")));
      const o = att.compareWith && S.atts.get(att.compareWith);
      if (o) {
        const pane = function (title, a) {
          const st = h("div", { class: "annot-stage" }, h("img", { src: urlFor(a), alt: title }));
          a.pins.forEach(function (p) { st.append(h("span", { class: "pin ro", style: "left:" + (p.x * 100) + "%;top:" + (p.y * 100) + "%" }, fmt(p.n))); });
          return h("div", null, h("h4", null, title), st);
        };
        cmpBox.append(h("div", { class: "cmp", id: "cmp-view" }, pane("الشكل الحالي", att), pane("الشكل المقترح", o)));
      }
    }
    function drawAll() { drawPins(); drawList(); drawEditor(); drawHint(); drawStrokes(); }

    const colorInput = h("input", { type: "color", value: ink, title: "لون القلم", style: "width:46px;height:40px;padding:2px" });
    colorInput.addEventListener("input", function () { ink = colorInput.value; });
    const widthInput = h("input", { type: "range", min: "2", max: "14", value: "4", style: "width:100px" });
    widthInput.addEventListener("input", function () { inkWidth = Number(widthInput.value); });
    const penBtn = h("button", { class: "btn small", id: "pen-mode", onclick: function () {
      drawMode = !drawMode; addMode = !drawMode; moving = null;
      canvas.style.pointerEvents = drawMode ? "auto" : "none";
      this.textContent = drawMode ? "✏️ القلم: مفعّل" : "✏️ تشغيل القلم";
      this.classList.toggle("primary", drawMode); drawHint();
    } }, "✏️ تشغيل القلم");
    const undoBtn = h("button", { class: "btn small", id: "pen-undo", onclick: async function () {
      if (att.strokes.length) { att.strokes.pop(); await saveAtt(att); drawAll(); toast("تم التراجع عن آخر رسم"); }
    } }, "↶ تراجع");
    const clearBtn = h("button", { class: "btn small danger", id: "pen-clear", onclick: async function () {
      if (!att.strokes.length) return;
      if (!confirm("مسح كل الرسومات بالقلم؟")) return;
      att.strokes = []; await saveAtt(att); drawAll();
    } }, "مسح الرسومات");
    const commitBtn = h("button", { class: "btn primary", id: "commit-clarifications", onclick: async function () {
      commitBtn.disabled = true;
      try {
        await flushPending();
        if (!(att.pins || []).length && !(att.strokes || []).length) { toast("أضف علامة أو رسماً قبل اعتماد التحديدات."); return; }
        if (!(await saveAtt(att))) return;
        const result = await commitClarification(att);
        if (result === "saved") toast("تم الحفظ ونقل العلامات والرسومات إلى سجل التوضيحات.", 3800);
        else if (result === "unchanged") toast("هذه التحديدات معتمدة بالفعل ولم تتغير؛ لم يُنشأ سجل مكرر.", 4200);
        else toast("تعذر اعتماد التحديدات؛ راجع حالة الحفظ بالأعلى.", 3800);
      } finally { commitBtn.disabled = false; }
    } }, "اعتماد التحديدات ونقلها إلى التوضيحات");
    const itemIndex = D.items.findIndex(function (x) { return x.id === att.itemId; });
    const nextIt = D.items[itemIndex + 1];
    const nextToDecision = h("button", { class: "btn primary next-step", id: "next-to-decision", onclick: async function () {
      if (nextToDecision.disabled) return;
      nextToDecision.disabled = true;
      try {
        await flushPending();
        if (!(await saveAtt(att))) return;
        const result = await commitClarification(att);
        if (result === "error") { toast("تعذر حفظ التحديدات؛ بقيت في صفحة الرسم. راجع حالة الحفظ ثم أعد المحاولة.", 4200); return; }
        if (result === "saved") toast("تم حفظ التحديدات واعتمادها؛ يمكنك الآن كتابة الملاحظة واختيار القرار.", 3600);
        else if (result === "removed") toast("تم حفظ إزالة التحديدات القديمة.", 2600);
        location.hash = "#/item/" + encodeURIComponent(it.id);
      } finally { nextToDecision.disabled = false; }
    } }, "التالي: الملاحظة والقرار ›");

    v.append(info,
      h("div", { class: "card", gap: "8px" },
        h("b", null, "أدوات التحديد بالقلم"),
        h("div", { class: "row", style: "align-items:center" }, penBtn, colorInput, h("span", { class: "small" }, "السماكة"), widthInput, undoBtn, clearBtn),
        h("p", { class: "small" }, "يمكنك الرسم الحر فوق الصورة، أو استخدام العلامات المرقمة لشرح المشكلة والتعديل المطلوب.")),
      h("div", { class: "row", style: "align-items:center" },
        h("button", { class: "btn small", id: "zoom-out", onclick: function () { setScale(scale - 0.5); } }, "➖"), zl,
        h("button", { class: "btn small", id: "zoom-in", onclick: function () { setScale(scale + 0.5); } }, "➕"),
        h("button", { class: "btn small", id: "toggle-add", onclick: function () { addMode = !addMode; drawMode = false; canvas.style.pointerEvents = "none"; penBtn.textContent = "✏️ تشغيل القلم"; penBtn.classList.remove("primary"); moving = null; this.textContent = addMode ? "📍 وضع الإضافة: مفعّل" : "📍 إضافة علامة"; drawHint(); } }, "📍 وضع الإضافة: مفعّل")),
      hint, scroll, editor, list, cmpBox,
      commitBtn,
      nextToDecision,
      h("div", { class: "nav2" },
        h("a", { class: "btn", id: "back-to-decision", href: "#/item/" + encodeURIComponent(it.id) }, "العودة إلى قرار هذا البند"),
        nextIt ? h("a", { class: "btn primary", id: "next-item-decision", href: "#/item/" + encodeURIComponent(nextIt.id) }, "الانتقال إلى قرار البند التالي ›") : h("a", { class: "btn", href: "#/home" }, "إنهاء المراجعة")));
    drawAll(); drawCompare();
  }

  /* ───────── الإقلاع ───────── */
  async function loadAll() {
    const answers = await DB.getAll("answers");
    const atts = await DB.getAll("atts");
    const clarifications = await DB.getAll("clarifications");
    const meta = await DB.get("meta", "state");
    S.answers = new Map(answers.map(function (a) { return [a.id, a]; }));
    S.atts = new Map(atts.map(function (a) { a.pins = a.pins || []; a.strokes = a.strokes || []; return [a.id, a]; }));
    S.clarifications = new Map(clarifications.map(function (c) { return [c.id, c]; }));
    if (meta) S.meta = Object.assign(S.meta, meta);
  }

  async function boot() {
    setSave("idle", "جاري التحميل…");
    try {
      await DB.open(); S.dbOk = true;
      await loadAll();
      setSave("saved", "جاهز — الحفظ تلقائي");
    } catch (e) {
      S.dbOk = false;
      setSave("error", "التخزين غير متاح");
      showWarn("⚠️ التخزين المحلي (IndexedDB) غير متاح في هذا المتصفح أو هذه النافذة (ربما وضع التصفح الخاص). لن تُحفظ إجاباتك ولا يجب الاعتماد على الأداة الآن. افتحها في Chrome عادي.");
    }
    S.ready = true;
    window.addEventListener("hashchange", route);
    route();
    if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.register("sw.js").catch(function () {});
    }
  }

  window.TK = {
    D: D, S: S, byId: byId, secById: secById, DEC: DEC, EV: EV, ST: ST, BASIS: BASIS,
    h: h, $: $, fmt: fmt, esc: esc, uid: uid, nowISO: nowISO, toast: toast, setSave: setSave, showWarn: showWarn,
    onSaveError: onSaveError, touch: touch, loadAll: loadAll, route: route, extFromMime: extFromMime,
    getAns: getAns, attsOf: attsOf, clarificationsOf: clarificationsOf, commitClarification: commitClarification,
    resetReview: resetReview, hasData: hasData, stats: stats, isReviewed: isReviewed, flushPending: flushPending,
    ready: null
  };
  window.TK.ready = boot();
})();
