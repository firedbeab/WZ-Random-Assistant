const { storageKey } = require('./runtime');

const latestActiveCache = new Map();
const unreadReplyCache = new Map();
const pendingFeedbackCache = new Map();
const pendingScheduleCache = new Map();
const latestCodeCache = new Map();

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

function syncUnreadFeedbackReplyCount(count) {
  const key = storageKey('unread_feedback_reply_count');
  const num = Number(count);
  const next = Number.isInteger(num) && num > 0 ? num : 0;
  unreadReplyCache.set(key, next);
  writeStorageNumber(key, next);
  return next;
}

function getUnreadFeedbackReplyCount() {
  const key = storageKey('unread_feedback_reply_count');
  if (unreadReplyCache.has(key)) return unreadReplyCache.get(key);
  const stored = Math.floor(readStorageNumber(key));
  unreadReplyCache.set(key, stored);
  return stored;
}

function hasUnreadFeedbackReply() {
  return getUnreadFeedbackReplyCount() > 0;
}

function decrementUnreadFeedbackReplyCount() {
  return syncUnreadFeedbackReplyCount(Math.max(0, getUnreadFeedbackReplyCount() - 1));
}

function hasUserNotice() {
  return hasUnreadFeedbackReply() || hasUnseenPoll();
}

function getUserNoticeLabel() {
  if (hasUnreadFeedbackReply()) return '新回复';
  if (hasUnseenPoll()) return '新投票';
  return '';
}

function syncAdminPendingFeedback(flag) {
  const key = storageKey('admin_pending_feedback');
  const next = flag ? 1 : 0;
  pendingFeedbackCache.set(key, next);
  writeStorageNumber(key, next);
  return Boolean(next);
}

function hasAdminPendingFeedback() {
  const key = storageKey('admin_pending_feedback');
  if (pendingFeedbackCache.has(key)) return pendingFeedbackCache.get(key) > 0;
  const stored = readStorageNumber(key) > 0 ? 1 : 0;
  pendingFeedbackCache.set(key, stored);
  return stored > 0;
}

function syncAdminPendingSchedule(flag) {
  const key = storageKey('admin_pending_schedule');
  const next = flag ? 1 : 0;
  pendingScheduleCache.set(key, next);
  writeStorageNumber(key, next);
  return Boolean(next);
}

function hasAdminPendingSchedule() {
  const key = storageKey('admin_pending_schedule');
  if (pendingScheduleCache.has(key)) return pendingScheduleCache.get(key) > 0;
  const stored = readStorageNumber(key) > 0 ? 1 : 0;
  pendingScheduleCache.set(key, stored);
  return stored > 0;
}

function syncLatestWeeklyCodeAt(timestamp) {
  const key = storageKey('latest_weekly_code_at');
  const next = typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp > 0 ? timestamp : 0;
  latestCodeCache.set(key, next);
  writeStorageNumber(key, next);
  return next;
}

function getLatestWeeklyCodeAt() {
  const key = storageKey('latest_weekly_code_at');
  if (latestCodeCache.has(key)) return latestCodeCache.get(key);
  const stored = readStorageNumber(key);
  latestCodeCache.set(key, stored);
  return stored;
}

function getSeenWeeklyCodeAt() {
  return readStorageNumber(storageKey('seen_weekly_code_at'));
}

function hasUnseenWeeklyCode() {
  const latest = getLatestWeeklyCodeAt();
  if (!latest) return false;
  return latest > getSeenWeeklyCodeAt();
}

function markWeeklyCodesSeen(timestamp) {
  const latest = getLatestWeeklyCodeAt();
  const seen = getSeenWeeklyCodeAt();
  const candidate = typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp > 0 ? timestamp : 0;
  const target = Math.max(seen, latest, candidate);
  if (target > seen) {
    writeStorageNumber(storageKey('seen_weekly_code_at'), target);
  }
  return target;
}

function hasAdminNotice(role) {
  if (role !== 'admin' && role !== 'superadmin') return false;
  if (hasAdminPendingSchedule() || hasUnseenWeeklyCode()) return true;
  return role === 'superadmin' && hasAdminPendingFeedback();
}

module.exports = {
  syncLatestActivePollAt,
  getLatestActivePollAt,
  getSeenPollAt,
  hasUnseenPoll,
  markPollsSeen,
  syncUnreadFeedbackReplyCount,
  getUnreadFeedbackReplyCount,
  hasUnreadFeedbackReply,
  decrementUnreadFeedbackReplyCount,
  hasUserNotice,
  getUserNoticeLabel,
  syncAdminPendingFeedback,
  hasAdminPendingFeedback,
  syncAdminPendingSchedule,
  hasAdminPendingSchedule,
  syncLatestWeeklyCodeAt,
  getLatestWeeklyCodeAt,
  getSeenWeeklyCodeAt,
  hasUnseenWeeklyCode,
  markWeeklyCodesSeen,
  hasAdminNotice
};
