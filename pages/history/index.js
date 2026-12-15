const theme = require('../../utils/theme');
const feedback = require('../../utils/admin-feedback');
const { cloudCall, isTestMode, storageKey } = require('../../utils/runtime');
const { buildHistoryYears } = require('../../utils/history-archive');

const snapshots = new Map();
const cacheKey = () => storageKey('history_archives_v1');

Page(theme.page(feedback.notifications({
  data: {
    years: [],
    loading: true,
    error: ''
  },

  onLoad() {
    this._alive = true;
    this._scope = isTestMode();
    const cached = snapshots.get(cacheKey());
    if (cached) {
      this.setData({ years: cached, loading: false });
    }
    this.load();
  },

  onShow() {
    const scope = isTestMode();
    if (this._loaded && scope !== this._scope) {
      this._scope = scope;
      const cached = snapshots.get(cacheKey());
      this.setData({ years: cached || [], loading: !cached, error: '' });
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
      this._loaded = true;
      this.setData({ years, error: '' });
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

  openMonth(e) {
    const monthKey = e.currentTarget.dataset.month;
    if (!monthKey) return;
    let bucket = null;
    for (const group of this.data.years) {
      const found = group.months.find(m => m.monthKey === monthKey);
      if (found) { bucket = found; break; }
    }
    if (!bucket || !bucket.weekKeys.length) return;
    wx.navigateTo({
      url: `/pages/playlist/index?month=${monthKey}&weeks=${bucket.weekKeys.join(',')}`
    });
  },

  goCurrent() {
    wx.navigateTo({ url: '/pages/playlist/index' });
  }
})));
