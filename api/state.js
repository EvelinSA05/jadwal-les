const { loadStore } = require('./_store');

module.exports = async (_req, res) => {
  try {
    const store = await loadStore();
    res.status(200).json({
      schedules: store.schedules || [],
      settings: store.settings || { leadTimeMinutes: 15, soundEnabled: true },
      subscriptionCount: (store.subscriptions || []).length
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
