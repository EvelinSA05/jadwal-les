const { loadStore, readJsonBody, saveStore } = require('./_store');

module.exports = async (req, res) => {
  if (req.method !== 'PUT' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const body = await readJsonBody(req);
    const settings = body.settings;
    if (!settings || typeof settings !== 'object') {
      return res.status(400).json({ error: 'settings tidak valid' });
    }
    const store = await loadStore();
    store.settings = {
      leadTimeMinutes: Number(settings.leadTimeMinutes ?? 15),
      soundEnabled: Boolean(settings.soundEnabled ?? true),
      ntfyTopic: String(settings.ntfyTopic || '').trim()
    };
    await saveStore(store);
    return res.status(200).json({ ok: true, settings: store.settings });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
