const express = require('express');
const fs = require('fs');
const path = require('path');
const webpush = require('web-push');

const app = express();
const PORT = process.env.PORT || 8765;
const DATA_DIR = path.join(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

const PUBLIC_FILES = new Set([
  '/',
  '/index.html',
  '/styles.css',
  '/app.js',
  '/manifest.json',
  '/sw.js',
  '/icon.svg'
]);

function ensureStore() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(STORE_PATH)) {
    const vapidKeys = webpush.generateVAPIDKeys();
    const initial = {
      vapidKeys,
      schedules: [],
      settings: { leadTimeMinutes: 15, soundEnabled: true },
      subscriptions: [],
      notified: {}
    };
    fs.writeFileSync(STORE_PATH, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
  if (!parsed.vapidKeys || !parsed.vapidKeys.publicKey || !parsed.vapidKeys.privateKey) {
    parsed.vapidKeys = webpush.generateVAPIDKeys();
    fs.writeFileSync(STORE_PATH, JSON.stringify(parsed, null, 2), 'utf8');
  }
  return parsed;
}

let store = ensureStore();

function saveStore() {
  fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), 'utf8');
}

const publicKey = process.env.VAPID_PUBLIC_KEY || store.vapidKeys.publicKey;
const privateKey = process.env.VAPID_PRIVATE_KEY || store.vapidKeys.privateKey;
const vapidSubject = process.env.VAPID_SUBJECT || 'mailto:tutor@jadwalles.local';

webpush.setVapidDetails(vapidSubject, publicKey, privateKey);

app.use(express.json({ limit: '1mb' }));

// Serve only whitelisted frontend files
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  if (!PUBLIC_FILES.has(req.path)) {
    return res.status(404).send('Not found');
  }
  const fileName = req.path === '/' ? 'index.html' : req.path.slice(1);
  return res.sendFile(path.join(__dirname, fileName));
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, subscriptions: store.subscriptions.length, schedules: store.schedules.length });
});

app.get('/api/vapid-public-key', (_req, res) => {
  res.json({ publicKey });
});

app.get('/api/state', (_req, res) => {
  res.json({
    schedules: store.schedules,
    settings: store.settings,
    subscriptionCount: store.subscriptions.length
  });
});

app.put('/api/schedules', (req, res) => {
  const { schedules } = req.body || {};
  if (!Array.isArray(schedules)) {
    return res.status(400).json({ error: 'schedules harus berupa array' });
  }
  store.schedules = schedules;
  saveStore();
  return res.json({ ok: true, count: store.schedules.length });
});

app.put('/api/settings', (req, res) => {
  const { settings } = req.body || {};
  if (!settings || typeof settings !== 'object') {
    return res.status(400).json({ error: 'settings tidak valid' });
  }
  store.settings = {
    leadTimeMinutes: Number(settings.leadTimeMinutes ?? 15),
    soundEnabled: Boolean(settings.soundEnabled ?? true)
  };
  saveStore();
  return res.json({ ok: true, settings: store.settings });
});

app.post('/api/subscribe', (req, res) => {
  const sub = req.body;
  if (!sub || !sub.endpoint) {
    return res.status(400).json({ error: 'Subscription tidak valid' });
  }
  const exists = store.subscriptions.some((s) => s.endpoint === sub.endpoint);
  if (!exists) {
    store.subscriptions.push(sub);
    saveStore();
  }
  return res.json({ ok: true, subscriptionCount: store.subscriptions.length });
});

app.post('/api/unsubscribe', (req, res) => {
  const { endpoint } = req.body || {};
  if (!endpoint) {
    return res.status(400).json({ error: 'endpoint diperlukan' });
  }
  store.subscriptions = store.subscriptions.filter((s) => s.endpoint !== endpoint);
  saveStore();
  return res.json({ ok: true, subscriptionCount: store.subscriptions.length });
});

async function broadcastPush(payloadObj) {
  if (!store.subscriptions.length) return { sent: 0, removed: 0 };
  const payload = JSON.stringify(payloadObj);
  const expiredEndpoints = new Set();
  let sent = 0;

  await Promise.all(
    store.subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification(sub, payload);
        sent += 1;
      } catch (err) {
        if (err && (err.statusCode === 404 || err.statusCode === 410)) {
          expiredEndpoints.add(sub.endpoint);
        } else {
          console.error('Push error:', err?.statusCode || err?.message || err);
        }
      }
    })
  );

  if (expiredEndpoints.size > 0) {
    store.subscriptions = store.subscriptions.filter((s) => !expiredEndpoints.has(s.endpoint));
    saveStore();
  }
  return { sent, removed: expiredEndpoints.size };
}

app.post('/api/test-push', async (_req, res) => {
  if (!store.subscriptions.length) {
    return res.status(400).json({
      error: 'Belum ada perangkat yang terdaftar. Klik "Aktifkan Notif" terlebih dahulu.'
    });
  }
  const result = await broadcastPush({
    title: 'Tes Push JadwalLes 🔔',
    body: 'Notifikasi ini dikirim langsung dari server meski browser ditutup!',
    tag: `test-${Date.now()}`,
    url: './'
  });
  return res.json({ ok: true, ...result });
});

// Scheduler helpers
function pad2(n) {
  return String(n).padStart(2, '0');
}

function toDateKey(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function parseDateTime(dateKey, timeStr) {
  const [y, mo, d] = dateKey.split('-').map(Number);
  const [h, mi] = timeStr.split(':').map(Number);
  return new Date(y, mo - 1, d, h, mi, 0, 0);
}

function getNextOccurrence(schedule, now) {
  if (schedule.type === 'once') {
    if (!schedule.specificDate) return null;
    const start = parseDateTime(schedule.specificDate, schedule.startTime);
    const end = new Date(start.getTime() + Number(schedule.duration || 60) * 60000);
    if (end <= now) return null;
    return { schedule, start, end, dateKey: schedule.specificDate };
  }

  const targetDay = Number(schedule.dayOfWeek);
  for (let offset = 0; offset <= 7; offset += 1) {
    const candidate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    if (candidate.getDay() !== targetDay) continue;
    const dateKey = toDateKey(candidate);
    const start = parseDateTime(dateKey, schedule.startTime);
    const end = new Date(start.getTime() + Number(schedule.duration || 60) * 60000);
    if (end > now) {
      return { schedule, start, end, dateKey };
    }
  }
  return null;
}

async function checkAndSendScheduledPushes() {
  const now = new Date();
  const leadMinutes = Number(store.settings?.leadTimeMinutes ?? 15);
  const leadMs = leadMinutes * 60000;
  let changed = false;

  for (const schedule of store.schedules) {
    const occ = getNextOccurrence(schedule, now);
    if (!occ) continue;

    const triggerTime = occ.start.getTime() - leadMs;
    const diff = now.getTime() - triggerTime;

    if (diff >= 0 && diff <= 120000) {
      const key = `${schedule.id}_${occ.dateKey}_${leadMinutes}`;
      if (!store.notified[key]) {
        store.notified[key] = Date.now();
        changed = true;

        const leadLabel =
          leadMinutes === 0
            ? 'Waktunya les sekarang!'
            : `${leadMinutes} menit lagi les dimulai`;
        const title = `Les: ${schedule.studentName} (${schedule.subject})`;
        const body = `${leadLabel} • ${schedule.startTime}${schedule.location ? ` • ${schedule.location}` : ''}`;

        await broadcastPush({
          title,
          body,
          tag: key,
          url: './'
        });
      }
    }
  }

  if (changed) {
    // Prune notified entries older than 14 days
    const cutoff = Date.now() - 14 * 86400000;
    for (const [k, ts] of Object.entries(store.notified)) {
      if (ts < cutoff) delete store.notified[k];
    }
    saveStore();
  }
}

setInterval(() => {
  checkAndSendScheduledPushes().catch((err) => {
    console.error('Scheduler error:', err);
  });
}, 15000);

app.listen(PORT, '0.0.0.0', () => {
  console.log(`JadwalLes server running on http://localhost:${PORT}`);
});
