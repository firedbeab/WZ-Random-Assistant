const { cloudCall } = require('./runtime');
const { APP_VERSION } = require('./version');

const DEDUP_WINDOW_MS = 60 * 1000;
const SESSION_MAX_REPORTS = 5;
const recentReports = new Map();
let sessionReportCount = 0;

function sanitizeErrorMessage(err) {
  const raw = typeof err === 'string'
    ? err
    : (err && (err.message || err.errMsg || String(err))) || '';
  return String(raw)
    .replace(/\bo[A-Za-z0-9_-]{20,}\b/g, '[id]')
    .replace(/\b1[3-9]\d{9}\b/g, '[phone]')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[email]')
    .replace(/\?[^\s]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

function extractErrorCode(err, fallback = 'CLIENT_ERROR') {
  if (err && typeof err.code === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(err.code)) {
    return err.code.toUpperCase();
  }
  if (err && Number.isInteger(err.errCode)) {
    return `SDK_${err.errCode}`;
  }
  return fallback;
}

function currentRouteFallback() {
  try {
    if (typeof getCurrentPages === 'function') {
      const stack = getCurrentPages();
      const top = stack[stack.length - 1];
      if (top && top.route) return String(top.route).slice(0, 64);
    }
  } catch (_) {}
  return 'app';
}

function resetClientErrorThrottle() {
  recentReports.clear();
  sessionReportCount = 0;
}

function reportClientError({ page, action = 'runtime', code, err } = {}) {
  try {
    if (sessionReportCount >= SESSION_MAX_REPORTS) return Promise.resolve(false);
    const safePage = (typeof page === 'string' && page) ? page.slice(0, 64) : currentRouteFallback();
    const safeAction = (typeof action === 'string' && /^[a-zA-Z0-9._-]{1,48}$/.test(action)) ? action : 'runtime';
    const safeCode = (typeof code === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(code))
      ? code.toUpperCase()
      : extractErrorCode(err);
    const key = `${safePage}:${safeAction}:${safeCode}`;
    const now = Date.now();
    const lastAt = recentReports.get(key) || 0;
    if (now - lastAt < DEDUP_WINDOW_MS) return Promise.resolve(false);

    recentReports.set(key, now);
    sessionReportCount += 1;

    return Promise.resolve(cloudCall({
      name: 'getUserInfo',
      data: {
        action: 'reportClientError',
        page: safePage,
        errorAction: safeAction,
        code: safeCode,
        message: sanitizeErrorMessage(err),
        appVersion: APP_VERSION
      }
    })).then(() => true).catch(() => false);
  } catch (_) {
    return Promise.resolve(false);
  }
}

module.exports = {
  sanitizeErrorMessage,
  extractErrorCode,
  reportClientError,
  resetClientErrorThrottle
};
