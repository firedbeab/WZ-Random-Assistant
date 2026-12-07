'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');

const root = path.join(__dirname, '../..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

function sha256(content) {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

test('P2 一致性：15 份 dataScope.js 字节完全一致，依赖锁定且空目录已清理', () => {
  const dirs = fs.readdirSync(path.join(root, 'cloudfunctions'), { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => d.name);
  assert.equal(dirs.length, 15);
  const hashes = dirs.map(name => sha256(read(`cloudfunctions/${name}/dataScope.js`)));
  assert.equal(new Set(hashes).size, 1, '全部 15 个云函数的 dataScope.js 必须完全一致');

  const pkg = JSON.parse(read('cloudfunctions/superAdminConsole/package.json'));
  assert.equal(pkg.dependencies['wx-server-sdk'], '~3.0.4');
  assert.equal(fs.existsSync(path.join(root, 'components/appearance-toggle')), false);
  assert.equal(fs.existsSync(path.join(root, 'assets/easter-egg')), false);
});

test('runtime.js：全版本默认正式环境，仅非 release 允许超管切换并持久化', () => {
  let stored = {};
  let envVersion = 'trial';
  const globalData = { isTestMode: false, runtime: null };
  global.getApp = () => ({ globalData });
  global.wx = {
    getAccountInfoSync: () => ({ miniProgram: { envVersion } }),
    getStorageSync: key => stored[key],
    setStorageSync: (key, val) => { stored[key] = val; },
    removeStorageSync: key => { delete stored[key]; }
  };
  try {
    delete require.cache[require.resolve('../../utils/runtime')];
    const rt = require('../../utils/runtime');
    assert.equal(rt.isTestMode(), false, '体验版默认应进入正式环境');
    assert.equal(rt.canSwitchTestMode(), true);
    assert.equal(rt.collectionName('submissions'), 'submissions');

    assert.equal(rt.setTestMode(true), true);
    assert.equal(rt.isTestMode(), true);
    assert.equal(rt.collectionName('submissions'), 'test_submissions');
    assert.equal(globalData.isTestMode, true);

    envVersion = 'release';
    assert.equal(rt.canSwitchTestMode(), false, '正式版禁止切换测试环境');
    assert.equal(rt.isTestMode(), false, '正式版即使本地存在标记也锁死正式环境');
    assert.equal(rt.setTestMode(true), false);
    assert.equal(rt.collectionName('submissions'), 'submissions');
  } finally {
    delete global.wx;
    delete global.getApp;
    delete require.cache[require.resolve('../../utils/runtime')];
  }
});

test('B1/B2/B4/B5/B6 与审计日志云函数契约验证', async () => {
  for (const fn of ['checkWeeklyCode', 'drawWeeklyPlaylist', 'adminAuditPlaylist', 'superAdminConsole']) {
    const src = read(`cloudfunctions/${fn}/index.js`);
    assert(/function resolveSongKey/.test(src), `${fn} 应包含 resolveSongKey 兜底函数`);
  }

  // B5: manageChangelog.delete 只允许删除草稿并清理配图
  const changelogSrc = read('cloudfunctions/manageChangelog/index.js');
  assert(/action === 'delete'/.test(changelogSrc), 'manageChangelog 应支持 delete');
  assert(/已发布的更新日志不能直接删除/.test(changelogSrc), '已发布日志必须先转草稿才能删除');
  assert(/await deleteHelpFiles\(images, scope\)/.test(changelogSrc), '删除草稿日志时需清理未引用图片');

  // B5: manageHelpContent 保存校验 revision 并发锁
  const helpSrc = read('cloudfunctions/manageHelpContent/index.js');
  assert(/event\.revision !== currentRevision/.test(helpSrc), 'manageHelpContent 保存应校验 revision');
  assert(/code: 'CONFLICT'/.test(helpSrc), 'manageHelpContent 冲突应返回 CONFLICT');

  // B6: testTool 删除 runDraw，支持 custom 分模块清理并写 channel.toggle 审计
  const testToolSrc = read('cloudfunctions/testTool/index.js');
  assert(!/action === 'runDraw'/.test(testToolSrc), 'testTool 不应保留废弃的 runDraw 分支');
  assert(/CLEANUP_GROUPS/.test(testToolSrc) && /action === 'clearCustom'/.test(testToolSrc), 'testTool 应支持 6 模块分项清理');
  assert(/action: 'channel\.toggle'/.test(testToolSrc), 'toggleChannel 应写审计日志');
  assert(/isDocNotFoundError/.test(testToolSrc), 'getChannelStatus 应区分缺失文档与数据库故障');

  // checkWeeklyCode B4/B2
  const submitSrc = read('cloudfunctions/checkWeeklyCode/index.js');
  assert(/CHANNEL_CHECK_UNAVAILABLE/.test(submitSrc), 'checkWeeklyCode 应拦截通道配置读取故障');
  assert(/\.limit\(20\)/.test(submitSrc) && /!doc\.expire_date \|\| doc\.expire_date >= bjDateString/.test(submitSrc), 'checkWeeklyCode 应优先命中未过期验证码');

  // manageWeeklyCode & manageAdmins 审计 + drawWeeklyPlaylist 30/90 天清理
  assert(/weekly_code\.add/.test(read('cloudfunctions/manageWeeklyCode/index.js')));
  assert(/admin\.passcode_add/.test(read('cloudfunctions/manageAdmins/index.js')));
  assert(/pruneSystemEvents/.test(read('cloudfunctions/drawWeeklyPlaylist/index.js')));
});

test('键盘避让与 UI 细节回归检查', () => {
  // 全站不应存在 adjust-position="{{true}}"
  const wxmlFiles = [];
  for (const dir of ['pages', 'components', 'templates']) {
    const walk = cur => {
      for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
        const full = path.join(cur, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.wxml')) wxmlFiles.push(path.relative(root, full).replace(/\\/g, '/'));
      }
    };
    walk(path.join(root, dir));
  }
  for (const rel of wxmlFiles) {
    assert(!/adjust-position="\{\{true\}\}"/.test(read(rel)), `${rel} 不应再使用 adjust-position="{{true}}"`);
  }

  // 固定定位抽屉内 textarea 必须启用 fixed="{{true}}"
  assert(/id="keyboard-admin-note"[^>]*fixed="\{\{true\}\}"/.test(read('pages/admin/admin.wxml')));
  assert(/id="keyboard-admin-publish"[^>]*fixed="\{\{true\}\}"/.test(read('pages/admin/admin.wxml')));
  assert(/id="keyboard-edit-note"[^>]*fixed="\{\{true\}\}"/.test(read('pages/admin/console.wxml')));
  assert(/id="keyboard-easter-title"[^>]*fixed="\{\{true\}\}"/.test(read('pages/admin/easter-eggs.wxml')));
  assert(/id="keyboard-admin-feedback-reply"[^>]*fixed="\{\{true\}\}"/.test(read('pages/admin/feedback.wxml')));
  assert(!/max-height:\s*82vh/.test(read('pages/admin/console.wxss')));

  // U1 / U2 / U3 / U4 / U5 / U6
  assert(/wx:if="\{\{detail\.statusLabel\}\}"/.test(read('pages/likes/index.wxml')));
  assert(/\.log-entry\.can-edit \.article-header\{padding-right:84rpx\}/.test(read('pages/changelog/index.wxss')));
  for (const sub of ['pages/admin/feedback.wxml', 'pages/admin/easter-eggs.wxml', 'pages/admin/help-editor.wxml', 'pages/admin/console.wxml']) {
    assert(!/<app-navigation[^>]*\bback\b/.test(read(sub)), `${sub} 应隐藏顶部导航返回箭头`);
  }
  assert(/catchtouchmove="noop"/.test(read('components/privacy-popup/privacy-popup.wxml')));
  assert(/_resolveQueue/.test(read('components/privacy-popup/privacy-popup.js')));
  assert(/data-expire-date="\{\{item\.expire_date\}\}"/.test(read('pages/admin/admin.wxml')));
  assert(!/onCommunityFieldFocus[\s\S]*onKeyboardFieldFocus/.test(read('utils/community.js')));
  assert(/thisWeek\.submitCount/.test(read('pages/admin/admin.wxml')));
  assert(/app\.globalData\.isTestMode/.test(read('pages/admin/admin.js')));
  assert(/deferIcons/.test(read('utils/theme.js')));
  assert(/纯符号歌名确认/.test(read('pages/index/index.js')));
});
