const feedback = require('../../utils/admin-feedback');
const theme = require('../../utils/theme');
// 订阅消息模板 ID（学生：新活动发布提醒）
const STUDENT_TPL_ID = 'evJj_6Kl8CNKTf5C_j2PtJ6FPmMTbBESvuZ35DfOiGA';
const { cloudCall, isTestMode, storageKey } = require('../../utils/runtime');
const { reportClientError } = require('../../utils/error-report');

function reportPlaylistError(action, err) {
  if (typeof reportClientError === 'function') {
    reportClientError({ page: 'pages/playlist/index', action, err });
  }
}
const { playlistPresentation } = require('../../utils/playlist-presentation');
const { createTabSwipe } = require('../../utils/tab-swipe');
const { weekTabLabel, getCachedArchiveMonths } = require('../../utils/history-archive');

const playlistSwipe = createTabSwipe({
  stateKey: '_playlistTouch',
  onSwipe(dir) {
    return this.selectWeek(this.data.activeTab + dir);
  }
});

Page(theme.page(feedback.notifications({
  data: {
    isTestMode: isTestMode(),
    exportVisible: false,
    schedule: null,
    loading: true,
    loadError: false,
    showingCached: false,
    revalidating: false,
    subscribing: false,
    ...playlistPresentation(null, ''),
    subscribed: false,
    // 周次标签：0=本周, 1=上周, 2=上上周
    activeTab: 0,
    likesEpoch: 0,
    historical: false,
    archiveMode: false,
    archiveTitle: '',
    archiveMonthIndex: 0,
    archiveMonthCount: 0,
    monthStages: ['init'],
    monthSlideClass: '',
    renderedWeeks: [0],
    tabIndicatorReady: false,
    tabIndicatorStyle: '',
    tabs: [
      { label: '最新一期', value: 0 },
      { label: '上一期', value: 1 },
      { label: '上上期', value: 2 }
    ]
  },

  onLoad(options = {}) {
    this._historyWeek = typeof options.week === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(options.week) ? options.week : '';
    const archiveMonth = typeof options.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(options.month) ? options.month : '';
    const rawWeeks = typeof options.weeks === 'string' ? options.weeks.split(',').filter(w => /^\d{4}-\d{2}-\d{2}$/.test(w)) : [];
    this._archiveWeeks = !this._historyWeek && archiveMonth && rawWeeks.length ? rawWeeks : null;

    if (this._archiveWeeks) {
      const [yearNum, monthNum] = archiveMonth.split('-').map(Number);
      const formatLabel = typeof weekTabLabel === 'function' ? weekTabLabel : wk => wk.slice(5).replace('-', '.');
      const tabs = this._archiveWeeks.map((wk, index) => ({ label: formatLabel(wk), value: index }));
      let initialTab = 0;
      if (typeof options.selected === 'string') {
        const matched = this._archiveWeeks.indexOf(options.selected);
        if (matched >= 0) initialTab = matched;
      } else if (options.tab !== undefined) {
        const parsed = Number(options.tab);
        if (Number.isInteger(parsed) && parsed >= 0 && parsed < tabs.length) initialTab = parsed;
      }
      const cachedMonths = typeof getCachedArchiveMonths === 'function'
        ? getCachedArchiveMonths(storageKey('history_archives_v1'))
        : [];
      let archiveMonths = Array.isArray(cachedMonths) && cachedMonths.some(m => m.monthKey === archiveMonth)
        ? cachedMonths.map(m => m.monthKey === archiveMonth ? Object.assign({}, m, { weekKeys: this._archiveWeeks.slice() }) : m)
        : [{ monthKey: archiveMonth, year: yearNum, monthNum, weekKeys: this._archiveWeeks.slice() }];
      let archiveMonthIndex = archiveMonths.findIndex(m => m.monthKey === archiveMonth);
      if (archiveMonthIndex < 0) archiveMonthIndex = 0;
      this._archiveMonths = archiveMonths;

      this._prefetchEnabled = true;
      this._prefetchStarted = false;
      this._playlistUnloaded = false;
      this.setData({
        archiveMode: true,
        archiveTitle: `${yearNum}年${monthNum}月歌单`,
        archiveMonthIndex,
        archiveMonthCount: archiveMonths.length,
        monthStages: ['init'],
        monthSlideClass: '',
        tabs,
        activeTab: initialTab,
        renderedWeeks: [initialTab],
        historical: false
      });
      this.loadWeekPlaylist(initialTab, false);
      return;
    }

    const activeTab = ['1', '2'].includes(options.tab) ? Number(options.tab) : 0;
    this._prefetchEnabled = !this._historyWeek;
    this._prefetchStarted = false;
    this._playlistUnloaded = false;
    this.setData({ activeTab, renderedWeeks: [activeTab], historical: !!this._historyWeek });
    this.loadWeekPlaylist(activeTab, false);
    if (!this._historyWeek) this.checkSubStatus();
  },

  onReady() {
    this.measureWeekTabs();
  },

  onResize() {
    if (typeof wx.nextTick === 'function') wx.nextTick(() => this.measureWeekTabs());
    else this.measureWeekTabs();
  },

  // 按实际标签宽度定位同一根滑条，不写死汉字宽度或机型尺寸。
  measureWeekTabs() {
    if (this._playlistUnloaded || typeof wx.createSelectorQuery !== 'function') return;
    const measureId = this._tabMeasureId = (this._tabMeasureId || 0) + 1;
    const query = wx.createSelectorQuery().in(this);
    query.select('.week-tabs').boundingClientRect();
    query.selectAll('.tab-item').boundingClientRect();
    query.exec(result => {
      if (this._playlistUnloaded || measureId !== this._tabMeasureId) return;
      const [container, items] = result || [];
      if (!container || !Number.isFinite(container.left) || !Array.isArray(items) || items.length !== this.data.tabs.length || items.some(item => !item || !Number.isFinite(item.left) || !Number.isFinite(item.width) || item.width <= 0)) {
        this._tabLayout = null;
        this.setData({ tabIndicatorReady: false });
        return;
      }
      this._tabLayout = items.map(item => ({ left: item.left - container.left, width: item.width }));
      this.setData(this.tabIndicatorPatch(this.data.activeTab));
    });
  },

  tabIndicatorPatch(value) {
    const item = this._tabLayout && this._tabLayout[value];
    return item ? { tabIndicatorReady: true, tabIndicatorStyle: `width:${item.width}px;transform:translateX(${item.left}px);` } : {};
  },

  onPullDownRefresh() {
    if (this.data.exportVisible) return wx.stopPullDownRefresh();
    this.setData({likesEpoch:Date.now()});
    this.loadWeekPlaylist(this.data.activeTab, true)
      .then(() => wx.stopPullDownRefresh());
  },
  onShow() { if(this.data.schedule)this.setData({likesEpoch:Date.now()}); },

  // 计算指定周偏移的 week_key
  // "最新"对应最近一个已过去的周日（抽取发生的那天）
  // 周一~周六 → 上一个周日；周日当天 → 本周日
  getWeekKeyByOffset(offset) {
    if (this._historyWeek) return this._historyWeek;
    if (this._archiveWeeks) return this._archiveWeeks[offset] || '';
    const now = new Date();
    const bjTime = new Date(now.getTime() + 8 * 60 * 60 * 1000);
    const day = bjTime.getUTCDay(); // 0=周日 ... 6=周六
    // 周日(0) → diff=0；其他天 → 回退到上一个周日
    const diff = day === 0 ? 0 : -day;
    const sun = new Date(bjTime.getTime());
    sun.setUTCDate(bjTime.getUTCDate() + diff - (offset * 7));
    return sun.toISOString().split('T')[0];
  },

  // 切换周次标签
  switchWeek(e) {
    return this.selectWeek(Number(e.currentTarget.dataset.value));
  },

  // 点击和滑动复用同一读取路径，保留缓存校验及迟到响应保护。
  selectWeek(value) {
    if(this._historyWeek || this.data.exportVisible)return;
    if (!Number.isInteger(value) || value < 0 || value >= this.data.tabs.length || value === this.data.activeTab) return;
    // 只渲染选中期次；换 key 重启单段淡入，避免原生多步动画停在透明状态。
    this.setData({ activeTab: value, renderedWeeks: [value], ...this.tabIndicatorPatch(value) });
    return this.loadWeekPlaylist(value, false);
  },

  onArchiveMonthTap(e) {
    return this.switchArchiveMonth(Number(e.currentTarget.dataset.step));
  },

  switchArchiveMonth(step) {
    if (!this.data.archiveMode || this.data.exportVisible || (step !== 1 && step !== -1)) return false;
    const months = this._archiveMonths || [];
    const nextIndex = this.data.archiveMonthIndex + step;
    if (nextIndex < 0 || nextIndex >= months.length) return false;
    const target = months[nextIndex];
    if (!target || !Array.isArray(target.weekKeys) || !target.weekKeys.length) return false;
    this._archiveWeeks = target.weekKeys.slice();
    this._prefetchStarted = false;
    this._monthAnimSeq = (this._monthAnimSeq || 0) + 1;
    const formatLabel = typeof weekTabLabel === 'function' ? weekTabLabel : wk => wk.slice(5).replace('-', '.');
    const tabs = this._archiveWeeks.map((wk, index) => ({ label: formatLabel(wk), value: index }));
    const slideClass = step > 0 ? 'month-slide-left' : 'month-slide-right';
    this.setData({
      archiveTitle: `${target.year}年${target.monthNum}月歌单`,
      archiveMonthIndex: nextIndex,
      archiveMonthCount: months.length,
      monthStages: [`m-${this._monthAnimSeq}`],
      monthSlideClass: slideClass,
      tabs,
      activeTab: 0,
      renderedWeeks: [0],
      tabIndicatorReady: false,
      tabIndicatorStyle: ''
    });
    if (typeof wx.nextTick === 'function') wx.nextTick(() => this.measureWeekTabs());
    else this.measureWeekTabs();
    return this.loadWeekPlaylist(0, false);
  },

  onPlaylistTouchStart: playlistSwipe.start,
  onPlaylistTouchMove: playlistSwipe.move,
  onPlaylistTouchEnd: playlistSwipe.end,
  onPlaylistTouchCancel: playlistSwipe.cancel,

  onHide() {
    this.onPlaylistTouchCancel();
  },

  onUnload() {
    this._prefetchEnabled = false;
    this._playlistUnloaded = true;
    this._tabMeasureId = (this._tabMeasureId || 0) + 1;
    this.onPlaylistTouchCancel();
  },

  // 按 week_key 加载指定周的排期
  // forceRefresh: true 时跳过缓存（下拉刷新）
  async loadWeekPlaylist(offset, forceRefresh) {
    if (this._playlistUnloaded) return;
    const weekKey = this.getWeekKeyByOffset(offset);
    this._displayScope = isTestMode();
    const cacheKey = storageKey(`schedule_cache_${weekKey}`);
    const requestId = this._playlistRequestId = this._scheduleRequestSequence = (this._scheduleRequestSequence || 0) + 1;
    this._weekRequests = this._weekRequests || {};
    this._weekRequests[weekKey] = requestId;

    // 1. 优先读本地缓存，立即显示（不转圈）
    if (!forceRefresh) {
      let cached;
      try { cached = wx.getStorageSync(cacheKey); } catch (_) {}
      if (cached) {
        this.setData({ schedule: cached, loading: false, loadError: false, showingCached: false, revalidating: true, ...playlistPresentation(cached, weekKey) });
        // 已发布排期现在支持超管修改或撤回；所有周次命中缓存后都静默校验云端。
        // 缓存仍负责首屏秒开，云端 revision/状态变化会随后替换或清除本地内容。
        this.refreshFromCloud(offset, weekKey, cacheKey, requestId);
        return;
      }
    }

    // 2. 缓存未命中或强制刷新，请求云端
    this.setData({ loading: true, schedule: null, loadError: false, showingCached: false, revalidating: true, ...playlistPresentation(null, weekKey) });
    await this.refreshFromCloud(offset, weekKey, cacheKey, requestId);
  },

  retryLoad() {
    return this.loadWeekPlaylist(this.data.activeTab, true);
  },
  onLikeNotice(e) { feedback.showToast(this,{title:e.detail.message,duration:4000}); },
  onPageScroll(e) {
    const overlay = typeof this.selectComponent === 'function' ? this.selectComponent('#holidayOverlay') : null;
    if (overlay && typeof overlay.setScrollTop === 'function') overlay.setScrollTop(e && e.scrollTop);
  },
  onSongLiked() {
    if (this.data.holidayTheme !== 'christmas') return;
    const overlay = typeof this.selectComponent === 'function' ? this.selectComponent('#holidayOverlay') : null;
    if (overlay && typeof overlay.burst === 'function') overlay.burst('festive');
  },

  async fetchPublishedSchedule(weekKey) {
    const res = await cloudCall({ name: 'getUserInfo', data: { action: 'getPublishedSchedule', weekKey } });
    if (!res || !res.result || !res.result.success) throw new Error('SCHEDULE_READ_FAILED');
    return res.result.data;
  },

  // 当前期次完成后，每次进入页面只预取另外两期一次，不改变当前展示/加载状态。
  prefetchOtherWeeks(currentOffset) {
    if (!this._prefetchEnabled || this._prefetchStarted) return;
    this._prefetchStarted = true;
    return Promise.all(this.data.tabs.filter(tab => tab.value !== currentOffset).map(async tab => {
      const weekKey = this.getWeekKeyByOffset(tab.value);
      // 已被用户主动访问的期次由其前台请求负责，后台不再发起竞争请求。
      if (this._weekRequests[weekKey]) return;
      const cacheKey = storageKey(`schedule_cache_${weekKey}`);
      const requestId = this._scheduleRequestSequence = (this._scheduleRequestSequence || 0) + 1;
      this._weekRequests[weekKey] = requestId;
      try {
        const schedule = await this.fetchPublishedSchedule(weekKey);
        if (!this._prefetchEnabled || this._weekRequests[weekKey] !== requestId) return;
        if (schedule) wx.setStorageSync(cacheKey, schedule);
        else wx.removeStorageSync(cacheKey);
      } catch (_) { /* 静默保留已有缓存；切到该期时仍会正常读取并校验。 */ }
    }));
  },

  // 从云端拉取排期并写入缓存
  async refreshFromCloud(offset, weekKey, cacheKey, requestId) {
    try {
      const schedule = await this.fetchPublishedSchedule(weekKey);
      // 同一期更晚的请求优先；旧期可更新自己的缓存，但不能覆盖当前标签。
      if (this._playlistUnloaded || this._weekRequests[weekKey] !== requestId) return;
      const isCurrent = this.data.activeTab === offset && this._playlistRequestId === requestId;

      if (schedule) {
        try { wx.setStorageSync(cacheKey, schedule); } catch (_) {}
        // 确保用户没切走标签，才更新显示
        if (isCurrent) {
          this.setData({ schedule, loadError: false, showingCached: false, ...playlistPresentation(schedule, weekKey) });
        }
      } else {
        // 云端无数据，清除缓存
        try { wx.removeStorageSync(cacheKey); } catch (_) {}
        if (isCurrent) {
          this.setData({ schedule: null, loadError: false, showingCached: false, ...playlistPresentation(null, weekKey) });
        }
      }
    } catch (err) {
      console.warn('加载排期失败');
      reportPlaylistError('loadWeekPlaylist', err);
      if (!this._playlistUnloaded && this.data.activeTab === offset && this._playlistRequestId === requestId) {
        this.setData({ loadError: true, showingCached: !!this.data.schedule });
      }
    } finally {
      if (!this._playlistUnloaded && this.data.activeTab === offset && this._playlistRequestId === requestId) {
        this.setData({ loading: false, revalidating: false });
        if (!this.data.loadError) this._prefetchTask = this.prefetchOtherWeeks(offset);
      }
    }
  },

  onExportVisibility(e) {
    if (!this._playlistUnloaded) this.setData({ exportVisible: e.detail.visible });
  },

  onExportStale() {
    if (!this._playlistUnloaded) this.retryLoad();
  },

  exportWeek() {
    this.onPlaylistTouchCancel();
    const { schedule, loading, showingCached, loadError, exportVisible } = this.data;
    if (!schedule || loading || showingCached || loadError || exportVisible) return;
    if (this._displayScope !== isTestMode()) return this.retryLoad();
    // 使用当前展示的期次，跨过周日零点也不改用新的周次。
    this.selectComponent('#playlistExport').open({
      weekKey: schedule.week_key, scheduleId: schedule._id,
      revision: Number(schedule.revision) || 1, testMode: this._displayScope
    });
  },

  // 长按复制内容信息
  copyItem(e) {
    this.onPlaylistTouchCancel();
    const { name = '', singer = '', note = '' } = e.currentTarget.dataset;
    const item = note
      ? `${name} - ${singer}\n备注：${note}`
      : `${name} - ${singer}`;
    wx.setClipboardData({
      data: item,
      success: () => feedback.showClipboardToast(this, { title: '已复制', icon: 'success' }),
      fail: err => {
        console.warn('复制失败:', err);
        feedback.showToast(this, { title: '复制失败，需同意隐私协议', icon: 'none' });
      }
    });
  },

  // 获取本周日 YYYY-MM-DD（与云函数一致，用于订阅）
  getWeekKey() {
    const now = new Date();
    const bjTime = new Date(now.getTime() + 8 * 60 * 60 * 1000);
    const day = bjTime.getUTCDay();
    const diff = (7 - day) % 7;
    const sun = new Date(bjTime.getTime());
    sun.setUTCDate(bjTime.getUTCDate() + diff);
    return sun.toISOString().split('T')[0];
  },

  // 检查本周是否已开启发布通知
  async checkSubStatus() {
    if (this.data.isTestMode) {
      this.setData({ subscribed: false });
      return;
    }
    try {
      const weekKey = this.getWeekKey();
      const res = await cloudCall({
        name: 'getUserInfo',
        data: { action: 'getSubscriptionStatus', type: 'student', weekKey }
      });
      if (!this._playlistUnloaded && res && res.result && res.result.success) {
        this.setData({ subscribed: Boolean(res.result.data && res.result.data.subscribed) });
      }
    } catch (e) {
      // 检查失败不影响主流程
    }
  },

  // 按钮点击：开启发布通知
  async onEnableSub() {
    if (this._playlistUnloaded || this.data.subscribed || this.data.subscribing) return;
    if (this.data.isTestMode) {
      this.setData({ subscribed: true });
      feedback.showToast(this, { title: '测试环境已模拟订阅', icon: 'none' });
      return;
    }
    this.setData({ subscribing: true });
    try {
      const weekKey = this.getWeekKey();
      const res = await wx.requestSubscribeMessage({ tmplIds: [STUDENT_TPL_ID] });
      if (res[STUDENT_TPL_ID] === 'accept') {
        const saveRes = await cloudCall({
          name: 'getUserInfo',
          data: { action: 'saveSubscription', type: 'student', weekKey }
        });
        if (!saveRes || !saveRes.result || !saveRes.result.success) {
          throw new Error((saveRes && saveRes.result && saveRes.result.message) || '保存订阅失败');
        }
        if (!this._playlistUnloaded) {
          this.setData({ subscribed: true });
          feedback.showToast(this, { title: '已开启通知', icon: 'success' });
        }
      }
    } catch (err) {
      console.warn('订阅失败:', err);
      const errMsg = String((err && err.errMsg) || '');
      if (!/cancel/i.test(errMsg)) reportPlaylistError('saveSubscription', err);
      if (!this._playlistUnloaded && !/cancel/i.test(errMsg)) {
        feedback.showToast(this, { title: '开启通知失败，请稍后重试', icon: 'none' });
      }
    } finally {
      if (!this._playlistUnloaded) this.setData({ subscribing: false });
    }
  }
})));
