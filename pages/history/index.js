const theme = require('../../utils/theme');
const feedback = require('../../utils/admin-feedback');
const { cloudCall, isTestMode, storageKey } = require('../../utils/runtime');
const { buildHistoryYears, flattenHistoryMonths, setCachedArchiveMonths } = require('../../utils/history-archive');
const { createTabSwipe } = require('../../utils/tab-swipe');

const snapshots = new Map();
const cacheKey = () => storageKey('history_archives_v1');

const historySwipe = createTabSwipe({
  stateKey: '_historyTouch',
  canStart() {
    return this.data.years.length > 1;
  },
  onSwipe(dir) {
    return this.switchYearBy(dir, dir > 0 ? 'from-right' : 'from-left');
  }
});

Page(theme.page(feedback.notifications({
  onPageScroll: theme.onHolidayScroll,
  data: {
    years: [],
    activeYearIndex: 0,
    renderedYears: [],
    yearSlideClass: '',
    loading: true,
    error: ''
  },

  buildStage(years, index, slideClass = '') {
    if (!Array.isArray(years) || !years.length) {
      return { activeYearIndex: 0, renderedYears: [], yearSlideClass: '' };
    }
    const clamped = Math.max(0, Math.min(index, years.length - 1));
    const group = years[clamped];
    this._animSeq = (this._animSeq || 0) + 1;
    return {
      activeYearIndex: clamped,
      renderedYears: [{ animKey: `${group.year}-${this._animSeq}`, group }],
      yearSlideClass: slideClass ? `slide-${slideClass}` : ''
    };
  },

  resolveYearIndex(years) {
    if (!Array.isArray(years) || !years.length) return 0;
    const current = this.data.renderedYears && this.data.renderedYears[0] && this.data.renderedYears[0].group;
    if (current) {
      const idx = years.findIndex(item => item.year === current.year);
      if (idx >= 0) return idx;
    }
    return Math.max(0, Math.min(this.data.activeYearIndex || 0, years.length - 1));
  },

  onLoad() {
    this._alive = true;
    this._scope = isTestMode();
    const cached = snapshots.get(cacheKey());
    if (cached) {
      setCachedArchiveMonths(cacheKey(), flattenHistoryMonths(cached));
      this.setData(Object.assign({ years: cached, loading: false }, this.buildStage(cached, 0, '')));
    }
    this.load();
  },

  onShow() {
    const scope = isTestMode();
    if (this._loaded && scope !== this._scope) {
      this._scope = scope;
      const cached = snapshots.get(cacheKey()) || [];
      setCachedArchiveMonths(cacheKey(), flattenHistoryMonths(cached));
      this.setData(Object.assign({ years: cached, loading: !cached.length, error: '' }, this.buildStage(cached, 0, '')));
      this.load();
    }
  },

  onUnload() {
    this._alive = false;
  },

  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },

  onHistoryTouchStart(e) { historySwipe.start.call(this, e); },
  onHistoryTouchMove(e) { historySwipe.move.call(this, e); },
  onHistoryTouchEnd(e) { historySwipe.end.call(this, e); },
  onHistoryTouchCancel() { historySwipe.cancel.call(this); },

  switchYearBy(step, slideDir) {
    const years = this.data.years;
    if (!Array.isArray(years) || years.length <= 1) return false;
    const next = this.data.activeYearIndex + step;
    if (next < 0 || next >= years.length) return false;
    this.setData(this.buildStage(years, next, slideDir));
    return true;
  },

  onYearArrowTap(e) {
    const step = Number(e.currentTarget.dataset.step);
    if (step !== 1 && step !== -1) return;
    this.switchYearBy(step, step > 0 ? 'from-left' : 'from-right');
  },

  async load() {
    const seq = this._seq = (this._seq || 0) + 1;
    const scope = isTestMode();
    this._scope = scope;
    if (!this.data.years.length) this.setData({ loading: true });
    this.setData({ error: '' });
    try {
      const res = await cloudCall({ name: 'getUserInfo', data: { action: 'listPublishedArchives' } });
      if (!this._alive || seq !== this._seq || scope !== isTestMode()) return;
      if (!res || !res.result || !res.result.success) {
        throw new Error((res && res.result && res.result.message) || '历史歌单读取失败，请稍后重试');
      }
      const items = (res.result.data && res.result.data.items) || [];
      const years = buildHistoryYears(items);
      snapshots.set(cacheKey(), years);
      setCachedArchiveMonths(cacheKey(), flattenHistoryMonths(years));
      this._loaded = true;
      const targetIndex = this.resolveYearIndex(years);
      this.setData(Object.assign({ years, error: '' }, this.buildStage(years, targetIndex, '')));
    } catch (e) {
      if (this._alive && seq === this._seq) {
        this.setData({ error: e.message || '网络暂不可用，请稍后重试' });
      }
    } finally {
      if (this._alive && seq === this._seq) this.setData({ loading: false });
    }
  },

  retry() {
    return this.load();
  },

  openWeek(e) {
    const monthKey = e.currentTarget.dataset.month;
    const weekKey = e.currentTarget.dataset.week;
    if (!monthKey || !weekKey) return;
    let bucket = null;
    for (const group of this.data.years) {
      const found = group.months.find(m => m.monthKey === monthKey);
      if (found) { bucket = found; break; }
    }
    if (!bucket || !bucket.weekKeys.length) return;
    setCachedArchiveMonths(cacheKey(), flattenHistoryMonths(this.data.years));
    wx.navigateTo({
      url: `/pages/playlist/index?month=${monthKey}&weeks=${bucket.weekKeys.join(',')}&selected=${weekKey}`
    });
  },

  goCurrent() {
    wx.navigateTo({ url: '/pages/playlist/index' });
  }
})));
