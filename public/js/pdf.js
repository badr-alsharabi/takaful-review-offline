/* مولّد PDF محلي قائم على مصدر TK_DATA وIndexedDB نفسه؛ لا يرفع البيانات إلى خادم. */
(function () {
  "use strict";
  const TK = window.TK;
  const PAGE_W = 1240, PAGE_H = 1754;
  const M = 72;
  const FONT = '30px "Noto Sans Arabic", "Segoe UI", Tahoma, system-ui, sans-serif';

  function ascii(s) { return new TextEncoder().encode(s); }
  function fitLines(ctx, text, maxWidth) {
    const words = String(text || "").split(/\s+/).filter(Boolean), lines = [];
    let line = "";
    words.forEach(function (word) {
      const next = line ? line + " " + word : word;
      if (line && ctx.measureText(next).width > maxWidth) { lines.push(line); line = word; }
      else line = next;
    });
    if (line) lines.push(line);
    return lines;
  }
  function textBlock(ctx, text, x, y, maxWidth, lineHeight, maxLines) {
    const parts = String(text || "").split("\n");
    let lines = [];
    parts.forEach(function (part) { lines = lines.concat(fitLines(ctx, part, maxWidth)); });
    if (maxLines && lines.length > maxLines) {
      lines = lines.slice(0, maxLines);
      lines[maxLines - 1] = lines[maxLines - 1].replace(/[.…]*$/, "") + "…";
    }
    lines.forEach(function (line) { ctx.fillText(line, x, y); y += lineHeight; });
    return y;
  }
  function makePage() {
    const canvas = document.createElement("canvas");
    canvas.width = PAGE_W; canvas.height = PAGE_H;
    const ctx = canvas.getContext("2d", { alpha: false });
    ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    ctx.direction = "rtl"; ctx.textAlign = "right"; ctx.textBaseline = "alphabetic";
    return { canvas: canvas, ctx: ctx };
  }
  function heading(ctx, item, section, pageNo, total) {
    ctx.fillStyle = "#0b5d2e"; ctx.fillRect(0, 0, PAGE_W, 20);
    ctx.fillStyle = "#0b5d2e"; ctx.font = 'bold 34px "Noto Sans Arabic", "Segoe UI", Tahoma, system-ui, sans-serif';
    ctx.fillText("TAKAFUL | تكافل — دليل مراجعة مستقل", PAGE_W - M, 78);
    ctx.fillStyle = "#66736a"; ctx.font = '22px "Noto Sans Arabic", "Segoe UI", Tahoma, system-ui, sans-serif';
    ctx.fillText(section.title + " · بند " + item.id, PAGE_W - M, 116);
    ctx.fillStyle = "#18271f"; ctx.font = 'bold 38px "Noto Sans Arabic", "Segoe UI", Tahoma, system-ui, sans-serif';
    textBlock(ctx, item.t, PAGE_W - M, 180, PAGE_W - M * 2, 48, 2);
    ctx.fillStyle = "#9a7b31"; ctx.fillRect(M, 206, PAGE_W - M * 2, 2);
    ctx.fillStyle = "#758078"; ctx.font = '18px "Noto Sans Arabic", "Segoe UI", Tahoma, system-ui, sans-serif';
    ctx.direction = "ltr"; ctx.textAlign = "left"; ctx.fillText(pageNo + " / " + total, M, PAGE_H - 36); ctx.textAlign = "right"; ctx.direction = "rtl";
  }
  async function loadImage(blobOrUrl) {
    if (blobOrUrl instanceof Blob && window.createImageBitmap) return await createImageBitmap(blobOrUrl);
    const url = blobOrUrl instanceof Blob ? URL.createObjectURL(blobOrUrl) : blobOrUrl;
    try {
      const img = new Image();
      img.decoding = "async";
      await new Promise(function (resolve, reject) { img.onload = resolve; img.onerror = function () { reject(new Error("تعذر تحميل صورة محلية لإنشاء PDF")); }; img.src = url; });
      return img;
    } finally { if (blobOrUrl instanceof Blob) URL.revokeObjectURL(url); }
  }
  function imageEntries(item) {
    const local = TK.attsOf(item.id).filter(function (a) { return a.kind === "image"; });
    const matchingRef = local.find(function (a) { return /لقطة مرجعية/.test(a.name || ""); });
    const list = [];
    if (item.ref) {
      const source = item.ref.source === "video" ? "فيديو تسجيل شاشة TAKAFUL، 18 ديسمبر 2026" : item.ref.source === "APK" ? "ملف APK الأصلي" : (item.ref.source || "مصدر محلي");
      list.push({ name: item.ref.caption, source: source, blob: matchingRef ? matchingRef.blob : null, url: matchingRef ? null : item.ref.src, att: matchingRef || null });
    }
    local.forEach(function (a) { if (a !== matchingRef) list.push({ name: a.caption || a.name, source: "صورة أضافها المستخدم محلياً", blob: a.blob, url: null, att: a }); });
    return list;
  }
  function paintMarkedImage(ctx, image, entry, y) {
    const iw = image.width || image.naturalWidth, ih = image.height || image.naturalHeight;
    const maxW = PAGE_W - M * 2, maxH = 690, scale = Math.min(maxW / iw, maxH / ih);
    const w = iw * scale, h = ih * scale, x = (PAGE_W - w) / 2;
    ctx.save(); ctx.drawImage(image, x, y, w, h);
    const att = entry.att;
    if (att) {
      (att.strokes || []).forEach(function (stroke) {
        const points = stroke.points || []; if (!points.length) return;
        ctx.beginPath(); ctx.strokeStyle = /^#[0-9a-fA-F]{6}$/.test(stroke.color || "") ? stroke.color : "#e11d48";
        ctx.lineWidth = Math.max(3, (Number(stroke.width) || 4) * Math.max(0.6, w / Math.max(iw, 320)));
        ctx.lineCap = "round"; ctx.lineJoin = "round";
        points.forEach(function (p, n) { const px = x + p.x * w, py = y + p.y * h; if (n === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); });
        if (points.length === 1) { const p = points[0]; ctx.arc(x + p.x * w, y + p.y * h, Math.max(2, ctx.lineWidth / 2), 0, Math.PI * 2); }
        ctx.stroke();
      });
      (att.pins || []).forEach(function (pin) {
        const px = x + pin.x * w, py = y + pin.y * h, r = Math.max(22, Math.min(34, w * 0.032));
        ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fillStyle = "#b3261e"; ctx.fill();
        ctx.lineWidth = 5; ctx.strokeStyle = "#ffffff"; ctx.stroke();
        ctx.fillStyle = "#ffffff"; ctx.font = "bold " + Math.round(r * 1.2) + "px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(String(pin.n), px, py + 1);
      });
    }
    ctx.restore();
    ctx.textAlign = "right"; ctx.textBaseline = "alphabetic";
    return { x: x, y: y, w: w, h: h, bottom: y + h, scale: scale };
  }
  function drawPinDescriptions(ctx, pins, y) {
    if (!pins || !pins.length) return y;
    ctx.fillStyle = "#0b5d2e"; ctx.font = 'bold 25px "Noto Sans Arabic", "Segoe UI", Tahoma, system-ui, sans-serif';
    ctx.fillText("التوضيحات المرتبطة بالأرقام الظاهرة على الصورة", PAGE_W - M, y); y += 38;
    ctx.fillStyle = "#18271f"; ctx.font = FONT;
    pins.forEach(function (p) {
      const title = "العلامة " + p.n + (p.element ? " — " + p.element : "");
      y = textBlock(ctx, title, PAGE_W - M, y, PAGE_W - M * 2, 38, 2);
      if (p.problem) y = textBlock(ctx, "المشكلة: " + p.problem, PAGE_W - M, y, PAGE_W - M * 2, 36, 2);
      if (p.change) y = textBlock(ctx, "التعديل المطلوب: " + p.change, PAGE_W - M, y, PAGE_W - M * 2, 36, 2);
      ctx.fillStyle = "#728078"; ctx.font = '20px "Noto Sans Arabic", "Segoe UI", Tahoma, system-ui, sans-serif';
      ctx.fillText("الموضع النسبي: " + (p.x * 100).toFixed(1) + "٪ أفقياً · " + (p.y * 100).toFixed(1) + "٪ رأسياً", PAGE_W - M, y); y += 34;
      ctx.fillStyle = "#18271f"; ctx.font = FONT;
    });
    return y;
  }
  function toJpeg(canvas) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (!blob) return reject(new Error("تعذر تجهيز صفحة PDF."));
        blob.arrayBuffer().then(function (buf) { resolve(new Uint8Array(buf)); }, reject);
      }, "image/jpeg", 0.88);
    });
  }
  function createPdf(jpegs) {
    const pages = jpegs.length, count = 2 + pages * 3, parts = [ascii("%PDF-1.4\n")], offsets = new Array(count + 1),
      pageRefs = Array.from({ length: pages }, function (_, i) { return (3 + i * 3) + " 0 R"; }).join(" ");
    let length = parts[0].length;
    function addObject(number, body) { offsets[number] = length; parts.push(body); length += body.length; }
    addObject(1, ascii("1 0 obj\n<< /Type /Catalog /Pages 2 0 R /PageMode /UseNone >>\nendobj\n"));
    addObject(2, ascii("2 0 obj\n<< /Type /Pages /Kids [" + pageRefs + "] /Count " + pages + " >>\nendobj\n"));
    jpegs.forEach(function (jpg, i) {
      const p = 3 + i * 3, c = p + 1, im = p + 2;
      addObject(p, ascii(p + " 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 " + im + " 0 R >> >> /Contents " + c + " 0 R >>\nendobj\n"));
      const stream = ascii("q\n595.28 0 0 841.89 0 0 cm\n/Im0 Do\nQ\n");
      addObject(c, ascii(c + " 0 obj\n<< /Length " + stream.length + " >>\nstream\n" + new TextDecoder().decode(stream) + "endstream\nendobj\n"));
      const before = ascii(im + " 0 obj\n<< /Type /XObject /Subtype /Image /Width " + PAGE_W + " /Height " + PAGE_H + " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + jpg.length + " >>\nstream\n");
      const after = ascii("\nendstream\nendobj\n");
      const obj = new Uint8Array(before.length + jpg.length + after.length); obj.set(before); obj.set(jpg, before.length); obj.set(after, before.length + jpg.length);
      addObject(im, obj);
    });
    const xrefOffset = length;
    let xref = "xref\n0 " + (count + 1) + "\n0000000000 65535 f \n";
    for (let i = 1; i <= count; i++) xref += String(offsets[i]).padStart(10, "0") + " 00000 n \n";
    xref += "trailer\n<< /Size " + (count + 1) + " /Root 1 0 R >>\nstartxref\n" + xrefOffset + "\n%%EOF\n";
    parts.push(ascii(xref));
    return new Blob(parts, { type: "application/pdf" });
  }
  function modal() {
    const root = document.getElementById("modal-root");
    const bg = TK.h("div", { class: "modal-bg", id: "pdf-modal" });
    const box = TK.h("div", { class: "modal", role: "dialog", "aria-modal": "true" }, TK.h("h2", null, "إنشاء دليل مراجعة PDF"), TK.h("p", { id: "pdf-progress" }, "جارٍ تجهيز الصور والنصوص من التخزين المحلي…"));
    bg.append(box); root.append(bg); return { bg: bg, box: box };
  }
  async function exportPDF() {
    await TK.flushPending();
    const ui = modal();
    try {
      const jpegs = [], items = TK.D.items;
      const totalPages = items.reduce(function (n, item) { return n + Math.max(1, imageEntries(item).length); }, 0);
      for (let i = 0; i < items.length; i++) {
        const item = items[i], section = TK.secById.get(item.sec), entries = imageEntries(item);
        const sources = entries.length ? entries : [null];
        for (let k = 0; k < sources.length; k++) {
          const page = makePage(), ctx = page.ctx; heading(ctx, item, section, jpegs.length + 1, totalPages);
          let y = 258;
          ctx.fillStyle = "#18271f"; ctx.font = FONT;
          y = textBlock(ctx, "المطلوب / النتيجة المرجوة: " + item.d, PAGE_W - M, y, PAGE_W - M * 2, 38, 3) + 10;
          const entry = sources[k];
          if (entry) {
            let image;
            try { image = await loadImage(entry.blob || entry.url); }
            catch (e) { ctx.fillStyle = "#a3221a"; ctx.fillText("تعذر تحميل الصورة المحلية: " + (entry.name || "صورة"), PAGE_W - M, y); y += 40; }
            if (image) {
              const drawn = paintMarkedImage(ctx, image, entry, y);
              y = drawn.bottom + 36;
              ctx.fillStyle = "#67746c"; ctx.font = '20px "Noto Sans Arabic", "Segoe UI", Tahoma, system-ui, sans-serif';
              textBlock(ctx, "الصورة: " + (entry.name || "لقطة محلية") + " · المصدر: " + (entry.source || "مصدر محلي") + (entries.length > 1 ? " · الصورة " + (k + 1) + " من " + entries.length : ""), PAGE_W - M, y, PAGE_W - M * 2, 30, 2);
              y += 48;
              const pins = entry.att ? entry.att.pins || [] : [];
              y = drawPinDescriptions(ctx, pins, y);
              if (entry.att && entry.att.strokes && entry.att.strokes.length) {
                ctx.fillStyle = "#35433b"; ctx.font = '22px "Noto Sans Arabic", "Segoe UI", Tahoma, system-ui, sans-serif';
                ctx.fillText("تتضمن الصورة أيضاً " + entry.att.strokes.length + " رسماً حراً محفوظاً بطبقة مستقلة.", PAGE_W - M, Math.min(y + 12, PAGE_H - 90));
              }
              if (image.close) image.close();
            }
          } else {
            ctx.fillStyle = "#fff8e6"; ctx.fillRect(M, y, PAGE_W - M * 2, 120);
            ctx.fillStyle = "#70591d"; ctx.font = FONT;
            textBlock(ctx, "لا توجد لقطة شاشة حقيقية مرتبطة بهذا البند في مكتبة الصور المحلية؛ لم تُنشأ صورة بديلة.", PAGE_W - M - 18, y + 46, PAGE_W - M * 2 - 36, 38, 2);
            y += 150;
          }
          if (item.q) {
            ctx.fillStyle = "#0b5d2e"; ctx.font = 'bold 24px "Noto Sans Arabic", "Segoe UI", Tahoma, system-ui, sans-serif';
            ctx.fillText("سؤال المراجعة / نقطة التحقق", PAGE_W - M, Math.min(y + 16, PAGE_H - 138));
            ctx.fillStyle = "#18271f"; ctx.font = '23px "Noto Sans Arabic", "Segoe UI", Tahoma, system-ui, sans-serif';
            textBlock(ctx, item.q, PAGE_W - M, Math.min(y + 55, PAGE_H - 95), PAGE_W - M * 2, 32, 2);
          }
          const answer = TK.getAns(item.id);
          if (answer.note || answer.decision !== "undecided") {
            ctx.fillStyle = "#3a5143"; ctx.font = '20px "Noto Sans Arabic", "Segoe UI", Tahoma, system-ui, sans-serif';
            let ry = PAGE_H - 100;
            if (answer.decision !== "undecided") ctx.fillText("قرار المراجع: " + TK.DEC[answer.decision].label, PAGE_W - M, ry);
            if (answer.note) { ry -= 30; textBlock(ctx, "ملاحظة المراجع: " + answer.note, PAGE_W - M, ry, PAGE_W - M * 2, 26, 2); }
          }
          jpegs.push(await toJpeg(page.canvas));
        }
        const progress = ui.box.querySelector("#pdf-progress");
        progress.textContent = "تم تجهيز " + (i + 1) + " من " + items.length + " بنداً؛ الصور والتعليقات تبقى على هذا الجهاز.";
        if (i % 3 === 0) await new Promise(function (resolve) { requestAnimationFrame(resolve); });
      }
      const blob = createPdf(jpegs), name = "takaful-review-guide-" + new Date().toISOString().slice(0, 10) + ".pdf";
      const a = TK.h("a", { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 10000);
      ui.box.innerHTML = "";
      ui.box.append(TK.h("h2", null, "اكتمل إنشاء PDF"), TK.h("p", null, "تم إنشاء " + jpegs.length + " صفحة قراءة فقط من البنود والصور والملاحظات والعلامات المحلية. لم تُرفع بيانات إلى خادم."), TK.h("button", { class: "btn primary", onclick: function () { ui.bg.remove(); } }, "إغلاق"));
      window.__lastPdf = { blob: blob, name: name, pages: jpegs.length };
    } catch (e) {
      console.error(e);
      ui.box.innerHTML = "";
      ui.box.append(TK.h("h2", null, "تعذر إنشاء PDF"), TK.h("p", null, "لم أتمكن من تجهيز الملف: " + e.message), TK.h("button", { class: "btn", onclick: function () { ui.bg.remove(); } }, "إغلاق"));
    }
  }
  TK.pdf = { exportPDF: exportPDF, createPdf: createPdf };
})();
