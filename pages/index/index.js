const feedback = require('../../utils/admin-feedback');
const theme = require('../../utils/theme');
const { cloudCall, isTestMode, setTestMode, storageKey } = require('../../utils/runtime');
const { reportClientError } = require('../../utils/error-report');

function reportIndexError(action, err) {
  if (typeof reportClientError === 'function') {
    reportClientError({ page: 'pages/index/index', action, err });
  }
}

function lastSubmissionKey() {
  return storageKey('last_submission');
}

function normalizeSongNameClient(value) {
  const raw = String(value || '').normalize('NFKC').toLowerCase();
  try {
    return raw.replace(/[\s\p{P}\p{S}]/gu, '');
  } catch (_) {
    return raw.replace(/[\s~`!@#$%^&*()_\-+={}[\]|\\:;"'<>,.?/·！￥…（）—【】、：；“”‘’《》，。？]/g, '');
  }
}
const { unlockTapCount } = require('../../utils/dice-easter-egg');
const eggPhotos = require('../../utils/easter-egg-photos');
const homePresentation = require('../../utils/home-presentation');
const pollBadge = require('../../utils/poll-badge');
const { parseSongShareText } = require('../../utils/song-link-parser');

Page(theme.page(feedback.notifications({
  data: {
    isTestMode: isTestMode(),
    userInfo: null,
    diceShakeStyle: '',
    weeklyCode: '',
    title: '',
    remark: '',
    specialNote: '',
    loading: false,
    statusReady: false,
    statusError: false,
    focusedField: '',
    beforeOpening: false,
    channelForceClosed: false,
    scheduleLoadFailed: false,
    previewSongs: [],
    previewTotal: 0,
    previewWeekText: '',
    previewNote: '',
    canSubmit: true, // 是否允许提交
    nextOpenText: '', // 下次开放时间文案（关闭态展示）
    hoursLeftText: '', // 开放态剩余小时文案
    statusMsg: '',
    hasSubmitted: false,
    ...homePresentation.submissionView(null),
    schedulePublished: false,
    totalSubmissions: 0, // 本周总提交次数
    hasUnseenPoll: false,
    hasUserNotice: false,
    hasAdminPendingFeedback: false,
    hasAdminNotice: false,
    shareDrawerVisible: false,
    shareDrawerClosing: false,
    shareStep: 'input',
    shareRawText: '',
    sharePreviewTitle: '',
    sharePreviewSinger: '',
    shareHint: '',
    shareError: '',
    shareAllChips: [],
    shareChipTarget: 'title'
  },

    // 获取用户信息并更新全局状态
    async checkUserStatus() {
      try {
        let res = await cloudCall({ name: 'getUserInfo' });
        if (res && res.result && res.result.code === 'TEST_ACCESS_DENIED' && typeof setTestMode === 'function') {
          setTestMode(false);
          if (!this._homeUnloaded) this.setData({ isTestMode: false });
          res = await cloudCall({ name: 'getUserInfo' });
        }
        if (res && res.result && res.result.success && res.result.data) {
          const userInfo = res.result.data;
          this._userStatusFailed = false;
          if (this._homeUnloaded) return;
          this.setData({ userInfo });
          getApp().globalData.userInfo = userInfo;
          return true;
        }
        this._userStatusFailed = true;
        return false;
      } catch (err) {
        this._userStatusFailed = true;
        console.warn('获取用户信息失败');
        reportIndexError('checkUserStatus', err);
        return false;
      }
    },

    // 获取本周日 YYYY-MM-DD（基于北京时间，与云函数一致）
    getWeekKey() {
      const now = new Date();
      const bjTime = new Date(now.getTime() + 8 * 60 * 60 * 1000);
      const day = bjTime.getUTCDay(); // 0=周日 ... 6=周六
      const diff = (7 - day) % 7;
      const sun = new Date(bjTime.getTime());
      sun.setUTCDate(bjTime.getUTCDate() + diff);
      return sun.toISOString().split('T')[0];
    },

    // 获取列表页“最新一期”对应的周日：周日取当天，周一至周六取上一个周日。
    getLatestScheduleWeekKey() {
      const now = new Date();
      const bjTime = new Date(now.getTime() + 8 * 60 * 60 * 1000);
      const day = bjTime.getUTCDay();
      const sun = new Date(bjTime.getTime());
      sun.setUTCDate(bjTime.getUTCDate() + (day === 0 ? 0 : -day));
      return sun.toISOString().split('T')[0];
    },

    // 关闭时展示的下次开放时间（北京时间，周五 20:00 起）
    computeNextOpenText(bjTime) {
      return homePresentation.nextOpenText(bjTime, !!(this.data.userInfo && this.data.userInfo.channelForceClose));
    },

    // 开放时展示的剩余小时数
    computeHoursLeft(bjTime) {
      return homePresentation.hoursLeftText(bjTime);
    },

    // 底部提交结果只作为本次操作的短暂反馈，不参与提交状态判断。
    showStatusMessage(message) {
      if (this._statusMsgTimer) clearTimeout(this._statusMsgTimer);
      this.setData({ statusMsg: message });
      this._statusMsgTimer = setTimeout(() => {
        this.setData({ statusMsg: '' });
        this._statusMsgTimer = null;
      }, 4000);
    },

    clearStatusMessage() {
      if (this._statusMsgTimer) {
        clearTimeout(this._statusMsgTimer);
        this._statusMsgTimer = null;
      }
      if (this.data.statusMsg) this.setData({ statusMsg: '' });
    },

    // 每次进入页面实时判断：时间窗口 + 通道开关 + 是否已提交
    async checkTimeAndSubmission(options = {}) {
      if (this._homeUnloaded) return;
      const bypassCache = Boolean(options && options.bypassCache);
      // 并发令牌：只采纳最后一次状态检查的结果，迟到的旧响应直接丢弃。
      const token = (this._statusToken = (this._statusToken || 0) + 1);
      let hasCachedSubmission = false;
      try {
        this.clearStatusMessage();

        // 用户与通道状态尚未成功获取时，不按本地时间猜测开放状态，避免误露出点歌表单。
        if (this._userStatusFailed || !this.data.userInfo || !this.data.userInfo.openid) {
          if (token === this._statusToken) {
            this.setData({ statusError: true, statusReady: true, canSubmit: false });
          }
          return;
        }

        // 1. 计算北京时间
        const now = new Date();
        const bjTime = new Date(now.getTime() + 8 * 60 * 60 * 1000);
        let channelOpen = homePresentation.isRegularOpen(bjTime);

        // 2. 检查超管通道开关（强制关闭优先于强制开放）
        if (this.data.userInfo && this.data.userInfo.channelForceClose) {
          channelOpen = false; // 强制关闭，锁定通道
        } else if (!channelOpen && this.data.userInfo && this.data.userInfo.channelForceOpen) {
          channelOpen = true;  // 强制开放
        }

        this.setData({
          canSubmit: channelOpen,
          statusError: false,
          scheduleLoadFailed: false,
          beforeOpening: bjTime.getUTCDay() === 5 && bjTime.getUTCHours() < 20,
          channelForceClosed: !!(this.data.userInfo && this.data.userInfo.channelForceClose),
          nextOpenText: this.computeNextOpenText(bjTime),
          hoursLeftText: channelOpen ? this.computeHoursLeft(bjTime) : ''
        });

        const currentWeekKey = this.getWeekKey();
        // 通道开放时检查当前提交周期；关闭后检查列表页的“最新一期”，
        // 发布提示持续到下一次周五20:00开放，再进入本周日对应的新周期。
        const publishedWeekKey = channelOpen
          ? currentWeekKey
          : this.getLatestScheduleWeekKey();
        // 3. 检查本周是否已有已发布的排期
        //    如果已发布，说明本周流程已结束，重置为"通道已关闭"状态
        try {
          const pubRes = await cloudCall({
            name: 'getUserInfo',
            data: { action: 'getPublishedSchedule', weekKey: publishedWeekKey }
          });
          if (token !== this._statusToken) return;
          if (!pubRes || !pubRes.result || !pubRes.result.success) throw new Error('SCHEDULE_READ_FAILED');
          const publishedSchedule = pubRes.result.data;
          if (publishedSchedule) {
            // 排期已发布 → 清除已提交状态和本地缓存
            wx.removeStorageSync(lastSubmissionKey());
            if (token !== this._statusToken) return;
            this.setData({
              hasSubmitted: false, ...homePresentation.submissionView(null), schedulePublished: true,
              ...homePresentation.schedulePreview(publishedSchedule)
            });
            return;
          }
        } catch (pubErr) {
          if (token !== this._statusToken) return;
          // 读取失败不伪装成“尚未发布”，也不展示上次留存的预览。
          this.setData({ scheduleLoadFailed: true });
        }

        // 本周排期尚未发布
        if (token !== this._statusToken) return;
        this.setData({ schedulePublished: false, ...homePresentation.schedulePreview(null) });

        // 4. 先查本地缓存（优先读缓存，避免重复查询数据库；下拉刷新时先保留缓存再以云端结果校准）
        const cached = wx.getStorageSync(lastSubmissionKey());
        if (cached && cached.week_key === currentWeekKey && cached.song_name) {
          if (token !== this._statusToken) return;
          hasCachedSubmission = true;
          this.setData({
            hasSubmitted: true,
            ...homePresentation.submissionView(cached)
          });
          // 新缓存包含明确的备注字段；旧缓存或下拉刷新继续查本人投稿，以云端为准校准。
          if (!bypassCache && Object.prototype.hasOwnProperty.call(cached, 'special_note')) return;
        }

        // 5. 缓存未命中或下拉刷新，查数据库
        const app = getApp();
        const userInfo = app.globalData.userInfo;
        if (!userInfo || !userInfo.openid) {
          throw new Error('USER_STATUS_UNAVAILABLE');
        }

        const res = await cloudCall({
          name: 'getUserInfo',
          data: { action: 'getMySubmission', weekKey: currentWeekKey }
        });
        if (!res || !res.result || !res.result.success) throw new Error('SUBMISSION_READ_FAILED');
        const song = res.result.data;

        if (song) {
          if (token !== this._statusToken) return;
          this.setData({
            hasSubmitted: true,
            ...homePresentation.submissionView(song)
          });
          wx.setStorageSync(lastSubmissionKey(), {
            week_key: currentWeekKey, song_name: song.song_name,
            remark: song.singer || song.remark || '', special_note: song.special_note || ''
          });
        } else {
          if (token !== this._statusToken) return;
          wx.removeStorageSync(lastSubmissionKey());
          this.setData({ hasSubmitted: false, ...homePresentation.submissionView(null) });
        }
      } catch (e) {
        console.warn('状态检查失败');
        if (token === this._statusToken) this.setData({ statusError: !hasCachedSubmission });
      } finally {
        if (token === this._statusToken) this.setData({ statusReady: true });
      }
    },

    // 首页单次聚合加载：1 次云函数调用同时获取用户身份、通道开关、已发布排期、本人投稿与本周提交计数。
    async loadHomeSnapshot(options = {}) {
      if (this._homeUnloaded) return;
      const bypassCache = Boolean(options && options.bypassCache);
      const token = (this._statusToken = (this._statusToken || 0) + 1);
      let hasCachedSubmission = false;
      const currentWeekKey = this.getWeekKey();
      const latestScheduleWeekKey = this.getLatestScheduleWeekKey();

      try {
        this.clearStatusMessage();

        const cached = wx.getStorageSync(lastSubmissionKey());
        if (cached && cached.week_key === currentWeekKey && cached.song_name) {
          hasCachedSubmission = true;
          if (!bypassCache) {
            this.setData({
              hasSubmitted: true,
              ...homePresentation.submissionView(cached)
            });
          }
        }

        let res = await cloudCall({
          name: 'getUserInfo',
          data: { action: 'getHomeSnapshot', weekKey: currentWeekKey, latestScheduleWeekKey }
        });
        if (res && res.result && res.result.code === 'TEST_ACCESS_DENIED' && typeof setTestMode === 'function') {
          setTestMode(false);
          if (!this._homeUnloaded) this.setData({ isTestMode: false });
          res = await cloudCall({
            name: 'getUserInfo',
            data: { action: 'getHomeSnapshot', weekKey: currentWeekKey, latestScheduleWeekKey }
          });
        }
        if (this._homeUnloaded || token !== this._statusToken) return;

        const snap = res && res.result && res.result.success ? res.result.data : null;
        const userInfo = snap && snap.userInfo;
        if (!snap || !userInfo || !userInfo.openid) {
          this._userStatusFailed = true;
          this.setData({ statusError: !hasCachedSubmission, statusReady: true, canSubmit: false });
          return;
        }

        this._userStatusFailed = false;
        getApp().globalData.userInfo = userInfo;

        const bjTime = new Date(Date.now() + 8 * 60 * 60 * 1000);
        let channelOpen = homePresentation.isRegularOpen(bjTime);
        if (userInfo.channelForceClose) channelOpen = false;
        else if (!channelOpen && userInfo.channelForceOpen) channelOpen = true;

        const patch = {
          userInfo,
          canSubmit: channelOpen,
          statusError: false,
          beforeOpening: bjTime.getUTCDay() === 5 && bjTime.getUTCHours() < 20,
          channelForceClosed: !!userInfo.channelForceClose,
          nextOpenText: homePresentation.nextOpenText(bjTime, !!userInfo.channelForceClose),
          hoursLeftText: channelOpen ? homePresentation.hoursLeftText(bjTime) : ''
        };
        if (typeof pollBadge.syncLatestActivePollAt === 'function') {
          pollBadge.syncLatestActivePollAt(snap.latestActivePollAt || 0);
          patch.hasUnseenPoll = pollBadge.hasUnseenPoll();
        }
        if (typeof pollBadge.syncUnreadFeedbackReplyCount === 'function') {
          pollBadge.syncUnreadFeedbackReplyCount(snap.unreadFeedbackReplyCount || 0);
        }
        const isAdminRole = userInfo.role === 'admin' || userInfo.role === 'superadmin';
        const isSuperRole = userInfo.role === 'superadmin';
        if (typeof pollBadge.syncAdminPendingSchedule === 'function') {
          pollBadge.syncAdminPendingSchedule(isAdminRole && Boolean(snap.hasPendingSchedule));
        }
        if (typeof pollBadge.syncLatestWeeklyCodeAt === 'function') {
          pollBadge.syncLatestWeeklyCodeAt(isAdminRole ? (snap.latestWeeklyCodeAt || 0) : 0);
        }
        if (typeof pollBadge.syncAdminPendingFeedback === 'function') {
          pollBadge.syncAdminPendingFeedback(isSuperRole && Boolean(snap.hasPendingFeedback));
        }
        patch.hasUserNotice = typeof pollBadge.hasUserNotice === 'function' ? pollBadge.hasUserNotice() : Boolean(patch.hasUnseenPoll);
        patch.hasAdminPendingFeedback = isSuperRole && (
          typeof pollBadge.hasAdminPendingFeedback === 'function'
            ? pollBadge.hasAdminPendingFeedback()
            : Boolean(snap.hasPendingFeedback)
        );
        patch.hasAdminNotice = typeof pollBadge.hasAdminNotice === 'function'
          ? pollBadge.hasAdminNotice(userInfo.role)
          : patch.hasAdminPendingFeedback;
        if (Number.isInteger(snap.submitCount) && snap.submitCount >= 0) {
          patch.totalSubmissions = snap.submitCount;
        }

        if (snap.scheduleLoadFailed) {
          Object.assign(patch, {
            scheduleLoadFailed: true,
            schedulePublished: false,
            ...homePresentation.schedulePreview(null)
          });
        } else if (snap.publishedSchedule) {
          wx.removeStorageSync(lastSubmissionKey());
          Object.assign(patch, {
            scheduleLoadFailed: false,
            hasSubmitted: false,
            ...homePresentation.submissionView(null),
            schedulePublished: true,
            ...homePresentation.schedulePreview(snap.publishedSchedule)
          });
          this.setData(patch);
          return;
        } else {
          Object.assign(patch, {
            scheduleLoadFailed: false,
            schedulePublished: false,
            ...homePresentation.schedulePreview(null)
          });
        }

        if (!snap.submissionLoadFailed) {
          const song = snap.mySubmission;
          if (song) {
            Object.assign(patch, {
              hasSubmitted: true,
              ...homePresentation.submissionView(song)
            });
            wx.setStorageSync(lastSubmissionKey(), {
              week_key: currentWeekKey,
              song_name: song.song_name,
              remark: song.singer || song.remark || '',
              special_note: song.special_note || ''
            });
          } else {
            wx.removeStorageSync(lastSubmissionKey());
            Object.assign(patch, {
              hasSubmitted: false,
              ...homePresentation.submissionView(null)
            });
          }
        } else {
          patch.statusError = !hasCachedSubmission;
        }

        this.setData(patch);
      } catch (err) {
        console.warn('首页聚合状态检查失败');
        reportIndexError('loadHomeSnapshot', err);
        if (!this._homeUnloaded && token === this._statusToken) {
          this._userStatusFailed = !this.data.userInfo;
          this.setData({ statusError: !hasCachedSubmission });
        }
      } finally {
        if (!this._homeUnloaded && token === this._statusToken) {
          this.setData({ statusReady: true });
        }
      }
    },

    async onLoad() {
      this._homeUnloaded = false;
      this._diceTapTarget = unlockTapCount(this.data.isTestMode);
      this._diceTapCount = 0;
      this._diceUnlocked = false;
      this._diceUnlocking = false;
      eggPhotos.warm();
      this._loading = true;
      await this.loadHomeSnapshot();
      this._loading = false;
    },

    async onShow() {
      const currentMode = isTestMode();
      if (currentMode !== this.data.isTestMode) {
        this.setData({ isTestMode: currentMode });
        this._diceTapTarget = unlockTapCount(currentMode);
      }
      if (typeof pollBadge.hasUnseenPoll === 'function') {
        const unseen = pollBadge.hasUnseenPoll();
        const notice = typeof pollBadge.hasUserNotice === 'function' ? pollBadge.hasUserNotice() : unseen;
        const role = this.data.userInfo && this.data.userInfo.role;
        const isSuper = role === 'superadmin';
        const pendingAdmin = isSuper && typeof pollBadge.hasAdminPendingFeedback === 'function'
          ? pollBadge.hasAdminPendingFeedback()
          : false;
        const adminNotice = typeof pollBadge.hasAdminNotice === 'function'
          ? pollBadge.hasAdminNotice(role)
          : pendingAdmin;
        const badgePatch = {};
        if (unseen !== this.data.hasUnseenPoll) badgePatch.hasUnseenPoll = unseen;
        if (notice !== this.data.hasUserNotice) badgePatch.hasUserNotice = notice;
        if (pendingAdmin !== this.data.hasAdminPendingFeedback) badgePatch.hasAdminPendingFeedback = pendingAdmin;
        if (adminNotice !== this.data.hasAdminNotice) badgePatch.hasAdminNotice = adminNotice;
        if (Object.keys(badgePatch).length) this.setData(badgePatch);
      }
      if (this._loading) return; // onLoad 未完成时跳过，避免并发冲突
      await this.loadHomeSnapshot();
    },

    onHide() {
      this.setData({ focusedField: '' });
      this.clearStatusMessage();
      this.cancelDiceShake();
    },

    onUnload() {
      this._homeUnloaded = true;
      this._statusToken = (this._statusToken || 0) + 1;
      this.cancelDiceShake();
      if (this._statusMsgTimer) clearTimeout(this._statusMsgTimer);
      if (this._shareDrawerTimer) clearTimeout(this._shareDrawerTimer);
      this._statusMsgTimer = null;
      this._shareDrawerTimer = null;
    },

    async onPullDownRefresh() {
      // 下拉刷新：不提前删本地缓存，联网校准成功后再更新或清除，避免弱网丢失本人已提交卡片。
      try {
        await this.loadHomeSnapshot({ bypassCache: true });
      } finally {
        wx.stopPullDownRefresh();
      }
    },

  // 加载本周提交总次数
  async loadSubmitCount() {
    try {
      const weekKey = this.getWeekKey();
      const res = await cloudCall({
        name: 'getUserInfo',
        data: { action: 'getSubmitCount', weekKey }
      });
      if (!this._homeUnloaded && res && res.result && res.result.success) {
        this.setData({ totalSubmissions: res.result.data });
      }
    } catch (err) {
      // 查询失败，保留当前显示（0）
    }
  },

  // 绑定输入事件
  onInput(e) {
    const { field } = e.currentTarget.dataset;
    this.setData({ [field]: e.detail.value });
  },

  onFieldFocus(e) {
    this.setData({ focusedField: e.currentTarget.dataset.field });
  },

  onFieldBlur(e) {
    if (this.data.focusedField === e.currentTarget.dataset.field) this.setData({ focusedField: '' });
  },

  openShareDrawer() {
    if (this._homeUnloaded) return;
    clearTimeout(this._shareDrawerTimer);
    this.setData({
      shareDrawerVisible: true,
      shareDrawerClosing: false,
      shareStep: 'input',
      shareRawText: '',
      sharePreviewTitle: '',
      sharePreviewSinger: '',
      shareHint: '',
      shareError: '',
      shareAllChips: [],
      shareChipTarget: 'title'
    });
  },

  closeShareDrawer() {
    if (!this.data.shareDrawerVisible || this.data.shareDrawerClosing) return;
    if (typeof wx.hideKeyboard === 'function') wx.hideKeyboard();
    if (typeof this.resetKeyboardAvoidance === 'function') this.resetKeyboardAvoidance();
    this.setData({ shareDrawerClosing: true });
    this._shareDrawerTimer = setTimeout(() => {
      if (!this._homeUnloaded) this.setData({ shareDrawerVisible: false, shareDrawerClosing: false });
    }, feedback.DRAWER_CLOSE_MS || 300);
  },

  onShareDrawerMaskTap(e) {
    if (e.target && e.currentTarget && e.target.id === e.currentTarget.id) this.closeShareDrawer();
  },

  onShareDrawerTouchStart(e) {
    const t = e.touches && e.touches.length === 1 && e.touches[0];
    this._shareTouch = t && e.target && e.target.dataset && e.target.dataset.drawerDrag ? { x: t.clientX, y: t.clientY, time: e.timeStamp } : null;
  },

  onShareDrawerTouchEnd(e) {
    const s = this._shareTouch;
    this._shareTouch = null;
    const t = e.changedTouches && e.changedTouches.length === 1 && e.changedTouches[0];
    if (!s || !t) return;
    const dy = t.clientY - s.y, dx = t.clientX - s.x;
    if (dy > 60 && dy > Math.abs(dx) * 1.5 && e.timeStamp - s.time < 3000) this.closeShareDrawer();
  },

  shareDrawerNoop() {},

  onShareRawInput(e) {
    this.setData({ shareRawText: e.detail.value, shareError: '' });
  },

  parseShareInput() {
    if (typeof parseSongShareText !== 'function') return;
    const parsed = parseSongShareText(this.data.shareRawText);
    if (parsed.status === 'empty') {
      this.setData({ shareError: parsed.hint });
      return;
    }
    this.setData({
      shareStep: 'preview',
      sharePreviewTitle: parsed.title,
      sharePreviewSinger: parsed.singer,
      shareHint: parsed.hint,
      shareError: '',
      shareAllChips: parsed.allChips,
      shareChipTarget: !parsed.title ? 'title' : (!parsed.singer ? 'singer' : 'title')
    });
  },

  backToShareInput() {
    this.setData({ shareStep: 'input', shareError: '' });
  },

  onShareTitleInput(e) {
    this.setData({ sharePreviewTitle: e.detail.value, shareError: '' });
  },

  onShareSingerInput(e) {
    this.setData({ sharePreviewSinger: e.detail.value, shareError: '' });
  },

  swapShareFields() {
    this.setData({
      sharePreviewTitle: this.data.sharePreviewSinger,
      sharePreviewSinger: this.data.sharePreviewTitle,
      shareError: ''
    });
  },

  selectShareChipTarget(e) {
    const target = e.currentTarget.dataset.target;
    if (target === 'title' || target === 'singer') this.setData({ shareChipTarget: target });
  },

  applyShareChip(e) {
    const val = e.currentTarget.dataset.value || '';
    if (!val) return;
    const key = this.data.shareChipTarget === 'singer' ? 'sharePreviewSinger' : 'sharePreviewTitle';
    this.setData({ [key]: val, shareError: '' });
  },

  confirmShareResult() {
    const songTitle = String(this.data.sharePreviewTitle || '').trim();
    const songSinger = String(this.data.sharePreviewSinger || '').trim();
    if (songTitle.length > 50) {
      this.setData({ shareError: '歌名超过 50 字上限，请精简或点选下方短词块' });
      return;
    }
    if (songSinger.length > 50) {
      this.setData({ shareError: '歌手 / 来源超过 50 字上限，请精简或点选下方短词块' });
      return;
    }
    this.setData({
      title: songTitle,
      remark: songSinger
    });
    this.closeShareDrawer();
    feedback.showToast(this, { title: '已填入点歌表单', icon: 'success' });
  },

  // 提交内容
  onPageScroll(e) {
    const overlay = typeof this.selectComponent === 'function' ? this.selectComponent('#holidayOverlay') : null;
    if (overlay && typeof overlay.setScrollTop === 'function') overlay.setScrollTop(e && e.scrollTop);
  },

  async submitRequest() {
    if (this._homeUnloaded) return;
    if (this.data.loading) return;
    const { weeklyCode, title, remark, specialNote } = this.data;

    // 1. 前端基础校验
    if (!weeklyCode) return feedback.showToast(this, { title: '请输入本周验证码', icon: 'none' });
    if (!title) return feedback.showToast(this, { title: '请输入歌名', icon: 'none' });
    if (!remark) return feedback.showToast(this, { title: '请输入歌手或来源', icon: 'none' });

    if (title.trim() && !normalizeSongNameClient(title)) {
      const confirmed = await new Promise(resolve => {
        if (typeof wx.showModal !== 'function') return resolve(true);
        wx.showModal({
          title: '纯符号歌名确认',
          content: '检测到歌名为纯符号，请确认后提交避免浪费点歌次数',
          confirmText: '继续提交',
          cancelText: '返回修改',
          success: modalRes => resolve(Boolean(modalRes && modalRes.confirm)),
          fail: () => resolve(false)
        });
      });
      if (!confirmed || this._homeUnloaded) return;
    }

    this.setData({ loading: true });
    feedback.showLoading(this, { title: '提交中…', mask: true });
    try {
      // 2. 调用云函数
      const res = await cloudCall({
        name: 'checkWeeklyCode',
        data: {
          weeklyCode,
          title,
          remark,
          specialNote
        }
      });

      if (this._homeUnloaded) return;
      if (res.result.success) {
        const count = res.result.totalSubmissions;
        const countText = count ? `（本周第 ${count} 次提交）` : '';

        feedback.showToast(this, { title: '提交成功', icon: 'success' });
        if (this.data.holidayTheme === 'christmas') {
          const overlay = typeof this.selectComponent === 'function' ? this.selectComponent('#holidayOverlay') : null;
          if (overlay && typeof overlay.burst === 'function') overlay.burst('confetti');
        }
        // 缓存提交信息（含 week_key，防止跨周误显示）
        const weekKey = this.getWeekKey();
        wx.setStorageSync(lastSubmissionKey(), {
          week_key: weekKey,
          song_name: title,
          remark: remark,
          special_note: specialNote
        });
        // 提交成功：作废可能还在途中的旧状态检查，避免把“已提交”又改回未提交。
        this._statusToken = (this._statusToken || 0) + 1;
        this.setData({
          weeklyCode: '',
          title: '',
          remark: '',
          specialNote: '',
          hasSubmitted: true,
          statusReady: true,
          focusedField: '',
          ...homePresentation.submissionView({ song_name: title, singer: remark, special_note: specialNote }),
          schedulePublished: false,
          ...(typeof count === 'number' ? { totalSubmissions: count } : {})
        });
        this.showStatusMessage(`已提交，请等待抽取 ${countText}`);
      } else {
        feedback.showToast(this, { title: res.result.message, icon: 'none' });
        if (['ALREADY_SUBMITTED', 'SUBMISSION_UNCERTAIN'].includes(res.result.code)) await this.checkTimeAndSubmission();
      }
    } catch (err) {
      if (this._homeUnloaded) return;
      feedback.showToast(this, { title: '暂时无法确认提交结果，正在同步；填写内容已保留', icon: 'none' });
      await this.checkTimeAndSubmission();
    } finally {
      if (!this._homeUnloaded) this.setData({ loading: false });
      feedback.hideLoading(this);
    }
  },

  // 标题骰子的隐藏入口；本次首页实例解锁后可以反复打开。
  onSecretDiceTap() {
    if (this._diceUnlocking) return;
    const dice = this.selectComponent('#easterDice');
    if (this._diceUnlocked) { if (dice) dice.open(); return; }
    if (!this._diceTapTarget) this._diceTapTarget = unlockTapCount(this.data.isTestMode);
    this._diceTapCount = (this._diceTapCount || 0) + 1;
    const finalTap = this._diceTapCount >= this._diceTapTarget;
    const progress = Math.min(1, this._diceTapCount / this._diceTapTarget);
    const name = this._diceTapCount % 2 ? 'a' : 'b';
    this.setData({ diceShakeStyle: `--tilt:${4 + progress * 26}deg;--lift:${-1 - progress * 5}rpx;animation:secret-wiggle-${name} ${finalTap ? '.11s linear 14' : `${.3 - progress * .12}s ease-in-out 2`};` });
    if (!finalTap) return;
    this._diceUnlocking = true;
    this._diceUnlockTimer = setTimeout(() => {
      this._diceUnlockTimer = null; this._diceUnlocking = false; this._diceUnlocked = true;
      this.setData({ diceShakeStyle: '' });
      if (dice) dice.open();
    }, 1540);
  },

  cancelDiceShake() {
    if (this._diceUnlockTimer) clearTimeout(this._diceUnlockTimer);
    this._diceUnlockTimer = null;
    if (this._diceUnlocking) this._diceTapCount = Math.max(0, this._diceTapTarget - 1);
    this._diceUnlocking = false;
    this.setData({ diceShakeStyle: '' });
  },

  onResetDiceGate(e) {
    if (!this.data.isTestMode || !this.data.userInfo || this.data.userInfo.role !== 'superadmin') return;
    this.cancelDiceShake(); this._diceUnlocked = false; this._diceTapCount = 0;
    this._diceTapTarget = unlockTapCount(!e.detail.normal);
    feedback.showToast(this, { title: e.detail.normal ? '已重置随机5–20次入口' : '已重置5次入口', icon: 'none' });
  },

  // 跳转排期页
  goPlaylist() {
    wx.navigateTo({ url: '/pages/playlist/index' });
  },

  goHistory() {
    wx.navigateTo({ url: '/pages/playlist/index?tab=1' });
  },

  goHelp() {
    wx.navigateTo({ url: '/pages/help/index' });
  },

  goMy() { wx.navigateTo({ url: '/pages/my/index' }); },

  // 跳转关于页
  goAbout() {
    wx.navigateTo({ url: '/pages/about/index' });
  },

  // 管理员入口跳转
  goAdmin() {
    // 管理员身份以 getUserInfo 返回的云端角色为准，避免换设备后因本地缓存缺失重复验证
    const role = this.data.userInfo && this.data.userInfo.role;
    const isAdmin = role === 'admin' || role === 'superadmin';
    const url = isAdmin ? '/pages/admin/admin' : '/pages/admin/login';
    wx.navigateTo({ url: url, fail: err => {
      console.warn('管理页面跳转失败:', err && err.errMsg || '未知原因');
      feedback.showToast(this, { title: '页面未能打开，请重新编译后重试', icon: 'none' });
    } });
  }
})));
