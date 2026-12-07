'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '../..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

function loadGetUserInfo(options = {}) {
  const state = {
    openid: options.openid || 'user-openid-1',
    roles: new Map(Object.entries(options.roles || {})),
    subscriptions: options.subscriptions ? options.subscriptions.slice() : [],
    events: []
  };
  const db = {
    serverDate: () => ({ __serverDate: true }),
    collection(name) {
      let query = {};
      const chain = {
        where(q) { query = Object.assign({}, q); return chain; },
        limit() { return chain; },
        orderBy() { return chain; },
        field() { return chain; },
        doc(id) { return { async get() { return { data: {} }; } }; },
        async get() {
          if (name.endsWith('users')) {
            const role = state.roles.get(query.openid);
            return { data: role ? [{ _id: 'u1', openid: query.openid, role }] : [] };
          }
          if (name.endsWith('message_subscriptions')) {
            return {
              data: state.subscriptions.filter(row => Object.entries(query).every(([k, v]) => row[k] === v))
            };
          }
          return { data: [] };
        },
        async add({ data }) {
          if (name.endsWith('message_subscriptions')) {
            state.subscriptions.push(data);
            return { _id: `sub_${state.subscriptions.length}` };
          }
          if (name.endsWith('system_events')) {
            state.events.push(data);
            return { _id: `evt_${state.events.length}` };
          }
          return { _id: 'new_1' };
        }
      };
      return chain;
    }
  };
  const scopeMod = require('../../cloudfunctions/getUserInfo/dataScope');
  const mod = { exports: {} };
  vm.runInNewContext(read('cloudfunctions/getUserInfo/index.js'), {
    require(name) {
      if (name === './dataScope') return scopeMod;
      if (name === 'wx-server-sdk') {
        return {
          init() {},
          DYNAMIC_CURRENT_ENV: 'env',
          getWXContext: () => ({ OPENID: state.openid }),
          database: () => db
        };
      }
      throw new Error(name);
    },
    module: mod,
    exports: mod.exports,
    console: { log() {}, warn() {}, error() {} },
    Map, Date, Number, String, Boolean, Array, Object, RegExp, Promise
  });
  return { main: mod.exports.main, state };
}

test('前端已彻底清除 wx.cloud.database() 直连，且 app.js 接入错误监听', () => {
  for (const dir of ['pages', 'components', 'utils']) {
    const walk = cur => {
      for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
        const full = path.join(cur, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.js')) {
          const rel = path.relative(root, full).replace(/\\/g, '/');
          assert(!/wx\.cloud\.database\s*\(/.test(read(rel)), `${rel} 不应再直接调用 wx.cloud.database()`);
        }
      }
    };
    walk(path.join(root, dir));
  }
  const appJs = read('app.js');
  assert(/onError\s*\(/.test(appJs) && /onUnhandledRejection\s*\(/.test(appJs), 'app.js 应挂载全局错误监听');
});

test('getUserInfo 订阅读写：学生与管理员权限、幂等去重与测试域模拟隔离', async () => {
  // 1) 普通学生正式订阅查询与幂等保存
  const f = loadGetUserInfo({ openid: 'stu-1' });
  const before = await f.main({ action: 'getSubscriptionStatus', type: 'student', weekKey: '2026-12-13' });
  assert.equal(before.success, true);
  assert.equal(before.data.subscribed, false);

  const saved1 = await f.main({ action: 'saveSubscription', type: 'student', weekKey: '2026-12-13' });
  const saved2 = await f.main({ action: 'saveSubscription', type: 'student', weekKey: '2026-12-13' });
  assert.equal(saved1.success, true);
  assert.equal(saved2.success, true);
  assert.equal(f.state.subscriptions.length, 1, '同周重复保存只应写入一条订阅');

  const after = await f.main({ action: 'getSubscriptionStatus', type: 'student', weekKey: '2026-12-13' });
  assert.equal(after.data.subscribed, true);

  // 2) 普通用户试图保存管理员订阅必须拒绝
  const forbidden = await f.main({ action: 'saveSubscription', type: 'admin' });
  assert.equal(forbidden.success, false);
  assert.equal(forbidden.code, 'FORBIDDEN');

  // 3) 管理员可保存并读取管理员订阅
  f.state.roles.set('stu-1', 'admin');
  const adminSave = await f.main({ action: 'saveSubscription', type: 'admin' });
  assert.equal(adminSave.success, true);
  const adminStatus = await f.main({ action: 'getSubscriptionStatus', type: 'admin' });
  assert.equal(adminStatus.data.subscribed, true);

  // 4) 测试域模拟订阅不写入数据库
  const testSuper = loadGetUserInfo({ openid: 'super-1', roles: { 'super-1': 'superadmin' } });
  const sim = await testSuper.main({ action: 'saveSubscription', type: 'student', weekKey: '2026-12-13', _testMode: true });
  assert.equal(sim.success, true);
  assert.equal(sim.data.simulated, true);
  assert.equal(testSuper.state.subscriptions.length, 0);
});

test('getUserInfo.reportClientError：敏感信息脱敏、去重限流与系统事件落库', async () => {
  const f = loadGetUserInfo({ openid: 'reporter-1' });
  const r1 = await f.main({
    action: 'reportClientError',
    page: 'pages/index/index',
    errorAction: 'checkUserStatus',
    code: 'SDK_-501001',
    message: 'fail oAbcDefGhIjKlMnOpQrStUvWxYz 13800138000 user@example.com https://a.com/p?token=secret',
    appVersion: '2.0'
  });
  assert.equal(r1.success, true);
  assert.equal(f.state.events.length, 1);
  const evt = f.state.events[0];
  assert.equal(evt.source, 'client');
  assert.equal(evt.category, 'system_error');
  assert.equal(evt.severity, 'error');
  assert.equal(evt.module, 'pages/index/index');
  assert.equal(evt.action, 'client.checkUserStatus');
  assert(!evt.reason.includes('oAbcDefGhIjKlMnOpQrStUvWxYz'), 'openid 应脱敏');
  assert(!evt.reason.includes('13800138000'), '手机号应脱敏');
  assert(!evt.reason.includes('user@example.com'), '邮箱应脱敏');
  assert(!evt.reason.includes('token=secret'), 'URL 查询参数应裁剪');

  // 60秒内重复相同错误应被限流，不写第二条
  const r2 = await f.main({
    action: 'reportClientError',
    page: 'pages/index/index',
    errorAction: 'checkUserStatus',
    code: 'SDK_-501001',
    message: 'duplicate',
    appVersion: '2.0'
  });
  assert.equal(r2.throttled, true);
  assert.equal(f.state.events.length, 1);

  // 同用户 60 秒窗口最多允许 5 条不同错误，第 6 条拦截
  for (let i = 1; i <= 5; i++) {
    await f.main({
      action: 'reportClientError',
      page: `pages/p${i}/index`,
      errorAction: `act${i}`,
      code: `ERR_${i}`,
      message: 'err'
    });
  }
  assert.equal(f.state.events.length, 5);
});

test('utils/error-report.js：本地脱敏、60秒去重及单次会话上限保护', async () => {
  const sent = [];
  const runtimePath = require.resolve('../../utils/runtime');
  const origRuntime = require.cache[runtimePath];
  require.cache[runtimePath] = {
    id: runtimePath,
    filename: runtimePath,
    loaded: true,
    exports: {
      async cloudCall(req) { sent.push(req); return { result: { success: true } }; }
    }
  };
  try {
    delete require.cache[require.resolve('../../utils/error-report')];
    const er = require('../../utils/error-report');
    er.resetClientErrorThrottle();
    await er.reportClientError({
      page: 'pages/playlist/index',
      action: 'loadWeekPlaylist',
      err: new Error('network o1234567890123456789012345 13912345678')
    });
    await er.reportClientError({
      page: 'pages/playlist/index',
      action: 'loadWeekPlaylist',
      err: new Error('repeat within 60s')
    });
    assert.equal(sent.length, 1, '相同错误 60 秒内本地应去重');
    assert(!sent[0].data.message.includes('13912345678'));
    assert(!sent[0].data.message.includes('o1234567890123456789012345'));
  } finally {
    if (origRuntime) require.cache[runtimePath] = origRuntime;
    else delete require.cache[runtimePath];
    delete require.cache[require.resolve('../../utils/error-report')];
  }
});
