const FS_DB = 'diary-fs';
const FS_STORE = 'handles';
const FS_VERSION = 1;
const FS_FILENAME = 'diary.json';

function fsSupported() {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

function fsOpenDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(FS_DB, FS_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(FS_STORE)) {
        db.createObjectStore(FS_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function fsSaveHandle(handle) {
  const db = await fsOpenDB();
  const tx = db.transaction(FS_STORE, 'readwrite');
  tx.objectStore(FS_STORE).put(handle, 'dir');
}

async function fsLoadHandle() {
  try {
    const db = await fsOpenDB();
    const tx = db.transaction(FS_STORE, 'readonly');
    return new Promise((res, rej) => {
      const req = tx.objectStore(FS_STORE).get('dir');
      req.onsuccess = () => res(req.result || null);
      req.onerror = () => rej(req.error);
    });
  } catch { return null; }
}

async function fsClearHandle() {
  const db = await fsOpenDB();
  const tx = db.transaction(FS_STORE, 'readwrite');
  tx.objectStore(FS_STORE).delete('dir');
}

async function fsEnsurePermission(handle, mode = 'readwrite') {
  if (!handle) return false;
  try {
    const opts = { mode };
    if ((await handle.queryPermission(opts)) === 'granted') return true;
    if ((await handle.requestPermission(opts)) === 'granted') return true;
  } catch { /* ignore */ }
  return false;
}

async function fsPickFolder() {
  if (!fsSupported()) throw new Error('File System Access API не поддерживается');
  const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
  await fsSaveHandle(handle);
  return handle;
}

async function fsReadDiary(handle) {
  if (!handle) return null;
  try {
    const fh = await handle.getFileHandle(FS_FILENAME, { create: false });
    const file = await fh.getFile();
    const text = await file.text();
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function fsWriteDiary(handle, data) {
  if (!handle) return;
  const ok = await fsEnsurePermission(handle, 'readwrite');
  if (!ok) throw new Error('Нет разрешения на запись в папку');
  const fh = await handle.getFileHandle(FS_FILENAME, { create: true });
  const w = await fh.createWritable();
  await w.write(JSON.stringify(data, null, 2));
  await w.close();
}