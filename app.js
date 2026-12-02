const SNAPSHOT_INTERVAL_MS = 15 * 60 * 1000;
const SNAPSHOT_CHANGES_THRESHOLD = 20;
const BACKUP_BANNER_DAYS = 7;

const state = {
  data: loadData(),
  currentSectionId: null,
  currentNoteId: null,
  changeCount: 0,
  dirHandle: null,
  fsLinked: false
};

const sectionsEl = document.getElementById('sections');
const notesEl = document.getElementById('notes');
const currentSectionEl = document.getElementById('current-section');
const titleEl = document.getElementById('note-title');
const editorEl = document.getElementById('editor');
const reminderInput = document.getElementById('reminder-at');
const saveStatusEl = document.getElementById('save-status');
const formatSelect = document.getElementById('format-block');
const backupBannerEl = document.getElementById('backup-banner');
const syncIndicatorEl = document.getElementById('sync-indicator');
const backupVersionBtn = document.getElementById('backup-version-btn');

function uid() { return Math.random().toString(36).slice(2, 10); }
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}
function toLocalDatetime(ts) {
  const d = new Date(ts);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function stripHtml(html) {
  const tmp = document.createElement('div');
  tmp.innerHTML = html || '';
  return (tmp.textContent || '').trim();
}

function persist() {
  state.data.savedAt = Date.now();
  saveData(state.data);
  if (state.fsLinked && state.dirHandle) {
    fsWriteDiary(state.dirHandle, state.data).catch(e => console.warn('fs write', e));
  }
}

/* ---------- Снапшоты ---------- */
async function takeSnapshot(silent = true) {
  const id = await snapSave(state.data);
  if (id && !silent) updateSaveStatus('Снимок создан');
}

function countChange() {
  state.changeCount++;
  if (state.changeCount >= SNAPSHOT_CHANGES_THRESHOLD) {
    state.changeCount = 0;
    takeSnapshot(true);
  }
}

/* ---------- Индикатор и баннер ---------- */
function updateSyncIndicator() {
  const parts = [];
  if (state.fsLinked) parts.push('📁 Папка связана');
  const last = getLastExportAt();
  if (last) {
    const days = Math.floor((Date.now() - last) / 86400000);
    parts.push('Бэкап: ' + (days === 0 ? 'сегодня' : days + ' дн. назад'));
  }
  if (!parts.length) parts.push('Данные только в браузере');
  syncIndicatorEl.textContent = parts.join(' · ');
}

function checkBackupBanner() {
  const dismissed = localStorage.getItem(BACKUP_DISMISSED_KEY);
  const dismissedAt = dismissed ? +dismissed : 0;
  if (Date.now() - dismissedAt < 86400000) { backupBannerEl.style.display = 'none'; return; }
  const last = getLastExportAt();
  if (!last) { backupBannerEl.style.display = 'none'; return; }
  const days = Math.floor((Date.now() - last) / 86400000);
  if (days >= BACKUP_BANNER_DAYS) {
    backupBannerEl.style.display = 'flex';
    backupBannerEl.querySelector('.banner-text').textContent =
      `Резервная копия не делалась ${days} дней. Скачать?`;
  } else {
    backupBannerEl.style.display = 'none';
  }
}

function setupBanner() {
  document.getElementById('banner-dismiss').addEventListener('click', () => {
    localStorage.setItem(BACKUP_DISMISSED_KEY, String(Date.now()));
    backupBannerEl.style.display = 'none';
  });
  document.getElementById('banner-export').addEventListener('click', () => {
    exportDataFull(state.data);
    backupBannerEl.style.display = 'none';
    updateSyncIndicator();
  });
}

/* ---------- Разделы ---------- */
function liveSections() { return state.data.sections.filter(s => !s.deletedAt); }
function liveNotes() { return state.data.notes.filter(n => !n.deletedAt); }

function renderSections() {
  sectionsEl.innerHTML = '';
  liveSections().forEach(sec => {
    const li = document.createElement('li');
    li.dataset.id = sec.id;
    if (sec.id === state.currentSectionId) li.classList.add('active');
    const count = liveNotes().filter(n => n.sectionId === sec.id).length;
    li.innerHTML = `
      <span class="sec-name">${escapeHtml(sec.name)}</span>
      <span class="sec-count">${count}</span>
      <button class="del-sec" title="Удалить раздел">×</button>
    `;
    li.addEventListener('click', (e) => {
      if (e.target.classList.contains('del-sec')) {
        e.stopPropagation();
        if (confirm(`Удалить раздел «${sec.name}»? Заметки перейдут в другой раздел.`)) {
          deleteSection(sec.id);
        }
        return;
      }
      state.currentSectionId = sec.id;
      state.currentNoteId = null;
      renderSections(); renderNotes(); clearEditor();
    });
    li.querySelector('.sec-name').addEventListener('dblclick', (e) => {
      e.stopPropagation();
      const newName = prompt('Новое название раздела:', sec.name);
      if (newName && newName.trim()) {
        sec.name = newName.trim();
        sec.updatedAt = Date.now();
        persist(); renderSections();
      }
    });
    sectionsEl.appendChild(li);
  });
}

function addSection() {
  const name = prompt('Название раздела:', 'Новый раздел');
  if (!name || !name.trim()) return;
  const now = Date.now();
  const sec = { id: uid(), name: name.trim(), createdAt: now, updatedAt: now, deletedAt: null };
  state.data.sections.push(sec);
  state.currentSectionId = sec.id;
  persist(); renderSections(); renderNotes(); clearEditor();
  countChange();
}

function deleteSection(id) {
  const live = liveSections();
  if (live.length <= 1) { alert('Нельзя удалить единственный раздел'); return; }
  const fallback = live.find(s => s.id !== id);
  const sec = state.data.sections.find(s => s.id === id);
  if (sec) { sec.deletedAt = Date.now(); sec.updatedAt = Date.now(); }
  state.data.notes.forEach(n => {
    if (n.sectionId === id && !n.deletedAt) {
      n.sectionId = fallback.id;
      n.updatedAt = Date.now();
    }
  });
  if (state.currentSectionId === id) {
    state.currentSectionId = fallback.id;
    state.currentNoteId = null;
    clearEditor();
  }
  persist(); renderSections(); renderNotes();
  countChange();
}

/* ---------- Заметки ---------- */
function renderNotes() {
  notesEl.innerHTML = '';
  const sec = liveSections().find(s => s.id === state.currentSectionId);
  currentSectionEl.textContent = sec ? sec.name : 'Заметки';
  const notes = liveNotes()
    .filter(n => n.sectionId === state.currentSectionId)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  if (!notes.length) {
    notesEl.innerHTML = '<li class="empty">Пока нет заметок. Нажмите «+ Заметка».</li>';
    return;
  }
  notes.forEach(note => {
    const li = document.createElement('li');
    li.dataset.id = note.id;
    if (note.id === state.currentNoteId) li.classList.add('active');
    const preview = stripHtml(note.html).slice(0, 60) || 'Пустая заметка';
    const date = note.updatedAt
      ? new Date(note.updatedAt).toLocaleString('ru-RU', {
          day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
        })
      : '';
    li.innerHTML = `
      <div class="note-title">${escapeHtml(note.title || 'Без названия')}</div>
      <div class="note-preview">${escapeHtml(preview)}</div>
      <div class="note-date">${date}</div>
    `;
    li.addEventListener('click', () => openNote(note.id));
    notesEl.appendChild(li);
  });
}

function addNote() {
  if (!state.currentSectionId) { alert('Сначала создайте раздел'); return; }
  const now = Date.now();
  const note = {
    id: uid(), sectionId: state.currentSectionId,
    title: '', html: '', createdAt: now, updatedAt: now,
    deletedAt: null, reminderAt: null, reminderNotified: false,
    backupHtml: null, backupAt: null
  };
  state.data.notes.push(note);
  state.currentNoteId = note.id;
  persist(); renderNotes();
  openNote(note.id);
  titleEl.focus();
  countChange();
}

function openNote(id) {
  const note = state.data.notes.find(n => n.id === id);
  if (!note || note.deletedAt) return;
  state.currentNoteId = id;
  titleEl.value = note.title || '';
  editorEl.innerHTML = note.html || '';
  reminderInput.value = note.reminderAt ? toLocalDatetime(note.reminderAt) : '';
  renderNotes();
  updateBackupButton(note);
  updateSaveStatus('Открыта: ' + (note.title || 'Без названия'));
}

function updateBackupButton(note) {
  if (note && note.backupHtml) {
    backupVersionBtn.style.display = '';
    backupVersionBtn.textContent =
      'Вернуть версию от ' + new Date(note.backupAt).toLocaleString('ru-RU');
    backupVersionBtn.onclick = () => {
      if (!confirm('Заменить текущий текст предыдущей версией?')) return;
      editorEl.innerHTML = note.backupHtml;
      note.backupHtml = null;
      note.backupAt = null;
      scheduleSave();
      backupVersionBtn.style.display = 'none';
    };
  } else {
    backupVersionBtn.style.display = 'none';
  }
}

function clearEditor() {
  titleEl.value = '';
  editorEl.innerHTML = '';
  reminderInput.value = '';
  backupVersionBtn.style.display = 'none';
}

function saveCurrentNote() {
  const note = state.data.notes.find(n => n.id === state.currentNoteId);
  if (!note) return;
  const changed = note.title !== titleEl.value || note.html !== editorEl.innerHTML;
  note.title = titleEl.value;
  note.html = editorEl.innerHTML;
  if (changed) { note.updatedAt = Date.now(); countChange(); }
  persist(); renderNotes();
  updateSaveStatus('Сохранено ' + new Date().toLocaleTimeString('ru-RU'));
}

let saveTimeout;
function scheduleSave() {
  clearTimeout(saveTimeout);
  saveTimeout = setTimeout(saveCurrentNote, 400);
}

/* ---------- Тулбар ---------- */
function setupToolbar() {
  document.querySelectorAll('.toolbar button[data-cmd]').forEach(btn => {
    btn.addEventListener('mousedown', e => e.preventDefault());
    btn.addEventListener('click', () => {
      document.execCommand(btn.dataset.cmd, false, null);
      editorEl.focus(); scheduleSave();
    });
  });
  formatSelect.addEventListener('change', () => {
    document.execCommand('formatBlock', false, formatSelect.value);
    editorEl.focus(); formatSelect.value = 'p'; scheduleSave();
  });
  document.getElementById('insert-table').addEventListener('click', insertTable);
  document.getElementById('add-row').addEventListener('click', () => modifyTable('row'));
  document.getElementById('add-col').addEventListener('click', () => modifyTable('col'));
}

function insertTable() {
  const rows = parseInt(prompt('Сколько строк?', '3'), 10);
  if (!rows) return;
  const cols = parseInt(prompt('Сколько столбцов?', '3'), 10);
  if (!cols) return;
  if (rows < 1 || cols < 1 || rows > 20 || cols > 10) {
    alert('Строк: 1–20, столбцов: 1–10'); return;
  }
  let html = '<table><tbody>';
  for (let r = 0; r < rows; r++) {
    html += '<tr>';
    for (let c = 0; c < cols; c++) html += '<td><br></td>';
    html += '</tr>';
  }
  html += '</tbody></table><p><br></p>';
  document.execCommand('insertHTML', false, html);
  scheduleSave();
}

function getCurrentTable() {
  const sel = window.getSelection();
  if (!sel.rangeCount) return null;
  let node = sel.getRangeAt(0).startContainer;
  while (node && node !== editorEl) {
    if (node.tagName === 'TABLE') return node;
    node = node.parentNode;
  }
  return null;
}

function modifyTable(kind) {
  const table = getCurrentTable();
  if (!table) { alert('Установите курсор внутри таблицы'); return; }
  if (kind === 'row') {
    const lastRow = table.rows[table.rows.length - 1];
    const newRow = lastRow.cloneNode(true);
    Array.from(newRow.cells).forEach(c => { c.innerHTML = '<br>'; });
    lastRow.parentNode.appendChild(newRow);
  } else {
    const colCount = table.rows[0].cells.length;
    Array.from(table.rows).forEach(row => {
      const cell = row.insertCell(colCount);
      cell.innerHTML = '<br>';
    });
  }
  scheduleSave();
}

/* ---------- Напоминания ---------- */
function setupReminders() {
  document.getElementById('set-reminder').addEventListener('click', async () => {
    const note = state.data.notes.find(n => n.id === state.currentNoteId);
    if (!note) { alert('Сначала откройте заметку'); return; }
    if (!reminderInput.value) { alert('Выберите дату и время'); return; }
    const ok = await requestNotificationPermission();
    if (!ok) { alert('Уведомления запрещены'); return; }
    note.reminderAt = new Date(reminderInput.value).getTime();
    note.reminderNotified = false;
    note.updatedAt = Date.now();
    persist();
    updateSaveStatus('Напоминание: ' + new Date(note.reminderAt).toLocaleString('ru-RU'));
  });
  document.getElementById('clear-reminder').addEventListener('click', () => {
    const note = state.data.notes.find(n => n.id === state.currentNoteId);
    if (!note) return;
    note.reminderAt = null;
    note.reminderNotified = false;
    note.updatedAt = Date.now();
    reminderInput.value = '';
    persist();
    updateSaveStatus('Напоминание убрано');
  });
  document.getElementById('btn-reminders').addEventListener('click', showAllReminders);
}

function showAllReminders() {
  const items = state.data.notes
    .filter(n => !n.deletedAt && n.reminderAt && !n.reminderNotified)
    .sort((a, b) => a.reminderAt - b.reminderAt);
  if (!items.length) { alert('Активных напоминаний нет'); return; }
  const lines = items.map(n => {
    const d = new Date(n.reminderAt).toLocaleString('ru-RU');
    return `• ${d} — ${n.title || 'Без названия'}`;
  });
  alert('Активные напоминания:\n\n' + lines.join('\n'));
}

function registerReminders() {
  startReminderLoop(
    () => state.data,
    () => persist(),
    (note) => {
      if (note.id === state.currentNoteId) {
        updateSaveStatus('🔔 Напоминание: ' + (note.title || 'Без названия'));
      }
    }
  );
}

/* ---------- Экспорт / импорт ---------- */
function setupExportImport() {
  document.getElementById('btn-export').addEventListener('click', () => {
    document.getElementById('export-modal').style.display = 'flex';
  });
  document.querySelectorAll('[data-export]').forEach(btn => {
    btn.addEventListener('click', () => {
      const t = btn.dataset.export;
      if (t === 'full') exportDataFull(state.data);
      else if (t === 'notes') exportDataNotes(state.data);
      else if (t === 'md') exportDataMarkdown(state.data);
      document.getElementById('export-modal').style.display = 'none';
      updateSyncIndicator(); checkBackupBanner();
    });
  });

  const fileInput = document.getElementById('import-file');
  document.getElementById('btn-import').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    if (!confirm('Импорт заменит текущие данные. Продолжить?')) { fileInput.value = ''; return; }
    try {
      const data = await importData(file);
      state.data = data;
      persist();
      state.currentSectionId = liveSections()[0]?.id || null;
      state.currentNoteId = null;
      renderSections(); renderNotes(); clearEditor();
      alert('Импорт завершён');
      countChange();
    } catch (e) { alert('Ошибка импорта: ' + e.message); }
    fileInput.value = '';
  });
}

/* ---------- Снапшоты UI ---------- */
function setupSnapshots() {
  document.getElementById('btn-snapshots').addEventListener('click', showSnapshotsModal);
  document.getElementById('snapshots-close').addEventListener('click', () => {
    document.getElementById('snapshots-modal').style.display = 'none';
  });
}

async function showSnapshotsModal() {
  const listEl = document.getElementById('snapshots-list');
  listEl.innerHTML = 'Загрузка...';
  const list = await snapList();
  if (!list.length) { listEl.innerHTML = '<p>Снимков пока нет.</p>'; }
  else {
    listEl.innerHTML = '';
    list.forEach(snap => {
      const div = document.createElement('div');
      div.className = 'snapshot-item';
      const date = new Date(snap.savedAt).toLocaleString('ru-RU');
      const count = (snap.data.notes || []).filter(n => !n.deletedAt).length;
      const span = document.createElement('span');
      span.textContent = `${date} — ${count} заметок`;
      const btnR = document.createElement('button');
      btnR.textContent = 'Восстановить';
      btnR.onclick = async () => {
        if (!confirm('Восстановить этот снимок? Текущие данные будут заменены.')) return;
        const data = await snapGet(snap.id);
        if (data) {
          state.data = normalize(data);
          persist();
          state.currentSectionId = liveSections()[0]?.id || null;
          state.currentNoteId = null;
          renderSections(); renderNotes(); clearEditor();
          document.getElementById('snapshots-modal').style.display = 'none';
          alert('Восстановлено');
        }
      };
      const btnD = document.createElement('button');
      btnD.textContent = 'Удалить';
      btnD.onclick = async () => { await snapDelete(snap.id); showSnapshotsModal(); };
      div.appendChild(span); div.appendChild(btnR); div.appendChild(btnD);
      listEl.appendChild(div);
    });
  }
  document.getElementById('snapshots-modal').style.display = 'flex';
}

/* ---------- File System Access ---------- */
async function setupFsAccess() {
  if (!fsSupported()) {
    document.getElementById('btn-fs-link').style.display = 'none';
    return;
  }
  try {
    const handle = await fsLoadHandle();
    if (handle) {
      state.dirHandle = handle;
      if (await fsEnsurePermission(handle, 'readwrite').catch(() => false)) {
        state.fsLinked = true;
        await syncFromFolder();
      }
    }
  } catch (e) { console.warn('fs restore', e); }

  document.getElementById('btn-fs-link').addEventListener('click', linkFolderUI);
  updateSyncIndicator();
}

async function linkFolderUI() {
  try {
    const handle = await fsPickFolder();
    state.dirHandle = handle;
    state.fsLinked = true;
    const remote = await fsReadDiary(handle);
    if (remote) {
      const choice = await showFolderMergeDialog();
      if (choice === 'remote') {
        state.data = normalize(remote);
        persist();
      } else if (choice === 'local') {
        await fsWriteDiary(handle, state.data);
      } else {
        state.data = mergeWith(state.data, normalize(remote));
        persist();
        await fsWriteDiary(handle, state.data);
      }
    } else {
      await fsWriteDiary(handle, state.data);
    }
    renderSections(); renderNotes(); clearEditor();
    updateSyncIndicator();
    updateSaveStatus('Папка подключена');
  } catch (e) {
    if (e.name !== 'AbortError') alert('Ошибка: ' + e.message);
  }
}

function showFolderMergeDialog() {
  return new Promise(resolve => {
    const modal = document.getElementById('folder-modal');
    modal.style.display = 'flex';
    const onClick = (e) => {
      const b = e.target.closest('[data-fs-choice]');
      if (!b) return;
      modal.style.display = 'none';
      modal.querySelectorAll('[data-fs-choice]').forEach(x => x.removeEventListener('click', onClick));
      resolve(b.dataset.fsChoice);
    };
    modal.querySelectorAll('[data-fs-choice]').forEach(x => x.addEventListener('click', onClick));
  });
}

async function syncFromFolder() {
  if (!state.dirHandle) return;
  try {
    const remote = await fsReadDiary(state.dirHandle);
    if (!remote) return;
    const remoteNorm = normalize(remote);
    if ((remoteNorm.savedAt || 0) > (state.data.savedAt || 0)) {
      state.data = mergeWith(state.data, remoteNorm);
      persist();
      renderSections(); renderNotes();
      if (state.currentNoteId) openNote(state.currentNoteId);
    }
  } catch (e) { console.warn('sync', e); }
}

/* ---------- Инициализация ---------- */
function init() {
  if (!liveSections().length) {
    const now = Date.now();
    state.data.sections.push({ id: uid(), name: 'Личное', createdAt: now, updatedAt: now, deletedAt: null });
  }
  state.currentSectionId = liveSections()[0].id;

  try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch {}

  document.getElementById('add-section').addEventListener('click', addSection);
  document.getElementById('add-note').addEventListener('click', addNote);
  titleEl.addEventListener('input', scheduleSave);
  editorEl.addEventListener('input', scheduleSave);

  renderSections(); renderNotes();
  setupToolbar();
  setupReminders();
  setupExportImport();
  setupSnapshots();
  setupBanner();

  setupFsAccess().then(() => {
    checkBackupBanner();
    updateSyncIndicator();
  });
  registerReminders();

  setInterval(() => takeSnapshot(true), SNAPSHOT_INTERVAL_MS);
  takeSnapshot(true);
  setInterval(checkBackupBanner, 60 * 60 * 1000);

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('service-worker.js').catch(e => console.warn('SW', e));
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.type === 'open-note') {
        const note = state.data.notes.find(n => n.id === e.data.noteId);
        if (note) {
          state.currentSectionId = note.sectionId;
          renderSections();
          openNote(note.id);
        }
      }
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      syncFromFolder();
      checkBackupBanner();
      updateSyncIndicator();
    }
  });
}

init();