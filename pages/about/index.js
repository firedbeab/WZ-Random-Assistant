const { APP_VERSION } = require('../../utils/version');
const feedback = require('../../utils/admin-feedback');
const theme = require('../../utils/theme');
const pollBadge = require('../../utils/poll-badge');
Page(theme.page(feedback.notifications({
  data: { appVersion: APP_VERSION, hasUnseenPoll: false, noticeLabel: '' },
  onShow() {
    const unseen = typeof pollBadge.hasUnseenPoll === 'function' ? pollBadge.hasUnseenPoll() : false;
    const noticeLabel = typeof pollBadge.getUserNoticeLabel === 'function' ? pollBadge.getUserNoticeLabel() : (unseen ? '新投票' : '');
    this.setData({ hasUnseenPoll: unseen, noticeLabel });
  },

  goHelp() {
    wx.navigateTo({ url: '/pages/help/index' });
  },

  // 跳转管理员登录
  goAdminLogin() {
    wx.navigateTo({ url: '/pages/admin/login' });
  },

  goFeedback() { wx.navigateTo({ url: '/pages/feedback/index' }); },
  goChangelog() { wx.navigateTo({ url: '/pages/changelog/index' }); },
  onPageScroll(e) {
    const overlay = typeof this.selectComponent === 'function' ? this.selectComponent('#holidayOverlay') : null;
    if (overlay && typeof overlay.setScrollTop === 'function') overlay.setScrollTop(e && e.scrollTop);
  },
  tapHolidayTree() {
    if (this.data.holidayTheme !== 'christmas') return;
    const overlay = typeof this.selectComponent === 'function' ? this.selectComponent('#holidayOverlay') : null;
    if (overlay && typeof overlay.burst === 'function') overlay.burst('festive');
    const title = (this.data.holidayConfig && this.data.holidayConfig.aboutWhisper) || '圣诞快乐，愿下一首歌刚好温暖你';
    feedback.showToast(this, { title, icon: 'none' });
  },

  // 查看隐私保护指引
  openPrivacy() {
    wx.openPrivacyContract({
      fail: () => {
        feedback.showToast(this, { title: '暂无隐私协议', icon: 'none' });
      }
    });
  }
})));
