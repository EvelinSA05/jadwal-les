const { broadcastPush, loadStore } = require('./_store');

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const store = await loadStore();
    if (!store.subscriptions.length) {
      return res.status(400).json({
        error: 'Belum ada perangkat yang terdaftar. Klik "Aktifkan Notif" terlebih dahulu.'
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
