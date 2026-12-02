let reminderCheckInterval = null;

async function requestNotificationPermission() {
  if (!('Notification' in window)) return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  const result = await Notification.requestPermission();
  return result === 'granted';
}

async function showReminderNotification(note) {
  const title = note.title || 'Напоминание из Дневника';
  const body = stripHtml(note.html).slice(0, 100) || 'Откройте заметку';
  if (Notification.permission !== 'granted') return;
  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.ready;
      reg.showNotification(title, { body, tag: 'note-' + note.id, data: { noteId: note.id } });
      return;
    } catch { /* fallthrough */ }
  }
  new Notification(title, { body });
}

function stripHtml(html) {
  const tmp = document.createElement('div');
  tmp.innerHTML = html || '';
  return (tmp.textContent || '').trim();
}

function checkReminders(data, onNotify) {
  const now = Date.now();
  data.notes.forEach(note => {
    if (note.deletedAt) return;
    if (note.reminderAt && !note.reminderNotified && note.reminderAt <= now) {
      note.reminderNotified = true;
      onNotify(note);
    }
  });
}

function startReminderLoop(getData, onChange, onNotify) {
  if (reminderCheckInterval) clearInterval(reminderCheckInterval);
  const tick = () => {
    const data = getData();
    let changed = false;
    checkReminders(data, (note) => {
      showReminderNotification(note);
      onNotify(note);
      changed = true;
    });
    if (changed) onChange();
  };
  reminderCheckInterval = setInterval(tick, 30000);
  tick();
}