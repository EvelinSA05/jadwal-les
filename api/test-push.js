const { broadcastPush, loadStore, readJsonBody, saveStore } = require('./_store');

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const body = await readJsonBody(req);
    const store = await loadStore();

    if (body && body.subscription && body.subscription.endpoint) {
      const exists = store.subscriptions.some((s) => s.endpoint === body.subscription.endpoint);
      if (!exists) {
        store.subscriptions.push(body.subscription);
        await saveStore(store);
      }
    }

    if (!store.subscriptions.length) {
      return res.status(400).json({
        error: 'Belum ada perangkat yang terdaftar. Pastikan Upstash Redis sudah terhubung di Vercel Storage.'
      });
    }
    const result = await broadcastPush(store, {
      title: 'Tes Push JadwalLes 🔔',
      body: 'Notifikasi ini dikirim langsung dari server meski browser ditutup!',
      tag: `test-${Date.now()}`,
      url: './'
    });
    return res.status(200).json({ ok: true, ...result });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
