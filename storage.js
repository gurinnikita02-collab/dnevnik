const STORAGE_KEY = 'diary-data-v1';
const DEVICE_ID_KEY = 'diary-device-id';
const LAST_EXPORT_KEY = 'diary-last-export';
const BACKUP_DISMISSED_KEY = 'diary-backup-dismissed';

function getDeviceId() {
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id = 'dev-' + Math.random().toString(36).slice(2, 10);
    localStorage.setItem(DEVICE_ID_KEY, id);
  }
  return id;
}

const DEFAULT_DATA = {
  version: 1,
  savedAt: 0,
  sections: [
    { id: 's1', name: 'Личное', createdAt: 0, updatedAt: 0, deletedAt: null },
    { id: 's2', name: 'Работа', createdAt: 0, updatedAt: 0, deletedAt: null },
    { id: 's3', name: 'Идеи', createdAt: 0, updatedAt: 0, deletedAt: null },
    { id: 's4', name: 'Учёба', createdAt: 0, updatedAt: 0, deletedAt: null }
  ],
  notes: [],
  settings: { notificationsEnabled: true }
};

function loadData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return normalize(structuredClone(DEFAULT_DATA));
    return normalize(JSON.parse(raw));
  } catch {
    return normalize(structuredClone(DEFAULT_DATA));
  }
}

function saveData(data) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

function normalize(data) {
  if (!data || typeof data !== 'object') data = structuredClone(DEFAULT_DATA);
  if (!Array.isArray(data.sections)) data.sections = [];
  if (!Array.isArray(data.notes)) data.notes = [];
  if (!data.settings || typeof data.settings !== 'object') data.settings = {};
  if (!data.version) data.version = 1;
  const now = Date.now();
  data.sections.forEach(s => {
    if (!s.id) s.id = 'sec-' + Math.random().toString(36).slice(2, 10);
    if (!s.createdAt) s.createdAt = now;
    if (!s.updatedAt) s.updatedAt = s.createdAt;
    if (!('deletedAt' in s)) s.deletedAt = null;
  });
  data.notes.forEach(n => {
    if (!n.id) n.id = 'note-' + Math.random().toString(36).slice(2, 10);
    if (!n.createdAt) n.createdAt = n.updatedAt || now;
    if (!n.updatedAt) n.updatedAt = n.createdAt;
    if (!('deletedAt' in n)) n.deletedAt = null;
    if (!('reminderAt' in n)) n.reminderAt = null;
    if (!('reminderNotified' in n)) n.reminderNotified = false;
    if (!('backupHtml' in n)) n.backupHtml = null;
    if (!('backupAt' in n)) n.backupAt = null;
  });
  return data;
}

function mergeWith(local, remote) {
  return {
    version: 1,
    savedAt: Math.max(local.savedAt || 0, remote.savedAt || 0) || Date.now(),
    sections: mergeArray(local.sections || [], remote.sections || []),
    notes: mergeArray(local.notes || [], remote.notes || []),
    settings: Object.assign({}, local.settings || {}, remote.settings || {})
  };
}

function mergeArray(a, b) {
  const mapA = new Map(a.map(x => [x.id, x]));
  const mapB = new Map(b.map(x => [x.id, x]));
  const ids = new Set([...mapA.keys(), ...mapB.keys()]);
  const result = [];
  for (const id of ids) {
    const L = mapA.get(id);
    const R = mapB.get(id);
    if (!L) { result.push(R); continue; }
    if (!R) { result.push(L); continue; }
    result.push(mergeItem(L, R));
  }
  return result;
}

function mergeItem(L, R) {
  if (L.deletedAt && R.deletedAt) return L.deletedAt >= R.deletedAt ? L : R;
  if (L.deletedAt) return L.deletedAt >= (R.updatedAt || 0) ? L : mergeContent(L, R);
  if (R.deletedAt) return R.deletedAt >= (L.updatedAt || 0) ? R : mergeContent(L, R);
  if ((L.updatedAt || 0) === (R.updatedAt || 0)) return L;
  return mergeContent(L, R);
}

function mergeContent(L, R) {
  const winner = (L.updatedAt || 0) >= (R.updatedAt || 0) ? L : R;
  const loser = winner === L ? R : L;
  const merged = Object.assign({}, winner);
  if (merged.html !== undefined && loser.html && merged.html !== loser.html) {
    merged.backupHtml = loser.html;
    merged.backupAt = loser.updatedAt || 0;
  }
  merged.reminderAt = Math.max(L.reminderAt || 0, R.reminderAt || 0) || null;
  merged.reminderNotified = !!(L.reminderNotified || R.reminderNotified);
  return merged;
}

function pruneDeleted(data, maxAgeDays = 30) {
  const cutoff = Date.now() - maxAgeDays * 86400000;
  data.sections = (data.sections || []).filter(s => !s.deletedAt || s.deletedAt > cutoff);
  data.notes = (data.notes || []).filter(n => !n.deletedAt || n.deletedAt > cutoff);
  return data;
}

/* ---------- Экспорт ---------- */
function dateStamp() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function downloadBlob(content, filename, mime) {
  const blob = new Blob([content], { type: mime + ';charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function markExported() {
  localStorage.setItem(LAST_EXPORT_KEY, String(Date.now()));
}

function getLastExportAt() {
  const v = localStorage.getItem(LAST_EXPORT_KEY);
  return v ? +v : null;
}

function exportDataFull(data) {
  downloadBlob(JSON.stringify(data, null, 2), `diary-full-${dateStamp()}.json`, 'application/json');
  markExported();
}

function exportDataNotes(data) {
  const sections = (data.sections || []).filter(s => !s.deletedAt);
  const notes = (data.notes || []).filter(n => !n.deletedAt);
  downloadBlob(JSON.stringify({ sections, notes }, null, 2), `diary-notes-${dateStamp()}.json`, 'application/json');
  markExported();
}

function exportDataMarkdown(data) {
  downloadBlob(toMarkdown(data), `diary-${dateStamp()}.md`, 'text/markdown');
  markExported();
}

function toMarkdown(data) {
  const sections = (data.sections || []).filter(s => !s.deletedAt);
  const notes = (data.notes || []).filter(n => !n.deletedAt);
  const out = ['# Дневник', ''];
  sections.forEach(sec => {
    const sn = notes.filter(n => n.sectionId === sec.id);
    if (!sn.length) return;
    out.push(`## ${sec.name}`, '');
    sn.forEach(n => {
      out.push(`### ${n.title || 'Без названия'}`);
      if (n.updatedAt) out.push(`*${new Date(n.updatedAt).toLocaleString('ru-RU')}*`);
      out.push('');
      out.push(htmlToMarkdown(n.html || ''));
      out.push('');
    });
  });
  return out.join('\n');
}

function htmlToMarkdown(html) {
  let t = html;
  t = t.replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '# $1\n\n');
  t = t.replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '## $1\n\n');
  t = t.replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '### $1\n\n');
  t = t.replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**');
  t = t.replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*');
  t = t.replace(/<u[^>]*>([\s\S]*?)<\/u>/gi, '$1');
  t = t.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '- $1\n');
  t = t.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, '> $1\n\n');
  t = t.replace(/<tr[^>]*>([\s\S]*?)<\/tr>/gi, (m, inner) => {
    const cells = [...inner.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c => c[1].trim());
    return '| ' + cells.join(' | ') + ' |\n';
  });
  t = t.replace(/<table[^>]*>/gi, '\n').replace(/<\/table>/gi, '\n');
  t = t.replace(/<br\s*\/?>/gi, '\n');
  t = t.replace(/<\/p>/gi, '\n\n').replace(/<p[^>]*>/gi, '');
  t = t.replace(/<[^>]+>/g, '');
  t = t.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
  return t.replace(/\n{3,}/g, '\n\n').trim();
}

/* ---------- Импорт ---------- */
function importData(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        if (!data.sections || !data.notes) throw new Error('Неверный формат файла');
        resolve(normalize(data));
      } catch (e) { reject(e); }
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}