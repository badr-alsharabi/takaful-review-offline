/* التصدير والاستيراد: ZIP يحتوي المرفقات فعلياً، مع التحقق من السلامة قبل أي تغيير. */
(function () {
  "use strict";
  const TK = window.TK, h = TK.h, esc = TK.esc;
  const DB = window.TKDB, Z = window.TKZip;
  const SCHEMA = "takaful-review/1";
  const enc = new TextEncoder(), dec = new TextDecoder("utf-8");
  const S = TK.S;

  function modal(children) {
    const root = document.getElementById("modal-root");
    const m = h("div", { class: "modal-bg", id: "modal" }, h("div", { class: "modal", role: "dialog", "aria-modal": "true" }, children));
    root.append(m);
    return { close: function () { m.remove(); }, el: m };
  }
  function download(blob, name) {
    const a = h("a", { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
  }
  function stamp() {
    const d = new Date(), p = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes());
  }

  /* ───────── بناء الحزمة ───────── */
  async function buildPackage() {
    await TK.flushPending();
    const D = TK.D, files = [], attMeta = [];
    const attsAll = Array.from(S.atts.values()).sort(function (a, b) { return a.createdAt < b.createdAt ? -1 : 1; });

    for (const a of attsAll) {
      const bytes = new Uint8Array(await a.blob.arrayBuffer());
      const path = "attachments/" + a.itemId + "/" + a.id + TK.extFromMime(a.mime, a.name);
      files.push({ name: path, data: bytes });
      attMeta.push({
        id: a.id, itemId: a.itemId, kind: a.kind, mime: a.mime, name: a.name, file: path, size: bytes.length,
        crc32: Z.crc32(bytes), caption: a.caption || "", pins: a.pins || [], strokes: a.strokes || [], compareWith: a.compareWith || null,
        createdAt: a.createdAt, updatedAt: a.updatedAt
      });
    }

    const items = D.items.map(function (i) {
      const a = TK.getAns(i.id), sec = TK.secById.get(i.sec);
      return {
        id: i.id, section: i.sec, sectionTitle: sec.title, title: i.t, evidence: TK.EV[i.ev], status: TK.ST[i.st], basis: TK.BASIS[i.basis],
        route: i.route || null, decision: a.decision, decisionLabel: TK.DEC[a.decision].label, note: a.note || "", updatedAt: a.updatedAt,
        attachments: attMeta.filter(function (m) { return m.itemId === i.id; }).map(function (m) { return m.id; })
      };
    });
    const known = new Set(D.items.map(function (i) { return i.id; }));
    const orphan = Array.from(S.answers.values()).filter(function (a) { return !known.has(a.id); });
    orphan.forEach(function (a) {
      items.push({ id: a.id, section: "unknown", sectionTitle: "عنصر غير معروف في هذه النسخة", title: a.id, decision: a.decision, decisionLabel: TK.DEC[a.decision] ? TK.DEC[a.decision].label : a.decision, note: a.note || "", updatedAt: a.updatedAt, attachments: [] });
    });

    const st = TK.stats();
    const model = {
      schema: SCHEMA, tool: "takaful-review-tool", toolVersion: D.version, project: "TAKAFUL | تكافل",
      exportedAt: TK.nowISO(), createdAt: S.meta.createdAt, updatedAt: S.meta.updatedAt, lastItemId: S.meta.lastItemId,
      progress: { total: st.total, reviewed: st.reviewed, pending: st.pending, percent: st.pct, byDecision: st.by },
      items: items, attachments: attMeta, clarifications: Array.from(S.clarifications.values())
    };
    const jsonBytes = enc.encode(JSON.stringify(model, null, 2));
    files.unshift({ name: "review.json", data: jsonBytes });

    const csvRows = [["معرّف المرفق", "معرّف العنصر", "عنوان العنصر", "النوع", "الاسم الأصلي", "المسار داخل الحزمة", "الحجم (بايت)", "الوصف", "عدد العلامات"]];
    attMeta.forEach(function (m) {
      const it = TK.byId.get(m.itemId);
      csvRows.push([m.id, m.itemId, it ? it.t : "", m.kind === "image" ? "صورة" : "تسجيل صوتي", m.name, m.file, m.size, m.caption, m.pins.length]);
    });
    const csv = "\uFEFF" + csvRows.map(function (r) { return r.map(function (c) { return '"' + String(c).replace(/"/g, '""') + '"'; }).join(","); }).join("\r\n");
    files.push({ name: "attachments-index.csv", data: enc.encode(csv) });
    files.push({ name: "report.html", data: enc.encode(reportHTML(model)) });
    files.push({ name: "README.txt", data: enc.encode(readmeText(model)) });
    return { blob: Z.createZip(files), model: model, count: files.length };
  }

  function readmeText(m) {
    return [
      "حزمة مراجعة مشروع TAKAFUL | تكافل",
      "================================",
      "تاريخ التصدير: " + m.exportedAt,
      "نسبة الإنجاز: " + m.progress.percent + "% (" + m.progress.reviewed + " من " + m.progress.total + ")",
      "عدد المرفقات: " + m.attachments.length,
      "",
      "محتويات الحزمة:",
      "- review.json            : جميع القرارات والملاحظات والعلامات (للقراءة الآلية، ومنه يعمل الاستيراد).",
      "- سجل التوضيحات          : العلامات والرسومات التي اعتمدتها لكل صورة، دون تكرار.",
      "- attachments/           : الصور والتسجيلات الصوتية الفعلية، في مجلد لكل عنصر.",
      "- attachments-index.csv  : جدول يربط كل مرفق بعنصر المراجعة (افتحه بـ Excel).",
      "- report.html            : تقرير مقروء. افتحه بالمتصفح بعد فك الضغط ليظهر المرفقات.",
      "- README.txt             : هذا الملف.",
      "",
      "كيف تستخدمها:",
      "1) لإرسالها إلى ChatGPT: أرسل ملف ZIP كما هو (دون فك الضغط) واطلب: «اقرأ مراجعتي وحوّلها إلى قائمة تعديلات دقيقة دون تنفيذ».",
      "2) لاستعادتها في الأداة: الرئيسية ← استيراد مراجعة سابقة ← اختر هذا الملف.",
      "",
      "تنبيه: هذه الحزمة صُنعت على جهازك ولم تُرسل لأي خادم. لا تُغيّر أسماء الملفات داخلها."
    ].join("\r\n");
  }

  function reportHTML(m) {
    const A = {}; m.attachments.forEach(function (a) { (A[a.itemId] = A[a.itemId] || []).push(a); });
    const bySec = {};
    m.items.forEach(function (i) { (bySec[i.sectionTitle] = bySec[i.sectionTitle] || []).push(i); });
    let body = "";
    Object.keys(bySec).forEach(function (sec) {
      body += "<h2>" + esc(sec) + "</h2>";
      bySec[sec].forEach(function (i) {
        body += '<div class="it"><h3>' + esc(i.title) + '</h3><div class="d ' + esc(i.decision) + '">' + esc(i.decisionLabel) + "</div>";
        if (i.note) body += '<p class="n">' + esc(i.note).replace(/\n/g, "<br>") + "</p>";
        (A[i.id] || []).forEach(function (a) {
          if (a.kind === "image") {
            let overlay = "";
            (a.strokes || []).forEach(function (stroke) {
              const pts = (stroke.points || []).map(function (p) { return (p.x * 1000).toFixed(1) + "," + (p.y * 1000).toFixed(1); }).join(" ");
              if (pts) overlay += '<polyline points="' + pts + '" fill="none" stroke="' + (/^#[0-9a-fA-F]{6}$/.test(stroke.color || "") ? stroke.color : "#e11d48") + '" stroke-width="' + Math.max(2, Math.min(20, Number(stroke.width) || 4)) + '" stroke-linecap="round" stroke-linejoin="round"/>';
            });
            (a.pins || []).forEach(function (p) {
              const x = (Number(p.x) * 1000).toFixed(1), y = (Number(p.y) * 1000).toFixed(1);
              overlay += '<circle cx="' + x + '" cy="' + y + '" r="28" fill="#b3261e" stroke="#fff" stroke-width="8"/><text x="' + x + '" y="' + y + '" text-anchor="middle" dominant-baseline="central" fill="#fff" font-size="34" font-weight="bold">' + Number(p.n) + '</text>';
            });
            body += '<figure><div class="annotated"><img src="' + esc(a.file) + '" alt="">' + (overlay ? '<svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-label="علامات القلم">' + overlay + '</svg>' : "") + '</div><figcaption>' + esc(a.caption || a.name) + "</figcaption></figure>";
          } else body += "<p>🎧 " + esc(a.caption || a.name) + '<br><audio controls src="' + esc(a.file) + '"></audio></p>';
          if (a.pins.length) {
            body += '<ol class="pins">';
            a.pins.forEach(function (p) { body += "<li value=\"" + p.n + "\"><b>" + esc(p.element || "—") + "</b> — المشكلة: " + esc(p.problem || "—") + " — المطلوب: " + esc(p.change || "—") + " <small>(الموضع " + Math.round(p.x * 100) + "٪ أفقياً، " + Math.round(p.y * 100) + "٪ رأسياً)</small></li>"; });
            body += "</ol>";
          }
        });
        body += "</div>";
      });
    });
    const b = m.progress.byDecision;
    return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>تقرير مراجعة TAKAFUL</title>' +
      "<style>body{font-family:system-ui,Tahoma,sans-serif;max-width:800px;margin:auto;padding:12px;line-height:1.7;background:#faf9f4}h1{color:#0b5d2e}.it{background:#fff;border:1px solid #ddd;border-radius:10px;padding:8px 12px;margin:8px 0}.d{font-weight:700}.agree{color:#1b7f3b}.disagree{color:#b3261e}.modify{color:#b26a00}.undecided{color:#777}img{max-width:100%;display:block}.annotated{position:relative}.annotated svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}.n{background:#f4f4ee;padding:6px;border-radius:6px}</style></head><body>" +
      "<h1>تقرير مراجعة مشروع TAKAFUL | تكافل</h1><p>تاريخ التصدير: " + esc(m.exportedAt) + "</p><p>نسبة الإنجاز: <b>" + m.progress.percent + "٪</b> — تمت مراجعة " + m.progress.reviewed + " من " + m.progress.total +
      " · موافق: " + b.agree + " · غير موافق: " + b.disagree + " · يحتاج تعديل: " + b.modify + " · لم يُقرر: " + b.undecided + "</p>" + body + "</body></html>";
  }

  /* ───────── التصدير ───────── */
  async function exportDialog() {
    const m = modal([h("h2", null, "تصدير المراجعة كاملة"), h("p", { id: "exp-status" }, "جارٍ تجهيز الملف…")]);
    try {
      const pkg = await buildPackage();
      const name = "takaful-review-" + stamp() + ".zip";
      const file = new File([pkg.blob], name, { type: "application/zip" });
      S.meta.lastExportAt = TK.nowISO();
      await DB.put("meta", S.meta);
      const body = m.el.querySelector(".modal"); body.innerHTML = "";
      body.append(
        h("h2", null, "الملف جاهز ✅"),
        h("p", { id: "exp-status" }, "يحتوي " + TK.fmt(pkg.count) + " ملفاً: القرارات والملاحظات و" + TK.fmt(pkg.model.attachments.length) + " مرفقاً فعلياً وتقريراً مقروءاً."),
        h("button", { class: "btn primary", id: "exp-download", onclick: function () { download(pkg.blob, name); } }, "⬇️ تنزيل الملف"),
        (navigator.canShare && navigator.canShare({ files: [file] })) ? h("button", { class: "btn", id: "exp-share", onclick: function () { navigator.share({ files: [file], title: "مراجعة تكافل" }).catch(function () {}); } }, "📤 مشاركة الملف") : null,
        h("div", { class: "q" }, "احتفظ بالملف في مكان آمن ثم أرسله إلى ChatGPT. الحفظ في الأداة لا ينتقل تلقائياً إلى أي جهاز آخر."),
        h("button", { class: "btn", onclick: function () { m.close(); TK.route(); } }, "إغلاق"));
      window.__lastExport = { blob: pkg.blob, name: name };
    } catch (e) {
      console.error(e);
      const body = m.el.querySelector(".modal"); body.innerHTML = "";
      body.append(h("h2", null, "تعذر إنشاء الملف"), h("p", null, "السبب: " + e.message + ". لم يتغير أي شيء في بياناتك."), h("button", { class: "btn", onclick: m.close }, "إغلاق"));
    }
  }

  /* ───────── الاستيراد ───────── */
  function importPick() {
    const inp = h("input", { type: "file", accept: ".zip,application/zip", hidden: true });
    inp.addEventListener("change", function () { if (inp.files[0]) importFile(inp.files[0]); inp.remove(); });
    document.body.append(inp); inp.click();
  }

  async function parsePackage(buf) {
    const zip = await Z.readZip(buf);
    if (!zip.has("review.json")) throw new Error("هذا الملف ليس حزمة مراجعة صادرة من الأداة (لا يحتوي review.json).");
    let model;
    try { model = JSON.parse(dec.decode(await zip.get("review.json"))); } catch (e) { throw new Error("ملف review.json داخل الحزمة تالف: " + e.message); }
    if (!model || model.schema !== SCHEMA) throw new Error("إصدار الحزمة غير مدعوم أو الملف ليس من أداة المراجعة.");
    if (!Array.isArray(model.items) || !Array.isArray(model.attachments)) throw new Error("بنية review.json ناقصة.");
    if (model.clarifications != null && !Array.isArray(model.clarifications)) throw new Error("سجل التوضيحات داخل review.json غير صالح.");
    const blobs = new Map();
    for (const a of model.attachments) {
      if (!a || !a.id || !a.itemId || !a.file) throw new Error("بيانات مرفق ناقصة في review.json.");
      const bytes = await zip.get(a.file); // يرمي خطأ إن كان مفقوداً أو تالفاً
      if (a.size != null && bytes.length !== a.size) throw new Error("حجم المرفق لا يطابق المسجّل: " + a.file);
      if (a.crc32 != null && Z.crc32(bytes) !== a.crc32) throw new Error("المرفق تالف أو معدَّل: " + a.file);
      blobs.set(a.id, new Blob([bytes], { type: a.mime || "application/octet-stream" }));
    }
    const answers = model.items.filter(function (i) { return i.decision && (i.decision !== "undecided" || (i.note && i.note.trim())); })
      .map(function (i) { return { id: i.id, decision: TK.DEC[i.decision] ? i.decision : "undecided", note: i.note || "", updatedAt: i.updatedAt || model.exportedAt }; });
    const atts = model.attachments.map(function (a) {
      return { id: a.id, itemId: a.itemId, kind: a.kind, mime: a.mime, name: a.name, size: a.size, blob: blobs.get(a.id), caption: a.caption || "", pins: a.pins || [], strokes: a.strokes || [], role: "normal", compareWith: a.compareWith || null, createdAt: a.createdAt || model.exportedAt, updatedAt: a.updatedAt || model.exportedAt };
    });
    const knownAtts = new Set(model.attachments.map(function (a) { return a.id; }));
    const clarifications = (model.clarifications || []).filter(function (c) {
      return c && c.id && c.itemId && c.attachmentId && knownAtts.has(c.attachmentId) && Array.isArray(c.pins) && Array.isArray(c.strokes);
    });
    return { model: model, answers: answers, atts: atts, clarifications: clarifications };
  }

  async function importFile(file) {
    const m = modal([h("h2", null, "فحص الملف…"), h("p", { id: "imp-status" }, "أتحقق من سلامة الملف قبل أي تغيير.")]);
    let parsed;
    try { parsed = await parsePackage(await file.arrayBuffer()); }
    catch (e) {
      const body = m.el.querySelector(".modal"); body.innerHTML = "";
      body.append(h("h2", null, "لا يمكن استيراد هذا الملف ❌"), h("p", { id: "imp-error" }, e.message), h("p", { class: "small" }, "لم يتغير أي شيء في مراجعتك الحالية."), h("button", { class: "btn", id: "imp-close", onclick: m.close }, "إغلاق"));
      return;
    }
    const body = m.el.querySelector(".modal"); body.innerHTML = "";
    const hasExisting = S.answers.size > 0 || S.atts.size > 0 || S.clarifications.size > 0;
    const sum = TK.fmt(parsed.answers.length) + " إجابة و" + TK.fmt(parsed.atts.length) + " مرفقاً و" + TK.fmt(parsed.clarifications.length) + " توضيحاً";
    body.append(h("h2", null, "الملف سليم ✅"), h("p", { id: "imp-summary" }, "يحتوي " + sum + " (تاريخ التصدير: " + parsed.model.exportedAt + ")."));
    if (!hasExisting) {
      body.append(h("button", { class: "btn primary", id: "imp-go", onclick: async function () { await applyImport(parsed, "replace"); m.close(); } }, "استيراد"),
        h("button", { class: "btn", onclick: m.close }, "إلغاء"));
      return;
    }
    body.append(
      h("div", { class: "warn soft", style: "border-radius:10px" }, "⚠️ توجد مراجعة محفوظة على هذا الجهاز (" + TK.fmt(S.answers.size) + " إجابة، " + TK.fmt(S.atts.size) + " مرفق). لن أستبدلها دون موافقتك."),
      h("button", { class: "btn primary", id: "imp-merge", onclick: async function () { await applyImport(parsed, "merge"); m.close(); } }, "دمج (موصى به): أبقي الأحدث لكل عنصر ولا أحذف شيئاً"),
      h("button", { class: "btn danger", id: "imp-replace", onclick: async function () {
        const ok = confirm("سأحفظ نسخة احتياطية من مراجعتك الحالية (تُنزَّل كملف وتُحفظ داخل الأداة) ثم أستبدلها بالملف المستورد. متابعة؟");
        if (!ok) return;
        try {
          const pkg = await buildPackage();
          await DB.put("backups", { id: "last-before-import", createdAt: TK.nowISO(), blob: pkg.blob, size: pkg.blob.size });
          download(pkg.blob, "takaful-backup-before-import-" + stamp() + ".zip");
        } catch (e) { alert("تعذر إنشاء النسخة الاحتياطية، فلم أستبدل شيئاً: " + e.message); return; }
        await applyImport(parsed, "replace"); m.close();
      } }, "استبدال مع نسخة احتياطية"),
      h("button", { class: "btn", id: "imp-cancel", onclick: m.close }, "إلغاء"));
  }

  async function applyImport(p, mode) {
    TK.setSave("saving");
    try {
      const metaNext = Object.assign({}, S.meta);
      if (mode === "replace") {
        const ops = [{ store: "answers", op: "clear" }, { store: "atts", op: "clear" }, { store: "clarifications", op: "clear" }];
        p.answers.forEach(function (a) { ops.push({ store: "answers", op: "put", val: a }); });
        p.atts.forEach(function (a) { ops.push({ store: "atts", op: "put", val: a }); });
        p.clarifications.forEach(function (c) { ops.push({ store: "clarifications", op: "put", val: c }); });
        metaNext.lastItemId = p.model.lastItemId || null; metaNext.createdAt = p.model.createdAt || TK.nowISO();
        metaNext.updatedAt = TK.nowISO(); metaNext.lastChangeAt = metaNext.updatedAt;
        ops.push({ store: "meta", op: "put", val: metaNext });
        await DB.batch(ops);
      } else {
        const ops = []; let ca = 0, cat = 0;
        p.answers.forEach(function (a) {
          const cur = S.answers.get(a.id);
          if (!cur || !cur.updatedAt || (a.updatedAt || "") > cur.updatedAt) { ops.push({ store: "answers", op: "put", val: a }); ca++; }
        });
        p.atts.forEach(function (a) { if (!S.atts.has(a.id)) { ops.push({ store: "atts", op: "put", val: a }); cat++; } });
        p.clarifications.forEach(function (c) {
          const cur = S.clarifications.get(c.id);
          if (!cur || (c.updatedAt || "") > (cur.updatedAt || "")) ops.push({ store: "clarifications", op: "put", val: c });
        });
        metaNext.updatedAt = TK.nowISO(); metaNext.lastChangeAt = metaNext.updatedAt; if (!metaNext.createdAt) metaNext.createdAt = metaNext.updatedAt;
        ops.push({ store: "meta", op: "put", val: metaNext });
        await DB.batch(ops);
        TK.toast("تم الدمج: " + TK.fmt(ca) + " إجابة و" + TK.fmt(cat) + " مرفقاً جديداً", 3500);
      }
      await TK.loadAll();
      TK.showWarn(null); TK.setSave("saved");
      if (mode === "replace") TK.toast("تم الاستيراد بنجاح", 3500);
      location.hash = "#/home"; TK.route();
    } catch (e) { TK.onSaveError(e); }
  }

  async function restoreBackup() {
    const b = await DB.get("backups", "last-before-import");
    if (!b) { TK.toast("لا توجد نسخة احتياطية محفوظة"); return; }
    await importFile(new File([b.blob], "backup.zip"));
  }

  TK.transfer = { exportDialog: exportDialog, importPick: importPick, importFile: importFile, buildPackage: buildPackage, restoreBackup: restoreBackup };
})();
