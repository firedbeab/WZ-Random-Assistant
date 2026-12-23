const { APP_VERSION } = require('../../utils/version');
const theme = require('../../utils/theme');
const feedback = require('../../utils/admin-feedback');
const community = require('../../utils/community');
const { isTestMode } = require('../../utils/runtime');
const pollBadge = require('../../utils/poll-badge');
const { createTabSwipe } = require('../../utils/tab-swipe');
const VOTE_DEBOUNCE_MS = 400;

const feedbackTabSwipe = createTabSwipe({
  stateKey: '_tabTouch',
  canStart() {
    return !this.data.busy && !this.data.focusedField && !this.data.focusedKeyboardId;
  },
  onSwipe(dir) {
    if ((dir > 0 && this.data.tab === 'feedback') || (dir < 0 && this.data.tab === 'polls')) {
      this.switchTab({ currentTarget: { dataset: { tab: dir > 0 ? 'polls' : 'feedback' } } });
    }
  }
});
Page(theme.page(feedback.page({
  onPageScroll: theme.onHolidayScroll,
  data: { appVersion: APP_VERSION, tab: 'feedback', categories: ['使用问题', '功能建议', '其他'], category: '使用问题', content: '',
    version: APP_VERSION, isTestMode: isTestMode(), entries: [], polls: [], loading: true, error: '', hasMore: false, offset: 0,
    sheet: '', sheetClosing: false, dirty: false, busy: false, detail: null, endedExpanded:false, activePolls:[], endedPolls:[],
    hasUnreadReply: false, hasUnseenPoll: false },
  ...community.sheetMethods,
  onLoad() {
    this._alive = true;
    this._requestId = community.requestId();
    this._voteTrack = new Map();
    const hasReply = typeof pollBadge.hasUnreadFeedbackReply === 'function' && pollBadge.hasUnreadFeedbackReply();
    const hasPoll = typeof pollBadge.hasUnseenPoll === 'function' && pollBadge.hasUnseenPoll();
    if (!hasReply && hasPoll) {
      this.setData({ tab: 'polls', hasUnreadReply: false, hasUnseenPoll: false });
      pollBadge.markPollsSeen();
    } else {
      this.setData({ hasUnreadReply: hasReply, hasUnseenPoll: hasPoll });
    }
    this.load();
  },
  onShow() {
    const hasReply = typeof pollBadge.hasUnreadFeedbackReply === 'function' && pollBadge.hasUnreadFeedbackReply();
    const hasPoll = this.data.tab === 'polls'
      ? false
      : (typeof pollBadge.hasUnseenPoll === 'function' && pollBadge.hasUnseenPoll());
    if (hasReply !== this.data.hasUnreadReply || hasPoll !== this.data.hasUnseenPoll) {
      this.setData({ hasUnreadReply: hasReply, hasUnseenPoll: hasPoll });
    }
  },
  onUnload() {
    this._alive = false;
    clearTimeout(this._sheetTimer);
    if (this._voteTrack) {
      for (const [id, entry] of this._voteTrack.entries()) {
        if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
        const current = this.data.polls.find(p => p._id === id);
        if (current && !entry.inFlight && entry.baseline && current.choice !== entry.baseline.choice && current.choice >= 0) {
          community.api('vote', { id, choice: current.choice }).catch(() => {});
        }
      }
      this._voteTrack.clear();
    }
  },
  async onPullDownRefresh() { if (!this.data.busy) await this.load(); wx.stopPullDownRefresh(); },
  switchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    if (this.data.busy || !['feedback', 'polls'].includes(tab) || tab === this.data.tab) return;
    if (tab === 'polls' && typeof pollBadge.markPollsSeen === 'function') pollBadge.markPollsSeen();
    this.setData({ tab, error: '', hasMore: false, offset: 0, ...(tab === 'polls' ? { hasUnseenPoll: false } : {}) });
    this.load();
  },
  goHistory() { wx.navigateTo({ url: '/pages/feedback/history' }); },
  onTabTouchStart: feedbackTabSwipe.start,
  onTabTouchMove: feedbackTabSwipe.move,
  onTabTouchCancel: feedbackTabSwipe.cancel,
  onTabTouchEnd: feedbackTabSwipe.end,
  inputContent(e) { this.setData({ content: e.detail.value }); },
  selectCategory(e) { this.setData({ category: e.currentTarget.dataset.category }); },
  async load(more = false) {
    if (more && this.data.loading) return;
    const tab = this.data.tab;
    if (tab !== 'polls') {
      this._seq = (this._seq || 0) + 1;
      this.setData({ loading: false, error: '' });
      return;
    }
    const seq = this._seq = (this._seq || 0) + 1;
    this.setData({ loading: true, error: '' });
    try {
      const result = await community.api('listPolls', { offset: more ? this.data.offset : 0 });
      if (!this._alive || seq !== this._seq) return;
      const items = result.items.map(community.pollView);
      const combined = more ? this.data.polls.concat(items) : items;
      this.setData({ polls: [...new Map(combined.map(item => [item._id, item])).values()], hasMore: result.hasMore, offset: result.offset });
      this.updatePollGroups();
      if (typeof pollBadge.markPollsSeen === 'function') {
        const latestActiveAt = items.filter(item => !item.ended).reduce((max, item) => Math.max(max, item.createdAt || 0), 0);
        pollBadge.markPollsSeen(latestActiveAt);
      }
    } catch (e) { if (this._alive && seq === this._seq) this.setData({ error: e.message }); }
    finally { if (this._alive && seq === this._seq) this.setData({ loading: false }); }
  },
  loadMore() { if (!this.data.busy) this.load(true); },
  retry() { this.load(); },
  updatePollGroups(){this.setData({activePolls:this.data.polls.filter(p=>!p.ended),endedPolls:this.data.polls.filter(p=>p.ended)});},
  toggleEnded(){this.setData({endedExpanded:!this.data.endedExpanded});},
  async submit() {
    if (this.data.busy) return;
    if (this.data.content.trim().length < 2) { feedback.showToast(this, { title: '请至少填写两个字，描述具体一点更方便处理。' }); return; }
    this.setData({ busy: true }); feedback.showLoading(this, { title: '正在提交反馈', mask: true });
    const content = this.data.content, category = this.data.category;
    // 同一请求失败后保留编号；正文发生变化才成为新请求，避免网络重试重复入库。
    const signature = category + '\n' + content;
    if (signature !== this._requestSignature) { this._requestSignature = signature; this._requestId = community.requestId(); }
    try {
      await community.api('submitFeedback', { category, content, version: this.data.version, requestId: this._requestId });
      if (!this._alive) return;
      this.setData({ content: '' }); this._requestSignature = null;
      feedback.showToast(this, { title: '反馈已收到，可在我的反馈查看进度', icon: 'success' }); await this.load();
    } catch (e) { this.fail(e); }
    finally { if (this._alive) { this.setData({ busy: false }); feedback.hideLoading(this); } }
  },
  vote(e) {
    const id = e.currentTarget.dataset.id, choice = Number(e.currentTarget.dataset.choice);
    const previous = this.data.polls.find(poll => poll._id === id);
    if (!previous || previous.ended || !Number.isInteger(choice) || choice < 0 || choice >= previous.options.length || choice === previous.choice) return;
    if (!this._voteTrack) this._voteTrack = new Map();
    let track = this._voteTrack.get(id);
    if (!track) {
      track = { baseline: previous, timer: null, inFlight: false, queued: false };
      this._voteTrack.set(id, track);
    } else if (!track.baseline) {
      track.baseline = previous;
    }

    // Before the first vote the server deliberately hides counts. Show the
    // choice immediately without fabricating results or revealing hidden data.
    const total = previous.total + (previous.choice < 0 ? 1 : 0);
    const options = previous.resultsVisible ? previous.options.map((option, index) => {
      const count = Math.max(0, option.count + (index === choice ? 1 : 0) - (index === previous.choice ? 1 : 0));
      return { ...option, count, percent: total ? Math.round(count / total * 100) : 0 };
    }) : previous.options;
    const optimistic = { ...previous, choice, total, options };
    this._seq = (this._seq || 0) + 1;
    this.setData({ loading: false, polls: this.data.polls.map(poll => poll._id === id ? optimistic : poll) });
    this.updatePollGroups();

    if (track.timer) { clearTimeout(track.timer); track.timer = null; }
    if (track.inFlight) track.queued = true;
    return new Promise(resolve => {
      if (track.resolvePending) track.resolvePending({ superseded: true });
      track.resolvePending = resolve;
      track.timer = setTimeout(async () => {
        track.timer = null;
        await this.flushVote(id);
      }, VOTE_DEBOUNCE_MS);
    });
  },
  async flushVote(id) {
    if (!this._alive || !this._voteTrack) return;
    const track = this._voteTrack.get(id);
    if (!track) return;
    if (track.inFlight) { track.queued = true; return; }
    const current = this.data.polls.find(poll => poll._id === id);
    const base = track.baseline;
    if (!current || !base || current.choice === base.choice) {
      track.baseline = null;
      if (track.resolvePending) { const fn = track.resolvePending; track.resolvePending = null; fn({ unchanged: true }); }
      return;
    }

    track.inFlight = true;
    const sentChoice = current.choice;
    try {
      await community.api('vote', { id, choice: sentChoice });
      if (!this._alive) return;
      track.baseline = { ...current, choice: sentChoice };
      if (!track.timer && !track.queued) {
        track.baseline = null;
        if (track.resolvePending) { const fn = track.resolvePending; track.resolvePending = null; fn({ voted: true }); }
        await this.load();
      }
    } catch (e) {
      if (this._alive && !track.timer && !track.queued) {
        this.setData({ polls: this.data.polls.map(poll => poll._id === id ? base : poll) });
        this.updatePollGroups();
        track.baseline = null;
        this.fail(e);
        if (track.resolvePending) { const fn = track.resolvePending; track.resolvePending = null; fn({ error: e }); }
        if (['POLL_CLOSED', 'POLL_HIDDEN', 'NOT_FOUND'].includes(e.code) && this._alive) await this.load();
      }
    } finally {
      track.inFlight = false;
      if (track.queued && this._alive) {
        track.queued = false;
        this.flushVote(id);
      }
    }
  }
})));
