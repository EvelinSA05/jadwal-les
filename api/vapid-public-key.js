const { configureWebPush, loadStore } = require('./_store');

module.exports = async (_req, res) => {
  try {
    const store = await loadStore();
    const { publicKey } = configureWebPush(store);
    res.status(200).json({ publicKey });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
