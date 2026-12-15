'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

const archive = require('../../utils/history-archive');
const presentation = require('../../utils/playlist-presentation');

test('history-archive: 按起始日期（周一）所在月份归档，跨月周次不拆错，空月不输出', () => {
  const years = archive.buildHistoryYears([
    { _id: 'a', weekKey: '2026-12-06', songCount: 15 }, // 周一 12.07 -> 2026-12
    { _id: 'b', weekKey: '2026-11-29', songCount: 12 }, // 周一 11.30 -> 2026-11（跨月归到起始月11月）
    { _id: 'c', weekKey: '2026-11-22', songCount: 10 }, // 周一 11.23 -> 2026-11
    { _id: 'd', weekKey: '2025-12-28', songCount: 8 }   // 周一 12.29 -> 2025-12
  ]);

  assert.equal(years.length, 2);
  assert.equal(years[0].year, 2026);
  assert.equal(years[0].months.length, 2); // 仅 12 月、11 月，无空月份
  assert.equal(years[0].months[0].monthKey, '2026-12');
  assert.equal(years[0].months[0].title, '12 月');
  assert.equal(years[0].months[0].weeks[0].label, '12.07');

  assert.equal(years[0].months[1].monthKey, '2026-11');
  assert.deepEqual(years[0].months[1].weekKeys, ['2026-11-29', '2026-11-22']);
  assert.deepEqual(years[0].months[1].weeks.map(w => w.label), ['11.30', '11.23']);
  assert.equal(years[0].months[1].totalSongs, 22);
  assert.equal(years[0].months[1].weekCount, 2);

  assert.equal(years[1].year, 2025);
  assert.equal(years[1].months[0].weeks[0].label, '12.29');
});

test('getUserInfo.listPublishedArchives: 仅返回六个月内已发布歌单并准确统计曲目数', async () => {
  const nowMs = Date.now();
  const recentSunday = new Date(nowMs + 8 * 3600000);
  recentSunday.setUTCHours(0, 0, 0, 0);
  recentSunday.setUTCDate(recentSunday.getUTCDate() - recentSunday.getUTCDay());
  const recentKey = recentSunday.toISOString().slice(0, 10);

  const expiredDate = new Date(recentSunday.getTime());
  expiredDate.setUTCMonth(expiredDate.getUTCMonth() - 7);
  expiredDate.setUTCDate(expiredDate.getUTCDate() - expiredDate.getUTCDay());
  const expiredKey = expiredDate.toISOString().slice(0, 10);

  const schedules = [
    { _id: 's1', week_key: recentKey, status: 'published', day1: [{ song_name: '晴天' }, { song_name: '稻香' }], day2: [] },
    { _id: 's2', week_key: expiredKey, status: 'published', day1: [{ song_name: '过期曲目' }] }
  ];
  const scopeMod = require('../../cloudfunctions/getUserInfo/dataScope');
  const db = {
    command: { in: v => ({ __in: v }), neq: v => ({ __neq: v }), gt: v => ({ __gt: v }) },
    serverDate: () => ({}),
    collection(name) {
      let where = {};
      const chain = {
        where(q) { where = q; return chain; },
        orderBy() { return chain; },
        field() { return chain; },
        limit() { return chain; },
        doc() { return { async get() { return { data: {} }; } }; },
        async get() {
          if (name.endsWith('schedules')) {
            return { data: schedules.filter(r => !where.status || r.status === where.status) };
          }
          return { data: [] };
        }
      };
      return chain;
    }
  };
  const mod = { exports: {} };
  vm.runInNewContext(read('cloudfunctions/getUserInfo/index.js'), {
    require: n => n === './dataScope' ? scopeMod : ({
      init() {}, DYNAMIC_CURRENT_ENV: 'env',
      getWXContext: () => ({ OPENID: 'stu-archive' }),
      database: () => db
    }),
    module: mod, exports: mod.exports, console: { log() {}, warn() {}, error() {} },
    Map, Set, Date, Number, String, Boolean, Array, Object, RegExp, Promise
  });

  const res = await mod.exports.main({ action: 'listPublishedArchives' });
  assert.equal(res.success, true);
  assert.equal(res.data.items.length, 1);
  assert.equal(res.data.items[0].weekKey, recentKey);
  assert.equal(res.data.items[0].songCount, 2);
});

test('歌单月度归档模式：标签显示起始日期 MM.DD、隐藏发布提醒、保留左右滑切换', async () => {
  let definition;
  const calls = [];
  const runtime = {
    isTestMode: () => false,
    storageKey: k => `prod_${k}`,
    async cloudCall(req) {
      calls.push(req);
      return { result: { success: true, data: { _id: req.data.weekKey, week_key: req.data.weekKey, day1: [{ song_name: '测试' }] } } };
    }
  };
  vm.runInNewContext(read('pages/playlist/index.js'), {
    Page: v => { definition = v; },
    Date,
    wx: { getStorageSync: () => null, setStorageSync() {}, removeStorageSync() {}, stopPullDownRefresh() {} },
    console: { warn() {} },
    getApp: () => ({ globalData: {} }),
    require: name => {
      if (name.endsWith('/admin-feedback')) return require('../../utils/admin-feedback');
      if (name.endsWith('/theme')) return require('../../utils/theme');
      if (name.endsWith('/playlist-presentation')) return presentation;
      if (name.endsWith('/tab-swipe')) return require('../../utils/tab-swipe');
      if (name.endsWith('/history-archive')) return archive;
      if (name.endsWith('/error-report')) return { reportClientError() {} };
      return runtime;
    }
  });

  const page = Object.assign({}, definition, {
    data: structuredClone(definition.data),
    setData(patch) { Object.assign(this.data, patch); },
    measureWeekTabs() {}
  });

  page.onLoad({ month: '2026-11', weeks: '2026-11-29,2026-11-22' });
  assert.equal(page.data.archiveMode, true);
  assert.equal(page.data.archiveTitle, '2026年11月歌单');
  assert.equal(page.data.tabs.map(t => t.label).join(','), '11.30,11.23');
  // 月度归档不请求订阅状态
  assert.equal(calls.some(c => c.data && c.data.action === 'getSubscriptionStatus'), false);

  await page.selectWeek(1);
  assert.equal(page.data.activeTab, 1);
  assert.equal(page.getWeekKeyByOffset(1), '2026-11-22');
});

test('导出禁用遮罩清除、大图预览导出、点歌记录精简与详情长按复制', () => {
  const playlistCss = read('pages/playlist/index.wxss');
  assert.match(playlistCss, /\.export-action\[disabled\]:not\(\[type\]\)\s*\{[^}]*background:\s*transparent/);
  const exportCss = read('components/playlist-export/playlist-export.wxss');
  assert.match(exportCss, /\.page-button\[disabled\]:not\(\[type\]\)/);
  assert.match(exportCss, /\.primary\.waiting,\s*\.primary\[disabled\]:not\(\[type\]\)/);

  const exportWxml = read('components/playlist-export/playlist-export.wxml');
  assert(!/打开相册设置/.test(exportWxml));
  assert.match(exportWxml, /查看大图保存/);

  const likesWxml = read('pages/likes/index.wxml');
  assert.match(likesWxml, /暂无喜欢记录/);
  assert.match(likesWxml, /暂无点歌记录/);
  assert.match(likesWxml, /仅保留最近六个月喜欢记录/);
  assert.match(likesWxml, /仅保留最近六个月点歌记录/);
  assert(!/detail-close/.test(likesWxml));
  assert(!/detail-count-note/.test(likesWxml));
  assert(!/还有 ' \+ row\.others/.test(likesWxml));
  assert(!/这一份喜欢，来自你。/.test(likesWxml));
  assert.match(likesWxml, /bindlongpress="copyDetailSong"/);

  // 测试详情长按复制逻辑
  let def;
  const clipboards = [];
  vm.runInNewContext(read('pages/likes/index.js'), {
    Page: v => { def = v; }, Date, Map, Number, Math,
    wx: {
      stopPullDownRefresh() {}, navigateTo() {},
      setClipboardData(opts) { clipboards.push(opts.data); if (opts.success) opts.success(); }
    },
    setTimeout, clearTimeout,
    require: name => name.includes('theme') ? { page: x => x }
      : name.includes('admin-feedback') ? { page: x => x, showClipboardToast() {}, showToast() {} }
        : name.includes('community') ? require('../../utils/community')
          : name.includes('tab-swipe') ? require('../../utils/tab-swipe')
            : name.includes('song-journal') ? require('../../utils/song-journal')
              : { api: async () => ({}) }
  });
  const p = { ...def, data: structuredClone(def.data), setData(patch) { Object.assign(this.data, patch); } };
  p.data.detail = { title: '稻香', singer: '周杰伦', note: '现场版' };
  p.copyDetailSong();
  assert.equal(clipboards[0], '稻香 - 周杰伦\n备注：现场版');

  // 确认历史歌单页面和我的入口存在且右上角使用 historyDecor
  assert.match(read('pages/my/index.wxml'), /bindtap="goHistory"/);
  assert.match(read('pages/history/index.wxml'), /themeIcons\.historyDecor/);
  assert(JSON.parse(read('app.json')).pages.includes('pages/history/index'));
});
