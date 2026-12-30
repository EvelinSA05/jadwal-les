const webpush = require('web-push');

const STORE_KEY = 'jadwalles:store:v1';
let memoryStore = null;

function getRedisConfig() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  return { url: url.replace(/\/$/, ''), token };
}

function createInitialStore() {
  return {
    vapidKeys: webpush.generateVAPIDKeys(),
    schedules: [],
    settings: { leadTimeMinutes: 15, soundEnabled: true },
    subscriptions: [],
    notified: {}
  };
}

async function redisCommand(cmdArray) {
  const cfg = getRedisConfig();
  if (!cfg) return null;
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(cmdArray)
  });
  if (!res.ok) {
    throw new Error(`Redis error ${res.status}`);
  }
  const data = await res.json();
  return data.result;
}

async function loadStore() {
  const cfg = getRedisConfig();
  if (!cfg) {
    if (!memoryStore) memoryStore = createInitialStore();
    return memoryStore;
  }

  const raw = await redisCommand(['GET', STORE_KEY]);
  if (!raw) {
    const initial = createInitialStore();
    await saveStore(initial);
    return initial;
  }
  const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!parsed.vapidKeys || !parsed.vapidKeys.publicKey || !parsed.vapidKeys.privateKey) {
    parsed.vapidKeys = webpush.generateVAPIDKeys();
    await saveStore(parsed);
  }
  return parsed;
}

async function saveStore(store) {
  const cfg = getRedisConfig();
  if (!cfg) {
    memoryStore = store;
    return;
  }
  await redisCommand(['SET', STORE_KEY, JSON.stringify(store)]);
}

function configureWebPush(store) {
  const publicKey = process.env.VAPID_PUBLIC_KEY || store.vapidKeys.publicKey;
  const privateKey = process.env.VAPID_PRIVATE_KEY || store.vapidKeys.privateKey;
  const subject = process.env.VAPID_SUBJECT || 'mailto:tutor@jadwalles.local';
  webpush.setVapidDetails(subject, publicKey, privateKey);
  return { publicKey, privateKey };
}

async function broadcastPush(store, payloadObj) {
  const subs = store.subscriptions || [];
  if (!subs.length) return { sent: 0, removed: 0 };

  configureWebPush(store);
  const payload = JSON.stringify(payloadObj);
  const expiredEndpoints = new Set();
  let sent = 0;

  await Promise.all(
    subs.map(async (sub) => {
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
    store.subscriptions = subs.filter((s) => !expiredEndpoints.has(s.endpoint));
    await saveStore(store);
  }

  return { sent, removed: expiredEndpoints.size };
}

async function sendNtfy(topic, { title, body, priority = 'high', tags = 'alarm_clock' }) {
  const cleanTopic = String(topic || '').trim();
  if (!cleanTopic) return { sent: false, reason: 'empty-topic' };
  const safeTitle = String(title || 'JadwalLes').replace(/[^\x20-\x7E]/g, '').trim() || 'JadwalLes';
  const res = await fetch(`https://ntfy.sh/${encodeURIComponent(cleanTopic)}`, {
    method: 'POST',
    headers: {
      Title: safeTitle,
      Priority: priority,
      Tags: tags
    },
    body: String(body || '')
  });
  if (!res.ok) {
    throw new Error(`ntfy error ${res.status}`);
  }
  return { sent: true, topic: cleanTopic };
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

module.exports = {
  getRedisConfig,
  loadStore,
  saveStore,
  configureWebPush,
  broadcastPush,
  sendNtfy,
  readJsonBody
};
