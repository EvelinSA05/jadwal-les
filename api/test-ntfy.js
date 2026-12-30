const { loadStore, readJsonBody, sendNtfy } = require('./_store');

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const body = await readJsonBody(req);
    const store = await loadStore();
    const topic = String(
      (body && body.ntfyTopic) || (store.settings && store.settings.ntfyTopic) || process.env.NTFY_TOPIC || ''
    ).trim();

    if (!topic) {
      return res.status(400).json({ error: 'Isi nama Topic ntfy terlebih dahulu.' });
    }

    await sendNtfy(topic, {
      title: 'Tes Alarm JadwalLes',
      body: 'Berhasil! Pengingat jadwal les akan masuk ke HP Anda lewat ntfy.',
      priority: 'urgent',
      tags: 'alarm_clock,white_check_mark'
    });

    return res.status(200).json({ ok: true, topic });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
