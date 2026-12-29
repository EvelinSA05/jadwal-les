const { loadStore, readJsonBody, saveStore } = require('./_store');

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const sub = await readJsonBody(req);
    if (!sub || !sub.endpoint) {
      return res.status(400).json({ error: 'Subscription tidak valid' });
    }
    const store = await loadStore();
    const exists = store.subscriptions.some((s) => s.endpoint === sub.endpoint);
    if (!exists) {
      store.subscriptions.push(sub);
      await saveStore(store);
    }
    return res.status(200).json({ ok: true, subscriptionCount: store.subscriptions.length });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
