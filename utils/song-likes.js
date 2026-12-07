const { cloudCall, storageKey } = require('./runtime');
const DEBOUNCE_MS = 350;
const entries = new Map();

async function api(action, data = {}) {
  const response = await cloudCall({ name: 'manageSongLikes', data: { ...data, action } });
  const r = response && response.result;
  if (!r || !r.success) {
    const e = Error(r && r.message || '点赞服务暂不可用，请稍后重试');
    e.code = r && r.code;
    throw e;
  }
  return r.data;
}

function state(id) {
  const key = storageKey('likes_' + id);
  if (!entries.has(key)) {
    entries.set(key, {
      value: null,
      promise: null,
      listeners: new Set(),
      error: '',
      pending: new Set(),
      timers: new Map(),
      inFlight: new Set(),
      queued: new Set(),
      waiters: new Map(),
      server: new Map(),
      at: 0
    });
  }
  return entries.get(key);
}

function emit(s) {
  for (const fn of s.listeners) fn(s);
}

function subscribe(id, fn) {
  const s = state(id);
  s.listeners.add(fn);
  fn(s);
  return () => s.listeners.delete(fn);
}

function settleWaiters(s, itemId, action, arg) {
  const list = s.waiters.get(itemId);
  if (!list || !list.length) return;
  s.waiters.set(itemId, []);
  for (const w of list) {
    try { w[action](arg); } catch (_) {}
  }
}

async function flushLike(scheduleId, itemId) {
  const s = state(scheduleId);
  if (s.inFlight.has(itemId)) {
    s.queued.add(itemId);
    return;
  }
  const item = s.value && s.value.items.find(row => row.id === itemId);
  const base = s.server.get(itemId);
  if (!item || !base) {
    settleWaiters(s, itemId, 'resolve', { skipped: true });
    return;
  }
  if (item.liked === base.liked) {
    s.server.delete(itemId);
    settleWaiters(s, itemId, 'resolve', { unchanged: true });
    return;
  }

  s.inFlight.add(itemId);
  const targetLiked = item.liked;
  try {
    const value = await api('setLike', { scheduleId, itemId, liked: targetLiked, version: base.version });
    s.server.set(itemId, { liked: value.liked, count: value.count, version: value.version });
    s.at = Date.now();
    if (!s.timers.has(itemId) && !s.queued.has(itemId)) {
      Object.assign(item, value);
      s.server.delete(itemId);
      emit(s);
      settleWaiters(s, itemId, 'resolve', value);
    }
  } catch (e) {
    if (!s.timers.has(itemId) && !s.queued.has(itemId)) {
      Object.assign(item, base);
      s.server.delete(itemId);
      emit(s);
      settleWaiters(s, itemId, 'reject', e);
    }
  } finally {
    s.inFlight.delete(itemId);
    if (s.queued.delete(itemId)) {
      flushLike(scheduleId, itemId);
    }
  }
}

async function load(id, force = false) {
  const s = state(id);
  if (s.promise) return s.promise;
  if (!force && s.value && Date.now() - s.at < 15000) return s.value;
  s.promise = api('getSchedule', { scheduleId: id }).then(value => {
    const busy = s.timers.size > 0 || s.inFlight.size > 0 || s.queued.size > 0;
    if (!busy) {
      s.value = value;
      s.at = Date.now();
      s.error = '';
    }
    emit(s);
    return s.value;
  }).catch(e => {
    s.error = e.message;
    if (e.code === 'NOT_AVAILABLE') s.value = null;
    emit(s);
    throw e;
  }).finally(() => {
    s.promise = null;
  });
  return s.promise;
}

async function setLike(scheduleId, itemId) {
  const s = state(scheduleId);
  if (s.promise) await s.promise;
  const item = s.value && s.value.items.find(row => row.id === itemId);
  if (!item || !item.interactive || s.error) throw Error('请刷新歌单后再试');

  if (!s.server.has(itemId)) {
    s.server.set(itemId, { liked: item.liked, count: item.count, version: item.version });
  }

  const desired = !item.liked;
  Object.assign(item, { liked: desired, count: Math.max(0, item.count + (desired ? 1 : -1)) });
  emit(s);

  const prevTimer = s.timers.get(itemId);
  if (prevTimer) {
    if (typeof clearTimeout === 'function') clearTimeout(prevTimer);
    s.timers.delete(itemId);
  }
  // 取消之前等待本次提交完成的旧回调（不报错、不锁状态）。
  settleWaiters(s, itemId, 'resolve', { superseded: true });

  return new Promise((resolve, reject) => {
    const list = s.waiters.get(itemId) || [];
    list.push({ resolve, reject });
    s.waiters.set(itemId, list);
    const delay = typeof setTimeout === 'function' ? DEBOUNCE_MS : 0;
    if (typeof setTimeout === 'function') {
      const timer = setTimeout(() => {
        s.timers.delete(itemId);
        flushLike(scheduleId, itemId);
      }, delay);
      s.timers.set(itemId, timer);
    } else {
      flushLike(scheduleId, itemId);
    }
  });
}

module.exports = { api, subscribe, load, setLike };
