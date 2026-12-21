// Tiny IndexedDB wrapper: a key-value store (snapshot, settings, reports)
// and a progress store (one record per card).

const DB_NAME = 'ga-trainer';
const DB_VERSION = 1;
let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('progress')) db.createObjectStore('progress', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function tx(store, mode, fn) {
  return openDb().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    try {
      Promise.resolve(fn(s)).then((r) => { result = r; });
    } catch (err) { t.abort(); reject(err); return; } // undo everything in this step
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

const reqP = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

export const kvGet = (key) => tx('kv', 'readonly', (s) => reqP(s.get(key)));
export const kvSet = (key, value) => tx('kv', 'readwrite', (s) => { s.put(value, key); });
export const kvDel = (key) => tx('kv', 'readwrite', (s) => { s.delete(key); });

export const progressAll = () => tx('progress', 'readonly', (s) => reqP(s.getAll()));
export const progressPut = (rec) => tx('progress', 'readwrite', (s) => { s.put(rec); });
// Swap in a whole new set of records, or change nothing if any of them fails.
export const progressReplace = (recs) => tx('progress', 'readwrite', (s) => { s.clear(); recs.forEach((r) => s.put(r)); });
export const progressClear = () => tx('progress', 'readwrite', (s) => { s.clear(); });
