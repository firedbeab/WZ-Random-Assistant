const { storageKey } = require('./runtime');

const latestActiveCache = new Map();

function readStorageNumber(key) {
  try {
    if (typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function') {
      const value = Number(wx.getStorageSync(key));
      return Number.isFinite(value) && value > 0 ? value : 0;
    }
  } catch (_) {}
  return 0;
}

function writeStorageNumber(key, value) {
  try {
    if (typeof wx !== 'undefined' && typeof wx.setStorageSync === 'function') {
      wx.setStorageSync(key, value);
    }
  } catch (_) {}
}

function syncLatestActivePollAt(timestamp) {
  const key = storageKey('latest_active_poll_at');
  const next = typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp > 0 ? timestamp : 0;
  latestActiveCache.set(key, next);
  writeStorageNumber(key, next);
  return next;
}

function getLatestActivePollAt() {
  const key = storageKey('latest_active_poll_at');
  if (latestActiveCache.has(key)) return latestActiveCache.get(key);
  const stored = readStorageNumber(key);
  latestActiveCache.set(key, stored);
  return stored;
}

function getSeenPollAt() {
  return readStorageNumber(storageKey('seen_poll_at'));
}

function hasUnseenPoll() {
  const latest = getLatestActivePollAt();
  if (!latest) return false;
  return latest > getSeenPollAt();
}

function markPollsSeen(timestamp) {
  const latest = getLatestActivePollAt();
  const seen = getSeenPollAt();
  const candidate = typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp > 0 ? timestamp : 0;
  const target = Math.max(seen, latest, candidate);
  if (target > seen) {
    writeStorageNumber(storageKey('seen_poll_at'), target);
  }
  return target;
}

module.exports = {
  syncLatestActivePollAt,
  getLatestActivePollAt,
  getSeenPollAt,
  hasUnseenPoll,
  markPollsSeen
};
