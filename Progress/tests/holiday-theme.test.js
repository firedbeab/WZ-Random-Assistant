const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const holiday = require('../../utils/holiday');

function makeThemeFixture(disk = new Map(), clock = {}) {
  const wx = {
    getStorageSync: key => disk.get(key),
    setStorageSync: (key, value) => disk.set(key, structuredClone(value)),
    getAppBaseInfo: () => ({ theme: 'light' }),
    onThemeChange() {},
    getWindowInfo: () => ({ windowHeight: 800, windowWidth: 390, statusBarHeight: 44 }),
    getMenuButtonBoundingClientRect: () => ({ top: 50, height: 32, left: 290 }),
    onKeyboardHeightChange() {},
    offKeyboardHeightChange() {},
    setNavigationBarColor() {},
    setBackgroundColor() {},
    setBackgroundTextStyle() {}
  };
  const sandbox = {
    module: { exports: {} },
    wx,
    setTimeout,
    clearTimeout,
    ...clock,
    require: name =>
      name.includes('navigation-layout')
        ? require('../../utils/navigation-layout')
        : name.includes('keyboard-avoid')
          ? require('../../utils/keyboard-avoid')
          : name.includes('holiday')
            ? require('../../utils/holiday')
            : require('../../utils/color-palette')
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'utils/theme.js'), 'utf8'), sandbox);
  return { theme: sandbox.module.exports, disk, wx };
}

test('圣诞节自动装扮覆盖北京时间 12 月 24 日至 27 日全天', () => {
  assert.equal(holiday.resolveHoliday('auto', Date.parse('2026-12-23T15:59:59Z')), '');
  assert.equal(holiday.resolveHoliday('auto', Date.parse('2026-12-23T16:00:00Z')), 'christmas');
  assert.equal(holiday.getHolidayConfig('christmas', Date.parse('2026-12-23T16:00:00Z')).homeTitle, '平安夜，想听什么？');
  assert.equal(holiday.resolveHoliday('auto', Date.parse('2026-12-25T15:59:59Z')), 'christmas');
  assert.equal(holiday.getHolidayConfig('christmas', Date.parse('2026-12-25T15:59:59Z')).homeTitle, '圣诞快乐，想听什么？');
  assert.equal(holiday.resolveHoliday('auto', Date.parse('2026-12-25T16:00:00Z')), 'christmas');
  assert.equal(holiday.resolveHoliday('auto', Date.parse('2026-12-27T15:59:59.999Z')), 'christmas');
  assert.equal(holiday.resolveHoliday('auto', Date.parse('2026-12-27T16:00:00Z')), '');
  assert.match(holiday.getHolidayCaption('auto', ''), /12\.24–12\.27/);
  assert.match(holiday.getHolidayCaption('auto', 'christmas'), /12\.24–12\.27/);
});

test('跨北京时间零点自动切换与恢复，前台只有一个定时器，后台跨日后补刷新', () => {
  let now = Date.parse('2026-12-23T15:59:59.900Z');
  const timers = new Map();
  const f = makeThemeFixture(new Map(), {
    Date: { now: () => now },
    setTimeout(fn, delay) { const timer = { fn }; timers.set(timer, delay); return timer; },
    clearTimeout(timer) { timers.delete(timer); }
  });
  const { theme, disk } = f;
  theme.start();
  theme.setPreference({ mode: 'light', palette: 'custom', customColor: '#39c5bb' });
  const saved = structuredClone(disk.get(theme.STORAGE_KEY));
  const changes = [];
  theme.subscribe(state => changes.push(state));
  const tick = () => {
    assert.equal(timers.size, 1);
    const [[timer, delay]] = timers;
    timers.delete(timer);
    now += delay;
    timer.fn();
  };
  theme.resume();
  theme.resume();
  assert.equal(theme.getState().resolved, 'light');
  assert.deepEqual([...timers.values()], [100]);
  tick();
  assert.equal(changes.at(-1).resolved, 'dark');
  assert.equal(changes.at(-1).mode, 'light');
  assert.match(changes.at(-1).holidayConfig.homeTitle, /平安夜/);
  assert.equal(changes.at(-1).tokens.bg, theme.getTokens('dark', 'custom', '#39c5bb').bg);
  assert.equal(changes.at(-1).holidayAssets.snowWideA, holiday.getHolidayAssets('dark', 'christmas').snowWideA);
  tick();
  assert.match(changes.at(-1).holidayConfig.homeTitle, /圣诞快乐/);
  tick();
  tick();
  assert.equal(changes.at(-1).resolved, 'dark');
  tick();
  assert.equal(now, Date.parse('2026-12-27T16:00:00Z'));
  assert.equal(changes.at(-1).resolved, 'light');
  assert.equal(changes.at(-1).holidayTheme, '');
  assert.deepEqual(disk.get(theme.STORAGE_KEY), saved);
  theme.suspend();
  assert.equal(timers.size, 0);
  now = Date.parse('2027-12-26T00:00:00Z');
  theme.resume();
  assert.equal(changes.at(-1).resolved, 'dark');
  theme.suspend();
  now = Date.parse('2027-12-28T00:00:00Z');
  theme.resume();
  assert.equal(changes.at(-1).resolved, 'light');
  theme.suspend();
});

test('圣诞装扮只临时覆盖显示模式，关闭后恢复浅色或最新系统主题', () => {
  const f = makeThemeFixture(new Map(), { Date: { now: () => Date.parse('2026-12-26T01:00:00Z') } });
  f.theme.start();
  assert.equal(f.theme.getState().resolved, 'dark');
  assert.equal(f.theme.getState().mode, 'system');
  f.theme.setPreference({ holiday: 'off' });
  assert.equal(f.theme.getState().resolved, 'light');
  f.theme.setPreference({ mode: 'light', holiday: 'auto' });
  assert.equal(f.theme.getState().resolved, 'dark');
  f.theme.setPreference({ palette: 'plum' });
  assert.equal(f.disk.get(f.theme.STORAGE_KEY).mode, 'light');
  f.theme.setPreference({ holiday: 'off' });
  assert.equal(f.theme.getState().resolved, 'light');
  f.theme.setPreference({ mode: 'system', holiday: 'christmas' });
  f.wx.getAppBaseInfo = () => ({ theme: 'dark' });
  f.theme.setPreference({ holiday: 'off' });
  assert.equal(f.theme.getState().resolved, 'dark');
  f.wx.getAppBaseInfo = () => ({ theme: 'light' });
  f.theme.refreshSystem();
  assert.equal(f.theme.getState().resolved, 'light');
});

test('holiday preference supports auto, off, and pinned christmas', () => {
  assert.equal(holiday.resolveHoliday('off', Date.parse('2026-12-24T12:00:00Z')), '');
  assert.equal(holiday.resolveHoliday('christmas', Date.parse('2026-06-15T12:00:00Z')), 'christmas');
  assert.equal(holiday.validHolidayPreference('auto'), true);
  assert.equal(holiday.validHolidayPreference('off'), true);
  assert.equal(holiday.validHolidayPreference('christmas'), true);
  assert.equal(holiday.validHolidayPreference('halloween'), false);

  const options = holiday.getHolidayOptions();
  assert.deepEqual(options.map(item => item.id), ['auto', 'off', ...holiday.HOLIDAY_THEMES.map(item => item.id)]);
  assert.match(holiday.getHolidayCaption('off', ''), /已关闭/);
  assert.match(holiday.getHolidayCaption('christmas', 'christmas'), /圣诞节/);
});

test('christmas assets differ between light and dark modes and stay empty when inactive', () => {
  assert.deepEqual(holiday.getHolidayAssets('light', ''), {});
  const light = holiday.getHolidayAssets('light', 'christmas');
  const dark = holiday.getHolidayAssets('dark', 'christmas');
  for (const key of ['tree', 'snowWideA', 'snowWideB', 'snowEntry', 'snowSquare']) {
    assert.ok(light[key] && light[key].startsWith('data:image/svg+xml,'), `light.${key}`);
    assert.ok(dark[key] && dark[key].startsWith('data:image/svg+xml,'), `dark.${key}`);
  }
  assert.notEqual(light.snowWideA, dark.snowWideA);
});

test('积雪沿卡片上缘分布，入口独立适配，关闭装扮后不加载素材', () => {
  const keys = ['snowWideA', 'snowWideB', 'snowEntry', 'snowSquare'];
  for (const mode of ['light', 'dark']) {
    const assets = holiday.getHolidayAssets(mode, 'christmas');
    assert.equal(new Set(keys.map(k => assets[k])).size, keys.length);
    for (const key of keys) {
      const svg = decodeURIComponent(assets[key].split(',')[1]);
      assert.match(svg, /<linearGradient/);
      assert.match(svg, /<path [^>]+fill="url\(#snow\)"/);
      assert.match(svg, /<path [^>]+fill="#fff"/);
      assert.doesNotMatch(svg, /<rect|stroke=|NaN|undefined/);
      if (key.startsWith('snowWide')) {
        const body = svg.match(/<path d="([^"]+)"/)[1];
        assert.match(body, /Z\s*M/, '宽卡片两处积雪之间应露出卡片边缘');
      }
    }
    assert.deepEqual(holiday.getHolidayAssets(mode, holiday.resolveHoliday('off')), {});
  }
  const css = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8');
  assert.match(css, /\.holiday-snow-cap\s*\{[^}]*pointer-events:\s*none/);
});

test('飘雪保留每个雪粒的透明度，深滚动限制视差且不反复刷新', () => {
  let overlay;
  const prefix = path.join(root, 'components/holiday-overlay/holiday-overlay');
  vm.runInNewContext(fs.readFileSync(prefix + '.js', 'utf8'), {
    require: () => ({ component: value => value }),
    Component: def => { overlay = def; }
  });
  const css = fs.readFileSync(prefix + '.wxss', 'utf8');
  assert.match(css, /opacity:\s*var\(--flake-opacity\)/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  for (const layer of ['far', 'mid', 'near']) {
    for (const pellet of overlay.data[layer + 'Pellets']) {
      assert.match(pellet.style, /--flake-opacity:0\.\d+;/);
    }
  }
  const frames = [];
  const context = { setData: value => frames.push(value) };
  for (const top of [0, 3200, 4800, 0]) overlay.methods.applyParallax.call(context, top);
  assert.equal(frames.length, 3);
  const offsets = ['farStyle', 'midStyle', 'nearStyle'].map(key =>
    Number(frames[1][key].match(/-(\d+)px/)[1]));
  assert.ok(offsets[0] > 0 && offsets[0] < offsets[1] && offsets[1] < offsets[2] && offsets[2] < 64);
  assert.deepEqual(frames[0], frames[2]);
});

test('theme persists holiday preference, broadcasts changes, and preserves palette/customColor', () => {
  const f = makeThemeFixture();
  f.theme.start();
  assert.equal(f.theme.getState().holiday, 'auto');

  assert.equal(f.theme.setPreference({ mode: 'light', palette: 'custom', customColor: '#39c5bb', holiday: 'christmas' }), true);
  assert.equal(f.theme.getState().holidayTheme, 'christmas');
  assert.equal(f.theme.getState().resolved, 'dark');
  assert.equal(f.disk.get(f.theme.STORAGE_KEY).mode, 'light');
  assert.equal(f.theme.getState().palette, 'custom');
  assert.equal(f.theme.getState().customColor, '#39c5bb');

  // Changing mode alone preserves holiday and customColor
  assert.equal(f.theme.setPreference({ mode: 'dark' }), true);
  assert.equal(f.theme.getState().holiday, 'christmas');
  assert.equal(f.theme.getState().customColor, '#39c5bb');

  // Changing holiday alone preserves mode and palette
  assert.equal(f.theme.setPreference({ holiday: 'off' }), true);
  assert.equal(f.theme.getState().resolved, 'dark');
  assert.equal(f.theme.getState().holidayTheme, '');
  assert.equal(f.theme.setPreference({ holiday: 'invalid' }), false);
  assert.equal(f.theme.getState().holiday, 'off');

  // Restores from storage on fresh instance
  const f2 = makeThemeFixture(f.disk);
  f2.theme.start();
  assert.equal(f2.theme.getState().holiday, 'off');
  assert.equal(f2.theme.setPreference({ holiday: 'christmas' }), true);
  const restored = makeThemeFixture(f.disk);
  restored.theme.start();
  assert.equal(restored.theme.getState().holidayTheme, 'christmas');
});

test('holiday-overlay is mounted only on ordinary user pages and never on admin pages', () => {
  const routes = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')).pages;
  const userPages = routes.filter(route => !route.startsWith('pages/admin/'));
  const mainPages = ['pages/index/index', 'pages/playlist/index', 'pages/my/index', 'pages/about/index'];
  for (const page of userPages) {
    const json = JSON.parse(fs.readFileSync(path.join(root, page + '.json'), 'utf8'));
    const wxml = fs.readFileSync(path.join(root, page + '.wxml'), 'utf8');
    assert.ok(json.usingComponents && json.usingComponents['holiday-overlay'], `${page}.json missing holiday-overlay`);
    const overlays = wxml.match(/<holiday-overlay\b[^>]*\/>/g) || [];
    assert.equal(overlays.length, 1, page);
    assert.match(overlays[0], /id="holidayOverlay" wx:if="{{holidayTheme === 'christmas'}}"/, page);
    assert.match(overlays[0], /dark="{{appearanceMode === 'dark'}}"/, page);
    assert.equal(overlays[0].includes('subdued'), !mainPages.includes(page), page);
    assert.match(wxml, /class="holiday-snow-cap\b/, page);
    const js = /\/(help|changelog)\//.test(page) ? 'utils/article-reader.js' : page + '.js';
    assert.match(fs.readFileSync(path.join(root, js), 'utf8'), /onPageScroll: theme.onHolidayScroll/, js);
  }

  const myWxml = fs.readFileSync(path.join(root, 'pages/my/index.wxml'), 'utf8');
  assert.ok(myWxml.includes('selectHoliday'));
  assert.ok(myWxml.includes('holidayOptions'));

  const adminDir = path.join(root, 'pages/admin');
  for (const file of fs.readdirSync(adminDir)) {
    const full = path.join(adminDir, file);
    if (!fs.statSync(full).isFile()) continue;
    if (file.endsWith('.json') || file.endsWith('.wxml')) {
      const content = fs.readFileSync(full, 'utf8');
      assert.ok(!content.includes('holiday-overlay'), `admin page must not include holiday-overlay: ${file}`);
    }
  }
});

test('后台仅审核、验证码的非空列表有静态积雪，其他管理页无装饰', () => {
  const dir = path.join(root, 'pages/admin');
  for (const name of fs.readdirSync(dir).filter(file => file.endsWith('.wxml'))) {
    const xml = fs.readFileSync(path.join(dir, name), 'utf8');
    if (name !== 'admin.wxml') {
      assert.doesNotMatch(xml, /holiday-snow|holidayAssets/, name);
      continue;
    }
    const audit = xml.indexOf('class="tab-panel" wx:if="{{currentTab === \'audit\'}}"');
    const codes = xml.indexOf('class="tab-panel" wx:elif="{{currentTab === \'codes\'}}"');
    const next = xml.indexOf('class="tab-panel"', codes + 1);
    assert.ok(audit >= 0 && codes > audit && next > codes);
    assert.match(xml.slice(audit, codes), /wx:elif="{{schedule}}"[\s\S]*holidayTheme === 'christmas' && holidayAssets.snowWideB/);
    assert.match(xml.slice(codes, next), /codeList.length && holidayTheme === 'christmas' && holidayAssets.snowEntry/);
    assert.equal((xml.match(/class="holiday-snow-cap\b/g) || []).length, 2);
  }
});

test('仅前台开启圣诞装扮时转发滚动，页面隐藏暂停飘雪', () => {
  const { theme } = makeThemeFixture();
  const offsets = [];
  const page = {
    _appearanceVisible: true,
    data: { holidayTheme: '' },
    selectComponent(id) {
      assert.equal(id, '#holidayOverlay');
      return { setScrollTop: value => offsets.push(value) };
    }
  };
  theme.onHolidayScroll.call(page, { scrollTop: 5 });
  page.data.holidayTheme = 'christmas';
  theme.onHolidayScroll.call(page, { scrollTop: 32 });
  page._appearanceVisible = false;
  theme.onHolidayScroll.call(page, { scrollTop: 80 });
  assert.deepEqual(offsets, [32]);
  let component;
  const prefix = path.join(root, 'components/holiday-overlay/holiday-overlay');
  vm.runInNewContext(fs.readFileSync(prefix + '.js', 'utf8'), { Component: def => { component = def; } });
  const overlay = { data: { ...component.data }, setData(patch) { Object.assign(this.data, patch); } };
  component.pageLifetimes.hide.call(overlay);
  assert.equal(overlay.data.paused, true);
  component.pageLifetimes.show.call(overlay);
  assert.equal(overlay.data.paused, false);
  const css = fs.readFileSync(prefix + '.wxss', 'utf8');
  assert.match(css, /\.is-paused \.snow-pellet\s*\{[^}]*animation-play-state: paused/);
  assert.match(css, /\.holiday-overlay\s*\{[^}]*pointer-events: none/);
});
