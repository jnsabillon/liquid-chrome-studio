// db.js — the tool's IndexedDB, which keeps uploaded fonts and images in this browser.
const NAME = 'liquid-chrome-studio';
const VERSION = 2; // v1 had only 'fonts'; v2 adds 'images'

let dbP = null;
export function openDB() {
  if (!dbP) {
    dbP = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('IndexedDB did not open')), 4000);
      let r;
      try { r = indexedDB.open(NAME, VERSION); } catch (e) { clearTimeout(timer); reject(e); return; }
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains('fonts')) db.createObjectStore('fonts');
        if (!db.objectStoreNames.contains('images')) db.createObjectStore('images');
      };
      r.onsuccess = () => {
        clearTimeout(timer);
        const db = r.result;
        db.onversionchange = () => { db.close(); dbP = null; };
        resolve(db);
      };
      r.onerror = () => { clearTimeout(timer); reject(r.error); };
    });
    dbP.catch(() => { dbP = null; });
  }
  return dbP;
}

const done = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error);
});
const result = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

export async function dbPut(store, key, value) {
  const tx = (await openDB()).transaction(store, 'readwrite');
  tx.objectStore(store).put(value, key);
  return done(tx);
}

export async function dbGet(store, key) {
  return result((await openDB()).transaction(store).objectStore(store).get(key));
}

export async function dbDelete(store, key) {
  const tx = (await openDB()).transaction(store, 'readwrite');
  tx.objectStore(store).delete(key);
  return done(tx);
}

export async function dbKeys(store) {
  return result((await openDB()).transaction(store).objectStore(store).getAllKeys());
}

// All [key, value] pairs of a store.
export async function dbEntries(store) {
  const db = await openDB();
  return new Promise((resolve) => {
    const out = [];
    const req = db.transaction(store).objectStore(store).openCursor();
    req.onsuccess = () => { const c = req.result; if (c) { out.push([c.key, c.value]); c.continue(); } else resolve(out); };
    req.onerror = () => resolve(out);
  });
}
