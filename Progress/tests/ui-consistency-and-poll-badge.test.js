'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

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

  badge.syncLatestActivePollAt(0);
  assert.equal(badge.hasUnseenPoll(), false);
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
