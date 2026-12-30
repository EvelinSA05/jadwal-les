const { broadcastPush, loadStore, saveStore, sendNtfy } = require('./_store');

function resolveTimeZone() {
  const candidate = process.env.APP_TIMEZONE || (process.env.TZ && !process.env.TZ.startsWith(':') && process.env.TZ !== 'UTC' ? process.env.TZ : 'Asia/Jakarta');
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return 'Asia/Jakarta';
  }
}

const TZ_NAME = resolveTimeZone();
const DAY_MAP = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function getZonedParts(date, timeZone) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  const hour = parts.hour === '24' ? '00' : parts.hour;
  return {
    dateKey: `${parts.year}-${parts.month}-${parts.day}`,
    dayOfWeek: DAY_MAP[parts.weekday],
    minutesOfDay: Number(hour) * 60 + Number(parts.minute)
  };
}

function addDaysToDateKey(dateKey, offsetDays) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
  const pad = (n) => String(n).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

function toMinutes(timeStr) {
  const [h, m] = timeStr.split(':').map(Number);
  return h * 60 + m;
}

module.exports = async (_req, res) => {
  try {
    const store = await loadStore();
    const now = new Date();
    const zoned = getZonedParts(now, TZ_NAME);
    const leadMinutes = Number(store.settings?.leadTimeMinutes ?? 15);
    const notified = store.notified || {};
    let changed = false;
    let pushed = 0;

    // Check today and tomorrow (in case reminder lead time crosses midnight)
    for (const offset of [0, 1]) {
      const targetDateKey = addDaysToDateKey(zoned.dateKey, offset);
      const targetDay = (zoned.dayOfWeek + offset) % 7;

      for (const schedule of store.schedules || []) {
        const matches =
          schedule.type === 'once'
            ? schedule.specificDate === targetDateKey
            : Number(schedule.dayOfWeek) === targetDay;
        if (!matches) continue;

        const startMin = toMinutes(schedule.startTime);
        const triggerMinFromToday = offset * 1440 + startMin - leadMinutes;
        const diffMin = zoned.minutesOfDay - triggerMinFromToday;

        if (diffMin >= 0 && diffMin <= 2) {
          const key = `${schedule.id}_${targetDateKey}_${leadMinutes}`;
          if (!notified[key]) {
            notified[key] = Date.now();
            changed = true;

            const leadLabel =
              leadMinutes === 0
                ? 'Waktunya les sekarang!'
                : `${leadMinutes} menit lagi les dimulai`;
            const title = `Les: ${schedule.studentName} (${schedule.subject})`;
            const body = `${leadLabel} • ${schedule.startTime}${
              schedule.location ? ` • ${schedule.location}` : ''
            }`;

            const result = await broadcastPush(store, {
              title,
              body,
              tag: key,
              url: './'
            });
            pushed += result.sent;

            const ntfyTopic = (store.settings && store.settings.ntfyTopic) || process.env.NTFY_TOPIC;
            if (ntfyTopic) {
              try {
                await sendNtfy(ntfyTopic, {
                  title,
                  body,
                  priority: 'urgent',
                  tags: 'alarm_clock,books'
                });
              } catch (ntfyErr) {
                console.error('ntfy error:', ntfyErr?.message || ntfyErr);
              }
            }
          }
        }
      }
    }

    if (changed) {
      const cutoff = Date.now() - 14 * 86400000;
      for (const [k, ts] of Object.entries(notified)) {
        if (ts < cutoff) delete notified[k];
      }
      store.notified = notified;
      await saveStore(store);
    }

    return res.status(200).json({
      ok: true,
      dateKey: zoned.dateKey,
      pushed
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
