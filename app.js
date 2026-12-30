(() => {
  const STORAGE_KEYS = {
    schedules: 'tutor_schedules_v1',
    settings: 'tutor_settings_v1',
    notified: 'tutor_notified_v1'
  };

  const DAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const ICS_DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

  let schedules = loadJson(STORAGE_KEYS.schedules, []);
  let settings = loadJson(STORAGE_KEYS.settings, {
    leadTimeMinutes: 15,
    soundEnabled: true,
    ntfyTopic: ''
  });
  let notifiedMap = loadJson(STORAGE_KEYS.notified, {});

  let deferredInstallPrompt = null;
  let swRegistration = null;
  let alarmInterval = null;
  let audioCtx = null;

  // DOM Elements
  const el = {
    todayDateLabel: document.getElementById('todayDateLabel'),
    installBtn: document.getElementById('installBtn'),
    notifBtn: document.getElementById('notifBtn'),
    alarmBanner: document.getElementById('alarmBanner'),
    alarmTitle: document.getElementById('alarmTitle'),
    alarmDesc: document.getElementById('alarmDesc'),
    stopAlarmBtn: document.getElementById('stopAlarmBtn'),
    nextCountdown: document.getElementById('nextCountdown'),
    nextClassBody: document.getElementById('nextClassBody'),
    todayCount: document.getElementById('todayCount'),
    todayList: document.getElementById('todayList'),
    allList: document.getElementById('allList'),
    searchInput: document.getElementById('searchInput'),
    dayFilter: document.getElementById('dayFilter'),
    leadTimeSelect: document.getElementById('leadTimeSelect'),
    soundToggle: document.getElementById('soundToggle'),
    testNotifBtn: document.getElementById('testNotifBtn'),
    testPushBtn: document.getElementById('testPushBtn'),
    pushStatusText: document.getElementById('pushStatusText'),
    ntfyTopicInput: document.getElementById('ntfyTopicInput'),
    testNtfyBtn: document.getElementById('testNtfyBtn'),
    exportAllIcsBtn: document.getElementById('exportAllIcsBtn'),
    exportJsonBtn: document.getElementById('exportJsonBtn'),
    importJsonInput: document.getElementById('importJsonInput'),
    addBtn: document.getElementById('addBtn'),
    scheduleModal: document.getElementById('scheduleModal'),
    modalBackdrop: document.getElementById('modalBackdrop'),
    closeModalBtn: document.getElementById('closeModalBtn'),
    cancelModalBtn: document.getElementById('cancelModalBtn'),
    modalTitle: document.getElementById('modalTitle'),
    scheduleForm: document.getElementById('scheduleForm'),
    editId: document.getElementById('editId'),
    studentName: document.getElementById('studentName'),
    subject: document.getElementById('subject'),
    scheduleType: document.getElementById('scheduleType'),
    weeklyDayGroup: document.getElementById('weeklyDayGroup'),
    dayOfWeek: document.getElementById('dayOfWeek'),
    onceDateGroup: document.getElementById('onceDateGroup'),
    specificDate: document.getElementById('specificDate'),
    startTime: document.getElementById('startTime'),
    duration: document.getElementById('duration'),
    location: document.getElementById('location'),
    notes: document.getElementById('notes')
  };

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  function isNativeAndroid() {
    return Boolean(
      window.Capacitor &&
        typeof window.Capacitor.isNativePlatform === 'function' &&
        window.Capacitor.isNativePlatform()
    );
  }

  function getLocalNotificationsPlugin() {
    return window.Capacitor && window.Capacitor.Plugins
      ? window.Capacitor.Plugins.LocalNotifications
      : null;
  }

  function computeShiftedWeeklyTime(jsDay, timeStr, leadMinutes) {
    const [h, m] = timeStr.split(':').map(Number);
    let totalMin = jsDay * 1440 + h * 60 + m - Number(leadMinutes || 0);
    const weekMin = 7 * 1440;
    totalMin = ((totalMin % weekMin) + weekMin) % weekMin;
    const shiftedDay = Math.floor(totalMin / 1440);
    const rem = totalMin % 1440;
    return {
      weekday: shiftedDay + 1, // Capacitor: 1=Sunday .. 7=Saturday
      hour: Math.floor(rem / 60),
      minute: rem % 60
    };
  }

  function hashId(str) {
    let h = 0;
    for (let i = 0; i < str.length; i += 1) {
      h = (h * 31 + str.charCodeAt(i)) | 0;
    }
    return Math.abs(h) % 2000000000 || 1;
  }

  async function syncNativeAlarms() {
    const LocalNotifications = getLocalNotificationsPlugin();
    if (!isNativeAndroid() || !LocalNotifications) return;
    try {
      const perm = await LocalNotifications.checkPermissions();
      if (perm.display !== 'granted') return;

      await LocalNotifications.createChannel({
        id: 'jadwalles-alarm-v2',
        name: 'Alarm Jadwal Les',
        description: 'Pengingat alarm jadwal les murid',
        importance: 5,
        visibility: 1,
        sound: 'alarm.wav',
        vibration: true
      });

      const pending = await LocalNotifications.getPending();
      if (pending && Array.isArray(pending.notifications) && pending.notifications.length > 0) {
        await LocalNotifications.cancel({ notifications: pending.notifications });
      }

      const leadMinutes = Number(settings.leadTimeMinutes || 0);
      const now = new Date();
      const notifications = [];

      for (const s of schedules) {
        const leadLabel =
          leadMinutes === 0 ? 'Waktunya les sekarang!' : `${leadMinutes} menit lagi les dimulai`;
        const title = `Les: ${s.studentName} (${s.subject})`;
        const body = `${leadLabel} • ${s.startTime}${s.location ? ` • ${s.location}` : ''}`;

        if (s.type === 'once' && s.specificDate) {
          const start = parseDateTime(s.specificDate, s.startTime);
          const triggerAt = new Date(start.getTime() - leadMinutes * 60000);
          if (triggerAt > now) {
            notifications.push({
              id: hashId(s.id),
              title,
              body,
              channelId: 'jadwalles-alarm-v2',
              sound: 'alarm.wav',
              schedule: { at: triggerAt, allowWhileIdle: true }
            });
          }
        } else {
          const shifted = computeShiftedWeeklyTime(Number(s.dayOfWeek), s.startTime, leadMinutes);
          notifications.push({
            id: hashId(s.id),
            title,
            body,
            channelId: 'jadwalles-alarm-v2',
            sound: 'alarm.wav',
            schedule: {
              on: { weekday: shifted.weekday, hour: shifted.hour, minute: shifted.minute },
              allowWhileIdle: true
            }
          });
        }
      }

      if (notifications.length > 0) {
        await LocalNotifications.schedule({ notifications });
      }
      setPushStatus(`Alarm Android Aktif ✓ (${notifications.length} jadwal terjadwal)`);
    } catch (err) {
      console.error('Native alarm sync error:', err);
    }
  }

  async function syncSchedulesToServer() {
    try {
      await fetch('./api/schedules', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schedules })
      });
    } catch {
      // Offline or static mode
    }
  }

  async function syncSettingsToServer() {
    try {
      await fetch('./api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings })
      });
    } catch {
      // Offline or static mode
    }
  }

  async function syncFromServer() {
    try {
      const res = await fetch('./api/state');
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.schedules)) {
        if (data.schedules.length > 0) {
          schedules = data.schedules;
          saveJson(STORAGE_KEYS.schedules, schedules);
        } else if (schedules.length > 0) {
          await syncSchedulesToServer();
        }
      }
      if (data.settings) {
        settings = { ...settings, ...data.settings };
        saveJson(STORAGE_KEYS.settings, settings);
        syncSettingsUI();
      }
      renderAll();
    } catch {
      // Ignore when offline
    }
  }

  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; i += 1) {
      outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
  }

  function uint8ArrayEqual(a, b) {
    if (!a || !b || a.byteLength !== b.byteLength) return false;
    const viewA = new Uint8Array(a);
    const viewB = new Uint8Array(b);
    for (let i = 0; i < viewA.length; i += 1) {
      if (viewA[i] !== viewB[i]) return false;
    }
    return true;
  }

  function setPushStatus(text) {
    if (el.pushStatusText) el.pushStatusText.textContent = `Status Push Background: ${text}`;
  }

  async function ensurePushSubscription() {
    if (!swRegistration || !('PushManager' in window)) {
      setPushStatus('Browser tidak mendukung Push API');
      return false;
    }
    if (!('Notification' in window) || Notification.permission !== 'granted') {
      setPushStatus('Belum aktif (klik "Aktifkan Notif" di atas)');
      return false;
    }
    try {
      const keyRes = await fetch('./api/vapid-public-key');
      if (!keyRes.ok) {
        setPushStatus('Server backend tidak terhubung');
        return false;
      }
      const { publicKey } = await keyRes.json();
      const expectedKey = urlBase64ToUint8Array(publicKey);
      let sub = await swRegistration.pushManager.getSubscription();
      if (
        sub &&
        sub.options &&
        sub.options.applicationServerKey &&
        !uint8ArrayEqual(sub.options.applicationServerKey, expectedKey)
      ) {
        await sub.unsubscribe();
        sub = null;
      }
      if (!sub) {
        sub = await swRegistration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: expectedKey
        });
      }
      await fetch('./api/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sub)
      });
      setPushStatus('Aktif ✓ (Notif tetap masuk meski browser ditutup)');
      return true;
    } catch (err) {
      setPushStatus(`Gagal mendaftar push (${err?.message || 'error'})`);
      return false;
    }
  }

  function pad2(num) {
    return String(num).padStart(2, '0');
  }

  function toDateKey(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }

  function formatTimeRange(startTime, durationMin) {
    const [h, m] = startTime.split(':').map(Number);
    const totalEnd = h * 60 + m + Number(durationMin);
    const endH = Math.floor(totalEnd / 60) % 24;
    const endM = totalEnd % 60;
    return `${startTime} - ${pad2(endH)}:${pad2(endM)}`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function parseDateTime(dateKey, timeStr) {
    const [y, mo, d] = dateKey.split('-').map(Number);
    const [h, mi] = timeStr.split(':').map(Number);
    return new Date(y, mo - 1, d, h, mi, 0, 0);
  }

  function getOccurrenceForDate(schedule, dateObj) {
    const dateKey = toDateKey(dateObj);
    if (schedule.type === 'once') {
      if (schedule.specificDate !== dateKey) return null;
    } else if (Number(schedule.dayOfWeek) !== dateObj.getDay()) {
      return null;
    }
    const start = parseDateTime(dateKey, schedule.startTime);
    const end = new Date(start.getTime() + Number(schedule.duration) * 60000);
    return { schedule, start, end, dateKey };
  }

  function getNextOccurrence(schedule, now = new Date()) {
    if (schedule.type === 'once') {
      if (!schedule.specificDate) return null;
      const start = parseDateTime(schedule.specificDate, schedule.startTime);
      const end = new Date(start.getTime() + Number(schedule.duration) * 60000);
      if (end <= now) return null;
      return { schedule, start, end, dateKey: schedule.specificDate };
    }

    const targetDay = Number(schedule.dayOfWeek);
    for (let offset = 0; offset <= 7; offset += 1) {
      const candidate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
      if (candidate.getDay() !== targetDay) continue;
      const dateKey = toDateKey(candidate);
      const start = parseDateTime(dateKey, schedule.startTime);
      const end = new Date(start.getTime() + Number(schedule.duration) * 60000);
      if (end > now) {
        return { schedule, start, end, dateKey };
      }
    }
    return null;
  }

  function formatCountdown(ms) {
    if (ms <= 0) return 'Sedang berlangsung';
    const totalSec = Math.floor(ms / 1000);
    const days = Math.floor(totalSec / 86400);
    const hours = Math.floor((totalSec % 86400) / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;

    if (days > 0) return `${days}h ${hours}j lagi`;
    if (hours > 0) return `${hours}j ${mins}m lagi`;
    return `${mins}m ${pad2(secs)}d lagi`;
  }

  function updateHeaderDate() {
    const now = new Date();
    const formatted = now.toLocaleDateString('id-ID', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    });
    el.todayDateLabel.textContent = formatted;
  }

  function updateNotifButton() {
    if (isNativeAndroid()) {
      const LocalNotifications = getLocalNotificationsPlugin();
      if (LocalNotifications) {
        LocalNotifications.checkPermissions().then((p) => {
          if (p.display === 'granted') {
            el.notifBtn.textContent = 'Alarm Aktif ✓';
            el.notifBtn.className = 'btn btn-sm btn-success';
          } else {
            el.notifBtn.textContent = 'Aktifkan Alarm';
            el.notifBtn.className = 'btn btn-sm btn-warning';
          }
        });
      }
      return;
    }
    if (!('Notification' in window)) {
      el.notifBtn.textContent = 'Notif Tdk Didukung';
      el.notifBtn.disabled = true;
      return;
    }
    if (Notification.permission === 'granted') {
      el.notifBtn.textContent = 'Notif Aktif ✓';
      el.notifBtn.className = 'btn btn-sm btn-success';
    } else if (Notification.permission === 'denied') {
      el.notifBtn.textContent = 'Notif Diblokir';
      el.notifBtn.className = 'btn btn-sm btn-ghost-danger';
    } else {
      el.notifBtn.textContent = 'Aktifkan Notif';
      el.notifBtn.className = 'btn btn-sm btn-warning';
    }
  }

  async function requestNotificationPermission() {
    if (isNativeAndroid()) {
      const LocalNotifications = getLocalNotificationsPlugin();
      if (!LocalNotifications) {
        alert('Plugin alarm Android belum termuat di APK.');
        return;
      }
      const res = await LocalNotifications.requestPermissions();
      updateNotifButton();
      if (res.display === 'granted') {
        await syncNativeAlarms();
        alert('Alarm Android aktif! Jadwal les akan langsung berbunyi tepat waktu.');
      } else {
        alert('Izin notifikasi ditolak. Aktifkan di Pengaturan HP -> Aplikasi -> JadwalLes.');
      }
      return;
    }
    if (!('Notification' in window)) {
      alert('Browser ini tidak mendukung notifikasi web. Gunakan fitur Export Kalender (.ics) di Pengaturan.');
      return;
    }
    const result = await Notification.requestPermission();
    updateNotifButton();
    if (result === 'granted') {
      await ensurePushSubscription();
      showSystemNotification(
        'Notifikasi Aktif!',
        'JadwalLes akan mengingatkan Anda sebelum jam les dimulai.'
      );
    } else if (result === 'denied') {
      alert('Izin notifikasi ditolak. Aktifkan di pengaturan situs browser atau gunakan Export Kalender (.ics).');
    }
  }

  function showSystemNotification(title, body) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const options = {
      body,
      icon: './icon.svg',
      badge: './icon.svg',
      vibrate: [250, 100, 250],
      tag: `jadwalles-${Date.now()}`,
      requireInteraction: true
    };
    if (swRegistration && swRegistration.showNotification) {
      swRegistration.showNotification(title, options).catch(() => {
        new Notification(title, options);
      });
    } else {
      new Notification(title, options);
    }
  }

  function playChimeOnce() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtx) audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended') audioCtx.resume();

      const notes = [523.25, 659.25, 783.99];
      notes.forEach((freq, idx) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        const startAt = audioCtx.currentTime + idx * 0.16;
        gain.gain.setValueAtTime(0.001, startAt);
        gain.gain.exponentialRampToValueAtTime(0.22, startAt + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, startAt + 0.35);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(startAt);
        osc.stop(startAt + 0.36);
      });
    } catch {
      // Ignore audio errors when blocked by autoplay policy
    }
  }

  function startAlarm(title, desc) {
    el.alarmTitle.textContent = title;
    el.alarmDesc.textContent = desc;
    el.alarmBanner.classList.remove('hidden');

    if (navigator.vibrate) {
      navigator.vibrate([300, 150, 300, 150, 300]);
    }

    if (settings.soundEnabled) {
      playChimeOnce();
      if (alarmInterval) clearInterval(alarmInterval);
      alarmInterval = setInterval(playChimeOnce, 2500);
    }
  }

  function stopAlarm() {
    el.alarmBanner.classList.add('hidden');
    if (alarmInterval) {
      clearInterval(alarmInterval);
      alarmInterval = null;
    }
  }

  function checkReminders() {
    const now = new Date();
    const leadMs = Number(settings.leadTimeMinutes) * 60000;

    for (const schedule of schedules) {
      const occ = getNextOccurrence(schedule, now);
      if (!occ) continue;

      const triggerTime = occ.start.getTime() - leadMs;
      const diffFromTrigger = now.getTime() - triggerTime;

      // Trigger if within [0, 2 minutes] after trigger time
      if (diffFromTrigger >= 0 && diffFromTrigger <= 120000) {
        const notifyKey = `${schedule.id}_${occ.dateKey}_${settings.leadTimeMinutes}`;
        if (!notifiedMap[notifyKey]) {
          notifiedMap[notifyKey] = true;
          saveJson(STORAGE_KEYS.notified, notifiedMap);

          const leadLabel =
            Number(settings.leadTimeMinutes) === 0
              ? 'Waktunya les sekarang!'
              : `${settings.leadTimeMinutes} menit lagi les dimulai`;
          const title = `Les: ${schedule.studentName} (${schedule.subject})`;
          const body = `${leadLabel} • ${schedule.startTime}${schedule.location ? ` • ${schedule.location}` : ''}`;

          showSystemNotification(title, body);
          startAlarm(title, body);
        }
      }
    }
  }

  function renderNextClass() {
    const now = new Date();
    const upcoming = schedules
      .map((s) => getNextOccurrence(s, now))
      .filter(Boolean)
      .sort((a, b) => a.start - b.start);

    if (upcoming.length === 0) {
      el.nextCountdown.textContent = '--:--';
      el.nextClassBody.innerHTML = `
        <h2>Belum ada jadwal terdekat</h2>
        <p>Tekan tombol + di bawah untuk menambah jadwal murid.</p>
      `;
      return;
    }

    const next = upcoming[0];
    const diffMs = next.start.getTime() - now.getTime();
    el.nextCountdown.textContent = formatCountdown(diffMs);

    const dayLabel =
      toDateKey(next.start) === toDateKey(now)
        ? 'Hari Ini'
        : next.start.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'short' });

    el.nextClassBody.innerHTML = `
      <h2>${escapeHtml(next.schedule.studentName)} &bull; ${escapeHtml(next.schedule.subject)}</h2>
      <p>${dayLabel}, ${formatTimeRange(next.schedule.startTime, next.schedule.duration)}${
        next.schedule.location ? ` &bull; ${escapeHtml(next.schedule.location)}` : ''
      }</p>
    `;
  }

  function renderScheduleCard(schedule, statusInfo = null) {
    const dayText =
      schedule.type === 'once'
        ? `Tgl ${schedule.specificDate}`
        : `Setiap ${DAY_NAMES[Number(schedule.dayOfWeek)]}`;

    let statusBadge = '';
    if (statusInfo === 'ongoing') {
      statusBadge = '<span class="status-badge status-ongoing">Berlangsung</span>';
    } else if (statusInfo === 'done') {
      statusBadge = '<span class="status-badge status-done">Selesai</span>';
    } else if (statusInfo === 'upcoming') {
      statusBadge = '<span class="status-badge status-upcoming">Akan Datang</span>';
    }

    return `
      <article class="card schedule-card" data-id="${escapeHtml(schedule.id)}">
        <div class="schedule-top">
          <div>
            <div class="schedule-title">${escapeHtml(schedule.studentName)}</div>
            <div class="schedule-subject">${escapeHtml(schedule.subject)}</div>
          </div>
          ${statusBadge}
        </div>
        <div class="schedule-meta">
          <span>📅 ${escapeHtml(dayText)}</span>
          <span>⏰ ${formatTimeRange(schedule.startTime, schedule.duration)}</span>
          ${schedule.location ? `<span>📍 ${escapeHtml(schedule.location)}</span>` : ''}
        </div>
        ${schedule.notes ? `<div class="schedule-notes">${escapeHtml(schedule.notes)}</div>` : ''}
        <div class="schedule-actions">
          <button class="btn btn-sm btn-outline" data-action="ics" data-id="${escapeHtml(schedule.id)}" type="button">Kalender</button>
          <button class="btn btn-sm btn-outline" data-action="edit" data-id="${escapeHtml(schedule.id)}" type="button">Edit</button>
          <button class="btn btn-sm btn-ghost-danger" data-action="delete" data-id="${escapeHtml(schedule.id)}" type="button">Hapus</button>
        </div>
      </article>
    `;
  }

  function renderTodayList() {
    const now = new Date();
    const todayOccurrences = schedules
      .map((s) => getOccurrenceForDate(s, now))
      .filter(Boolean)
      .sort((a, b) => a.start - b.start);

    el.todayCount.textContent = `${todayOccurrences.length} sesi`;

    if (todayOccurrences.length === 0) {
      el.todayList.innerHTML =
        '<div class="empty-state">Tidak ada jadwal les hari ini. Santai sejenak atau tambah jadwal baru!</div>';
      return;
    }

    el.todayList.innerHTML = todayOccurrences
      .map(({ schedule, start, end }) => {
        let status = 'upcoming';
        if (now >= start && now < end) status = 'ongoing';
        else if (now >= end) status = 'done';
        return renderScheduleCard(schedule, status);
      })
      .join('');
  }

  function renderAllList() {
    const query = el.searchInput.value.trim().toLowerCase();
    const dayVal = el.dayFilter.value;

    const filtered = schedules
      .filter((s) => {
        const matchesQuery =
          !query ||
          s.studentName.toLowerCase().includes(query) ||
          s.subject.toLowerCase().includes(query);
        if (!matchesQuery) return false;

        if (dayVal === 'all') return true;
        if (dayVal === 'once') return s.type === 'once';
        return s.type === 'weekly' && String(s.dayOfWeek) === dayVal;
      })
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === 'weekly' ? -1 : 1;
        if (a.type === 'weekly' && Number(a.dayOfWeek) !== Number(b.dayOfWeek)) {
          const dA = (Number(a.dayOfWeek) + 6) % 7;
          const dB = (Number(b.dayOfWeek) + 6) % 7;
          return dA - dB;
        }
        return a.startTime.localeCompare(b.startTime);
      });

    if (filtered.length === 0) {
      el.allList.innerHTML =
        '<div class="empty-state">Belum ada jadwal yang cocok. Klik tombol + untuk menambahkan murid.</div>';
      return;
    }

    el.allList.innerHTML = filtered.map((s) => renderScheduleCard(s)).join('');
  }

  function renderAll() {
    renderNextClass();
    renderTodayList();
    renderAllList();
  }

  // Modal handlers
  function toggleScheduleTypeFields() {
    const isOnce = el.scheduleType.value === 'once';
    el.weeklyDayGroup.classList.toggle('hidden', isOnce);
    el.onceDateGroup.classList.toggle('hidden', !isOnce);
    el.specificDate.required = isOnce;
  }

  function openModal(schedule = null) {
    el.scheduleForm.reset();
    if (schedule) {
      el.modalTitle.textContent = 'Edit Jadwal Les';
      el.editId.value = schedule.id;
      el.studentName.value = schedule.studentName;
      el.subject.value = schedule.subject;
      el.scheduleType.value = schedule.type;
      el.dayOfWeek.value = String(schedule.dayOfWeek ?? 1);
      el.specificDate.value = schedule.specificDate || toDateKey(new Date());
      el.startTime.value = schedule.startTime;
      el.duration.value = schedule.duration;
      el.location.value = schedule.location || '';
      el.notes.value = schedule.notes || '';
    } else {
      el.modalTitle.textContent = 'Tambah Jadwal Les';
      el.editId.value = '';
      el.scheduleType.value = 'weekly';
      el.dayOfWeek.value = String(new Date().getDay());
      el.specificDate.value = toDateKey(new Date());
      el.duration.value = 60;
    }
    toggleScheduleTypeFields();
    el.scheduleModal.classList.remove('hidden');
    el.studentName.focus();
  }

  function closeModal() {
    el.scheduleModal.classList.add('hidden');
  }

  function saveSchedule(e) {
    e.preventDefault();
    const id = el.editId.value || `sch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newItem = {
      id,
      studentName: el.studentName.value.trim(),
      subject: el.subject.value.trim(),
      type: el.scheduleType.value,
      dayOfWeek: Number(el.dayOfWeek.value),
      specificDate: el.specificDate.value,
      startTime: el.startTime.value,
      duration: Number(el.duration.value) || 60,
      location: el.location.value.trim(),
      notes: el.notes.value.trim()
    };

    const idx = schedules.findIndex((s) => s.id === id);
    if (idx >= 0) {
      schedules[idx] = newItem;
    } else {
      schedules.push(newItem);
    }
    saveJson(STORAGE_KEYS.schedules, schedules);
    syncSchedulesToServer();
    syncNativeAlarms();
    closeModal();
    renderAll();
  }

  function handleListAction(e) {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const { action, id } = btn.dataset;
    const item = schedules.find((s) => s.id === id);
    if (!item) return;

    if (action === 'edit') {
      openModal(item);
    } else if (action === 'delete') {
      if (confirm(`Hapus jadwal les ${item.studentName}?`)) {
        schedules = schedules.filter((s) => s.id !== id);
        saveJson(STORAGE_KEYS.schedules, schedules);
        syncSchedulesToServer();
        syncNativeAlarms();
        renderAll();
      }
    } else if (action === 'ics') {
      downloadIcs([item], `jadwal-${item.studentName.toLowerCase().replace(/\s+/g, '-')}.ics`);
    }
  }

  // ICS Calendar Export
  function formatIcsDateLocal(date) {
    return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}T${pad2(date.getHours())}${pad2(date.getMinutes())}00`;
  }

  function escapeIcs(text) {
    return String(text || '')
      .replace(/\\/g, '\\\\')
      .replace(/\n/g, '\\n')
      .replace(/,/g, '\\,')
      .replace(/;/g, '\\;');
  }

  function downloadIcs(items, filename) {
    if (!items.length) {
      alert('Belum ada jadwal untuk diekspor.');
      return;
    }

    const now = new Date();
    const dtStamp = formatIcsDateLocal(now);
    const leadMin = Number(settings.leadTimeMinutes) || 15;

    const events = items
      .map((item) => {
        const occ = getNextOccurrence(item, now) || {
          start: parseDateTime(item.specificDate || toDateKey(now), item.startTime),
          end: new Date(parseDateTime(item.specificDate || toDateKey(now), item.startTime).getTime() + item.duration * 60000)
        };

        const lines = [
          'BEGIN:VEVENT',
          `UID:${item.id}@jadwalles.local`,
          `DTSTAMP:${dtStamp}`,
          `DTSTART:${formatIcsDateLocal(occ.start)}`,
          `DTEND:${formatIcsDateLocal(occ.end)}`,
          `SUMMARY:Les ${escapeIcs(item.studentName)} - ${escapeIcs(item.subject)}`
        ];

        if (item.location) lines.push(`LOCATION:${escapeIcs(item.location)}`);
        if (item.notes) lines.push(`DESCRIPTION:${escapeIcs(item.notes)}`);
        if (item.type === 'weekly') {
          lines.push(`RRULE:FREQ=WEEKLY;BYDAY=${ICS_DAYS[Number(item.dayOfWeek)]}`);
        }

        lines.push(
          'BEGIN:VALARM',
          'ACTION:DISPLAY',
          `DESCRIPTION:Waktunya les ${escapeIcs(item.studentName)}`,
          `TRIGGER:-PT${leadMin}M`,
          'END:VALARM',
          'END:VEVENT'
        );

        return lines.join('\r\n');
      })
      .join('\r\n');

    const icsContent = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//JadwalLes//Tutor Reminder//ID',
      'CALSCALE:GREGORIAN',
      events,
      'END:VCALENDAR'
    ].join('\r\n');

    const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Backup & Restore
  function exportJson() {
    const payload = { version: 1, schedules, settings };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `backup-jadwalles-${toDateKey(new Date())}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function importJson(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        if (!Array.isArray(data.schedules)) throw new Error('Format tidak valid');
        schedules = data.schedules;
        if (data.settings) settings = { ...settings, ...data.settings };
        saveJson(STORAGE_KEYS.schedules, schedules);
        saveJson(STORAGE_KEYS.settings, settings);
        syncSchedulesToServer();
        syncSettingsToServer();
        syncNativeAlarms();
        syncSettingsUI();
        renderAll();
        alert('Data jadwal berhasil dipulihkan!');
      } catch {
        alert('File backup tidak valid.');
      }
      e.target.value = '';
    };
    reader.readAsText(file);
  }

  function syncSettingsUI() {
    el.leadTimeSelect.value = String(settings.leadTimeMinutes);
    el.soundToggle.checked = Boolean(settings.soundEnabled);
    if (el.ntfyTopicInput) el.ntfyTopicInput.value = settings.ntfyTopic || '';
  }

  function initTabs() {
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
      });
    });
  }

  function initServiceWorker() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('./sw.js')
        .then((reg) => {
          swRegistration = reg;
          reg.update().catch(() => {});
          ensurePushSubscription();
        })
        .catch(() => {
          setPushStatus('Service Worker gagal dimuat');
        });
    } else {
      setPushStatus('Browser tidak mendukung Service Worker');
    }

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      el.installBtn.classList.remove('hidden');
    });

    el.installBtn.addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      el.installBtn.classList.add('hidden');
    });
  }

  function init() {
    updateHeaderDate();
    updateNotifButton();
    syncSettingsUI();
    initTabs();
    if (isNativeAndroid()) {
      const LocalNotifications = getLocalNotificationsPlugin();
      if (LocalNotifications) {
        LocalNotifications.addListener('localNotificationReceived', (notif) => {
          startAlarm(notif.title || 'Waktunya Les!', notif.body || 'Sesi les dimulai.');
        });
        LocalNotifications.addListener('localNotificationActionPerformed', (action) => {
          const notif = action && action.notification ? action.notification : {};
          startAlarm(notif.title || 'Waktunya Les!', notif.body || 'Sesi les dimulai.');
        });
      }
      syncNativeAlarms();
    } else {
      initServiceWorker();
      syncFromServer();
    }
    renderAll();

    // Events
    el.notifBtn.addEventListener('click', requestNotificationPermission);
    el.stopAlarmBtn.addEventListener('click', stopAlarm);
    el.addBtn.addEventListener('click', () => openModal());
    el.closeModalBtn.addEventListener('click', closeModal);
    el.cancelModalBtn.addEventListener('click', closeModal);
    el.modalBackdrop.addEventListener('click', closeModal);
    el.scheduleType.addEventListener('change', toggleScheduleTypeFields);
    el.scheduleForm.addEventListener('submit', saveSchedule);

    el.todayList.addEventListener('click', handleListAction);
    el.allList.addEventListener('click', handleListAction);
    el.searchInput.addEventListener('input', renderAllList);
    el.dayFilter.addEventListener('change', renderAllList);

    el.leadTimeSelect.addEventListener('change', () => {
      settings.leadTimeMinutes = Number(el.leadTimeSelect.value);
      saveJson(STORAGE_KEYS.settings, settings);
      syncSettingsToServer();
      syncNativeAlarms();
    });

    el.soundToggle.addEventListener('change', () => {
      settings.soundEnabled = el.soundToggle.checked;
      saveJson(STORAGE_KEYS.settings, settings);
      syncSettingsToServer();
    });

    el.testNotifBtn.addEventListener('click', async () => {
      if (isNativeAndroid()) {
        const LocalNotifications = getLocalNotificationsPlugin();
        if (LocalNotifications) {
          await LocalNotifications.requestPermissions();
          await LocalNotifications.schedule({
            notifications: [
              {
                id: 999999,
                title: 'Tes Alarm JadwalLes 🔔',
                body: 'Contoh: Les Matematika dengan Budi pukul 16:00.',
                channelId: 'jadwalles-alarm-v2',
                sound: 'alarm.wav',
                schedule: { at: new Date(Date.now() + 2000), allowWhileIdle: true }
              }
            ]
          });
        }
      } else if ('Notification' in window && Notification.permission === 'default') {
        await requestNotificationPermission();
      }
      showSystemNotification(
        'Tes Pengingat JadwalLes',
        'Contoh: Les Matematika dengan Budi pukul 16:00.'
      );
      startAlarm('Tes Alarm Les!', 'Contoh: Budi Santoso • Matematika • 16:00');
    });

    el.testPushBtn.addEventListener('click', async () => {
      if (isNativeAndroid()) {
        const LocalNotifications = getLocalNotificationsPlugin();
        if (!LocalNotifications) {
          alert('Plugin alarm Android belum termuat di APK.');
          return;
        }
        await LocalNotifications.requestPermissions();
        await syncNativeAlarms();
        await LocalNotifications.schedule({
          notifications: [
            {
              id: 999998,
              title: 'Tes Alarm Android JadwalLes 🔔',
              body: 'Alarm Android aktif dan siap berbunyi saat jadwal tiba!',
              channelId: 'jadwalles-alarm-v2',
              sound: 'alarm.wav',
              schedule: { at: new Date(Date.now() + 2000), allowWhileIdle: true }
            }
          ]
        });
        alert('Tes alarm dijadwalkan (akan muncul dalam 2 detik).');
        return;
      }
      if ('Notification' in window && Notification.permission !== 'granted') {
        await requestNotificationPermission();
      }
      const subscribed = await ensurePushSubscription();
      if (!subscribed) {
        alert('Aktifkan izin notifikasi terlebih dahulu.');
        return;
      }
      try {
        const sub = swRegistration ? await swRegistration.pushManager.getSubscription() : null;
        const res = await fetch('./api/test-push', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ subscription: sub })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Gagal mengirim push');
        alert(`Push terkirim ke ${data.sent} perangkat!`);
      } catch (err) {
        alert(err.message);
      }
    });

    if (el.ntfyTopicInput) {
      el.ntfyTopicInput.addEventListener('change', () => {
        settings.ntfyTopic = el.ntfyTopicInput.value.trim();
        saveJson(STORAGE_KEYS.settings, settings);
        syncSettingsToServer();
      });
    }

    if (el.testNtfyBtn) {
      el.testNtfyBtn.addEventListener('click', async () => {
        const topic = (el.ntfyTopicInput ? el.ntfyTopicInput.value : settings.ntfyTopic || '').trim();
        if (!topic) {
          alert('Masukkan nama Topic ntfy terlebih dahulu (contoh: jadwalles-evelin-2026).');
          return;
        }
        settings.ntfyTopic = topic;
        saveJson(STORAGE_KEYS.settings, settings);
        await syncSettingsToServer();
        try {
          const res = await fetch('./api/test-ntfy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ntfyTopic: topic })
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Gagal mengirim ke ntfy');
          alert(`Berhasil! Cek notifikasi di aplikasi ntfy HP Anda (topic: ${data.topic}).`);
        } catch (err) {
          alert(err.message);
        }
      });
    }

    el.exportAllIcsBtn.addEventListener('click', () => {
      downloadIcs(schedules, 'semua-jadwal-les.ics');
    });
    el.exportJsonBtn.addEventListener('click', exportJson);
    el.importJsonInput.addEventListener('change', importJson);

    // Periodic updates
    setInterval(renderNextClass, 1000);
    setInterval(() => {
      updateHeaderDate();
      renderTodayList();
      checkReminders();
    }, 10000);
  }

  init();
})();
