/* طبقة IndexedDB: الحفظ المحلي الدائم للإجابات والمرفقات (المحتوى نفسه وليس الاسم فقط). */
(function (global) {
  "use strict";
  const DB_NAME = "takaful-review-v1";
  let db = null;

  function open() {
    return new Promise(function (res, rej) {
      if (!global.indexedDB) return rej(new Error("NO_IDB"));
      let r;
      try { r = indexedDB.open(DB_NAME, 1); } catch (e) { return rej(e); }
      r.onupgradeneeded = function () {
        const d = r.result;
        d.createObjectStore("meta", { keyPath: "k" });
        d.createObjectStore("answers", { keyPath: "id" });
        const a = d.createObjectStore("atts", { keyPath: "id" });
        a.createIndex("itemId", "itemId");
        d.createObjectStore("backups", { keyPath: "id" });
      };
      r.onsuccess = function () { db = r.result; res(db); };
      r.onerror = function () { rej(r.error || new Error("IDB_OPEN_FAILED")); };
      r.onblocked = function () { rej(new Error("IDB_BLOCKED")); };
    });
  }

  function txDone(tx) {
    return new Promise(function (res, rej) {
      tx.oncomplete = function () { res(); };
      tx.onerror = function () { rej(tx.error || new Error("TX_ERROR")); };
      tx.onabort = function () { rej(tx.error || new Error("TX_ABORT")); };
    });
  }
  function put(store, val) {
    const tx = db.transaction(store, "readwrite");
    tx.objectStore(store).put(val);
    return txDone(tx);
  }
  function del(store, key) {
    const tx = db.transaction(store, "readwrite");
    tx.objectStore(store).delete(key);
    return txDone(tx);
  }
  function getAll(store) {
    return new Promise(function (res, rej) {
      const r = db.transaction(store, "readonly").objectStore(store).getAll();
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function get(store, key) {
    return new Promise(function (res, rej) {
      const r = db.transaction(store, "readonly").objectStore(store).get(key);
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  /* عملية ذرّية واحدة: إمّا تنجح كلها أو لا يتغير شيء. */
  function batch(ops) {
    const stores = Array.from(new Set(ops.map(function (o) { return o.store; })));
    const tx = db.transaction(stores, "readwrite");
    ops.forEach(function (o) {
      const s = tx.objectStore(o.store);
      if (o.op === "clear") s.clear();
      else if (o.op === "put") s.put(o.val);
      else if (o.op === "delete") s.delete(o.key);
    });
    return txDone(tx);
  }
  function isQuota(e) {
    return !!e && (e.name === "QuotaExceededError" || e.code === 22 || /quota/i.test(String(e.message || "")));
  }
  global.TKDB = { open: open, put: put, del: del, get: get, getAll: getAll, batch: batch, isQuota: isQuota };
})(window);
