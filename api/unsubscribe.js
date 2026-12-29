const { loadStore, readJsonBody, saveStore } = require('./_store');

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const body = await readJsonBody(req);
    if (!body.endpoint) {
      return res.status(400).json({ error: 'endpoint diperlukan' });
    }
    const store = await loadStore();
    store.subscriptions = store.subscriptions.filter((s) => s.endpoint !== body.endpoint);
    await saveStore(store);
    return res.status(200).json({ ok: true, subscriptionCount: store.subscriptions.length });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
