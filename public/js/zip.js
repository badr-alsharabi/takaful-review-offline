/* مكتبة ZIP بسيطة تعمل محلياً بلا إنترنت.
   الكتابة: بدون ضغط (stored) مع أسماء UTF-8. القراءة: تدعم stored وdeflate. */
(function (global) {
  "use strict";

  const CRC_TABLE = (function () {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  const enc = new TextEncoder();
  const dec = new TextDecoder("utf-8");

  function dosDateTime(d) {
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    return { time: time & 0xffff, date: date & 0xffff };
  }

  /* files: [{name:string, data:Uint8Array}] → Blob */
  function createZip(files) {
    const parts = [];
    const central = [];
    let offset = 0;
    const now = dosDateTime(new Date());
    for (const f of files) {
      const nameBytes = enc.encode(f.name);
      const data = f.data;
      const crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true);
      lh.setUint16(4, 20, true);
      lh.setUint16(6, 0x0800, true); // UTF-8 names
      lh.setUint16(8, 0, true); // stored
      lh.setUint16(10, now.time, true);
      lh.setUint16(12, now.date, true);
      lh.setUint32(14, crc, true);
      lh.setUint32(18, data.length, true);
      lh.setUint32(22, data.length, true);
      lh.setUint16(26, nameBytes.length, true);
      lh.setUint16(28, 0, true);
      parts.push(new Uint8Array(lh.buffer), nameBytes, data);

      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true);
      ch.setUint16(4, 20, true);
      ch.setUint16(6, 20, true);
      ch.setUint16(8, 0x0800, true);
      ch.setUint16(10, 0, true);
      ch.setUint16(12, now.time, true);
      ch.setUint16(14, now.date, true);
      ch.setUint32(16, crc, true);
      ch.setUint32(20, data.length, true);
      ch.setUint32(24, data.length, true);
      ch.setUint16(28, nameBytes.length, true);
      ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), nameBytes);
      offset += 30 + nameBytes.length + data.length;
    }
    let centralSize = 0;
    for (const c of central) centralSize += c.length;
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);
    return new Blob(parts.concat(central, [new Uint8Array(end.buffer)]), { type: "application/zip" });
  }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === "undefined") throw new Error("هذا المتصفح لا يدعم فك الضغط");
    const ds = new DecompressionStream("deflate-raw");
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  /* يقرأ ZIP ويتحقق من CRC لكل ملف. يرمي خطأ بالعربية عند أي تلف. */
  async function readZip(arrayBuffer) {
    const u8 = new Uint8Array(arrayBuffer);
    const dv = new DataView(arrayBuffer);
    if (u8.length < 22) throw new Error("الملف صغير جداً وليس أرشيف ZIP صالحاً");
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("الملف تالف أو ناقص: لم أجد نهاية الأرشيف");
    const total = dv.getUint16(eocd + 10, true);
    const cdSize = dv.getUint32(eocd + 12, true);
    const cdOff = dv.getUint32(eocd + 16, true);
    if (cdOff + cdSize > u8.length) throw new Error("الملف تالف أو ناقص: فهرس الأرشيف خارج حدود الملف");
    const entries = {};
    let p = cdOff;
    for (let i = 0; i < total; i++) {
      if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) throw new Error("الملف تالف: فهرس غير صالح");
      const flags = dv.getUint16(p + 8, true);
      const method = dv.getUint16(p + 10, true);
      const crc = dv.getUint32(p + 16, true);
      const csize = dv.getUint32(p + 20, true);
      const usize = dv.getUint32(p + 24, true);
      const nlen = dv.getUint16(p + 28, true);
      const elen = dv.getUint16(p + 30, true);
      const clen = dv.getUint16(p + 32, true);
      const lho = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
      entries[name] = { method: method, crc: crc, csize: csize, usize: usize, lho: lho, flags: flags };
      p += 46 + nlen + elen + clen;
    }
    const names = Object.keys(entries);
    async function get(name) {
      const e = entries[name];
      if (!e) throw new Error("ملف مفقود داخل الأرشيف: " + name);
      if (e.lho + 30 > u8.length || dv.getUint32(e.lho, true) !== 0x04034b50) throw new Error("الملف تالف: " + name);
      const nlen = dv.getUint16(e.lho + 26, true);
      const elen = dv.getUint16(e.lho + 28, true);
      const start = e.lho + 30 + nlen + elen;
      if (start + e.csize > u8.length) throw new Error("الملف ناقص (مقطوع) عند: " + name);
      let raw = u8.subarray(start, start + e.csize);
      let out;
      if (e.method === 0) out = raw;
      else if (e.method === 8) out = await inflateRaw(raw);
      else throw new Error("طريقة ضغط غير مدعومة في: " + name);
      if (out.length !== e.usize) throw new Error("حجم غير مطابق في: " + name);
      if (crc32(out) !== e.crc) throw new Error("فشل التحقق من سلامة الملف (CRC): " + name);
      return out;
    }
    return { names: names, get: get, has: function (n) { return !!entries[n]; } };
  }

  global.TKZip = { createZip: createZip, readZip: readZip, crc32: crc32 };
})(window);
