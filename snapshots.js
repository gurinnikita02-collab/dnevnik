const SNAP_DB = 'diary-snapshots';
const SNAP_STORE = 'snapshots';
const SNAP_VERSION = 1;
const MAX_SNAPSHOTS = 30;

function snapOpenDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SNAP_DB, SNAP_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SNAP_STORE)) {
        db.createObjectStore(SNAP_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function snapSave(data) {
  try {
    const db = await snapOpenDB();
    const tx = db.transaction(SNAP_STORE, 'readwrite');
    const store = tx.objectStore(SNAP_STORE);
    const id = Date.now();
    store.put({ id, savedAt: id, data });
    const keys = await new Promise((res, rej) => {
      const req = store.getAllKeys();
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
    if (keys.length > MAX_SNAPSHOTS) {
      keys.sort((a, b) => a - b);
      keys.slice(0, keys.length - MAX_SNAPSHOTS).forEach(k => store.delete(k));
    }
    return id;
  } catch (e) {
    console.warn('snapshot save failed', e);
    return null;
  }
}

async function snapList() {
  try {
    const db = await snapOpenDB();
    const tx = db.transaction(SNAP_STORE, 'readonly');
    const store = tx.objectStore(SNAP_STORE);
    return new Promise((res, rej) => {
      const req = store.getAll();
      req.onsuccess = () => res(req.result.slice().sort((a, b) => b.savedAt - a.savedAt));
      req.onerror = () => rej(req.error);
    });
  } catch { return []; }
}

async function snapGet(id) {
  const db = await snapOpenDB();
  const tx = db.transaction(SNAP_STORE, 'readonly');
  const store = tx.objectStore(SNAP_STORE);
  return new Promise((res, rej) => {
    const req = store.get(id);
    req.onsuccess = () => res(req.result ? req.result.data : null);
    req.onerror = () => rej(req.error);
  });
}

async function snapDelete(id) {
  const db = await snapOpenDB();
  const tx = db.transaction(SNAP_STORE, 'readwrite');
  tx.objectStore(SNAP_STORE).delete(id);
}

async function snapClear() {
  const db = await snapOpenDB();
  const tx = db.transaction(SNAP_STORE, 'readwrite');
  tx.objectStore(SNAP_STORE).clear();
}