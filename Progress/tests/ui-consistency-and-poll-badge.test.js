'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

test('单行菜单保留消息提醒，紧凑页头和右上装饰独立定位', () => {
  for (const name of ['my', 'about', 'changelog', 'help']) {
    const xml = read(`pages/${name}/index.wxml`);
    assert.match(xml, /class="info-head [^"]*compact-head/);
    assert.doesNotMatch(xml, /info-desc|profile-entry-caption/);
    if (name === 'my' || name === 'about') {
      assert.match(xml, /class="new-poll-pill">{{noticeLabel}}/);
      assert.equal((xml.match(/class="[^"]* profile-entry"/g) || []).length, 4);
    }
  }
  const css = read('styles/info-pages.wxss');
  assert.match(css, /(?:^|})\s*\.page-ornament\s*\{[^}]*position:\s*absolute/);
  assert.doesNotMatch(css, /\.info-heading-row[^{}]*\{[^}]*position:\s*absolute/);
});

test('保留输入限制、隐私提醒和长按操作，入选详情只标一次期次', () => {
  const home = read('pages/index/index.wxml');
  assert.match(home, /提交后不可修改/);
  assert.match(home, /bindtap="openShareDrawer"/);
  const feedback = read('pages/feedback/index.wxml');
  assert.match(feedback, /请勿填写密码、手机号/);
  assert.match(feedback, /截止前可以修改选择/);
  assert.match(feedback, /hasUnreadReply/);
  const playlist = read('pages/playlist/index.wxml');
  assert.match(playlist, /wx:if="{{playlistTotal > 0}}">长按曲目复制/);
  assert.match(playlist, /bindlongpress="copyItem"/);
  const detail = read('pages/likes/index.wxml');
  assert.equal((detail.match(/detail\.placement\.periodDate/g) || []).length, 1);
  assert.match(detail, /wx:if="{{detail\.kind === 'likes'}}"><text>所属期次/);
});

test('poll-badge: 首页红点、我的/关于引导与进入功能投票后自动切换并清零，数据域隔离', () => {
  const storage = new Map();
  let mode = 'prod';
  const wx = {
    getStorageSync: k => storage.get(k),
    setStorageSync: (k, v) => storage.set(k, v),
    removeStorageSync: k => storage.delete(k)
  };
  const runtime = {
    storageKey: key => `${mode}_${key}`
  };
  const mod = { exports: {} };
  vm.runInNewContext(read('utils/poll-badge.js'), {
    module: mod,
    exports: mod.exports,
    wx,
    Map,
    Number,
    Math,
    require: name => name.includes('runtime') ? runtime : {}
  });
  const badge = mod.exports;
  assert.equal(badge.hasUnseenPoll(), false);

  badge.syncLatestActivePollAt(1000);
  assert.equal(badge.hasUnseenPoll(), true);

  // 切换到 test 域应独立，不混用 prod 状态
  mode = 'test';
  assert.equal(badge.hasUnseenPoll(), false);
  mode = 'prod';
  assert.equal(badge.hasUnseenPoll(), true);

  // 查看投票后全部清除；发布更新的投票会再次亮起；停止/过期后灭掉
  badge.markPollsSeen(1000);
  assert.equal(badge.hasUnseenPoll(), false);

  badge.syncLatestActivePollAt(2000);
  assert.equal(badge.hasUnseenPoll(), true);

  // 未读回复优先级高于新投票；看完回复后回落显示新投票；超管待处理反馈同步与域隔离
  assert.equal(badge.getUserNoticeLabel(), '新投票');
  badge.syncUnreadFeedbackReplyCount(2);
  assert.equal(badge.hasUnreadFeedbackReply(), true);
  assert.equal(badge.hasUserNotice(), true);
  assert.equal(badge.getUserNoticeLabel(), '新回复');
  badge.decrementUnreadFeedbackReplyCount();
  assert.equal(badge.getUnreadFeedbackReplyCount(), 1);
  assert.equal(badge.getUserNoticeLabel(), '新回复');
  badge.decrementUnreadFeedbackReplyCount();
  assert.equal(badge.getUnreadFeedbackReplyCount(), 0);
  assert.equal(badge.getUserNoticeLabel(), '新投票');

  badge.syncLatestActivePollAt(0);
  assert.equal(badge.hasUserNotice(), false);
  assert.equal(badge.getUserNoticeLabel(), '');

  assert.equal(badge.hasAdminPendingFeedback(), false);
  badge.syncAdminPendingFeedback(true);
  assert.equal(badge.hasAdminPendingFeedback(), true);
  mode = 'test';
  assert.equal(badge.hasAdminPendingFeedback(), false);
  mode = 'prod';
  badge.syncAdminPendingFeedback(false);
  assert.equal(badge.hasAdminPendingFeedback(), false);

  // 普通管理员/超管：待审歌单、新验证码红点及首页管理后台汇总
  assert.equal(badge.hasAdminNotice('user'), false);
  assert.equal(badge.hasAdminNotice('admin'), false);
  badge.syncAdminPendingSchedule(true);
  assert.equal(badge.hasAdminPendingSchedule(), true);
  assert.equal(badge.hasAdminNotice('user'), false);
  assert.equal(badge.hasAdminNotice('admin'), true);
  assert.equal(badge.hasAdminNotice('superadmin'), true);
  badge.syncAdminPendingSchedule(false);
  badge.syncLatestWeeklyCodeAt(3000);
  assert.equal(badge.hasUnseenWeeklyCode(), true);
  assert.equal(badge.hasAdminNotice('admin'), true);
  badge.markWeeklyCodesSeen(3000);
  assert.equal(badge.hasUnseenWeeklyCode(), false);
  assert.equal(badge.hasAdminNotice('admin'), false);
  badge.syncAdminPendingFeedback(true);
  assert.equal(badge.hasAdminNotice('admin'), false);
  assert.equal(badge.hasAdminNotice('superadmin'), true);
});

test('反馈回复/投票接力消除与超管待处理反馈接力契约', async () => {
  const storage = new Map();
  const wxBase = {
    getStorageSync: k => storage.get(k),
    setStorageSync: (k, v) => storage.set(k, v),
    removeStorageSync: k => storage.delete(k),
    stopPullDownRefresh() {},
    navigateTo() {}
  };
  const runtime = {
    isTestMode: () => false,
    storageKey: key => `prod_${key}`
  };
  const badgeMod = { exports: {} };
  vm.runInNewContext(read('utils/poll-badge.js'), {
    module: badgeMod, exports: badgeMod.exports, wx: wxBase, Map, Number, Math,
    require: name => name.includes('runtime') ? runtime : {}
  });
  const badge = badgeMod.exports;

  // 1) 只有新投票时，进反馈中心直接落在功能投票页签并清除投票提醒
  badge.syncLatestActivePollAt(5000);
  badge.syncUnreadFeedbackReplyCount(0);
  const loadFeedbackIndex = () => {
    let def;
    const community = Object.assign({}, require('../../utils/community'), {
      async api(action) {
        if (action === 'listPolls') return { items: [], hasMore: false, offset: 0 };
        return {};
      }
    });
    vm.runInNewContext(read('pages/feedback/index.js'), {
      Page: v => { def = v; }, Map, Number, Array, Boolean, Promise, Set, clearTimeout, setTimeout,
      require: name => name.endsWith('/version') ? { APP_VERSION: '2.0' }
        : name.endsWith('/theme') ? { page: x => x }
          : name.endsWith('/admin-feedback') ? { page: x => x, showToast() {}, showLoading() {}, hideLoading() {} }
            : name.endsWith('/community') ? community
              : name.endsWith('/runtime') ? runtime
                : name.endsWith('/poll-badge') ? badge
                  : require('../../utils/tab-swipe')
    });
    return Object.assign({}, def, { data: structuredClone(def.data), setData(p) { Object.assign(this.data, p); } });
  };

  const pOnlyPoll = loadFeedbackIndex();
  pOnlyPoll.onLoad();
  assert.equal(pOnlyPoll.data.tab, 'polls');
  assert.equal(badge.hasUnseenPoll(), false);

  // 2) 既有未读回复又有新投票时，留在反馈主页，投票页签亮红点；切去投票页签才消除投票红点
  badge.syncLatestActivePollAt(9000);
  badge.syncUnreadFeedbackReplyCount(1);
  const pBoth = loadFeedbackIndex();
  pBoth.onLoad();
  assert.equal(pBoth.data.tab, 'feedback');
  assert.equal(pBoth.data.hasUnreadReply, true);
  assert.equal(pBoth.data.hasUnseenPoll, true);
  assert.equal(badge.hasUnseenPoll(), true);
  pBoth.switchTab({ currentTarget: { dataset: { tab: 'polls' } } });
  assert.equal(pBoth.data.tab, 'polls');
  assert.equal(pBoth.data.hasUnseenPoll, false);
  assert.equal(badge.hasUnseenPoll(), false);
  assert.equal(badge.hasUnreadFeedbackReply(), true);

  // 3) 用户在我的反馈打开未读回复并完成 markRead 后，回到反馈中心立刻清掉新回复标签
  let histDef;
  const histCommunity = Object.assign({}, require('../../utils/community'), {
    async api(action) {
      if (action === 'listMine') {
        return { items: [{ _id: 'f1', category: '建议', content: '希望', status: 'done', createdAt: 1000, updatedAt: 2000, reply: '好', replyVersion: 1, unread: true }], hasMore: false, offset: 1 };
      }
      if (action === 'getFeedback') {
        return { _id: 'f1', category: '建议', content: '希望', status: 'done', createdAt: 1000, updatedAt: 2000, reply: '好', replyVersion: 1, unread: true };
      }
      if (action === 'markRead') {
        return { _id: 'f1', category: '建议', content: '希望', status: 'done', createdAt: 1000, updatedAt: 2000, reply: '好', replyVersion: 1, unread: false };
      }
      return {};
    }
  });
  vm.runInNewContext(read('pages/feedback/history.js'), {
    Page: v => { histDef = v; }, Map, clearTimeout,
    require: name => name.endsWith('/theme') ? { page: x => x }
      : name.endsWith('/admin-feedback') ? { page: x => x }
        : name.endsWith('/poll-badge') ? badge
          : histCommunity
  });
  const histPage = Object.assign({}, histDef, { data: structuredClone(histDef.data), setData(p) { Object.assign(this.data, p); } });
  histPage.onLoad();
  await histPage.load();
  await histPage.openFeedback({ currentTarget: { dataset: { id: 'f1' } } });
  assert.equal(badge.hasUnreadFeedbackReply(), false);
  pBoth.switchTab({ currentTarget: { dataset: { tab: 'feedback' } } });
  pBoth.onShow();
  assert.equal(pBoth.data.hasUnreadReply, false);

  // 4) 超管后台反馈页同步 pendingFeedback 红点状态
  badge.syncAdminPendingFeedback(true);
  let adminFbDef;
  let adminEntries = [{ _id: 'fb1', category: '问题', content: 'x', status: 'received', createdAt: 1000, updatedAt: 1000, reply: '', revision: 1 }];
  const adminCommunity = Object.assign({}, require('../../utils/community'), {
    async api(action) {
      if (action === 'adminList') return { items: adminEntries, hasMore: false, offset: adminEntries.length };
      return {};
    }
  });
  vm.runInNewContext(read('pages/admin/feedback.js'), {
    Page: v => { adminFbDef = v; }, Map, Set, Array, Number, clearTimeout,
    require: name => name.endsWith('/theme') ? { page: x => x }
      : name.endsWith('/admin-feedback') ? { page: x => x }
        : name.endsWith('/runtime') ? runtime
          : name.endsWith('/poll-badge') ? badge
            : name.endsWith('/tab-swipe') ? require('../../utils/tab-swipe')
              : adminCommunity
  });
  const adminFbPage = Object.assign({}, adminFbDef, { data: structuredClone(adminFbDef.data), setData(p) { Object.assign(this.data, p); } });
  await adminFbPage.onLoad();
  assert.equal(badge.hasAdminPendingFeedback(), true);
  adminEntries = [{ _id: 'fb1', category: '问题', content: 'x', status: 'handling', createdAt: 1000, updatedAt: 2000, reply: '在看了', revision: 2 }];
  await adminFbPage.load();
  assert.equal(badge.hasAdminPendingFeedback(), false);

  // 5) 关键 WXML 接力标记存在
  assert.match(read('pages/index/index.wxml'), /wx:if="\{\{hasAdminNotice\}\}" class="admin-link-dot"/);
  assert.match(read('pages/index/index.wxml'), /hasUserNotice \|\| hasUnseenPoll/);
  assert.match(read('pages/my/index.wxml'), /wx:if="\{\{noticeLabel\}\}"/);
  assert.match(read('pages/about/index.wxml'), /wx:if="\{\{noticeLabel\}\}"/);
  assert.match(read('pages/feedback/index.wxml'), /tab-red-dot/);
  assert.match(read('pages/feedback/index.wxml'), /new-reply-pill/);
  assert.match(read('pages/admin/admin.wxml'), /wx:if="\{\{hasPendingSchedule\}\}" class="admin-tab-dot"/);
  assert.match(read('pages/admin/admin.wxml'), /wx:if="\{\{hasUnseenWeeklyCode\}\}" class="admin-tab-dot"/);
  assert.match(read('pages/admin/admin.wxml'), /admin-tab-dot/);
  assert.match(read('pages/admin/admin.wxml'), /admin-new-pill/);
});

test('全站输入框聚焦统一为柔化外发光且无主题色硬边框，后台反馈页支持横滑，抽屉标题栏均可下滑关闭', () => {
  const tokensCss = read('styles/themes.wxss');
  assert.match(tokensCss, /--focus-ring:\s*0 0 0 2rpx rgba\([^)]+\), 0 0 14rpx 2rpx rgba\(/);

  for (const rel of [
    'pages/index/index.wxss',
    'styles/community.wxss',
    'styles/admin.wxss',
    'components/color-picker/color-picker.wxss',
    'pages/admin/login.wxss',
    'pages/admin/help-editor.wxss',
    'pages/admin/easter-eggs.wxss',
    'pages/admin/console.wxss',
    'pages/admin/admin.wxss'
  ]) {
    const css = read(rel);
    assert.match(css, /box-shadow:\s*var\(--focus-ring\)/, `${rel} 应使用 var(--focus-ring) 柔化外发光`);
    assert(!/\.focused[^}]*border-color:\s*var\(--accent\)/i.test(css), `${rel} 聚焦态不应保留主题色硬边框`);
    assert(!/\.is-focused[^}]*border-color:\s*var\(--accent\)/i.test(css), `${rel} 聚焦态不应保留主题色硬边框`);
  }

  assert(!/\.field:focus\s*\{\s*border-color:\s*var\(--info\)/.test(read('pages/admin/console.wxss')));
  assert(!/box-shadow:\s*none/.test(read('pages/feedback/index.wxss')));

  const adminFeedbackWxml = read('pages/admin/feedback.wxml');
  assert.match(adminFeedbackWxml, /bindtouchstart="onTabTouchStart"/);
  assert.match(adminFeedbackWxml, /feedback-tab-indicator/);

  for (const rel of [
    'pages/my/index.wxml',
    'pages/likes/index.wxml',
    'pages/feedback/history.wxml',
    'pages/admin/feedback.wxml',
    'pages/admin/console.wxml'
  ]) {
    const wxml = read(rel);
    assert.match(wxml, /data-drawer-drag="true"/, `${rel} 抽屉顶部应支持下滑关闭`);
  }
});
