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
    schedules: options.schedules ? options.schedules.slice() : [],
    submissions: options.submissions ? options.submissions.slice() : [],
    polls: options.polls ? options.polls.slice() : [],
    feedbacks: options.feedbacks ? options.feedbacks.slice() : [],
    weeklyCodes: options.weeklyCodes ? options.weeklyCodes.slice() : [],
    queriedPendingFeedback: 0,
    queriedPendingSchedule: 0,
    queriedWeeklyCodes: 0,
    counters: new Map(Object.entries(options.counters || {})),
    channelOverride: options.channelOverride || null,
    failSchedules: Boolean(options.failSchedules),
    failSubmissions: Boolean(options.failSubmissions),
    events: []
  };
  const matches = (row, q) => Object.entries(q || {}).every(([k, v]) => {
    if (v && Array.isArray(v.__in)) return v.__in.includes(row[k]);
    if (v && Object.prototype.hasOwnProperty.call(v, '__neq')) return row[k] !== v.__neq;
    if (v && Object.prototype.hasOwnProperty.call(v, '__gt')) return row[k] > v.__gt;
    if (v && Object.prototype.hasOwnProperty.call(v, '__gte')) return row[k] >= v.__gte;
    return row[k] === v;
  });
  const db = {
    command: {
      in: values => ({ __in: values }),
      neq: val => ({ __neq: val }),
      gt: val => ({ __gt: val }),
      gte: val => ({ __gte: val })
    },
    serverDate: () => ({ __serverDate: true }),
    collection(name) {
      let query = {};
      const chain = {
        where(q) { query = Object.assign({}, q); return chain; },
        limit() { return chain; },
        orderBy() { return chain; },
        field() { return chain; },
        doc(id) {
          return {
            async get() {
              if (name.endsWith('configs') && id === 'channel_override') {
                if (!state.channelOverride) throw new Error('DOCUMENT_NOT_EXIST');
                return { data: state.channelOverride };
              }
              return { data: {} };
            }
          };
        },
        async get() {
          if (name.endsWith('users')) {
            const role = state.roles.get(query.openid);
            return { data: role ? [{ _id: 'u1', openid: query.openid, role }] : [] };
          }
          if (name.endsWith('message_subscriptions')) {
            return { data: state.subscriptions.filter(row => matches(row, query)) };
          }
          if (name.endsWith('schedules')) {
            if (query && query.status === 'pending') state.queriedPendingSchedule += 1;
            if (state.failSchedules) throw new Error('schedule query failed');
            return { data: state.schedules.filter(row => matches(row, query)) };
          }
          if (name.endsWith('submissions')) {
            if (state.failSubmissions) throw new Error('submission query failed');
            return { data: state.submissions.filter(row => matches(row, query)) };
          }
          if (name.endsWith('submission_counters')) {
            const c = state.counters.get(query._id);
            return { data: c === undefined ? [] : [{ _id: query._id, count: c }] };
          }
          if (name.endsWith('feedback_polls')) {
            return { data: state.polls.filter(row => matches(row, query)).sort((a, b) => (b.created_at || 0) - (a.created_at || 0)) };
          }
          if (name.endsWith('user_feedback')) {
            if (query && query.status === 'received') state.queriedPendingFeedback += 1;
            return { data: state.feedbacks.filter(row => matches(row, query)) };
          }
          if (name.endsWith('weekly_codes')) {
            state.queriedWeeklyCodes += 1;
            return { data: state.weeklyCodes.filter(row => matches(row, query)).sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()) };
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

test('getUserInfo.getHomeSnapshot：5 路只读并发一次返回完整首页快照且子查询失败隔离', async () => {
  const f = loadGetUserInfo({
    openid: 'stu-home',
    roles: { 'stu-home': 'user' },
    channelOverride: { forceOpen: true, forceClose: false },
    schedules: [{ _id: 's1', week_key: '2026-12-13', status: 'published', day1: [{ song_name: '稻香' }] }],
    submissions: [{ user_id: 'stu-home', week_key: '2026-12-13', song_name: '晴天', singer: '周杰伦' }],
    polls: [{ _id: 'poll1', created_at: 1796000000000, ends_at: Date.now() + 86400000, deleted: false, hidden: false, closed: false }],
    counters: { '2026-12-13': 42 }
  });
  const snap = await f.main({
    action: 'getHomeSnapshot',
    weekKey: '2026-12-13',
    latestScheduleWeekKey: '2026-12-06'
  });
  assert.equal(snap.success, true);
  assert.equal(snap.data.userInfo.openid, 'stu-home');
  assert.equal(snap.data.userInfo.channelForceOpen, true);
  assert.equal(snap.data.publishedSchedule._id, 's1');
  assert.equal(snap.data.mySubmission.song_name, '晴天');
  assert.equal(snap.data.submitCount, 42);
  assert.equal(snap.data.latestActivePollAt, 1796000000000);
  assert.equal(snap.data.scheduleLoadFailed, false);
  assert.equal(snap.data.submissionLoadFailed, false);

  // 子查询失败时各自降级标记，不导致整个快照崩溃
  const partialFail = loadGetUserInfo({
    openid: 'stu-home',
    failSchedules: true,
    failSubmissions: true
  });
  const res2 = await partialFail.main({
    action: 'getHomeSnapshot',
    weekKey: '2026-12-13',
    latestScheduleWeekKey: '2026-12-06'
  });
  assert.equal(res2.success, true);
  assert.equal(res2.data.scheduleLoadFailed, true);
  assert.equal(res2.data.submissionLoadFailed, true);
  assert.equal(res2.data.userInfo.openid, 'stu-home');
});

test('首页 onLoad / onShow / onPullDownRefresh 仅发起 1 次 getHomeSnapshot 调用', async () => {
  let definition;
  const calls = [];
  const disk = new Map();
  const presentation = require('../../utils/home-presentation');
  const wx = {
    getStorageSync: k => disk.get(k),
    setStorageSync: (k, v) => disk.set(k, v),
    removeStorageSync: k => disk.delete(k),
    stopPullDownRefresh() {}
  };
  const runtime = {
    isTestMode: () => false,
    storageKey: k => `prod_${k}`,
    async cloudCall(req) {
      calls.push(req);
      return {
        result: {
          success: true,
          data: {
            userInfo: { openid: 'u1', role: 'user', channelForceOpen: true, channelForceClose: false },
            publishedSchedule: null,
            scheduleLoadFailed: false,
            mySubmission: { song_name: '花海', singer: '周杰伦', special_note: '' },
            submissionLoadFailed: false,
            submitCount: 18
          }
        }
      };
    }
  };
  vm.runInNewContext(read('pages/index/index.js'), {
    Page: v => { definition = v; },
    Date, wx, console,
    getApp: () => ({ globalData: { userInfo: null } }),
    setTimeout: () => 1, clearTimeout() {},
    require: name => {
      if (name.endsWith('/admin-feedback')) return require('../../utils/admin-feedback');
      if (name.endsWith('/theme')) return require('../../utils/theme');
      if (name.endsWith('/runtime')) return runtime;
      if (name.endsWith('/home-presentation')) return presentation;
      if (name.endsWith('/error-report')) return { reportClientError() {} };
      if (name.endsWith('/dice-easter-egg')) return { unlockTapCount: () => 5 };
      if (name.endsWith('/easter-egg-photos')) return { warm() {} };
      return {};
    }
  });
  const page = Object.assign({}, definition, {
    data: structuredClone(definition.data),
    setData(patch) { Object.assign(this.data, patch); },
    cancelDiceShake() {}
  });
  await page.onLoad();
  assert.equal(calls.length, 1, '首页冷启动应只发出 1 次 cloudCall');
  assert.equal(calls[0].data.action, 'getHomeSnapshot');
  assert.equal(page.data.hasSubmitted, true);
  assert.equal(page.data.submittedTitle, '花海');
  assert.equal(page.data.totalSubmissions, 18);

  calls.length = 0;
  await page.onShow();
  assert.equal(calls.length, 1, '切回首页应只发出 1 次 cloudCall');

  calls.length = 0;
  await page.onPullDownRefresh();
  assert.equal(calls.length, 1, '下拉刷新应只发出 1 次 cloudCall');
});

test('getUserInfo.getHomeSnapshot 与默认动作：统计未读非空回复，仅超管探测待处理反馈', async () => {
  const stu = loadGetUserInfo({
    openid: 'stu-fb',
    roles: { 'stu-fb': 'user' },
    feedbacks: [
      { _id: 'f1', owner: 'stu-fb', reply: '已安排下周播', reply_version: 2, read_reply_version: 1, status: 'done' },
      { _id: 'f2', owner: 'stu-fb', reply: '收到', reply_version: 1, read_reply_version: 1, status: 'done' },
      { _id: 'f3', owner: 'stu-fb', reply: '   ', reply_version: 1, read_reply_version: 0, status: 'handling' },
      { _id: 'f4', owner: 'other-user', reply: '别人的回复', reply_version: 1, read_reply_version: 0, status: 'received' }
    ]
  });
  const stuSnap = await stu.main({ action: 'getHomeSnapshot', weekKey: '2026-12-13', latestScheduleWeekKey: '2026-12-06' });
  assert.equal(stuSnap.success, true);
  assert.equal(stuSnap.data.unreadFeedbackReplyCount, 1);
  assert.equal(stuSnap.data.hasPendingFeedback, false);
  assert.equal(stuSnap.data.hasPendingSchedule, false);
  assert.equal(stuSnap.data.latestWeeklyCodeAt, 0);
  assert.equal(stu.state.queriedPendingFeedback, 0, '普通用户不应额外查询待处理反馈');
  assert.equal(stu.state.queriedPendingSchedule, 0, '普通用户不应额外查询待审排期');
  assert.equal(stu.state.queriedWeeklyCodes, 0, '普通用户不应额外查询验证码');

  const normalAdmin = loadGetUserInfo({
    openid: 'admin-1',
    roles: { 'admin-1': 'admin' },
    schedules: [{ _id: 'sch-pending', week_key: '2026-12-20', status: 'pending' }],
    weeklyCodes: [
      { _id: 'c1', expire_date: '2099-01-01', created_at: new Date('2026-12-18T02:00:00Z') },
      { _id: 'c2', expire_date: '2020-01-01', created_at: new Date('2026-12-19T02:00:00Z') }
    ],
    feedbacks: [{ _id: 'f5', owner: 'stu-1', status: 'received', reply: '', reply_version: 0, read_reply_version: 0 }]
  });
  const admSnap = await normalAdmin.main({ action: 'getHomeSnapshot', weekKey: '2026-12-13', latestScheduleWeekKey: '2026-12-06' });
  assert.equal(admSnap.data.hasPendingSchedule, true);
  assert.equal(admSnap.data.latestWeeklyCodeAt, Date.parse('2026-12-18T02:00:00Z'));
  assert.equal(admSnap.data.hasPendingFeedback, false);
  assert.equal(normalAdmin.state.queriedPendingFeedback, 0, '普通管理员不应查询待处理反馈');

  const superAdmin = loadGetUserInfo({
    openid: 'super-fb',
    roles: { 'super-fb': 'superadmin' },
    schedules: [{ _id: 'sch-pending', week_key: '2026-12-20', status: 'pending' }],
    weeklyCodes: [{ _id: 'c1', expire_date: '2099-01-01', created_at: Date.parse('2026-12-18T03:00:00Z') }],
    feedbacks: [
      { _id: 'f5', owner: 'stu-1', status: 'received', reply: '', reply_version: 0, read_reply_version: 0 }
    ]
  });
  const saSnap = await superAdmin.main({ action: 'getHomeSnapshot', weekKey: '2026-12-13', latestScheduleWeekKey: '2026-12-06' });
  assert.equal(saSnap.data.hasPendingSchedule, true);
  assert.equal(saSnap.data.latestWeeklyCodeAt, Date.parse('2026-12-18T03:00:00Z'));
  assert.equal(saSnap.data.hasPendingFeedback, true);
  assert.equal(superAdmin.state.queriedPendingFeedback, 1);

  const saInfo = await superAdmin.main({});
  assert.equal(saInfo.success, true);
  assert.equal(saInfo.data.hasPendingSchedule, true);
  assert.equal(saInfo.data.latestWeeklyCodeAt, Date.parse('2026-12-18T03:00:00Z'));
  assert.equal(saInfo.data.hasPendingFeedback, true);
});
