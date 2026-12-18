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
  assert.equal(years[0].label, '2026年');
  assert.equal(years[0].months.length, 2); // 仅 12 月、11 月，无空月份
  assert.equal(years[0].months[0].monthKey, '2026-12');
  assert.equal(years[0].months[0].title, '12月');
  assert.equal(years[0].months[0].weeks[0].label, '12.07');
  assert.equal(years[0].months[0].weeks[0].rangeLabel, '12.07 - 12.11');

  assert.equal(years[0].months[1].monthKey, '2026-11');
  assert.equal(years[0].months[1].title, '11月');
  // 月份内按期次正序排列，并提供完整周一至周五区间
  assert.deepEqual(years[0].months[1].weekKeys, ['2026-11-22', '2026-11-29']);
  assert.deepEqual(years[0].months[1].weeks.map(w => w.label), ['11.23', '11.30']);
  assert.deepEqual(years[0].months[1].weeks.map(w => w.rangeLabel), ['11.23 - 11.27', '11.30 - 12.04']);
  assert.equal(years[0].months[1].totalSongs, 22);
  assert.equal(years[0].months[1].weekCount, 2);

  assert.equal(years[1].year, 2025);
  assert.equal(years[1].label, '2025年');
  assert.equal(years[1].months[0].weeks[0].label, '12.29');
  assert.equal(years[1].months[0].weeks[0].rangeLabel, '12.29 - 01.02');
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

  page.onLoad({ month: '2026-11', weeks: '2026-11-22,2026-11-29', selected: '2026-11-29' });
  assert.equal(page.data.archiveMode, true);
  assert.equal(page.data.archiveTitle, '2026年11月歌单');
  assert.equal(page.data.tabs.map(t => t.label).join(','), '11.23,11.30');
  assert.equal(page.data.activeTab, 1);
  assert.equal(calls[0].data.weekKey, '2026-11-29');
  // 月度归档不请求订阅状态
  assert.equal(calls.some(c => c.data && c.data.action === 'getSubscriptionStatus'), false);

  await page.selectWeek(0);
  assert.equal(page.data.activeTab, 0);
  assert.equal(page.getWeekKeyByOffset(0), '2026-11-22');
});

test('导出禁用遮罩清除、大图预览导出、点歌记录精简与详情长按复制', () => {
  const playlistCss = read('pages/playlist/index.wxss');
  assert.match(playlistCss, /\.export-action\[disabled\]:not\(\[type\]\)\s*\{[^}]*color:\s*var\(--accent\)[^}]*background:\s*transparent/);
  const playlistWxml = read('pages/playlist/index.wxml');
  assert(!/class="export-action"[^>]*disabled="\{\{revalidating\}\}"/.test(playlistWxml));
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

  // 确认历史歌单页面和我的入口存在且右上角及月度歌单页使用 historyDecor
  assert.match(read('pages/my/index.wxml'), /bindtap="goHistory"/);
  const historyWxml = read('pages/history/index.wxml');
  const historyWxss = read('pages/history/index.wxss');
  assert.match(historyWxml, /themeIcons\.historyDecor/);
  assert.match(historyWxml, /history-year-bar/);
  assert.match(historyWxml, /history-month-summary/);
  assert.match(historyWxml, /history-week-card/);
  assert.match(historyWxml, /bindtap="openWeek"/);
  assert.match(historyWxss, /\.history-year-arrow\[disabled\]:not\(\[type\]\)/);
  assert.match(read('pages/playlist/index.wxml'), /wx:if="\{\{archiveMode \|\| historical\}\}"[^>]*themeIcons\.historyDecor/);
  assert(JSON.parse(read('app.json')).pages.includes('pages/history/index'));
});

test('pages/history/index: 跨年份支持方向性滑动与箭头切换并保持当前年份、点击期次直达对应周', async () => {
  let def;
  const navigations = [];
  const items = [
    { _id: 'a', weekKey: '2026-11-22', songCount: 10 },
    { _id: 'b', weekKey: '2026-11-29', songCount: 12 },
    { _id: 'c', weekKey: '2025-12-28', songCount: 8 }
  ];
  const runtime = {
    isTestMode: () => false,
    storageKey: k => `prod_${k}`,
    async cloudCall() { return { result: { success: true, data: { items } } }; }
  };
  vm.runInNewContext(read('pages/history/index.js'), {
    Page: v => { def = v; },
    Map, Number, Math, Array, Object,
    wx: {
      stopPullDownRefresh() {},
      navigateTo(opts) { navigations.push(opts.url); }
    },
    require: name => {
      if (name.endsWith('/theme')) return { page: x => x };
      if (name.endsWith('/admin-feedback')) return { notifications: x => x };
      if (name.endsWith('/history-archive')) return archive;
      if (name.endsWith('/tab-swipe')) return require('../../utils/tab-swipe');
      return runtime;
    }
  });

  const p = Object.assign({}, def, {
    data: structuredClone(def.data),
    setData(patch) { Object.assign(this.data, patch); }
  });

  p.onLoad();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(p.data.years.length, 2);
  assert.equal(p.data.activeYearIndex, 0);
  assert.equal(p.data.renderedYears[0].group.label, '2026年');
  assert.equal(p.data.yearSlideClass, '');

  // 左滑进入更早年份（从右滑入）
  p.onHistoryTouchStart({ touches: [{ clientX: 220, clientY: 200 }], timeStamp: 0 });
  p.onHistoryTouchEnd({ changedTouches: [{ clientX: 80, clientY: 202 }], timeStamp: 150 });
  assert.equal(p.data.activeYearIndex, 1);
  assert.equal(p.data.renderedYears[0].group.label, '2025年');
  assert.equal(p.data.yearSlideClass, 'slide-from-right');

  // 边界不越界
  p.onHistoryTouchStart({ touches: [{ clientX: 220, clientY: 200 }], timeStamp: 0 });
  p.onHistoryTouchEnd({ changedTouches: [{ clientX: 80, clientY: 202 }], timeStamp: 150 });
  assert.equal(p.data.activeYearIndex, 1);

  // 下拉刷新留在当前年份且无横向动画
  await p.onPullDownRefresh();
  assert.equal(p.data.activeYearIndex, 1);
  assert.equal(p.data.yearSlideClass, '');

  // 右滑回到更新年份（从左滑入）
  p.onHistoryTouchStart({ touches: [{ clientX: 80, clientY: 200 }], timeStamp: 0 });
  p.onHistoryTouchEnd({ changedTouches: [{ clientX: 220, clientY: 202 }], timeStamp: 150 });
  assert.equal(p.data.activeYearIndex, 0);
  assert.equal(p.data.renderedYears[0].group.label, '2026年');
  assert.equal(p.data.yearSlideClass, 'slide-from-left');

  // 箭头按钮切换
  p.onYearArrowTap({ currentTarget: { dataset: { step: '1' } } });
  assert.equal(p.data.activeYearIndex, 1);
  assert.equal(p.data.yearSlideClass, 'slide-from-left');
  p.onYearArrowTap({ currentTarget: { dataset: { step: '-1' } } });
  assert.equal(p.data.activeYearIndex, 0);
  assert.equal(p.data.yearSlideClass, 'slide-from-right');

  // 点击某期直接带着正序 weekKeys 与 selected 跳转
  p.openWeek({ currentTarget: { dataset: { month: '2026-11', week: '2026-11-29' } } });
  assert.equal(navigations[0], '/pages/playlist/index?month=2026-11&weeks=2026-11-22,2026-11-29&selected=2026-11-29');
});

test('歌单月度归档支持右上箭头跨月/跨年切换并带方向性淡入动画', async () => {
  const years = archive.buildHistoryYears([
    { _id: 'a', weekKey: '2026-12-06', songCount: 15 },
    { _id: 'b', weekKey: '2026-11-22', songCount: 10 },
    { _id: 'c', weekKey: '2026-11-29', songCount: 12 },
    { _id: 'd', weekKey: '2025-12-28', songCount: 8 }
  ]);
  const flattened = archive.flattenHistoryMonths(years);
  assert.deepEqual(flattened.map(m => m.monthKey), ['2026-12', '2026-11', '2025-12']);
  archive.setCachedArchiveMonths('prod_history_archives_v1', flattened);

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
    Date, Array, Number,
    wx: {
      getStorageSync: () => null, setStorageSync() {}, removeStorageSync() {}, stopPullDownRefresh() {},
      nextTick: fn => fn()
    },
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

  const p = Object.assign({}, definition, {
    data: structuredClone(definition.data),
    setData(patch) { Object.assign(this.data, patch); },
    measureWeekTabs() {}
  });

  p.onLoad({ month: '2026-11', weeks: '2026-11-22,2026-11-29', selected: '2026-11-29' });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(p.data.archiveMonthIndex, 1);
  assert.equal(p.data.archiveMonthCount, 3);
  assert.equal(p.data.monthSlideClass, '');

  // 左箭头切换更早月份（跨年到 2025-12）
  await p.onArchiveMonthTap({ currentTarget: { dataset: { step: '1' } } });
  assert.equal(p.data.archiveTitle, '2025年12月歌单');
  assert.equal(p.data.archiveMonthIndex, 2);
  assert.equal(p.data.monthSlideClass, 'month-slide-left');
  assert.equal(p.data.tabs.map(t => t.label).join(','), '12.29');
  assert.equal(p.data.activeTab, 0);
  assert.equal(calls.at(-1).data.weekKey, '2025-12-28');

  // 最早月份再点左箭头不越界
  assert.equal(p.onArchiveMonthTap({ currentTarget: { dataset: { step: '1' } } }), false);
  assert.equal(p.data.archiveMonthIndex, 2);

  // 右箭头回到 2026-11，并回到 2026-12
  await p.onArchiveMonthTap({ currentTarget: { dataset: { step: '-1' } } });
  assert.equal(p.data.archiveTitle, '2026年11月歌单');
  assert.equal(p.data.archiveMonthIndex, 1);
  assert.equal(p.data.monthSlideClass, 'month-slide-right');
  assert.equal(p.data.tabs.map(t => t.label).join(','), '11.23,11.30');

  await p.onArchiveMonthTap({ currentTarget: { dataset: { step: '-1' } } });
  assert.equal(p.data.archiveTitle, '2026年12月歌单');
  assert.equal(p.data.archiveMonthIndex, 0);
  assert.equal(p.onArchiveMonthTap({ currentTarget: { dataset: { step: '-1' } } }), false);

  const playlistWxml = read('pages/playlist/index.wxml');
  const playlistWxss = read('pages/playlist/index.wxss');
  assert.match(playlistWxml, /class="archive-month-arrows" wx:if="\{\{archiveMode && archiveMonthCount > 1\}\}"/);
  assert.match(playlistWxss, /\.archive-month-arrow\[disabled\]:not\(\[type\]\)/);
  assert.match(playlistWxss, /@keyframes month-slide-from-left/);
});

test('点歌记录月份切换同步方向动画、切换零加载闪烁并后台预加载相邻月与对侧页签', async () => {
  let def;
  const calls = [];
  const likesWxml = read('pages/likes/index.wxml');
  const likesWxss = read('pages/likes/index.wxss');
  assert.match(likesWxml, /month-title-wrap/);
  assert.match(likesWxml, /wx:for="\{\{monthStages\}\}"/);
  assert.match(likesWxss, /@keyframes month-slide-from-left/);
  assert.match(likesWxss, /@keyframes month-slide-from-right/);
  assert.match(likesWxss, /\.month-arrow\[disabled\]:not\(\[type\]\)/);

  const monthNow = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 7);
  const likesApi = {
    async api(action, params) {
      calls.push({ action, ...params });
      const title = `${action}-${params.month}`;
      return {
        items: [{ id: title, scheduleId: 'sched-1', weekKey: '2026-12-06', likedAt: Date.parse('2026-12-10T02:00:00Z'), submittedAt: Date.parse('2026-12-10T02:00:00Z'), title, singer: '歌手', interactive: true, count: 1 }],
        hasMore: false,
        offset: 1
      };
    }
  };
  vm.runInNewContext(read('pages/likes/index.js'), {
    Page: v => { def = v; }, Date, Map, Set, Number, Math, Array, Object, Boolean, Promise,
    wx: { stopPullDownRefresh() {}, navigateTo() {}, setClipboardData() {} },
    setTimeout, clearTimeout,
    require: name => name.includes('theme') ? { page: x => x }
      : name.includes('admin-feedback') ? { page: x => x, showClipboardToast() {}, showToast() {} }
        : name.includes('community') ? require('../../utils/community')
          : name.includes('tab-swipe') ? require('../../utils/tab-swipe')
            : name.includes('song-journal') ? require('../../utils/song-journal')
              : likesApi
  });

  const p = { ...def, data: structuredClone(def.data), setData(patch) { Object.assign(this.data, patch); } };
  p.onLoad();
  await new Promise(resolve => setTimeout(resolve, 0));
  if (p._prefetchTask) await p._prefetchTask;

  // 当前处于 submissions + monthNow；后台已预取 likes+monthNow 与 submissions+prevMonth
  assert.equal(p.data.tab, 'submissions');
  assert.equal(p.data.entries[0].title, `listSubmissions-${monthNow}`);
  assert.equal(p._cache.has(`likes${monthNow}`), true);
  assert.equal(p._cache.has(`submissions${p.data.months[1]}`), true);

  // 切到已预加载的上个月：立即命中缓存、loading 为 false，带方向左滑动画，同时后台静默校验
  const loadingStates = [];
  const origSetData = p.setData.bind(p);
  p.setData = patch => {
    if ('loading' in patch) loadingStates.push(patch.loading);
    origSetData(patch);
  };

  const stagesBefore = p.data.monthStages[0];
  p.changeMonth({ currentTarget: { dataset: { step: '1' } } });
  assert.equal(p.data.monthIndex, 1);
  assert.equal(p.data.monthSlideClass, 'month-slide-left');
  assert.equal(p.data.panelAnim, 'month-slide-left');
  assert.notEqual(p.data.monthStages[0], stagesBefore);
  assert.equal(p.data.entries[0].title, `listSubmissions-${p.data.months[1]}`);
  assert.equal(loadingStates.includes(true), false);
  await new Promise(resolve => setTimeout(resolve, 0));
  if (p._prefetchTask) await p._prefetchTask;

  // 切回下一个月：带 month-slide-right
  p.changeMonth({ currentTarget: { dataset: { step: '-1' } } });
  assert.equal(p.data.monthIndex, 0);
  assert.equal(p.data.monthSlideClass, 'month-slide-right');
  assert.equal(p.data.panelAnim, 'month-slide-right');

  // 切换页签：清空 panelAnim，不重播月份标题动画
  const monthStageKey = p.data.monthStages[0];
  p.switchTab({ currentTarget: { dataset: { tab: 'likes' } } });
  assert.equal(p.data.tab, 'likes');
  assert.equal(p.data.panelAnim, '');
  assert.equal(p.data.monthStages[0], monthStageKey);
  assert.equal(p.data.entries[0].title, `listMine-${monthNow}`);
});
