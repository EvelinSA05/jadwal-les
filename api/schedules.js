const { loadStore, readJsonBody, saveStore } = require('./_store');

module.exports = async (req, res) => {
  if (req.method !== 'PUT' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const body = await readJsonBody(req);
    if (!Array.isArray(body.schedules)) {
      return res.status(400).json({ error: 'schedules harus berupa array' });
    }
    const store = await loadStore();
    store.schedules = body.schedules;
    await saveStore(store);
    return res.status(200).json({ ok: true, count: store.schedules.length });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
