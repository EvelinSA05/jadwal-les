const { getRedisConfig, loadStore } = require('./_store');

module.exports = async (_req, res) => {
  try {
    const store = await loadStore();
    res.status(200).json({
      ok: true,
      storage: getRedisConfig() ? 'redis' : 'memory',
      subscriptions: store.subscriptions.length,
      schedules: store.schedules.length
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
};
