// 全站分页栏横向手势统一：保留左缘系统返回，纵向滚动自动让出，单指水平有效滑动才切页。
function createTabSwipe(options = {}) {
  const {
    stateKey = '_tabTouch',
    canStart,
    onSwipe,
    edgeGuard = 24,
    minDx = 60,
    angleRatio = 1.65,
    maxDuration = 650,
    verticalCancelDy = 14
  } = options;

  function cancel() {
    this[stateKey] = null;
  }

  function start(e) {
    this[stateKey] = null;
    if (typeof canStart === 'function' && !canStart.call(this, e)) return;
    const touch = e && e.touches && e.touches.length === 1 && e.touches[0];
    if (!touch || !Number.isFinite(touch.clientX) || !Number.isFinite(touch.clientY) || touch.clientX < edgeGuard) return;
    this[stateKey] = { x: touch.clientX, y: touch.clientY, time: e.timeStamp };
  }

  function move(e) {
    const begin = this[stateKey];
    if (!begin) return;
    const touch = e && e.touches && e.touches.length === 1 && e.touches[0];
    if (!touch || !Number.isFinite(touch.clientX) || !Number.isFinite(touch.clientY)) {
      this[stateKey] = null;
      return;
    }
    const dx = Math.abs(touch.clientX - begin.x);
    const dy = Math.abs(touch.clientY - begin.y);
    if (dy > verticalCancelDy && dy >= dx) {
      this[stateKey] = null;
    }
  }

  function end(e) {
    const begin = this[stateKey];
    this[stateKey] = null;
    const touch = e && e.changedTouches && e.changedTouches.length === 1 && e.changedTouches[0];
    if (!begin || !touch || !Number.isFinite(touch.clientX) || !Number.isFinite(touch.clientY)) return;
    const dx = touch.clientX - begin.x;
    const dy = touch.clientY - begin.y;
    const duration = e.timeStamp - begin.time;
    if (!Number.isFinite(duration) || duration < 0 || duration > maxDuration) return;
    if (Math.abs(dx) < minDx || Math.abs(dx) < Math.abs(dy) * angleRatio) return;
    return onSwipe.call(this, dx < 0 ? 1 : -1, e);
  }

  return { start, move, end, cancel };
}

module.exports = { createTabSwipe };
